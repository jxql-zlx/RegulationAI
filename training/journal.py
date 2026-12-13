"""Shared local training and handoff entries. No Markdown is loaded here."""
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def label(path):
    path = Path(path).resolve()
    return (path.relative_to(ROOT) if path.is_relative_to(ROOT) else path).as_posix()


def log(title, details, next_step, key=None):
    entry = dict(title=title, details=details, next=next_step, key=key)
    subprocess.run(["node", "--no-warnings", "src/training-journal.mjs"], cwd=ROOT, check=True,
                   input=json.dumps(entry).encode(), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def checkpoint(folder, count, size, config, history, games=None):
    folder = label(folder)
    latest = history[-1]
    if config["method"] == "bc":
        best = min(history, key=lambda row: row["valid"]["loss"])
        result = (f'共 {latest["epoch"]} 轮，训练 / 验证 {len(config["train"])} / {len(config["valid"])} 局，'
                  f'最佳第 {best["epoch"]} 轮，验证损失 {best["valid"]["loss"]:.4f}，'
                  f'动作准确率 {best["valid"]["accuracy"]:.2%}')
        title = f"{size} 行为克隆"
        source = f"训练首种子 {min(config['train'])}，验证首种子 {min(config['valid'])}"
        artifact = "best.pt"
    else:
        steps = latest["iteration"] * config["rollout"]
        result = (f'{config["route"]}，奖励 {config["reward"]}，共 {steps} 步，'
                  f'训练局 {sum(g["victory"] for g in games)}/{len(games)} 胜，'
                  f'拒绝动作 {sum(len(g["failures"]) for g in games)} 次')
        title = f"{size} MaskablePPO"
        source = f"规程 {config['levels']}，PPO 起始偏移 {config.get('offset', 0)}"
        if config["reward"] == "shaped":
            source += f"，奖励 v{config.get('reward_version', 1)}"
        artifact = "latest.pt"
    log(title, f"{count} 参数，{result}。{source}，学习率 {config['lr']}，随机数种子 {config['seed']}。{folder}/{artifact}",
        f"{result}。评测用 {folder}/{artifact}，续训用同目录 latest.pt 和 --resume。")


def evaluation(folder, config, report):
    scores = "，".join(f'{name} {row["total"]["wins"]}/{row["total"]["games"]} 胜'
                       for name, row in report.items())
    layers = []
    for name, row in report.items():
        means = row["total"].get("mean_layers", {})
        if means:
            layers.append(f'{name} {means.get("preciShip", 0):.1f}/{means.get("arcaneShip", 0):.1f}/'
                          f'{means.get("visiShip", 0):.1f}')
    summary = "终局均层（精准/奥术/远见）" + "，".join(layers) + "。" if layers else ""
    start = config["offset"]
    title = f'评测 {config["route"]} {config["split"]}+{start} 规程 ' + "/".join(map(str, config["levels"]))
    errors = sum(row["total"]["errors"] for row in report.values())
    details = f"{scores}，错误共 {errors} 次。{label(folder)}/summary.json"
    next_step = f"{scores}。详见 {label(folder)}/summary.json，保留现有默认策略。"
    # Derived statistics do not turn a cached evaluation into a new run.
    key = json.dumps([title, details, next_step], ensure_ascii=False, separators=(",", ":"))
    log(title, details + "。" + summary, next_step, key=key)
