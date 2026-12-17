"""Install an optional, pinned AlphaArk release for local inference only."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
COMMIT = "832e8b46e581e0ad26911746934d6c0d6ba3df75"
TAG = "v0.3.0"
PROJECT = "Archettto/alpha-ark"
VERSION = "act3autochess@V3_1_1"
ARCHIVE = "2f6f8092734a810ca501490b37a2b08d1420f7af2c9432d6ddb63468e418ef94"
WEIGHTS = {
    "econ-v0.3.0": "ada427681431824c859ba67b968232b29745b1d8f49114aec7ba2be34098b131",
    "econ-v0.3.0.json": "b64b91aad4e715c2234b2abe6691124f7758ac757077980a92ee06dbd1fc7de6",
    "placement-scorer-v0.1.0.pt": "554dba3c8ffb33b0ad1f213b6f7b8313c8a0bdd89970c0b4758463195257364a",
    "placement-v0.1.0.pt": "137889334e32c96b2c5f6e82a3cedc6b6600778ccf8b012e2b3cdd3ab75a93e3"
}


def acquire(name, digest, url, cache, dest):
    source = cache / name if cache else None
    if source and source.is_file():
        shutil.copyfile(source, dest)
    else:
        with urllib.request.urlopen(url, timeout=90) as response, dest.open("wb") as out:
            shutil.copyfileobj(response, out)
    if hashlib.sha256(dest.read_bytes()).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {name}")


def adapt(base, host, target):
    # Keep the AlphaArk feature flags private to the local copy. Other seats use
    # the host's rules, RNG, core group and DIY roster selection.
    # The release Encore net has no command action row. Don't inherit another
    # strategy's experimental action space from the parent shell.
    env = dict(ECON_VERSION=VERSION, SP_REPO=str(host), ECON_MORPHFEAT="1", ECON_CMD_CAND="0",
               ECON_DIY_POOL=str(target / "data/pool/diy_pool.json"), ECON_DIY_TIERS="5",
               ECON_OFFER_FEAT="1", ECON_MERGE_FEAT="1", ECON_NO_ITEM_SELL="1",
               ECON_OFFER_WAIT="1", SH_ITEM_ROW="1", SH_MAP_FEAT="1", ECON_ITEM_DESTROY="0")
    training = base / "training"
    for name in ("demo/upeval_ai", "econ/version", "econ/gains", "econ/score7",
                 "econ/full/attn/attn", "econ/full/cands", "econ/full/diy"):
        path = training / (name + ".mjs")
        text = path.read_text(encoding="utf8")
        if name == "demo/upeval_ai":
            # Remove the HTTP transport and match-wide hooks, not the inference code.
            start = text.index("// ---- synchronous POST")
            end = text.index("export async function makeAI", start)
            text = text[:start] + text[end:]
            for anchor in ("const { Match } = await import", "m.pickBotBondGroup = function",
                           "m._diyChoice = function", "m.botRehearsal = 0;"):
                text, count = re.subn(r"(?m)^  +" + re.escape(anchor) + r".*$", "", text)
                assert count == 1, anchor
            old = "postSync(GEN_PORTS[m.seed % GEN_PORTS.length], JSON.stringify(body))"
            assert text.count(old) == 1
            text = text.replace(old, "cfg.place(JSON.stringify(body))")
        header = "// Local RegulationAI inference adapter for AlphaArk " + TAG + "\n"
        for key, value in env.items():
            text = re.sub(r"\bprocess\.env\." + key + r"\b", lambda m: json.dumps(value), text)
        path.write_text(header + text, encoding="utf8")

    # Use the same inference function as the web demo, over private pipes.
    gen = training / "train/gen"
    entry = (gen / "serve_gen.py").read_text(encoding="utf8")
    entry = entry[:entry.index("Q = queue.Queue()")]
    (gen / "local_infer.py").write_text(entry + """
for line in sys.stdin:
    try:
        reply = process([json.loads(line)])[0]
        print(json.dumps(reply, allow_nan=False), flush=True)
    except Exception as exc:
        print(json.dumps({"error": str(exc)[:200]}), flush=True)
""", encoding="utf8")
    for filename in ("online.py", "scorer_ref.py"):
        path = gen / filename
        code = path.read_text(encoding="utf8")
        assert "weights_only=False" in code
        path.write_text(code.replace("weights_only=False", "weights_only=True"), encoding="utf8")


def install(host, cache):
    if not (host / "data/versions/act3autochess-v3_1_1/config.json").is_file():
        raise SystemExit("Install the V3_1_1 simulator first.")
    if not all(importlib.util.find_spec(m) for m in ("torch", "numpy")):
        raise SystemExit("Use a Python environment with PyTorch and NumPy.")
    parent = host.parent
    # Source updates can share a release. Stage separately to keep the old
    # installation intact and publish the new snapshot only after validation.
    previous = parent / ("alpha-ark-" + TAG)
    target = parent / f"alpha-ark-{TAG}-{COMMIT[:8]}"
    config = dict(source=COMMIT, version=TAG, host=str(host), python=sys.executable, sha256=WEIGHTS)
    if target.exists():
        marker = target / "local.json"
        if marker.is_file() and json.loads(marker.read_text(encoding="utf8")) == config and all(
            (target / "models" / k).is_file()
            and hashlib.sha256((target / "models" / k).read_bytes()).hexdigest() == v
            for k, v in WEIGHTS.items()
        ):
            print(f"Already installed: {target}")
            return
        raise SystemExit(f"Existing directory left unchanged: {target}")
    with tempfile.TemporaryDirectory(dir=parent, prefix=".alpha-install-") as temp:
        staging = Path(temp)
        archive = staging / "alpha.zip"
        acquire("alpha.zip", ARCHIVE, f"https://codeload.github.com/{PROJECT}/zip/{COMMIT}", cache, archive)
        with zipfile.ZipFile(archive) as z:
            if z.comment != COMMIT.encode("ascii"):
                raise ValueError("Unexpected AlphaArk source revision")
            z.extractall(staging)
        base = staging / ("alpha-ark-" + COMMIT)
        models = base / "models"
        models.mkdir(exist_ok=True)
        for name, digest in WEIGHTS.items():
            local = previous / "models" / name
            source = cache
            if not (cache and (cache / name).is_file()) and local.is_file():
                if hashlib.sha256(local.read_bytes()).hexdigest() == digest:
                    source = local.parent
            acquire(name, digest, f"https://github.com/{PROJECT}/releases/download/{TAG}/{name}",
                    source, models / name)
        adapt(base, host, target)
        (base / "local.json").write_text(json.dumps(config, indent=2), encoding="utf8")
        base.rename(target)
    print(f"Installed AlphaArk {TAG} for local inference: {target}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", type=Path, default=ROOT / "runtime/Stronghold-Protocol-0.4.2")
    parser.add_argument("--cache", type=Path, help="Directory with alpha.zip and the four release files")
    args = parser.parse_args()
    install(args.host.resolve(), args.cache)
