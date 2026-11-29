# 规程本地 AI

用本地 CPU 自动打《明日方舟》卫戍协议「规程·序列Ⅰ」。使用 Stronghold-Protocol v0.4.0 的模拟引擎。AI 会选开局策略、采购、升级、合成、配装、布阵并开始战斗。运行对局和调参均在本地，无需账号、模型 API 或 GPU。

## 开始打一局

解压离线包，使用 Node.js 24。在 Windows 双击 `Play.cmd` 会让 `steady` 自动打规程 5，种子为 2。也可以在包目录执行以下命令。

```powershell
node cli.mjs play --level 20 --seed 10310 --trace
node cli.mjs play --level 5 --games 8 --seed 2000 --jobs 4
```

`results/` 保存逐局 JSON，`roundLayers` 记录各回合各盟约的永久新增、战斗临时获得和存量。永久新增按引擎实际入账记录，临时层取本回合实际战斗结果。`--trace` 单局另存逐回合采购、出售、刷新、升级、配装、站位及激活的盟约。固定版本、难度、策略与种子可以复跑同一局。对局结算依模拟器执行，结果属于同人模拟。

## 继续调参

```powershell
node cli.mjs tune --level 20 --games 8 --seed 15000 --jobs 4
node cli.mjs tune --level 20 --games 12 --seed 17000 --jobs 4 --candidates steady,guide
```

候选和原版 AI 使用相同种子。按胜场、进入领袖战的局数、通过回合数排序，再用独立种子复测候选第一名与原版。`selected-profile.json` 保存选择和两组评测数据，下次开局自动加载。用 `--profile draft`、`balanced`、`economy`、`steady` 或 `guide` 可以复测指定策略。

- `guide` 轻度偏好乌萨斯、谢拉格、伊比利亚，沿用引擎的采购与布阵。它是本次规程 20 评测选出的默认策略。
- `steady` 前七轮优先凑开局核心盟约和保留升级资金，然后恢复引擎采购，并启用自适应站位。
- `draft` 只修改开局抽选权重，使用自适应站位。`balanced` 和 `economy` 探索全局采购权重和升店节奏。

这是用对局数据筛选规则参数的本地策略。第一批规程 20 的八个调参种子中，`economy` 和原版各胜 1 局。独立八个种子上双方都未通关，`economy` 到达领袖战 5 局，原版 6 局。第二轮在六个调参种子和六个独立种子上评测，`guide` 与原版在两组均各胜 1 局并到达领袖战 5 局。规程 5 的四局演示使用 `steady`，四局均通关。样本不足以推断稳定胜率。

## 大丑与备选打法的模型

```powershell
node cli.mjs train-dachou --level 1 --seed 58000 --games 12
node cli.mjs train-dachou --seed 58000 --games 12 --resume
node cli.mjs play --profile dachou-model --model results/dachou-58000/model.json --level 1 --seed 59000 --trace
```

训练使用 29 个开局特征、16 个隐藏单元和 5 个输出，共 565 个可训练参数。输入包含展示的战场、领袖、难度和九种相关盟约的禁用状态。每一步用同一局面比较三个灵巧狙击镜大丑的运营节奏、复奏精灵奥和大变奥精聚。模型用真实模拟回报更新权重，开局选阵后的操作由对应策略执行。

- 灵巧狙击镜大丑用森蚺开局，优先灵巧、砾、承曦格雷伊和简易通讯机。承曦格雷伊普通形态获得时给一件精准狙击镜，精锐形态给两件。镜子优先交给暴躁铁皮。
- 复奏精灵奥用额外晋升奖励抓精准、灵巧、奥术组件，使用正常升店节奏。第 2、5、7、10 回合分别把调度目标提到 2、3、4、5 级。
- 大变按奥精聚莱塔尼亚实现，优先给霍尔海雅配莱塔尼亚小鼓与变形同构体。

前三局主练大丑，随后模型按开局信息选阵。复奏保留给精准、灵巧、奥术可用的局，大变奥精聚要求莱塔尼亚、奥术、精准、聚合可用。每步五次模拟中，只有选中路线的胜负计入三连胜升一级、两连败降一级的进度，最低规程 1，最高规程 20。进入隐藏关加 0.35，其他情况的隐藏奖励为零。训练报告按局保存禁用盟约、各路线输赢和难度变化。`--resume` 从本地检查点读回级别、连胜连败和权重。打法参考 [白樱一图流合集](https://www.bilibili.com/video/BV1BTWH6nEXK/) 与 [森蚺砾机实战解析](https://www.bilibili.com/video/BV1X3WK6aE7u/)。

## 四种打法同时训练

```powershell
node cli.mjs train-builds --from-seed 58000 --seed 64000 --stall 15
node cli.mjs train-builds --from-builds 64000 --seed 67000 --stall 15
node cli.mjs train-builds --from-builds 69000 --seed 71000 --stall 15
node cli.mjs train-builds --from-builds 71000 --seed 73000 --stall 15
node cli.mjs train-builds --from-builds 73000 --seed 75000 --stall 15
node cli.mjs train-builds --from-builds 75000 --seed 78000 --stall 15
node cli.mjs train-builds --seed 78000 --stall 15 --resume
node cli.mjs train-builds --from-builds 78000 --seed 80000 --stall 15 --stack-lanes
node cli.mjs train-builds --from-builds 80000 --seed 82000 --level 1 --stall 15 --stack-lanes
node cli.mjs train-builds --seed 82000 --stall 15 --stack-lanes --resume
node cli.mjs play --profile morph-trio-lane --model results/builds-82000/morph-trio-lane/model.json --level 10 --seed 83000
node cli.mjs play --profile shapeshifter-stack --model results/builds-80000/shapeshifter-stack/model.json --level 11 --seed 81000
node cli.mjs play --profile shapeshifter-lane --model results/builds-80000/shapeshifter-lane/model.json --level 11 --seed 81000 --hybrid-policy
node cli.mjs play --profile dachou-late --level 10 --seed 77104 --trace
node cli.mjs train-builds --seed 84000 --level 5 --only-build dachou --stack-lanes --stall 15
node cli.mjs train-builds --from-builds 82000 --from-dachou-builds 84000 --seed 86000 --stack-lanes --stall-mode adjacent-levels --stall 20
node cli.mjs train-builds --fixed-level --level 15 --from-builds 86000 --seed 92000 --stack-lanes --games 20
node cli.mjs play --profile encore --level 7 --seed 84012 --opening-bounty --round-three-slot 1
```

大丑、复奏精灵奥、大变奥精聚和大变精灵奥都有自己的 531 参数模型、三种运营节奏和独立难度进度。训练会保留自然抽出的禁用盟约，检查点会按局记录地图、领袖、胜负、难度、隐藏奖励和逐回合盟约叠层。复奏的三个节奏都从第 2 回合起把二本纳入目标。每条线前三场新对局轮流试三种节奏，之后由网络选择，并间隔探索。上述打法的上阵干员上限为八人，召唤物按原规则处理。

`--stack-lanes` 同时开通关和叠层线，共八条。每个模型在本打法的三种运营节奏中选择，逐回合买牌、换人和摆阵由本地策略执行。新增叠层线可以沿用通关模型的初始权重，单独记录最高难度、对局和叠层奖励。`--only-build morph-trio` 可以只跑大变精灵奥。

两种训练线均按进领袖战前的核心盟约永久层结算，每层原始分 +0.008。单个盟约到 100／200／300／400／500 层分别额外 +0.28／+0.60／+1.05／+1.55／+2.20，可累计。再上一个百层档时，新增档位奖励比上一档多 0.75。核心盟约总层也按同档奖励的一半累计。叠层线的通关局最多加 1.10 分，失败局最多加 0.16 分，两者均随原始分平滑增长。通关线给一半叠层奖励。升降难度仍由实际胜负决定。

每次正式凑卡晋升精锐原始分 +0.035，实际领取复奏额外晋升奖励 +0.05，从晋升奖励拿到本打法的核心卡再 +0.08。常规晋升用三张同名未精锐，星极用两张。奖励档比当时商店高一阶，最高六阶。商店奖励记录实际抽到的阶数，遇到目标档池子不足时可能递补低阶。

叠层线按预演实际获得的核心层数选阵。同层时先比领袖伤害，再比普通波站位的漏怪与击杀。混合打法在离领袖战超过三轮且生命高于 15 时优先叠层，其余回合回到通关预演。大变前期优先用地灵、折光、复奏激活三莱，后续保留复奏在整备区吃首次主动刷新。狙击镜按实际命中和领袖掉血统计，距离用攻击者和目标中心计算，三格即可触发。

复奏优先凑三精准、两灵巧和三奥术。三精准覆盖远程干员，医疗干员的攻击力也会提升。阵型候选兼顾灵巧范围、狙击镜距离、叠层特质和领袖行进路线。大丑开出三不屈时会预演让砾进入攻击范围的站位，并尽量保护其余队友。每回合记录结算前站位和大丑实战中的技能、友方击倒、再部署与实际收到的技力。

普通波按地图、来怪路径、数量和飞行单位生成预演站位。黑键优先覆盖队友共同击杀的区段，霍尔海雅带一技能。空弦、佩佩、凛御银灰、阿米娅和 Mon3tr 按相对位置和潜在叠层收益争取上场。远见和奇迹可以从整备区凑人数，助力只按上阵干员计数。领袖回合多试能让更多输出覆盖领袖、让狙击和术士避开地面路线与已知点名区的站位。站位评分也看有多少干员处于已激活的灵巧或聚合范围内。战报里的技能和叠层事件取自正式战斗。

华法琳在开战时把开技能叠层特性给正前一格。候选站位优先让她面向能频繁开技能、又覆盖本波来怪路线的核心干员。

大丑在开局检查灵巧、不屈和卡西米尔，并用已抽出的领袖波确认固定领袖与飞行怪。三个盟约都可用且领袖固定、领袖波无飞行或近地悬浮敌人时，才走大丑。单人规程 1–4 固定关闭灵巧和卡西米尔，筛选训练的下限由规程数据计算，目前为 5。被筛掉的种子只检查开局。它们不影响权重、升降级、对局数或停训计数。含旧未筛选大丑对局的权重不能作为该专项的续训来源。

大丑道中在激活对应盟约后优先把第二名砾和第二名云迹编入阵容。砾使用一技能并卸除模组。两者同时上阵时，每名砾必须沿至少一台大丑的朝向站在其攻击范围内，普通、领袖与隐藏回合都执行。先尝试腾挪合法前排格，仍放不下时撤下多余的砾。其他阵容也会按核心盟约收益考虑同名叠层干员，同名干员只计一次盟约人数。第三回合的悬赏偏向有把握击杀的高回报地面敌人。v0.4.0 的规程 7 没有第三回合机变，可以用 `--opening-bounty` 从原卡池添加一个第三回合悬赏做专项测试。规程 20 在第 3 回合有原生机变。`--round-three-slot` 可以同种子重跑指定的第三回合悬赏，编号从 0 开始。

两套精灵奥都优先尝试佩佩和凛御银灰，再根据场上叠层来源摆入阿米娅和 Mon3tr。大变精灵奥试佩佩配狙击镜转精准、霍尔海雅配涡轮手套转灵巧，霍尔海雅放在佩佩身后一格。阿米娅面向叠层核心，Mon3tr 覆盖相邻多名叠层角色。凛御银灰须面向同时具有谢拉格和灵巧的受益者才提高其上限。在有余位的精锐霍尔海雅身上可以用谢拉格不融冰补双标签。两套精灵奥都配置五阶自编维什戴尔二技能，有同构体和奥术法阵时尝试转奥术作为输出位。

空弦和渡桥可以相向叠远见。寒檀也能担当远见搭档，她在休整开始与结束时分别触发；空弦可以面对寒檀继续叠远见，或转向需要叠精准等盟约的队友。复奏只主动争取精准、灵巧、奥术。大丑在二本优先找简易通讯机、承曦格雷伊、云迹和砾。布阵优先让大丑吃到灵巧，实战记录攻击时的增益。

大变优先开莱塔尼亚，让黑键和纯烬艾雅法拉覆盖敌人实际容易被击倒的区域。黑键自带精准和莱塔尼亚，转职装备优先补能新增莱塔尼亚的其他干员。承曦格雷伊给精准狙击镜，车尔尼给莱塔尼亚小鼓，缪尔赛思给变形同构体。领袖回合的站位会比较输出覆盖，战报记录实际打到领袖的干员和伤害。设置环境变量 `REGULATION_GUIDE=off` 可关闭攻略中的可切换运营节奏。

固定地图、难度、种子和运营节奏时，可以将环境变量 `REGULATION_SUPPORT` 设为 `0` 做整局对照。结果同时比较胜负、进入的回合和核心盟约存量。

`--stall-mode adjacent-levels --stall 20` 在连续 20 局实际打过的难度落在同一档或两个相邻档时停训。若打到第三档，保留仍落在相邻两档的连续尾段。默认的 `best-clear` 模式连续 15 局未首通更高难度时停训。规程 20 首次通关记为登顶。各训练线可以单独结束，整体等待所有路线走到各自终点。`--from-seed` 可以继承已保存的同打法、符合本线升降顺序的对局。`--from-builds` 继承上批各线的历史、权重、难度和连胜连败，停滞计数从零开始。`--from-dachou-builds` 可以为大丑两条线指定独立的合格对局断点。省略 `--games` 会一直跑到停训条件，显式指定时会限制本次新运行的局数。

`--fixed-level` 使用 `--level` 指定的难度做专项续训。可继承已通关规程 20 的检查点。每条线默认跑 20 局，可用 `--games` 调整。下一批可保留同一训练种子、固定难度和模式，添加 `--resume` 接着训练。

`train-builds --jobs 4` 每批最多同时训练四条线。每条线同时运行一局，前一批结束后启动下一批。默认 `--jobs 2`。

## 复跑规程 20 通关

在本地规程 20 离线包的 `RegulationAI` 目录运行以下命令。复奏使用包内挑选的通关模型，大丑使用晚转节奏与正常开局筛选。

```powershell
node cli.mjs play --profile encore-lane --model encore-regulation20-model.json --level 20 --seed 88705 --trace
node cli.mjs play --profile dachou-late --level 20 --seed 88537 --trace
node cli.mjs play --profile dachou-late --level 20 --seed 88620 --trace
```

## 在完整网页模拟器使用

离线包附带单人评测引擎。已有完整的 Stronghold-Protocol v0.4.0 源码或解压后的整合包时，可以使用其网页。具备前端资源与运行依赖的安装可直接执行第二行。

```powershell
node cli.mjs setup --host "D:\Games\Stronghold-Protocol"
node cli.mjs serve --host "D:\Games\Stronghold-Protocol" --port 3000
```

服务仅监听本机。进入 `http://127.0.0.1:3000` 后，在同盟房间里添加 AI 席位。准备完整网页所需的美术与音频时，请使用模拟器本身的整合包或资源安装流程。[网页版 v0.4.0](https://github.com/sganggs/Stronghold-Protocol/releases/tag/v0.4.0)

## 版本与打法来源

同人引擎固定到 `b6d8b2ef46ed2da69585ea437c627c5fc2b4145e`，规程规则标识为 `act3autochess@V3_1`。Stronghold-RL 支持该规则的模拟训练，但公开发行权重按旧版盟约数据编码。StrongholdAssistant 的识别和推荐针对实机客户端，本项目直接使用模拟器的局面数据。[Stronghold-RL 发行说明](https://github.com/Stardust-minus/Stronghold-RL/blob/master/RELEASE.md) · [StrongholdAssistant](https://github.com/LBEILC/StrongholdAssistant#readme)

开局的阵营权重参考可核对的「规程」阵容攻略与盟约数据。乌萨斯优先考虑核心成形和连杀收益，谢拉格参考冻结叠层，伊比利亚参考持续法术伤害。森空岛的公开搜索未定位到能核对正文的相关攻略。[谢拉格与乌萨斯攻略](https://github.com/mario02222227/sp-guide#readme) · [阵容攻略](https://squad-pool.com/arknights-pacts?v=l) · [规程盟约数据](https://prts.wiki/w/卫戍协议·规程/PRTS盟约记录)

本项目和随附的上游引擎代码按 GPL-3.0-or-later 提供。引擎目录的 `NOTICE.md` 保留原项目的资料与素材权利说明。
