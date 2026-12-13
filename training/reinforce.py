"""One single-threaded local arena, masked PPO, resumable at rollout boundaries."""
import argparse
from collections import Counter
import os
from pathlib import Path
import time

os.environ["TF_CPP_MIN_LOG_LEVEL"] = "2"
os.environ["WANDB_MODE"] = "disabled"

import gymnasium as gym
import numpy as np
from sb3_contrib import MaskablePPO
from sb3_contrib.common.maskable.policies import MaskableActorCriticPolicy
import torch
from torch import nn

from training.envs import ACTION_COUNT, Bridge, ROUTES
from training.experts import OUT, reward, seat, seeds, write_json
from training.journal import checkpoint
from training.policy import GLOBAL, SIZE, WIDTH, VOCAB, PrepNet, digest, load, save, unpack


class MaskedPrepPolicy(MaskableActorCriticPolicy):
    def __init__(self, *args, size="tiny", **kwargs):
        self.size = size
        super().__init__(*args, **kwargs)

    def _build(self, lr_schedule):
        # PrepNet already produces per-candidate logits and a scalar value.
        self.mlp_extractor = PrepNet(self.size)
        self.action_net = self.value_net = nn.Identity()
        self.optimizer = self.optimizer_class(self.parameters(), lr=lr_schedule(1), **self.optimizer_kwargs)


def rewards(before, after, repeat, shaped, version=2):
    done = after["done"]
    terms = {"terminal": reward(after) if done else 0.}
    if shaped:
        passed = after["roundsPassed"] if done else after["round"] - 1
        terms.update(progress=.03 * max(0, passed - before["round"] + 1),
                     loss=-(.0025 if version == 2 else .005) * max(0, before["lp"] - after["lp"]),
                     repeat=-.02 if repeat else 0.)
        if version == 2:
            # Bounded at 0.30 per episode, well below a win. Reward only new target layers.
            start = min(600, before.get("targetLayers", 0))
            end = min(600, after.get("targetLayers", 0))
            terms["layers"] = .0005 * max(0, end - start)
    if after.get("rejected"):
        terms["rejection"] = -.05
    return terms


class PrepEnv(gym.Env):
    def __init__(self, config, restore=None):
        self.specification = seat(config["route"], None)
        self.config = config
        self.action_space = gym.spaces.Discrete(ACTION_COUNT)
        self.observation_space = gym.spaces.Box(0, VOCAB, shape=(SIZE,), dtype=np.float32)
        self.engine = Bridge()
        self.restore = restore
        self.offset = restore["offset"] if restore else config.get("offset", 0)
        self.completed = []

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        # Start each experiment at its first level, independently of the seed offset.
        levels = self.config["levels"]
        level = levels[(self.offset - self.config.get("offset", 0)) % len(levels)]
        self.seed_used = seeds("ppo", 1, self.offset)[0]
        self.level = level
        self.state = self.engine.request("reset", neural="play", seats=[self.specification],
                                         scoreLayers=self.config.get("reward_version") == 2,
                                         seed=self.seed_used, level=level)
        self.prefix, self.terms, self.failures = [], Counter(), []
        self.last_freeze = None
        if self.restore is not None:
            restore, self.restore = self.restore, None
            for index in restore["prefix"]:
                if self.step(index)[2]:
                    raise RuntimeError("Resume diverged at terminal action")
            if self.state != restore["state"]:
                raise RuntimeError("Simulation diverged while restoring the last rollout")
        return unpack(self.state)[0], {}

    def action_masks(self):
        return np.asarray(self.state["mask"], dtype=bool)

    def step(self, action):
        index = int(action)
        before = self.state
        if not 0 <= index < ACTION_COUNT or not before["mask"][index]:
            raise ValueError("PPO requested a masked action")
        freeze = before["observation"][GLOBAL + index * WIDTH + 2] == 1
        repeat = freeze and self.last_freeze == before["round"]
        self.last_freeze = before["round"] if freeze else None
        state = self.state = self.engine.request("step", index=index)
        self.prefix.append(index)
        if state.get("rejected"):
            self.failures.append(state["rejected"])
        parts = rewards(before, state, repeat, self.config["reward"] == "shaped",
                        self.config.get("reward_version", 1))
        self.terms.update(parts)
        info = dict(rewards=parts)
        if state["done"]:
            self.completed.append(dict(seed=self.seed_used, level=self.level, steps=len(self.prefix),
                                       rewards=dict(self.terms), failures=self.failures, **state))
            self.offset += 1
            obs = np.zeros(SIZE, dtype=np.float32)
        else:
            obs = unpack(state)[0]
        return obs, sum(parts.values()), state["done"], False, info

    def snapshot(self):
        return dict(offset=self.offset, prefix=self.prefix, state=self.state)

    def close(self):
        self.engine.close()


def train(args):
    torch.set_num_threads(1)
    root = args.output
    latest = root / "latest.pt"
    config = dict(method="maskable-ppo", initial=digest(args.initial), route=args.route,
                  levels=args.levels, seed=args.seed, reward=args.reward, rollout=args.rollout,
                  lr=args.lr, batch=64, epochs=3, gamma=.995, gae=.95, clip=.1)
    if args.offset:
        seeds("ppo", 1, args.offset)
        config["offset"] = args.offset
    if not args.resume and root.exists() and any(root.iterdir()):
        raise FileExistsError("Use --resume or a new output directory")
    initial, record = load(latest if args.resume else args.initial)
    meta = record["metadata"]
    if args.reward == "shaped":
        # Never mix two reward definitions or change a saved rollout on resume.
        if not args.resume or "reward_version" in meta["config"]:
            config["reward_version"] = 2
        else:
            print("Resuming shaped rewards v1. Use a new output directory for v2.", flush=True)
    if args.resume and meta["config"] != config:
        raise ValueError("Rollout settings changed")
    if not args.resume and meta["config"]["method"] != "bc":
        raise ValueError("Start from a behavior cloning checkpoint")
    env = PrepEnv(config, meta["arena"] if args.resume else None)
    history = meta["history"] if args.resume else []
    start = len(history)
    games = meta["games"] if args.resume else []
    try:
        model = MaskablePPO(MaskedPrepPolicy, env, policy_kwargs=dict(size=initial.size),
                            n_steps=args.rollout, batch_size=config["batch"], n_epochs=config["epochs"],
                            learning_rate=args.lr, gamma=config["gamma"], gae_lambda=config["gae"],
                            clip_range=config["clip"], target_kl=.02, seed=args.seed, device="cpu")
        net = model.policy.mlp_extractor
        net.load_state_dict(initial.state_dict())
        opt = model.policy.optimizer
        if args.resume:
            opt.load_state_dict(record["optimizer"])
            model.num_timesteps = meta["steps"]
            model._n_updates = meta["updates"]
            torch.set_rng_state(record["rng"])
            np.random.set_state(tuple(meta["numpy_rng"]))
        for i in range(len(history) + 1, args.iterations + 1):
            before = time.perf_counter()
            model.learn(total_timesteps=args.rollout, reset_num_timesteps=False, progress_bar=False)
            games.extend(env.completed)
            new = len(env.completed)
            wins = sum(g["victory"] for g in env.completed)
            env.completed.clear()
            metrics = {k: float(v) for k, v in model.logger.name_to_value.items() if k.startswith("train/")}
            history.append(dict(iteration=i, games=new, wins=wins, seconds=time.perf_counter() - before,
                                metrics=metrics))
            rng = list(np.random.get_state())
            rng[1] = rng[1].tolist()
            save(latest, net, opt, config=config, steps=model.num_timesteps, updates=model._n_updates,
                 numpy_rng=rng, arena=env.snapshot(), games=games, history=history)
            write_json(root / "metrics.json", dict(params=net.count, history=history, games=games))
            print("rollout", i, "steps", model.num_timesteps, "games", new, "wins", wins,
                  "kl", metrics.get("train/approx_kl"), flush=True)
    finally:
        env.close()
    if len(history) > start:
        checkpoint(root, net.count, net.size, config, history, games)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--initial", type=Path, default=OUT / "tiny-bc" / "best.pt")
    parser.add_argument("--output", type=Path, default=OUT / "tiny-ppo")
    parser.add_argument("--route", choices=ROUTES, default="encore")
    parser.add_argument("--levels", type=int, nargs="+", choices=range(1, 21), default=[1, 5, 10, 15])
    parser.add_argument("--reward", choices=["terminal", "shaped"], default="shaped")
    parser.add_argument("--rollout", type=int, choices=[64, 128, 256, 512, 1024], default=256)
    parser.add_argument("--iterations", type=int, default=4)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--lr", type=float, default=3e-5)
    parser.add_argument("--resume", action="store_true")
    train(parser.parse_args())
