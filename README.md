# 方域 MCarcher v0.11.0

**开发版 · [多门院落与街区规划验收](docs/街区规划验收.md)**　在原院界内增减住宅、单独抬升一栋楼，给不同方向的院门指定道路。可分别设置铺门门廊，按树冠、净宽和街景设施调整绿化，也可联合填充多条道路。运行 `npm run planning:neighborhood -- block-demo` 生成七份工程，其中一份专门演示封门后的定位与拦截。

**开发版 · [建筑包、年代风格与街区自动填充](docs/建筑包与街区填充.md)**　在「规划街区」选择五种年代风格，导入参数型住宅包，或沿已有道路分配商住楼、住宅院、公园和公共空间。可整片撤销，重开后按院调整。运行 `npm run planning:era -- era-demo` 可生成一份建筑包和七份可编辑工程。

**开发版 · [中央隔离带、公园与滨水绿化](docs/城市绿化与人行道.md#公共绿化分区)**　在「规划街区 → 城市绿化与人行道 → 绿化分区」选择分级路、接园人行道或既有水岸。可以先试算，再按选区重种。运行 `npm run planning:landscape -- landscape-demo` 可在新目录生成三份可编辑工程。

**开发版 · [城市绿化与人行道](docs/城市绿化与人行道.md)**　普通道路可选十种铺装。打开「规划街区 → 城市绿化与人行道」，为道路两侧和相连院落布置树木、座椅、花箱与灯，复核连续净宽和住宅出入口。运行 `npm run planning:street -- street-demo` 可在新目录生成四份可编辑工程。

**开发版 · [台基与住宅小区](docs/住宅小区.md)**　单栋可调门廊和直梯。选择「规划街区 → 普通住宅小区」可规划 1–32 栋共院住宅，点楼查看通往指定人行道的路线。运行 `npm run planning:estate -- qingyin` 可在新目录生成四份可编辑工程。

**建筑与街区**　普通建筑支持任意角度旋转。新建[单栋沿街商住楼](docs/千禧年建筑.md#沿街商住楼)可联动调整 2–17 层，支持四个正交朝向。旧工程首次加入新配方时须另存。混合路网巡检会按道路归属和交汇高度判断步行通路。规划支持[并列禁建与临街立面变化](docs/智能街区规划.md#控制新增建筑与沿街外观)。

**河流与水系**　从左侧独立入口绘制自然河、城市内河、石砌运河、混凝土排洪渠和农田水渠。逐段画河床与阶梯岸，分岸设置坡度、材料、步道、栏杆、路灯和树木。自然河可调曲折、侵蚀与沙洲。用预设库保存或分享设计。

[操作说明](docs/桌面编辑器.md#河流与水系) · [五种基础河道](docs/examples/v0.10-rivers.mcs) · [清川示例工程](docs/examples/v0.10-river-design.mcs) · [清川预设扩展包](docs/examples/v0.10-river-presets.zip)

v0.11.0 包含 [5 个内置扩展包](packs/)和 21 个桌面 MCP 工具。按[构建说明](docs/开发与构建.md#构建和回归)运行新版。原 v0.9.0 便携包保留旧面板和 22 个桌面工具，以下历史验收数据对应各版原包。

**v0.9.0** · [地貌与城市联合规划](docs/联合规划.md) · [南汀机厂工程](docs/examples/v0.9-city.mcs) · [松沙港工程](docs/examples/v0.9-scale.mcs) · [世界与模组](docs/verification/v0.9-game.md) · [验收报告](docs/verification/v0.9.md)

**v0.8** · [多级道路入门](docs/多级道路.md) · [七级图册](docs/examples/v0.8-atlas.mcs) · [岚江桥隧](docs/examples/v0.8-crossing.mcs) · [青湾路网](docs/examples/v0.8-network.mcs) · [验收报告](docs/verification/v0.8.md)

**v0.7** · [自然环境入门](docs/自然环境.md) · [双来源对照](docs/examples/v0.7-comparison.mcs) · [云脊河湾工程](docs/examples/v0.7-mixed.mcs) · [验收报告](docs/verification/v0.7.md)

[沿河工业区入门](docs/智能街区规划.md) · [规划前](docs/examples/v0.6-site.mcs) · [自动布局](docs/examples/v0.6-river.mcs) · [疏化住宅](docs/examples/v0.6-sparse.mcs) · [发布与验收记录](docs/开发进度.md)

方域 MCarcher 是面向 **Minecraft Java 版 1.20.1** 的地图设计项目，提供独立 MCP 服务和桌面编辑器。独立服务通过本地 stdio 接入 Codex 等 AI 客户端，支持读取大型存档、规划道路、生成建筑和编辑选区。桌面编辑器提供俯视、三维和漫游视图，支持模型预览、局部调整和设计提案复核。

[MCP 接口](docs/MCP.md) · [桌面编辑器](docs/桌面编辑器.md) · [街区图册](docs/大陆街区图册.md) · [建筑图册](docs/千禧年建筑.md) · [区块管理与恢复](docs/区块管理.md) · [Forge 施工](forge/README.md) · [开发与构建](docs/开发与构建.md) · [v0.3 至 v0.9 开发计划](docs/开发计划.md)

[![松沙港，地层、弯河、桥梁和 128 栋建筑的自动结果](docs/images/v0.9-city-scale-3d.png)](docs/联合规划.md)

打开 **规划街区**，用中文或表单指定新河、山丘、岸带、分级道路和建筑目标。七个阶段共用同一份候选。可检查水深和坡度，定位锁定区与跨界依赖，或只降低东侧住宅密度。重开已确认的街区时，点 **重新勘测** 可继续编辑。

打开示例工程后，点 **生成存档** 即可在本机创建游戏世界。要复现发布时的出生点与区块范围，见[从示例工程重建世界](docs/开发与构建.md#从示例工程重建世界)。

[南汀机厂](docs/examples/v0.9-city.mcs)只用原版方块。[松沙港](docs/examples/v0.9-scale.mcs)需要 Forge 47.4.0 与随附的纹层岩模组。两张图均由种子 1997 自动生成，保留了原场地的道路接点。打开配套工程可直接查看分层设计。

[![青湾滨河机厂与工人新村，自动分级路网](docs/images/v0.8-network-3d.png)](docs/多级道路.md)

打开 **多级道路**，可以拖动控制点设计曲线和环岛，按里程设置断面、桥隧与灯距，也可从两个外部接点自动连接厂门和住宅。巡检按高度和层号区分上跨与平交，分别核对车行、货运与步行路线。青湾示例的建筑、山水与厂区设施在建路前已布置，19 条道路由程序生成。

[![云脊河湾，地形、河湖、沙岸与林地的三维预览](docs/images/v0.7-mixed-3d.png)](docs/自然环境.md)

打开 **自然环境**，可从存档选区复制三维原貌，或用灰度高度图和地层配方生成地貌。设置河道控制点、铺设缓岸、种植林地、调整三维群系。确认前可查看剖面、差异和冲突坐标。示例使用固定参数及种子 1997 生成，无需联网。

[![东港一厂，自动规划后补充厂区设施、职工球场和河岸林带](docs/images/v0.6-eastbank.png)](docs/智能街区规划.md)

在 **规划街区** 中输入“沿河建设九十年代工业区，西侧布置仓库，东侧建设住宅，沿街设置商铺，保留旧厂房和河岸绿带”。可以用本地中文规则、已配置的模型或手动参数。核对理解结果后再试算。锁住满意的地块，单独改变东侧密度，检查主入口到人行道的路径。确认只写入工程草稿，整片可一次撤销。

上图是[二次编辑的展示工程](docs/examples/v0.6-eastbank.mcs)。对照[原始自动规划结果](docs/images/v0.6-river.png)，可看到另外添加的烟囱、码头吊机、绿化和配色。还有[128 栋压力样例](docs/examples/v0.6-scale.mcs)、[风格管理](docs/桌面编辑器.md#风格管理)与[桌面编辑器全貌](docs/images/editor.png)。

## 项目功能

| 模块 | 功能 |
| --- | --- |
| 存档与工程 | 按世界坐标定位地块，按需加载区块。在已有存档上叠加设计，保存为可续编的 `.mcs` 工程 |
| [自然环境](docs/自然环境.md) | 存档原貌提取、8 位或 16 位 PNG、分层材料配方、地形笔刷、河湖海岸、植被和群系。保留旧版高度图工具 |
| [河流与水系](docs/桌面编辑器.md#河流与水系) | 依次画点，分段选断面，独立设计左右岸，检查水深、支撑、外泄及保护范围 |
| [多级道路](docs/多级道路.md) | 编辑路线节点、标高、车道、人行道、标线和路灯，检查纵坡、路基、挖填量与净空 |
| [规划街区](docs/桌面编辑器.md#规划街区) | 结合规划要求、地形和道路接点生成主支路，切分地块并分配用途与风格。可分层预览、锁定局部、重算和整片撤销 |
| 建筑 | 按楼层配置用途、立面、分区和室内陈设，生成门窗、楼梯与屋顶，检查楼层通行情况 |
| [风格管理](docs/桌面编辑器.md#风格管理) | 提取建筑与道路配色，管理工程预设。在地图上对照单体或整片选区的变化，确认后一次撤销 |
| [地图选区](docs/MCP.md#地图选区) | 预览并执行复制、移动、填充、替换和清空，支持撤销、重做与区域保护 |
| 投影与模组 | 导入 `.schem`、`.nbt`、`.litematic` 投影，扫描 JAR、ZIP 和资源目录，读取方块名称、模型与贴图 |
| [扩展包](docs/扩展包.md) | 一个文件夹或 ZIP 管理材料、AI 设计知识与可放置模板。可单独启停，文档按需分享 |
| [区块管理](docs/区块管理.md) | 查询区块索引、预览删除范围、估算磁盘占用，支持生成存档副本或备份后原地删除 |

## MCP 接口

| 项目 | 独立服务 | 桌面协作 |
| --- | --- | --- |
| 入口 | [`mcp/stdio.cjs`](mcp/stdio.cjs) | [`mcp/editor.cjs`](mcp/editor.cjs) |
| 工具 | [42 个](mcp/tools.cjs) | [21 个](mcp/editor-tools.cjs) |
| 工程状态 | 每个进程独立维护一份工程 | 连接桌面编辑器当前打开的工程 |
| 方案提交 | `apply_design` 校验并写入草稿，`apply_district` 确认整片街区 | `submit_design` 和 `submit_district` 提交待审提案，由作者在桌面复核确认 |
| 地图预览 | 根据方块数据生成俯视图或指定高度的切片 | 开启画面共享后读取当前视图 |
| 工程保存 | `save_project` | 编辑器保存 |

两种模式共用 `.mcs` 工程格式。独立进程与桌面编辑器的内存草稿相互隔离，跨模式续编以最近保存的工程文件为准。

### 独立服务配置

运行环境为 Node.js 22.13 及以上版本和 npm。`npm ci` 在安装依赖后自动构建服务。仅部署独立服务时支持 `npm ci --omit=dev`。

```sh
git clone https://github.com/popura404/MCarcher.git
cd MCarcher
npm ci
mkdir workspace
node mcp/stdio.cjs --print-config codex --workspace workspace
```

`--print-config codex` 输出适用于 `.codex/config.toml` 的 TOML 配置，`--print-config json` 输出通用 JSON 配置。两种格式均使用本机绝对路径，仅输出配置内容，不修改客户端配置文件。

**stdio 启动命令**

```sh
node /path/to/MCarcher/mcp/stdio.cjs --workspace /path/to/maps
```

| 启动选项 | 作用 |
| --- | --- |
| `--workspace DIR` | 限定文件访问范围。目录须已存在，工具中的文件路径相对于该目录解析 |
| `--project district.mcs` | 加载已有工程，与 `--world` 互斥 |
| `--world saves/Town` | 关联含 `level.dat` 的存档目录，支持通过 `--dimension minecraft:overworld` 指定维度 |
| `--cache-mib 64` | 设置已解码区块的缓存预算，默认 64 MiB，范围 4–512 MiB |
| `--skills street-layout,building-design` | 指定启用的技能列表，替换默认列表。`--skills none` 关闭全部技能 |

未指定工程或存档时，服务创建地面高度为 Y=64 的空白平地工程。源码更新后的构建命令为 `npm run build`，新版本在 MCP 进程重启后生效。

### 桌面编辑器

桌面编辑器使用项目根目录的构建工具和 `desktop/` 目录的运行依赖。

```sh
npm --prefix desktop ci
npm run desktop
```

后续启动命令为 `npm run desktop`。桌面协作配置位于 **MCP 连接 → 开启当前工程**，当前地图画面共享默认关闭。[桌面协作协议](docs/桌面编辑器.md#与-agent-协作)列出连接配置与提案复核流程。

在 Windows 上用 `npm run desktop:portable` 可生成含编辑器、MCP、示例与截图的独立运行目录。保留整个目录，双击 `MCarcher.exe`，按 Ctrl+Shift+O 打开“示例”下的 `v0.9-city.mcs`，按[联合规划说明](docs/联合规划.md)重勘与调整。如需同时打包两个模组，请先[完成离线构建](docs/开发与构建.md#联合规划复现)。再次构建前请将旧运行目录和自行编辑的文件妥善另存，构建命令不会覆盖同名目录。

## 独立服务的设计流程

| 阶段 | 工具与结果 |
| --- | --- |
| 地形 | `inspect_terrain` 取样，`preview_terrain` 试算，`apply_terrain` 确认，`cancel_terrain` 丢弃候选。桌面 `submit_terrain` 只提请作者复核 |
| 工程定位 | `studio_status` 返回工程版本和存档状态，`open_project` 加载或切换工程 |
| 地图查询 | `read_map` 查询区域对象，`read_surface` 采样地表，`read_blocks` 读取指定坐标的方块，`capture_view` 生成 PNG |
| 资源与设计 | `import_asset` 导入资源，`search_blocks` 查询材料，`design_schema` 返回道路、建筑、结构、投影和编辑操作的参数定义 |
| 方案校验 | `validate_design` 试算并返回 `planId`，`apply_design` 复用试算结果或直接校验并应用整批操作 |
| 分级路网 | `inspect_network` 查询断面、图与逐格路线，`preview_network` 试算变更，`apply_network` 或 `cancel_network` 处理草稿 |
| 检查与调整 | `inspect_road` 检查道路纵断面，`inspect_building` 检查楼内布局，`inspect_district` 检查主入口至人行道的实际通路，`manage_design` 管理撤销、重做、解除联动和保护区 |
| 持久化与导出 | `save_project` 保存工程，`export_design` 生成存档、投影或增量施工包 |

每批设计最多包含 32 项操作。[智能街区规划](docs/MCP.md#自然语言与局部重算)可在临时草稿中分批复核最多 128 栋新建筑及配套路网，确认时一次提交。试算、修改、导入、保存和导出均校验当前 `revision`。版本冲突时，基于旧版本的修改不会生效。未保存的草稿随进程退出而丢失。

试算时先看 `districtAudit` 的入口检查。需要核对街区通路时，传入同一 `planId` 调用 [`inspect_district`](docs/MCP.md#街区通行巡检)，可在提交前定位堵门的墙体。省略 `planId` 可对照当前草稿。桌面端可在复核面板调整勾选并重新巡检。

[完整工具契约](docs/MCP.md) · [Agent 指令](skills/map-studio/SKILL.md) · [方块引擎](engine/README.md) · [存档读写](world/README.md)

## 扩展包与设计模板

在左侧 **扩展包** 中拖入 ZIP 或包含 `pack.json` 的文件夹。选中设计文档并勾选 **启用 MCP 分享** 后，AI 可按需读取知识并提交设计。人在地图上核对材料和变更范围，可逐项接受或退回，接受后可在草稿里微调。[说明与格式](docs/扩展包.md) · [市政设施示例](docs/examples/civic/)

[5 个内置扩展包](packs/)包含 17 份设计文档，其中 15 份共提供 47 个模板。可按类别和模组筛选，选中包后可独立启停，设置在本机保存。安装时不会自动分享新文档。`list_skills` 返回获准读取的文档，`read_skill` 可按章节或模板编号读取。

在 **地形与场地** 中搜索[通用街景](docs/扩展包.md#通用街景)，可以新建林荫主街、给已有道路补单侧步道，或在楼前布置林荫前庭。默认模板仍是带杂货铺的河岸支路。

[异形建筑](packs/architecture/irregular-building.md)、[外墙凹凸](packs/architecture/facade-depth.md)、[中国大陆千禧年建筑](packs/china-city/china-millennium.md)和[大陆街区](packs/china-city/china-districts.md)默认不向独立服务分享。独立服务通过 `--skills` 配置，桌面端分别控制 MCP 分享和内置助手引用。[技能与材料](docs/MCP.md#技能与材料)列出启用选项与模板参数。

### 斜向建筑

打开[斜街示例](docs/examples/v0.10-angled.mcs)，选中住宅或商铺，在 **建筑布局 → 朝向 °** 输入角度。正门朝南是 0°，顺时针为正，支持小数和负数。沿街排布时勾选 **沿道路方向旋转建筑**，前后墙沿街，两侧墙与街面垂直。[旋转、落格与兼容性](docs/桌面编辑器.md#斜向建筑)

### 异形建筑 · 从平面到屋顶

打开[五馆巡览工程](docs/examples/v0.9-irregular.mcs)，通过书签走进椭圆穹顶、楔形展厅、波浪顶市集、退台阅览馆和扭转塔。要单独使用其中一栋，在 **扩展包 → 建筑与室内 → 异形建筑** 选择模板，按南侧入口步道定位。展开 **设计知识** 可查看斜墙补角、曲面取整、梯洞和悬挑的做法。

![五套原版异形建筑的方块模型与尺寸](docs/images/irregular-building.png)

### 大陆街区 · 九十年代到千禧年

[八区图册与调研出处](docs/大陆街区图册.md) · [八区全景工程](docs/examples/v0.3-city.mcs) · [生成游戏存档](docs/大陆街区图册.md#进入地图)

**[榕荫路漫游](docs/大陆街区图册.md#榕荫路漫游)**　打开[第一人称工程](docs/examples/v0.9-shaded.mcs)，或在扩展包中打开「大陆街区 → 榕荫路漫游」，沿树荫走过 32 家底商。在自己的路上可用「沿街排布建筑 → 林荫商住楼」。

在桌面端打开 **扩展包 → 大陆街区 → 八区全景**。两条东西向大道连接 105 栋楼和 4 间锯齿顶车间。用左侧 8 个书签跳转到各区地标，或按年代打开半幅城区。图册中的模板菜单可以单独放置一片。运行 `npm run districts -- ./district-samples` 可在新目录中生成全部 12 份可编辑工程。

[![北排从棉纺厂经过会展城、电子街到工业园，南排为新村、中学、大学和花园小区](docs/images/districts/all-city.jpg)](docs/大陆街区图册.md)

### 千禧年建筑

[千禧年建筑图册](docs/千禧年建筑.md)收录 18 套模板，涵盖 L 形、H 形、回字形和 U 形建筑，以及校园、住宅小区、商住组团、沿街商住楼、厂房、体育馆、城市广场和双塔。模板仅依赖原版方块，指南附有方块小镇和末日装饰的可选材料。

默认家属楼的阳台、外机、落水管与檐线随主体改层、移动和旋转。联动工程至少使用 `mc-map-studio-2`，旧客户端无法打开，请首次引入联动时另存副本。原有静态建筑保持独立，无联动、无新图层的工程可继续使用 v1。自然图层或群系历史使用 v3，分级道路使用 v4，首次升级时另存新文件。

| 校园组团 | 体育馆与广场 |
| --- | --- |
| [![教学楼、礼堂和球场](docs/images/millennium/campus.jpg)](docs/千禧年建筑.md#校园与居住街区) | [![拱顶体育馆和馆前广场](docs/images/millennium/civic.jpg)](docs/千禧年建筑.md#大型场馆和城市广场) |

## 存档输出与数据范围

- **新世界**　平地工程自动按区块分批并合成为一个 Java 版 1.20.1 新世界。编辑过的八区全景也可以直接点 **生成存档**，或运行 `npm run districts:world -- ./city.mcs ./city.zip` 导出 ZIP。
- **已有世界**　常规设计操作只更新工程草稿。增量施工包由目标游戏实例中的 [Forge 模组](forge/README.md)校验、应用和回退。`export_design` 的 `verify` 模式可核对施工记录。施工前需完整备份存档。
- **投影**　单个对象或指定区域可导出为 `.schem`。投影导入保留方块状态，不恢复容器内容、机器数据或实体。
- **模组资源**　静态扫描提供候选方块，实际注册信息以目标 Forge 环境导出的方块目录为准。缺失模组时保留原始方块 ID 和状态。MCP 不执行导入的 JAR 或技能脚本。仓库不分发第三方模组、模型和游戏存档。

**区块删除属于存档级操作，工程撤销无法恢复。** 删除前需退出游戏、停止相关服务并完整备份。`inspect_chunks` 预览范围并返回确认参数，`delete_chunks` 默认在新副本中执行。独立服务仅在启用 `--chunk-edits in_place` 后允许原地删除。原地操作需要 JDK 17 或以上版本，并自动备份受影响的区域文件。备份范围和恢复流程见[区块管理与恢复](docs/区块管理.md)。
