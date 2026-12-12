"""Run explicit local training or verify a framework against a real match."""

import argparse
import json
import os
from pathlib import Path

# Training is deliberately local and uses one simulator. Limit native numerical libraries too.
for name in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ[name] = "1"
os.environ["RAY_USAGE_STATS_ENABLED"] = "0"
os.environ["WANDB_MODE"] = "disabled"

from training.envs import Bridge, MatchError, CoopEnv, ROUTES, SoloEnv, seats_for, terminal_reward


def optimize(args):
    import optuna

    rounds = range(args.seed, args.seed + args.games)
    if args.seed < 1 or rounds[-1] > 0x7fffffff or args.seed <= 200019 and rounds[-1] >= 200000:
        raise ValueError("训练种子不能覆盖 200000–200019")
    db = Path(args.output).resolve()
    db.parent.mkdir(parents=True, exist_ok=True)
    study = optuna.create_study(
        study_name="regulation-local", storage=f"sqlite:///{db.as_posix()}",
        direction="maximize", load_if_exists=True, sampler=optuna.samplers.TPESampler(seed=args.seed),
    )
    if args.models:
        candidates = tuple(route for route in ROUTES if
                           (Path(args.models) / (route + "-lane") / "model.json").is_file())
        if not candidates:
            raise ValueError("模型目录没有当前打法的检查点")
    else:
        candidates = (*ROUTES, "steady", "economy", "balanced")
    settings = {"host": args.host, "version": args.version, "level": args.level, "seed": args.seed,
                "games": args.games, "models": args.models, "profiles": list(candidates)}
    if study.trials and study.user_attrs.get("settings") != settings:
        raise ValueError("现有数据库的对局设置不同，请使用新的 --output")
    study.set_user_attr("settings", settings)

    if args.smoke:
        study.enqueue_trial({"profile": candidates[0]}, skip_if_exists=True)
    with Bridge(args.host, args.version) as bridge:
        def evaluate(trial):
            profile = trial.suggest_categorical("profile", candidates)
            seats = seats_for([profile], args.models)
            if profile in ("steady", "economy", "balanced"):
                seats[0]["reserve"] = trial.suggest_int("reserve", 0, 6)
            results = [bridge.request("reset", seed=seed, level=args.level, seats=seats, controlled=False)
                       for seed in rounds]
            trial.set_user_attr("matches", results)
            return sum(map(terminal_reward, results)) / len(results)

        study.optimize(evaluate, n_trials=args.trials, n_jobs=1, catch=() if args.smoke else (MatchError,))
    print(json.dumps({"best_params": study.best_params, "score": study.best_value}))


def maskable(args):
    from sb3_contrib import MaskablePPO
    from sb3_contrib.common.maskable.utils import get_action_masks

    env = SoloEnv(args.host, args.version, args.route, args.models, args.level)
    try:
        model = MaskablePPO("MlpPolicy", env, n_steps=32, batch_size=16, seed=args.seed, device="cpu")
        if args.smoke:
            obs, _ = env.reset(seed=args.seed)
            for _ in range(10):
                action, _ = model.predict(obs, action_masks=get_action_masks(env), deterministic=True)
                obs, _, done, _, info = env.step(action)
                if done:
                    print(json.dumps(info))
                    break
            print("MaskablePPO action masks verified")
        else:
            model.learn(total_timesteps=args.steps)
            model.save(args.output)
    finally:
        env.close()


def coop(args):
    from ray.rllib.algorithms.ppo import PPOConfig
    from ray.rllib.core.rl_module.rl_module import RLModuleSpec
    from ray.rllib.env.wrappers.pettingzoo_env import PettingZooEnv
    from ray.rllib.examples.rl_modules.classes.action_masking_rlm import ActionMaskingTorchRLModule
    from ray.tune.registry import register_env

    config = {"host": args.host, "version": args.version, "models": args.models, "difficulty": args.difficulty}
    if args.smoke:
        import numpy as np
        import torch

        env = PettingZooEnv(CoopEnv(**config))
        try:
            obs, _ = env.reset(seed=args.seed)
            seat = next(iter(obs))
            spec = RLModuleSpec(module_class=ActionMaskingTorchRLModule,
                                observation_space=env.env.observation_space(seat),
                                action_space=env.env.action_space(seat))
            module = spec.build()
            acted = set()
            for _ in range(3 * 8):
                actions = {}
                for seat, view in obs.items():
                    if not np.any(view["action_mask"]):
                        continue
                    batch = {"obs": {key: torch.as_tensor(value[None, ...]) for key, value in view.items()}}
                    with torch.no_grad():
                        logits = module.forward_inference(batch)["action_dist_inputs"]
                    action = int(logits.argmax().item())
                    assert view["action_mask"][action]
                    actions[seat] = action
                    acted.add(seat)
                obs, _, term, trunc, _ = env.step(actions)
                if acted == set(env.env.possible_agents) or term["__all__"] or trunc["__all__"]:
                    break
            assert acted == set(env.env.possible_agents), acted
            print("PettingZoo + RLlib action masks verified for all three seats")
        finally:
            env.close()
        return

    register_env("regulation_coop", lambda env_config: PettingZooEnv(CoopEnv(**dict(env_config))))
    trainer = (
        PPOConfig().environment("regulation_coop", env_config=config, disable_env_checking=True)
        .framework("torch").env_runners(num_env_runners=0, num_envs_per_env_runner=1, rollout_fragment_length=64)
        .learners(num_learners=0, num_gpus_per_learner=0).debugging(seed=args.seed)
        .training(train_batch_size_per_learner=128, minibatch_size=32)
        .rl_module(rl_module_spec=RLModuleSpec(module_class=ActionMaskingTorchRLModule))
        .build_algo()
    )
    try:
        for _ in range(args.iterations):
            print(json.dumps(trainer.train().get("env_runners", {}), default=str))
        trainer.save_to_path(str(Path(args.output).resolve()))
    finally:
        trainer.stop()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("framework", choices=("optuna", "maskable", "coop"))
    parser.add_argument("--host", default="")
    parser.add_argument("--version", default="")
    parser.add_argument("--models")
    parser.add_argument("--route", choices=ROUTES, default="encore")
    parser.add_argument("--level", type=int, choices=range(1, 21), default=1)
    parser.add_argument("--difficulty", default="FUNNY")
    parser.add_argument("--seed", type=int, default=130008)
    parser.add_argument("--games", type=int, default=4)
    parser.add_argument("--trials", type=int, default=12)
    parser.add_argument("--steps", type=int, default=4096)
    parser.add_argument("--iterations", type=int, default=1)
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--output")
    args = parser.parse_args()
    if min(args.games, args.trials, args.steps, args.iterations) < 1:
        parser.error("对局、试验、步数和迭代次数必须为正数")
    if args.seed < 1 or args.seed > 0x7fffffff or 200000 <= args.seed <= 200019:
        parser.error("种子超出范围，或属于保留的 200000–200019")
    if args.smoke and args.framework == "optuna":
        args.games = args.trials = 1
    if not args.output and (not args.smoke or args.framework == "optuna"):
        parser.error("请通过 --output 指定本地输出路径")
    {"optuna": optimize, "maskable": maskable, "coop": coop}[args.framework](args)
    if not args.smoke:
        from training.journal import label, log
        from uuid import uuid4
        volume = {"optuna": f"{args.trials} 次搜索，每次 {args.games} 局",
                  "maskable": f"请求 {args.steps} 步", "coop": f"{args.iterations} 次迭代"}[args.framework]
        mode = f"联机 {args.difficulty}" if args.framework == "coop" else f"规程 {args.level}"
        if args.framework == "maskable":
            mode += f" {args.route}"
        result = f"配置种子 {args.seed}，{mode}，{volume}，输出 {label(args.output)}。"
        log(f"{args.framework} 训练", result, result + "下一步做独立评测。", uuid4().hex)


if __name__ == "__main__":
    main()
