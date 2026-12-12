"""Collect or benchmark whole games on disjoint, reproducible seed blocks."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import gzip
import hashlib
import json
from pathlib import Path
import time

from training.envs import Bridge, ROOT, ROUTES, seats_for
from training.journal import label, log

VERSION = "act3autochess@V3_1_1"
BLOCKS = {"train": 231000, "valid": 241000, "ppo": 251000, "dev": 261000, "test": 271000}
OUT = ROOT / "results" / "specialist-v1"
DEFAULT_MODELS = ROOT / "results" / "builds-170000"


def seeds(split, count, offset=0):
    if offset < 0 or count < 1 or count + offset > 10000:
        raise ValueError("Seed block exhausted")
    start = BLOCKS[split] + offset
    return range(start, start + count)


def seat(route, models):
    if route not in ROUTES:
        raise ValueError(route)
    return seats_for([route], models)[0]


def fingerprint(spec):
    return hashlib.sha256(Path(spec["model"]).read_bytes()).hexdigest() if spec.get("model") else "rules"


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf8")
    tmp.replace(path)


@contextmanager
def workers(n):
    if not 1 <= n <= 4:
        raise ValueError("Only 1–4 local games are allowed")
    with ThreadPoolExecutor(max_workers=n) as pool:
        yield pool


def run_batch(tasks, jobs, play):
    def worker(subset):
        with Bridge() as engine:
            return [play(engine, task) for task in subset]

    start = time.perf_counter()
    with workers(jobs) as pool:
        results = [r for chunk in pool.map(worker, [tasks[i::jobs] for i in range(min(jobs, len(tasks)))])
                   for r in chunk]
    print("completed", len(results), "seconds", round(time.perf_counter() - start, 2), flush=True)
    return results


def reward(state):
    return 1. if state["victory"] else -1.


def collect(root, jobs, route, models, levels, train, valid, offset=0):
    specs = [seat(route, None)]
    if models:
        specs.append(seat(route, models))
    tasks = []
    for split, count in (("train", train), ("valid", valid)):
        if not count:
            continue
        for seed in seeds(split, count, offset):
            i = seed - BLOCKS[split]
            source = (i % len(levels) + i // len(levels)) % len(specs)
            tasks.append((split, seed, levels[i % len(levels)], specs[source]))

    def game(engine, task):
        split, seed, level, spec = task
        path = root / split / f"{seed}.jsonl.gz"
        header = dict(episode_id=f"{route}-{seed}", seed=seed, split=split, difficulty=level,
                      action_source=spec["profile"], route=route, model_version=fingerprint(spec),
                      game_version=VERSION)
        if path.exists():
            with gzip.open(path, "rt", encoding="utf8") as f:
                saved = json.loads(f.readline())
                if any(saved[k] != v for k, v in header.items()):
                    raise ValueError(f"Existing dataset has incompatible settings: {path}")
            return saved
        start = time.perf_counter()
        result = engine.request("reset", neural="collect", seats=[spec], seed=seed, level=level)
        samples = result.pop("samples")
        if not samples or not result["done"] or result["version"] != VERSION:
            raise ValueError(f"Invalid expert game {seed}")
        header.update(**result, steps=len(samples), seconds=time.perf_counter() - start)
        path.parent.mkdir(exist_ok=True, parents=True)
        tmp = path.with_suffix(".tmp")
        with gzip.open(tmp, "wt", encoding="utf8", compresslevel=3) as f:
            print(json.dumps(header), file=f)
            for i, item in enumerate(samples):
                terminal = i + 1 == len(samples)
                if not item["mask"][item["action"]]:
                    raise ValueError("Illegal teacher action")
                item.update(terminal=terminal, reward=reward(result) if terminal else 0.,
                            next_index=None if terminal else i + 1)
                print(json.dumps(item, allow_nan=False), file=f)
        tmp.replace(path)
        print(split, seed, spec["profile"], level, result["victory"], len(samples),
              round(header["seconds"], 2), flush=True)
        return header

    rows = run_batch(tasks, jobs, game)
    steps = sum(row["steps"] for row in rows)
    print("expert labels", steps, "wins", sum(row["victory"] for row in rows))
    result = f"{route}，训练 / 验证 {train} / {valid} 局，偏移 {offset}，共 {steps} 条动作。"
    log("专家采样", result + label(root), result + "行为克隆数据目录 " + label(root))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=OUT / "experts")
    parser.add_argument("--models", type=Path)
    parser.add_argument("--route", choices=ROUTES, default="encore")
    parser.add_argument("--levels", nargs="+", type=int, choices=range(1, 21), default=[1, 5, 10, 15])
    parser.add_argument("--train", type=int, default=32)
    parser.add_argument("--valid", type=int, default=8)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--jobs", type=int, default=2)
    args = parser.parse_args()
    collect(args.data, args.jobs, args.route, args.models, args.levels, args.train, args.valid, args.offset)
