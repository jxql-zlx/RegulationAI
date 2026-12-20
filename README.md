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
| 坚守维多利亚 `stalwart-victoria` | 优先选杰西卡「集结指示」，备选哈洛德。寻呼模块找维多利亚干员。优先找涤火杰西卡、白铁和塞雷娅。 | `140012` |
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


## RegulationAI 专项整备模型

这是单人规程的可选训练入口。原有开局策略、联机、396 维观测和默认对战方式仍可使用。旧版复奏开局 MLP 有 531 个参数（29 → 16 → 3），负责选开局分支。新策略在每轮整备时决定至多 8 次经济操作，包括冻结、刷新、升本、买牌、选奖励、卖牌和交还规则。站位、装备、技能、选怪以及交还后的整备仍由规则完成。

### 网络与输入

| 模型 | 参数量 | 网络 | 仅推理文件实测 |
| --- | ---: | --- | ---: |
| RegulationAI-Tiny | 372,658 | 16 维 ID 嵌入、候选 MLP、均值和最大值池化、352/352/208 维主干、共享动作评分头和价值头 | 1,510,616 字节 |
| RegulationAI-Small | 1,023,314 | 继承 Tiny 的共享层，新增 3 层宽度 160 的四头 Transformer，残差输出零初始化 | 4,115,232 字节 |

每步使用 32 个全局特征和最多 96 条各 24 维的候选记录。输入来自当前可见的回合、地图、商店、费用、棋子、合成、羁绊层数与持有状态。词表和规则版本随检查点校验。按动作掩码归一化概率，推理时仅取合法候选。检查点损坏、观测异常、非有限输出或模拟器拒绝动作时记录原因并交还规则。初版尚未完整编码棋盘路径和技能时机。

### 本地复跑

使用 Node.js 24、Python 3.12 和本地模拟器 0.4.2。下面命令在仓库根目录运行。已有可用环境和模拟器可跳过安装。本次行为克隆使用 PyTorch 2.9.1 和 CUDA，未检测到 CUDA 时可用 CPU。PPO 和评测使用 CPU。全队同时最多 4 个单线程对局，分开运行下列命令。

```powershell
node cli.mjs setup
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install torch==2.9.1
python -m pip install -r training/requirements.txt
```

以下示例用复奏 `encore`。旧权重仅保存在本机。没有旧权重时，采样可省略 `--models results/builds-170000`，评测可指定 `--baselines rules`。独立复现实验请使用空的本地输出目录。所有示例均以 `results/specialist-v1` 为默认实验根目录。

```powershell
$r = "results/specialist-v1"
python -m training.experts --models results/builds-170000 --train 40 --valid 8 --jobs 3
python -m training.evaluate_policy --jobs 3
python -m training.clone --epochs 22
python -m training.clone --epochs 24 --resume
python -m training.reinforce --iterations 2
python -m training.reinforce --iterations 4 --resume
python -m training.reinforce --reward terminal --output "$r/tiny-terminal" --iterations 4
python -m training.evaluate_policy --baselines --checkpoint "$r/tiny-bc/best.pt" "$r/tiny-ppo/latest.pt" "$r/tiny-terminal/latest.pt" --output "$r/compare-dev" --jobs 3
```

采样器在专家操作前记录状态和候选，只保留被模拟器接受的动作。每局独立压缩保存，样本通过同局下一条索引关联，按整局拆分训练与验证。行为克隆联合优化掩码交叉熵和价值误差，按验证损失选择 `best.pt`。MaskablePPO 训练支持仅终局奖励，默认另加通关进度、损血和反复冻结的分项反馈，拒绝动作单独处理。训练进度见各目录 `metrics.json`。续训保持数据、初始化文件和超参数一致，加 `--resume` 并提高累计轮数。PPO 恢复时重放未结束对局的动作前缀并校验状态。

扩充专家集后，可从 Tiny 共享权重分别训练两种规模。推理副本不包含优化器，导出时拒绝覆盖同名文件。

```powershell
python -m training.experts --data "$r/extra" --models results/builds-170000 --train 80 --valid 16 --offset 100 --jobs 2
python -m training.clone --data "$r/experts" "$r/extra" --initial "$r/tiny-ppo/latest.pt" --size tiny --epochs 10 --lr 0.0002 --output "$r/tiny-v2"
python -m training.clone --data "$r/experts" "$r/extra" --initial "$r/tiny-ppo/latest.pt" --size small --epochs 10 --lr 0.0002 --output "$r/small-bc"
python -m training.reinforce --initial "$r/small-bc/best.pt" --output "$r/small-ppo" --iterations 4
python -m training.policy "$r/tiny-v2/best.pt" "$r/frozen/tiny-v2.pt"
python -m training.policy "$r/small-ppo/latest.pt" "$r/frozen/small-ppo.pt"
python -m training.evaluate_policy --checkpoint "$r/frozen/tiny-v2.pt" "$r/frozen/small-ppo.pt" --levels 15 --offset 100 --games 20 --jobs 3 --output "$r/compare-hard-dev"
```

训练、验证、PPO、开发、独立测试种子段分别从 231000、241000、251000、261000、271000 开始，每段最多 10,000 局。评测默认使用开发段。固定候选后才用 `--split test`，选择未用过的 `--offset` 和新输出目录。保留 200000–200019，不用于这些实验。汇总含各难度胜率所需的胜局数与局数、回合、剩余生命、资源支出比例、终局层数、动作耗时和异常数。单局结果含具体异常。缓存命中时复用原始结果，吞吐量仅计新模拟的局数。

### 首轮实验

两批共 120 局训练、24 局验证，分别有 9,712 和 1,924 条专家动作。第一版 Tiny 的验证动作准确率为 61.60%，增加数据并从 Tiny PPO 权重初始化后为 65.28%，Small 为 66.22%。这些指标反映模仿专家的程度，实战效果另按通关统计。

| 复奏单人策略 | 混合开发组胜局 | 规程 15 独立组胜局 | 独立组平均存活回合 | 独立组单次推理 |
| --- | ---: | ---: | ---: | ---: |
| 规则 | 15/20 | 5/20 | 11.90 | — |
| 旧开局 MLP | 16/20 | 7/20 | 11.95 | — |
| Tiny 初版行为克隆 | 15/20 | — | — | — |
| Tiny 初版 PPO，仅终局奖励 | 16/20 | — | — | — |
| Tiny 初版 PPO，分项奖励 | 17/20 | — | — | — |
| Tiny 扩充数据后行为克隆 | 17/20 | 3/20 | 10.95 | 0.76 毫秒 |
| Small 行为克隆 | 17/20 | — | — | — |
| Small PPO | 17/20 | 8/20 | 12.35 | 1.52 毫秒 |

混合开发组使用 261000–261019，规程 1、5、10、15 各 5 局。独立组使用 271100–271119，四个策略对相同的 20 个种子各打一局，未记录动作异常。更早的另一组 271000–271019 仅测试规则、旧开局 MLP 和初版 Tiny 分项奖励 PPO，分别为 6、4、3 胜。两组独立种子均已使用。规程 15 尚未达到每 20 局至少 16 胜的目标，保留现有默认策略。其他阵容、多人专项策略、300 万和 500 万参数模型与 Qwen 蒸馏均未在此实验中验证。

### 依赖、参考和许可

- 游戏模拟器来自 [Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol)。本仓库只发布接入代码、测试与说明。上游源码、素材和模型权重各自遵循其许可。
- 专项训练使用 [PyTorch](https://github.com/pytorch/pytorch)、[Gymnasium](https://github.com/Farama-Foundation/Gymnasium)、[Stable-Baselines3](https://github.com/DLR-RM/stable-baselines3)、[SB3 Contrib](https://github.com/Stable-Baselines-Team/stable-baselines3-contrib)。已有联机与搜索入口使用 [PettingZoo](https://github.com/Farama-Foundation/PettingZoo)、[Ray RLlib](https://github.com/ray-project/ray) 和 [Optuna](https://github.com/optuna/optuna)。
- 环境交互设计参考 [Alibaba ROLL](https://github.com/alibaba/ROLL) 的 [FrozenLake](https://github.com/alibaba/ROLL/blob/main/examples/qwen2.5-0.5B-agentic/agent_val_frozen_lake.yaml) 和 [Sokoban](https://github.com/alibaba/ROLL/blob/main/examples/qwen2.5-vl-3B-agentic/agentic_val_sokoban.yaml) 示例。[Qwen3](https://github.com/QwenLM/Qwen3)、[Qwen3-1.7B](https://huggingface.co/Qwen/Qwen3-1.7B) 和 [Transformers](https://github.com/huggingface/transformers) 是后续本地教师模型候选。本轮运行不依赖它们。
- 本项目按 [GPLv3](LICENSE) 发布。复用第三方代码或权重时须另行遵守相应项目的许可证。

## 四人绝境的三保一分工

使用 `--encore-coop` 时，坚雷负责道中叠层和首领输出，维多利亚、阿戈尔与复奏负责守线和联防。四席默认使用本地策略。坚雷只自选六阶维什戴尔，带二技能「饱和复仇」和 `uniequip_002_wisdel` 模组。普通和精锐都用二技能，精锐的额外一次余震来自模组。维多利亚只自选五阶莫菲丝，带三技能。阿戈尔和复奏不带自选。缺少目标或触发禁用时留空，不随机补人。

维多利亚席在第 4、7、10、13 回合收到杰西卡发的寻呼模块，只给第一盟约为维多利亚的干员。场上有 6 维多利亚和 3 坚守后，即使已有精锐凯瑟琳，也优先再买她拿锤子。道中让白铁带可升级的普通被动装备，下一次整备开始时由白铁升为精锐，卸下后优先分给没带装备的其他场上干员。整备结束前让塞雷娅贴身朝向涤火杰西卡，优先原地转向，其次尝试相邻的合法空格。

涤火杰西卡在整备结束时按场上携装人数给已激活的维多利亚和坚守分别加层。同一名干员带两件装备只算一人。普通涤火杰西卡每人加 2 层，精锐每人加 4 层。塞雷娅复制成功后，这两项分别变为每人 4 层和 8 层。这里仅计算这两名干员的贡献。

道中按联防结算计分。至少一个漏怪席位免伤才记一次有效支援。维多利亚和阿戈尔各自参与一次有效支援得 2 分，复奏得 1 分。如果坚雷漏怪且免伤，该次分数翻倍。每个支援席位每回合最多计一次，首领战不计。三保一模式下，坚雷有存活的支援队友时降低一般漏怪的惩罚，保留可能致命的失血惩罚。

联机报告的 `cover` 列出每席支援次数、有效支援次数、保护坚雷次数和分数。使用 `CoopEnv(encore_coop=True)` 时，前三席按每分 0.01 计入终局奖励，复奏由独立的机器人控制。默认三席入口不变。

### 队友状态、联防和站位

四席整备开始时，全员先结算整备特质，再统一记录上阵、朝向、装备、备战区、盟约、生命、等级和上一回合漏怪情况。同一回合的购买顺序不会改变这份快照。`CoopEnv` 通过当前席位的 `infos[agent]["team"]` 提供三名队友的信息，原模型的输入尺寸和合法动作掩码保持不变。

从第 3 回合起，坚雷根据上一回合的守线结果和本回合的场上人数判断队友能否支援。两名以上队友符合条件时，普通搜牌循环的刷新上限从 8 次提到 9 次。没有可靠支援或坚雷只剩 3 点生命及以下时，普通搜牌最多刷新 2 次，刷新后预留 3 金，缺重装时优先补防。首次观察、信息不足或只有一名可靠队友时沿用常规计划。这些阈值是本地策略设置，实际联防由模拟器结算。

三保一席位生成候选站位时结合可部署格、地面路径汇合点、医疗覆盖、泥沼、隐匿、活性源石、加速地板和鼓风机朝向评分。前 8 回合高台干员优先站高台，重装优先卡住地面岔路。保留阿戈尔地图摆法和四合院精锐配对约束。

联机预设的报告增加 `report.teamRounds`。受控联机接口在终局返回 `teamRounds`。使用本地服务时，也可将环境变量 `REGULATION_COOP_TRACE` 指向已有目录中的 JSONL 文件，每回合追加一行。默认不写文件。

- `seats` 与 `outlook` 保存整备起点和支援判断。`stock`、`finalStock` 记录核心牌的期初与整备结束库存。
- `actions` 按跨席顺序号 `seq` 记录成功的购买、出售、刷新，包含操作前后资金、卡牌余量、共享牌库变化和刷新后的商店。不会将本回合其他席位的交易记录作为模型输入。
- `defense` 分开列出有资格、计划出手和实际出手的队友。各席的 `leaks`、`remaining`、`loss` 分别是原始漏怪数、联防后剩余数、按扣血上限结算的损失。可按 `round` 筛第 11 到 13 回合，区分无人可救、未执行联防、救下和联防后仍有漏怪的情况。首领回合不计普通联防。

## 本地 Rust 指挥官扩展

扩展基于下方列出的 AlphaArk 固定版本，在 `regulation-engine` 中构建，保留原版 `engine`。原版有复奏、小贾斯汀、阿米娅、华法琳。扩展复用预留的四个指挥官位置，增加坚雷、杰西卡、昆图斯和备选哈洛德。保持原始四个编码和默认随机指挥官池。

| 指挥官 | 新增的规则 |
| --- | --- |
| 坚雷 | 每回合一次，指定干员当回合的战斗叠层上限增加当前回合数。优先空弦，第 12 回合起优先霍尔海雅，首领战优先输出干员。 |
| 杰西卡 | 第 4、7、10、13 回合发寻呼模块。维多利亚席按第一盟约用模块，优先找核心、凑齐后买凯瑟琳，分配装备并让塞雷娅朝向涤火杰西卡。 |
| 昆图斯 | 第 4 回合解锁，每回合可把一名干员变成更高一阶的随机干员，最高六阶。原装备返还。自动选择时避开阿戈尔、灵巧、精锐、自选和带装备的备战干员。 |
| 哈洛德 | 从第 4 回合开始，每两回合从可用卡池发一名不超过当前调度中心等级的维多利亚干员。 |

已有本地模拟器、固定版本源码和 Rust 工具链时，可在仓库根目录运行以下离线检查。Cargo 依赖需已缓存。

```powershell
python src/alpha-rust/install.py
$engine = 'runtime/alpha-ark-v0.3.1-48cda56a/regulation-engine'
$env:SP_REPO = (Resolve-Path 'runtime/Stronghold-Protocol-0.4.2').Path
$env:ECON_VERSION = 'act3autochess@V3_1_1'
$env:SH_TABLES = (Resolve-Path "$engine/tables_v3_1_1.json").Path
$env:REGULATION_GUARDS = '1'
$env:SH_DIY = (Resolve-Path "$engine/guards-diy.json").Path
$env:SH_SIMDATA = (Resolve-Path "$engine/guards-sim.json").Path
$env:ECON_DIY_POOL = 'regulation-guards.json'
$env:ECON_POTENTIAL = '6'
$env:ECON_MODE = 'mode_multi_hard'
$env:SH_BOSSRULES = (Resolve-Path "$engine/bossrules_mode_multi_hard.json").Path
cargo test --offline --locked --manifest-path "$engine/Cargo.toml" --lib -- coop_tests guard_tests wisdel::tests --test-threads=1
cargo build --offline --locked --manifest-path "$engine/Cargo.toml" --bin sh_env
$env:REGULATION_TEST_RUST = (Resolve-Path "$engine/target/debug/sh_env.exe").Path
$env:SH_BOSSRULES = $null
& $env:REGULATION_TEST_RUST --list-strategies
& $env:REGULATION_TEST_RUST --check-coop
node --test --test-concurrency=1 test/coop-modes.test.mjs
```

Rust 联机使用 `REGULATION_GUARDS=1` 时，选人阶段按坚雷、杰西卡、昆图斯、复奏请求指挥官，禁用检查后再分配。显式指定其他顺序时关闭该开关，使用 `ECON_COOP_BANDS`。运行对局仍需要兼容的本地决策网络。上述检查不会启动对局或训练。

本地扩展源码单独存放在 `src/alpha-rust/`。安装器核对上游提交号后，先复制引擎到 `regulation-engine`，再接入本地指挥官、联机模式、技能和测试。上游原始 `engine` 保持不变。升级时如遇接口变化，安装器会报告不匹配的位置。四席默认配置还支持涤火杰西卡一技能、华法琳二技能、水灯心一技能和浊心斯卡蒂二技能。

### Rust 四人绝境与终极模拟

本地扩展的 `sh_env` 支持两档四人联机。启动前用 `ECON_MODE` 选档，切换难度时重新启动进程。入口按档位选择敌人倍率、加成排除规则、首领血量和隐藏核心规则。保留手动指定的 `SH_BOSSRULES` 时，该表必须与难度相符。

| 难度 | ECON_MODE | 自动载入的首领表 |
| --- | --- | --- |
| 绝境模拟 | `mode_multi_hard` | `bossrules_mode_multi_hard.json` |
| 终极模拟 | `mode_multi_abyss` | `bossrules_mode_multi_abyss.json` |

两档沿用 JavaScript 本地机器人的默认六潜。安装脚本会重新生成普通干员、自选和召唤物的战斗数据，并核对两档能否共用这份数据。以前使用一潜的安装需重跑上方安装和编译步骤，清除旧的 `ECON_POTENTIAL=1` 或改为 `6`。原版引擎、玩家个人持有设置和模型权重保持不变。

启用三保一预设后，坚雷自选维什戴尔二技能，维多利亚自选莫菲丝三技能。维什戴尔开技能后前半段最多攻击三个目标，后半段随机攻击四次，可重复选中。完整的本地三保一策略和逐回合联防复盘仍使用 JavaScript 入口。

`--check-coop` 只读取当前配置并输出四席静态选人、潜能、逐回合倍率和首领规则。跨引擎测试对照两档的 15 回合数据，以及存活 1 至 4 人时各首领的血量。检查不加载模型，也不衡量实战胜率。

## 复奏策略的训练来源

复奏席位可选用 [Archettto 训练并发布的 AlphaArk v0.3.1](https://github.com/Archettto/alpha-ark/releases/tag/v0.3.1)。经济决策使用 `econ-v0.3.1`，站位使用 `placement-v0.2.0` 的贪心模式。作者用单人规程 20 的复奏对局训练经济模型，站位模型先模仿布局，再根据模拟战斗结果学习。训练方法见[经济模型](https://github.com/Archettto/alpha-ark/tree/48cda56acf9d1679130f1b853212dd436e85515c/training/econ/full/attn)和[站位训练说明](https://github.com/Archettto/alpha-ark/blob/48cda56acf9d1679130f1b853212dd436e85515c/training/train/gen/README.md)。

本项目使用 [AlphaArk 源码 48cda56a](https://github.com/Archettto/alpha-ark/commit/48cda56acf9d1679130f1b853212dd436e85515c)，通过作者的[网页模拟器玩家接口](https://github.com/Archettto/alpha-ark/blob/48cda56acf9d1679130f1b853212dd436e85515c/training/demo/upeval_ai.mjs)在本地运行已发布的权重。复奏 AI 负责选牌、商店操作、上阵和站位。禁用检查、指挥官选择、自选池、共享牌库和联防结算沿用本地模拟器。该版本上游 Rust 引擎支持四人终极模拟。本地扩展增加了四人绝境，两个难度都可以用 JavaScript 模拟器核对。

完成 `node cli.mjs setup` 后，用已安装 PyTorch 和 NumPy 的 Python 执行一次 `python src/install-alpha.py`。已有 v0.3.0 安装也可用同一命令升级。安装器校验源码和三个发布文件，将新版单独装入 `runtime/alpha-ark-v0.3.1-48cda56a/`，保留原目录。更新后再运行上方的 Rust 安装和编译步骤，把本地扩展应用到新版本。重启模拟器服务后生效。使用其他模拟器目录时，安装和启动都传入相同的 `--host` 路径。

- `node cli.mjs serve --profile encore` 默认运行本地复奏。只有在启动前显式设置 `REGULATION_ALPHA_ENCORE=1` 时，复奏席位才会尝试加载已安装的 AlphaArk 模型。该开关也适用于下方的四席预设。模型只适用于规程 V3_1_1。
- `node cli.mjs serve --encore-coop` 按坚雷四合院、坚守维多利亚、昆图斯阿戈尔、复奏的顺序分配四个 AI 席位。整备接口也可指定 `lineup` 为 `encore-coop`。原有 `--coop-lineup` 保持不变。
- 未安装模型、启动校验失败或设置环境变量 `REGULATION_ALPHA_ENCORE=0` 时，复奏沿用本项目的原策略。站位服务不可用时保留本轮基础站位。

[AlphaArk 的许可说明](https://github.com/Archettto/alpha-ark/blob/48cda56acf9d1679130f1b853212dd436e85515c/NOTICE.md)将代码列为 GPL-3.0-or-later，模型权重和评估报告列为 CC BY-NC 4.0。游戏素材和数据的权利归原权利人。本仓库只提供接入程序和说明，不分发上游权重或游戏数据。
