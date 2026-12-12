# 规程本地 AI

用 CPU 在本地运行《明日方舟》卫戍协议「规程·序列Ⅰ」的同人模拟。策略可以自动选开局、采购、升级、合成、配装和布阵。当前模拟器为 Stronghold-Protocol v0.4.2，默认为 `act3autochess@V3_1_1`。原版规则可指定 `--version act3autochess@V3_1` 复跑。使用旧 v0.4.0 主机时默认选旧规则。[上游 v0.4.2](https://github.com/sganggs/Stronghold-Protocol/releases/tag/v0.4.2)

## 本地运行

需要 Node.js 24。首次执行 `setup` 会下载对应版本的上游源码。已下载的完整网页包可以直接作为 `serve` 的主机。单人评测使用包含 `tools/botbench.mjs` 的源码包。

```powershell
node cli.mjs setup
node cli.mjs play --profile encore --level 1 --seed 130006 --trace
node cli.mjs play --profile dur-nar-courtyard --level 10 --seed 140032 --jobs 1 --trace
node cli.mjs play --profile stalwart-victoria --level 10 --seed 140012 --jobs 1 --trace
node cli.mjs play --profile raid-kazimierz --level 10 --seed 140012 --jobs 1 --trace
node cli.mjs serve --host "D:\Games\Stronghold-Protocol" --port 3000
```

网页服务只监听本机。打开 `http://127.0.0.1:3000` 可在同盟房间选 AI 席位。用 `pythonw.exe PlayBackground.pyw serve --host … --port 3000` 可后台启动。同样的后台入口支持 `play` 和 `train-builds`。默认输出位于 `results/`。选用 `--results` 可将结果写到其他本地目录。

当前专项打法有五套。原有复奏精灵奥 `encore` 和大变精灵奥 `morph-trio` 仍可使用。大变奥精聚与大丑已下线，历史权重保存在本地。

| 新打法 | 实现要点 | 规程 10 验收种子 |
|---|---|---|
| 坚雷四合院 `dur-nar-courtyard` | 空弦过渡，中后期搜佩佩、仇白和华法琳。站位预演尝试让仇白面对佩佩、华法琳面对仇白，坚雷指令优先给在场仇白。 | `140032` |
| 坚守维多利亚 `stalwart-victoria` | 优先洛洛策略，涤火杰西卡带坚守，补维娜、白铁等同盟干员，并搜索维式重锤和坚守盾牌。 | `140012` |
| 突袭卡西米尔 `raid-kazimierz` | 优先玛恩纳策略，野鬃和砾过渡，瑕光开突袭，逐步凑六卡西米尔。领袖局保留远牙补覆盖。 | `140012` |

坚雷可用 `--courtyard-core archetto` 试空弦的精准、远见，或用 `--courtyard-core heyak` 试霍尔海雅的精准、奥术。五套专项打法均可用镜匠补前期战力，优先合精锐，利用附加盟约叠层。第 3 回合镜匠在场时，优先选预估能击杀的高赏金；远见激活后，镜匠叠出的远见层数也可触发资金返还。阵容和血线允许时，升三本、四本可以在采购刷新前优先花钱。空弦版使用一技能并优先开灵巧。霍尔海雅版优先开精准，早期用空弦一技能和远见赚取资金，在第 11–13 回合逐步转为霍尔海雅叠层。血线紧时提前转，精准已开时通常第 12 回合转；转型需要已经买到霍尔海雅。道中教官指令随当前中心切换。两种变体后期留精准狙击镜，领袖战优先上逻各斯并给他装备。左右两格安排一精锐一普通华法琳，上下两格安排一精锐一普通医疗阿米娅，四人面向中心。编队保留不同品阶的同名牌，缺牌或地形不允许时按已有阵容过渡。可叠的盟约依本局实际激活状态决定。

```powershell
node cli.mjs play --profile dur-nar-courtyard --courtyard-core archetto --level 15 --hybrid-policy --trace
node cli.mjs play --profile dur-nar-courtyard --courtyard-core heyak --level 15 --hybrid-policy --trace
```

攻略及数据来源：[坚雷指令](https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录/策略报告) · [四合院实战讨论](https://www.sina.cn/news/detail/5372854725513543.html) · [坚守维多利亚攻略](https://www.bilibili.com/video/BV1FHWX6GEh2/) · [突袭卡西米尔攻略](https://www.bilibili.com/video/BV1HpWR6JE7g/) · [卡西米尔运营](https://takina.moe/blog/stronghold-protocol/casimir)

`--trace` 记录采购、出售、刷新、升级、配装、站位和激活的盟约。`roundLayers` 保存实战永久新增、临时层和存量。固定规则、策略、权重和种子时可比较同一开局。每批最多四局并行。(正式独立评估预留种子为 200000–200019。)

```powershell
node cli.mjs train-builds --from-builds 132000 --seed 140000 --fixed-level --level 15 --stack-lanes --games 20 --jobs 2
```

`--stack-lanes` 同时开启通关和叠层线，共十条。`--only-build` 可单选打法。课程训练用真实胜负升降难度。叠层线路按领袖战前的核心盟约永久层、正式晋升和核心卡等奖励优化。`--resume` 用同一批次的设置继续已有检查点。启动上述命令会正式训练。

## 三席和四席联机

用 `serve --coop-lineup` 启用联机预设。模拟器完成禁用后，AI 会核对盟约和牌池。缺少必要条件的席位会改用其他可用指挥官，保留其余席位的打法。

| 席位 | 打法 | 启用条件 |
| --- | --- | --- |
| 1 | 坚雷四合院 | 灵巧、精准、远见可用，有空弦和华法琳。阿米娅可缺席 |
| 2 | 坚守维多利亚 | 坚守、维多利亚可用，有涤火杰西卡 |
| 3 | 突袭卡西米尔 | 突袭、卡西米尔可用，有耀骑士临光 |
| 4 | 昆图斯阿戈尔 | 阿戈尔可用 |

坚雷用空弦一技能启动远见和精准，预演侧重精准与减少漏怪，远见达到 100 层后不再单独奖励远见增量。绝境下取消三本和四本等牌。昆图斯按[晓剑的灵巧阿戈尔摆法一图流](https://www.douyin.com/note/7715332232864705235)区分 9 张地图、道中前后期、大小 Boss 和铳骑。缺牌时会把能摆出的站位与常规方案一起预演。左右两侧由引擎镜像处理。

```powershell
node cli.mjs serve --host "D:\Games\Stronghold-Protocol" --coop-lineup --port 3054
'{"op":"reset","lineup":"vision-coop","difficulty":"NORMAL","seed":140055}' | node training/bridge.mjs
'{"op":"reset","lineup":"vision-coop","seatCount":4,"difficulty":"HARD","seed":142118}' | node training/bridge.mjs
```

后两条命令分别在本地跑三席险境和四席绝境。省略 `seatCount` 时默认三席。返回的 JSON 含胜负、逐回合站位及叠层。`report.players` 记录实际指挥官、打法、最终永久层数和触发回退的条件 `blocked`。四席预设独立于单人训练路线。

## 接入本地训练框架

需要 Python 3.12。建议新建环境并安装依赖。

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r training/requirements.txt
.venv\Scripts\python.exe -m training.run optuna --smoke --seed 130007 --output results/optuna-smoke.sqlite3
.venv\Scripts\python.exe -m training.run maskable --smoke
.venv\Scripts\python.exe -m training.run coop --smoke
```

- **Optuna** 用同一批本地种子评测不同打法，可比较通用策略的升级存款阈值。结果写 SQLite。提供 `--models results/builds-132000` 时比较目录中已有的活跃打法模型。 [Optuna](https://github.com/optuna/optuna)
- **SB3 Contrib MaskablePPO** 控制单席整备的买牌、卖牌、升本、刷新、冻结和奖励领取。动作掩码由引擎局面生成。 [SB3 Contrib](https://github.com/Stable-Baselines-Team/stable-baselines3-contrib)
- **PettingZoo 和 RLlib** 接入同一模拟器里的三席合作。默认三席分别使用坚雷四合院、坚守维多利亚和突袭卡西米尔，也可用 `--models` 绑定这三套打法各自的检查点。默认从合作标准模拟开始。三席共享对局结算奖励。 [PettingZoo](https://github.com/Farama-Foundation/PettingZoo) · [Ray RLlib](https://github.com/ray-project/ray/tree/master/rllib)

训练接口先让模型做整备决策，再交还现有策略完成配装和布阵。开局选择、机变和战斗仍由本地模拟器与规则策略执行。训练程序使用单个本地引擎进程。去掉 `--smoke` 并指定输出路径会开始调参或训练，分别用 `--trials`、`--steps` 和 `--iterations` 控制规模。用 `--help` 可查看其余参数。

规程战术实现参考了社区阵容与盟约资料。早期的对照和攻略细节见本仓库的历史 README。[白樱阵容合集](https://www.bilibili.com/video/BV1BTWH6nEXK/) · [规程盟约资料](https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录)

## 提交

执行 `npm test` 和本次涉及的训练框架检查。使用 `feat:`、`fix:`、`refactor:`、`docs:` 或 `test:` 前缀提交。仓库只发布本项目的源码、测试和说明。完整模拟器、上游游戏素材、回放、权重、训练数据库和交接材料均存本地。尤其避免将自选输出位置产生的文件加入提交。

本项目代码按 GPL-3.0-or-later 提供。上游模拟器的代码许可与素材权利说明见其仓库。游戏相关素材版权归原权利人所有。 [上游许可及素材说明](https://github.com/sganggs/Stronghold-Protocol/blob/v0.4.2/NOTICE.md)
