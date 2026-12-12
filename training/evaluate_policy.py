"""Paired game evaluations and opt-in local inference; never replace a live profile."""
import argparse
from collections import Counter
import json
from pathlib import Path
from statistics import mean
import time

from training.experts import (BLOCKS, DEFAULT_MODELS, OUT, ROUTES, VERSION, fingerprint, run_batch,
                              seat, seeds, write_json)
from training.journal import evaluation


def play(engine, spec, level, seed, controller=None, limit=8, from_round=1):
    start = time.perf_counter()
    errors, actions = [], Counter()
    decisions = elapsed = 0
    mode = "play" if controller and not controller.error else "baseline"
    if controller and controller.error:
        errors.append(controller.error)
    state = engine.request("reset", seats=[spec], seed=seed, level=level, neural=mode)
    last_round = 0
    while not state["done"]:
        if last_round != state["round"]:
            used = 0
            last_round = state["round"]
        if used >= limit or state["round"] < from_round:
            state = engine.request("handoff")
            continue
        before = time.perf_counter()
        index, reason = controller.decide(state)
        elapsed += time.perf_counter() - before
        decisions += 1
        used += 1
        if reason:
            errors.append(reason)
            state = engine.request("handoff")
            continue
        flags = state["observation"][33 + index * 24:40 + index * 24]
        actions[flags.index(1)] += 1
        state = engine.request("step", index=index)
        if state.get("rejected"):
            errors.append(state["rejected"])
    assert state["version"] == VERSION
    return dict(seed=seed, level=level, **state, seconds=time.perf_counter() - start,
                decisions=decisions, actions=dict(actions), inference_ms=elapsed * 1000, errors=errors)


def stats(rows):
    decisions = sum(r["decisions"] for r in rows)
    errors = sum(len(r["errors"]) for r in rows)
    bonds = sorted({key for row in rows for key in row["layers"]})
    return dict(games=len(rows), wins=sum(r["victory"] for r in rows),
                mean_layers={key: mean(row["layers"].get(key, 0) for row in rows) for key in bonds},
                rounds=mean(r["roundsPassed"] for r in rows), lp=mean(r["lp"] for r in rows),
                spend_fraction=mean(r["spent"] / max(1, r["spent"] + r["funds"]) for r in rows),
                decisions=decisions, actions=sum(sum(n for a, n in r["actions"].items() if int(a)) for r in rows),
                inference_ms=sum(r["inference_ms"] for r in rows) / decisions if decisions else None,
                seconds_per_game=mean(r["seconds"] for r in rows), errors=errors,
                games_with_errors=sum(bool(r["errors"]) for r in rows))


def evaluate(args):
    config = dict(levels=args.levels, route=args.route, split=args.split, version=VERSION,
                  limit=args.limit, confidence=args.confidence, games=args.games, offset=args.offset)
    if not 0 <= args.confidence <= 1:
        raise ValueError("Confidence must be a probability")
    if args.from_round > 1:
        config["from_round"] = args.from_round
    controllers = {}
    if args.checkpoint:
        import torch
        from training.policy import Controller, digest
        torch.set_num_threads(1)
        for path in args.checkpoint:
            name = path.parent.name + "-" + path.stem
            if name in controllers:
                raise ValueError("Choose distinct checkpoint names")
            ctrl = controllers[name] = Controller(path, args.confidence)
            config[name] = dict(sha256=digest(path) if path.is_file() else None,
                                params=ctrl.net.count if ctrl.net else None,
                                bytes=path.stat().st_size if path.is_file() else None,
                                weight_bytes=ctrl.net.count * 4 if ctrl.net else None)
    specs = {name: seat(args.route, args.models if name == "legacy" else None)
             for name in [*args.baselines, *controllers]}
    if not specs:
        raise ValueError("Select at least one baseline or checkpoint")
    config["profiles"] = {k: fingerprint(v) for k, v in specs.items()}
    root = args.output
    manifest = root / "settings.json"
    if manifest.exists() and json.loads(manifest.read_text(encoding="utf8")) != config:
        raise ValueError("Experiment settings changed; use a different output directory")
    write_json(manifest, config)
    tasks = [(name, seed, args.levels[(seed - BLOCKS[args.split]) % len(args.levels)])
             for seed in seeds(args.split, args.games, args.offset) for name in specs]

    def game(engine, task):
        name, seed, level = task
        path = root / name / f"{seed}.json"
        if path.exists():
            return json.loads(path.read_text(encoding="utf8"))
        row = play(engine, specs[name], level, seed, controllers.get(name), args.limit, args.from_round)
        row["model"] = name
        write_json(path, row)
        print(name, seed, level, row["victory"], row["roundsPassed"], row["lp"], row["errors"][:1], flush=True)
        return row

    pending = sum(not (root / name / f"{seed}.json").exists() for name, seed, _ in tasks)
    started = time.perf_counter()
    rows = run_batch(tasks, args.jobs, game)
    elapsed = time.perf_counter() - started
    if pending:
        write_json(root / "throughput.json", dict(new_games=pending, seconds=elapsed, jobs=args.jobs,
                                                 games_per_second=pending / elapsed, inference_device="cpu"))
    report = {}
    for name in specs:
        samples = sorted((r for r in rows if r["model"] == name), key=lambda r: r["seed"])
        report[name] = dict(total=stats(samples), levels={
            level: stats(group) for level in args.levels
            if (group := [r for r in samples if r["level"] == level])})
        print(name, report[name]["total"])
    write_json(root / "summary.json", report)
    evaluation(root, config, report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--route", choices=ROUTES, default="encore")
    parser.add_argument("--models", type=Path, default=DEFAULT_MODELS)
    parser.add_argument("--baselines", choices=["rules", "legacy"], nargs="*", default=["rules", "legacy"])
    parser.add_argument("--checkpoint", type=Path, nargs="+")
    parser.add_argument("--limit", type=int, choices=range(1, 9), default=8)
    parser.add_argument("--from-round", type=int, choices=range(1, 15), default=1)
    parser.add_argument("--confidence", type=float, default=0.)
    parser.add_argument("--split", choices=["dev", "test"], default="dev")
    parser.add_argument("--levels", type=int, nargs="+", choices=range(1, 21), default=[1, 5, 10, 15])
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--games", type=int, default=20)
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--output", type=Path, default=OUT / "baseline")
    evaluate(parser.parse_args())
