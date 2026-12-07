# 规程本地 AI

用 CPU 在本地运行《明日方舟》卫戍协议「规程·序列Ⅰ」的同人模拟。策略可以自动选开局、采购、升级、合成、配装和布阵。当前模拟器为 Stronghold-Protocol v0.4.2，默认为 `act3autochess@V3_1_1`。原版规则可指定 `--version act3autochess@V3_1` 复跑。使用旧 v0.4.0 主机时默认选旧规则。[上游 v0.4.2](https://github.com/sganggs/Stronghold-Protocol/releases/tag/v0.4.2)

## 本地运行

需要 Node.js 24。首次执行 `setup` 会下载对应版本的上游源码。已下载的完整网页包可以直接作为 `serve` 的主机。单人评测使用包含 `tools/botbench.mjs` 的源码包。

```powershell
node cli.mjs setup
node cli.mjs play --profile encore --level 1 --seed 130006 --trace
node cli.mjs play --profile shapeshifter-lane --model results/builds-132000/shapeshifter-lane/model.json --level 15 --seed 130006 --jobs 1
node cli.mjs serve --host "D:\Games\Stronghold-Protocol" --port 3000
```

网页服务只监听本机。打开 `http://127.0.0.1:3000` 可在同盟房间选 AI 席位。用 `pythonw.exe PlayBackground.pyw serve --host … --port 3000` 可后台启动。同样的后台入口支持 `play` 和 `train-builds`。默认输出位于 `results/`。选用 `--results` 可将结果写到其他本地目录。

当前专项打法是复奏精灵奥 `encore`、大变奥精聚 `shapeshifter` 和大变精灵奥 `morph-trio`。每套有三种运营节奏和独立的通关、叠层模型。大丑已从命令行和新版训练入口下线，历史结果仍可在本地保留。既有权重可以通过相应的 `--model` 或 `--models` 使用。切换规则后应重新评估胜率。

`--trace` 记录采购、出售、刷新、升级、配装、站位和激活的盟约。`roundLayers` 保存实战永久新增、临时层和存量。固定规则、策略、权重和种子时可比较同一开局。每批最多四局并行。(正式独立评估预留种子为 200000–200019。)

```powershell
node cli.mjs train-builds --from-builds 132000 --seed 140000 --fixed-level --level 15 --stack-lanes --games 20 --jobs 2
```

`--stack-lanes` 同时开启通关和叠层线，共六条。`--only-build` 可单选打法。课程训练用真实胜负升降难度。叠层线路按领袖战前的核心盟约永久层、正式晋升和核心卡等奖励优化。`--resume` 用同一批次的设置继续已有检查点。启动上述命令会正式训练。

## 接入本地训练框架

需要 Python 3.12。建议新建环境并安装依赖。

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r training/requirements.txt
.venv\Scripts\python.exe -m training.run optuna --smoke --seed 130007 --output results/optuna-smoke.sqlite3
.venv\Scripts\python.exe -m training.run maskable --smoke
.venv\Scripts\python.exe -m training.run coop --smoke
```

- **Optuna** 用同一批本地种子评测不同打法，可比较通用策略的升级存款阈值。结果写 SQLite。提供 `--models results/builds-132000` 时直接比较三个现有模型。 [Optuna](https://github.com/optuna/optuna)
- **SB3 Contrib MaskablePPO** 控制单席整备的买牌、卖牌、升本、刷新、冻结和奖励领取。动作掩码由引擎局面生成。 [SB3 Contrib](https://github.com/Stable-Baselines-Team/stable-baselines3-contrib)
- **PettingZoo 和 RLlib** 接入同一模拟器里的三席合作。每个席位使用各自的现有打法，也可用 `--models` 绑定三个检查点。默认从合作标准模拟开始。三席共享对局结算奖励。 [PettingZoo](https://github.com/Farama-Foundation/PettingZoo) · [Ray RLlib](https://github.com/ray-project/ray/tree/master/rllib)

训练接口先让模型做整备决策，再交还现有策略完成配装和布阵。开局选择、机变和战斗仍由本地模拟器与规则策略执行。训练程序使用单个本地引擎进程。去掉 `--smoke` 并指定输出路径会开始调参或训练，分别用 `--trials`、`--steps` 和 `--iterations` 控制规模。用 `--help` 可查看其余参数。

规程战术实现参考了社区阵容与盟约资料。早期的对照和攻略细节见本仓库的历史 README。[白樱阵容合集](https://www.bilibili.com/video/BV1BTWH6nEXK/) · [规程盟约资料](https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录)

## 提交

执行 `npm test` 和本次涉及的训练框架检查。使用 `feat:`、`fix:`、`refactor:`、`docs:` 或 `test:` 前缀提交。仓库只发布本项目的源码、测试和说明。完整模拟器、上游游戏素材、回放、权重、训练数据库和交接材料均存本地。尤其避免将自选输出位置产生的文件加入提交。

本项目代码按 GPL-3.0-or-later 提供。上游模拟器的代码许可与素材权利说明见其仓库。游戏相关素材版权归原权利人所有。 [上游许可及素材说明](https://github.com/sganggs/Stronghold-Protocol/blob/v0.4.2/NOTICE.md)
