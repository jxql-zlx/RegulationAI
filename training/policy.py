"""Shared candidate scoring. The numeric value of a token never enters a linear layer."""
import hashlib
from pathlib import Path
import zipfile

import numpy as np
import torch
from torch import nn

from training.envs import ACTION_COUNT
from training.experts import VERSION

GLOBAL, WIDTH, VOCAB = 32, 24, 2048
SIZE = GLOBAL + WIDTH * ACTION_COUNT
SCHEMA = "prep-v1-1e5cda178f6d9f06"
FORMAT = "regulation-policy-1"


def unpack(state):
    mask = np.asarray(state["mask"])
    if state["schema"] != SCHEMA or mask.shape != (ACTION_COUNT,) or not np.isin(mask, (0, 1)).all():
        raise ValueError("Unexpected observation schema or mask")
    n = int(mask.sum())
    if not n or not (mask[:n] == 1).all():
        raise ValueError("Missing legal actions or handoff")
    raw = np.asarray(state["observation"], dtype=np.float32)
    if raw.shape != (GLOBAL + WIDTH * n,) or not np.isfinite(raw).all():
        raise ValueError("Invalid observation")
    result = np.zeros(SIZE, np.float32)
    result[:len(raw)] = raw
    return result, mask.astype(bool)


def masked(logits, mask):
    if logits.shape != mask.shape or not mask.any(-1).all():
        raise ValueError("Missing legal actions")
    if not torch.isfinite(logits).all():
        raise FloatingPointError("Non-finite policy output")
    return logits.masked_fill(~mask.bool(), -torch.inf)


class PrepNet(nn.Module):
    def __init__(self, size="tiny"):
        super().__init__()
        if size not in ("tiny", "small"):
            raise ValueError(f"Unknown model size {size}")
        self.size = size
        self.embedding = nn.Embedding(VOCAB, 16, padding_idx=0)
        self.candidates = nn.Sequential(nn.Linear(WIDTH - 1 + 16, 64), nn.SiLU(),
                                        nn.Linear(64, 96), nn.LayerNorm(96), nn.SiLU())
        self.context = nn.Sequential(
            nn.Linear(GLOBAL + 192, 352), nn.LayerNorm(352), nn.SiLU(),
            nn.Linear(352, 352), nn.LayerNorm(352), nn.SiLU(), nn.Linear(352, 208), nn.SiLU())
        self.actor = nn.Sequential(nn.Linear(208 + 96, 128), nn.SiLU(), nn.Linear(128, 1))
        self.critic = nn.Sequential(nn.Linear(208, 64), nn.SiLU(), nn.Linear(64, 1))
        if size == "small":
            self.project = nn.Linear(96, 160)
            self.blocks = nn.ModuleList([
                nn.TransformerEncoderLayer(160, 4, 320, dropout=0., activation="gelu",
                                           batch_first=True, norm_first=True) for _ in range(3)])
            self.residual = nn.Linear(160, 96)
            # The untrained attention branch starts as an exact identity on the Tiny features.
            nn.init.zeros_(self.residual.weight)
            nn.init.zeros_(self.residual.bias)

    def initialize_from(self, source):
        if source.size == self.size:
            self.load_state_dict(source.state_dict(), strict=True)
        elif self.size == "small" and source.size == "tiny":
            for name in ("embedding", "candidates", "context", "actor", "critic"):
                getattr(self, name).load_state_dict(getattr(source, name).state_dict(), strict=True)
        else:
            raise ValueError("Incompatible transfer")

    def forward(self, obs):
        rows = obs[:, GLOBAL:].reshape(-1, ACTION_COUNT, WIDTH)
        valid = rows[:, :, 1:8].sum(-1, keepdim=True) > 0
        # The bridge packs candidates densely. Avoid running attention on dozens of trailing empty slots.
        if self.size == "small":
            length = max(1, int(valid.sum(dim=1).max()))
            rows, valid = rows[:, :length], valid[:, :length]
        embedded = self.embedding(rows[:, :, 0].long())
        encoded = self.candidates(torch.cat([embedded, rows[:, :, 1:]], -1))
        if self.size == "small":
            hidden = self.project(encoded)
            padding = ~valid.squeeze(-1)
            # Allow a finite critic output for terminal zero observations.
            padding[:, 0] = False
            for block in self.blocks:
                hidden = block(hidden, src_key_padding_mask=padding)
            encoded = encoded + self.residual(hidden)
        mean = (encoded * valid).sum(1) / valid.sum(1).clamp_min(1)
        peak = encoded.masked_fill(~valid, -1.).amax(1)
        context = self.context(torch.cat([obs[:, :GLOBAL], mean, peak], -1))
        shared = context.unsqueeze(1).expand(-1, encoded.size(1), -1)
        logits = self.actor(torch.cat([encoded, shared], -1)).squeeze(-1)
        if self.size == "small":
            logits = nn.functional.pad(logits, (0, ACTION_COUNT - logits.size(1)))
        return logits, self.critic(context)

    def forward_actor(self, obs):
        return self(obs)[0]

    def forward_critic(self, obs):
        return self(obs)[1]

    @property
    def count(self):
        return sum(p.numel() for p in self.parameters())


def save(path, net, optimizer, **metadata):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    record = dict(format=FORMAT, schema=SCHEMA, version=VERSION, size=net.size, params=net.count,
                  network=net.state_dict(), optimizer=optimizer.state_dict(), metadata=metadata,
                  rng=torch.get_rng_state())
    if not all(torch.isfinite(v).all() for v in record["network"].values()):
        raise FloatingPointError("Refusing to save non-finite parameters")
    torch.save(record, tmp)
    tmp.replace(path)


def load(path, device="cpu"):
    # Never load executable Python pickles or guess compatibility from the file name.
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError("Checkpoint checksum failed")
    record = torch.load(path, map_location="cpu", weights_only=True)
    if (record["format"], record["schema"], record["version"]) != (FORMAT, SCHEMA, VERSION):
        raise ValueError("Incompatible checkpoint")
    net = PrepNet(record["size"])
    net.load_state_dict(record["network"], strict=True)
    if record["params"] != net.count or not all(torch.isfinite(p).all() for p in net.parameters()):
        raise ValueError("Damaged model parameters")
    return net.to(device), record


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def export(source, output):
    """Keep a frozen inference copy even if PPO resumes and latest.pt changes."""
    net, record = load(source)
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = {key: record[key] for key in ("format", "schema", "version", "size", "params", "network")}
    meta = record["metadata"]
    payload["metadata"] = {"source": digest(source), "config": meta["config"],
                           "epoch": meta.get("epoch"), "steps": meta.get("steps")}
    with output.open("xb") as f:
        torch.save(payload, f)
    frozen, _ = load(output)
    for a, b in zip(net.parameters(), frozen.parameters()):
        torch.testing.assert_close(a, b, rtol=0, atol=0)
    return output.stat().st_size


class Controller:
    """Fail closed to the existing rule engine. Never invent a legal move."""
    def __init__(self, path, confidence=0.):
        self.net = None
        self.confidence = confidence
        self.error = None
        try:
            self.net = load(path)[0].eval()
        except Exception as exc:
            self.error = f"checkpoint/{type(exc).__name__}: {str(exc)[:160]}"

    @torch.inference_mode()
    def decide(self, state):
        if self.error:
            return None, self.error
        try:
            obs, mask = unpack(state)
            logits, value = self.net(torch.from_numpy(obs)[None])
            if not torch.isfinite(value).all():
                raise FloatingPointError("Non-finite value")
            probs = masked(logits[0], torch.from_numpy(mask)).softmax(-1)
            index = int(probs.argmax())
            if not mask[index]:
                raise ValueError("Masked prediction")
            if probs[index].item() < self.confidence:
                return 0, None
            return index, None
        except Exception as exc:
            return None, f"prediction/{type(exc).__name__}: {str(exc)[:160]}"


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Export an immutable local inference checkpoint")
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    print("inference bytes", export(args.source, args.output))
