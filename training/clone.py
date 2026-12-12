"""Masked behavior cloning and value pretraining on complete expert games."""
import argparse
import gzip
import json
from pathlib import Path
import time

import numpy as np
import torch
from torch.nn import functional as F

from training.experts import OUT, VERSION, seeds, write_json
from training.journal import checkpoint
from training.policy import PrepNet, digest, load, masked, save, unpack


def dataset(roots, split, device):
    rows, manifest = [], {}
    for path in sorted(f for root in roots for f in (root / split).glob("*.jsonl.gz")):
        with gzip.open(path, "rt", encoding="utf8") as f:
            header = json.loads(next(f))
            samples = [json.loads(line) for line in f]
        seed = header["seed"]
        if (seed not in seeds(split, 10000) or seed in manifest or header["split"] != split or
                header["game_version"] != VERSION or len(samples) != header["steps"] or not samples):
            raise ValueError(f"Invalid game or seed split in {path}")
        manifest[seed] = digest(path)
        for i, state in enumerate(samples):
            obs, mask = unpack(state)
            action = state["action"]
            done = i == len(samples) - 1
            if (not 0 <= action < len(mask) or not mask[action] or state["terminal"] != done or
                    state["next_index"] != (None if done else i + 1) or
                    state["reward"] != ((1 if header["victory"] else -1) if done else 0)):
                raise ValueError(f"Invalid transition in {path} at {i}")
            rows.append((obs, mask, action, float(samples[-1]["reward"])))
    if not rows:
        raise ValueError(f"No expert games for {split}")
    return [torch.as_tensor(np.stack(col), device=device) for col in zip(*rows)], manifest


def epoch(net, data, batch, optimizer=None):
    net.train(optimizer is not None)
    n = len(data[0])
    order = torch.randperm(n) if optimizer else torch.arange(n)
    totals = torch.zeros(3, device=data[0].device)
    with torch.set_grad_enabled(optimizer is not None):
        for idx in order.split(batch):
            x, mask, target, outcome = (col[idx.to(col.device)] for col in data)
            logits, value = net(x)
            logits = masked(logits, mask)
            ce = F.cross_entropy(logits, target)
            mse = F.mse_loss(value.flatten(), outcome.float())
            if optimizer:
                optimizer.zero_grad(set_to_none=True)
                (ce + .1 * mse).backward()
                torch.nn.utils.clip_grad_norm_(net.parameters(), 1., error_if_nonfinite=True)
                optimizer.step()
            acc = (logits.argmax(-1) == target).float().mean()
            totals += torch.stack([ce.detach(), mse.detach(), acc]) * len(idx)
    return dict(zip(("loss", "value_mse", "accuracy"), (totals / n).tolist()))


def train(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    device = "cuda" if args.device == "auto" and torch.cuda.is_available() else args.device
    if device == "auto":
        device = "cpu"
    train_data, training = dataset(args.data, "train", device)
    valid_data, validation = dataset(args.data, "valid", device)
    if training.keys() & validation.keys():
        raise ValueError("Train/validation overlap")
    root = args.output
    latest = root / "latest.pt"
    config = dict(size=args.size, seed=args.seed, lr=args.lr, batch=args.batch,
                  train=training, valid=validation, method="bc")
    if args.initial:
        config["initial"] = digest(args.initial)
    start, best, history = 0, float("inf"), []
    if args.resume:
        net, record = load(latest, device)
        meta = record["metadata"]
        if meta["config"] != config:
            raise ValueError("Checkpoint data or settings changed")
        start, best, history = meta["epoch"], meta["best"], meta["history"]
        torch.set_rng_state(record["rng"])
    else:
        if root.exists() and any(root.iterdir()):
            raise FileExistsError("Use --resume or a new output directory")
        net = PrepNet(args.size).to(device)
        if args.initial:
            source, _ = load(args.initial)
            net.initialize_from(source)
    optimizer = torch.optim.AdamW(net.parameters(), lr=args.lr)
    if args.resume:
        optimizer.load_state_dict(record["optimizer"])
    print(net.size, net.count, device, "steps", len(train_data[0]), len(valid_data[0]), flush=True)
    for number in range(start + 1, args.epochs + 1):
        before, cpu = time.perf_counter(), time.process_time()
        result = dict(epoch=number, train=epoch(net, train_data, args.batch, optimizer),
                      valid=epoch(net, valid_data, args.batch), seconds=time.perf_counter() - before)
        result["cpu_cores"] = (time.process_time() - cpu) / result["seconds"]
        if device == "cuda":
            try:
                result["device_utilization_pct"] = torch.cuda.utilization()
            except Exception:
                result["device_utilization_pct"] = None  # NVML is optional and can reject individual GPUs.
        history.append(result)
        score = result["valid"]["loss"]
        improve = score < best
        best = min(score, best)
        meta = dict(config=config, epoch=number, best=best, history=history)
        if improve:
            save(root / "best.pt", net, optimizer, **meta)
        save(latest, net, optimizer, **meta)
        write_json(root / "metrics.json", dict(params=net.count, device=device, history=history,
                                               peak_vram=torch.cuda.max_memory_allocated() if device == "cuda" else 0))
        print(number, "loss %.4f valid %.4f accuracy %.2f%%" % (
            result["train"]["loss"], score, result["valid"]["accuracy"] * 100), "*" if improve else "", flush=True)
    if len(history) > start:
        checkpoint(root, net.count, net.size, config, history)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", type=Path, nargs="+", default=[OUT / "experts"])
    p.add_argument("--output", type=Path, default=OUT / "tiny-bc")
    p.add_argument("--size", choices=["tiny", "small"], default="tiny")
    p.add_argument("--initial", type=Path, help="Pretrained Tiny weights for compatible layers")
    p.add_argument("--epochs", type=int, default=24)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--batch", type=int, default=128)
    p.add_argument("--lr", type=float, default=.001)
    p.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    p.add_argument("--resume", action="store_true")
    train(p.parse_args())
