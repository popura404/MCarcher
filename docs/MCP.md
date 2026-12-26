# MCarcher MCP 工具契约

[项目首页](../README.md) · [区块管理与恢复](区块管理.md) · [Agent 指令](../skills/map-studio/SKILL.md) · [构建与测试](开发与构建.md) · [Forge 施工](../forge/README.md)

MCarcher 独立服务提供 [23 个 MCP 工具](../mcp/tools.cjs)，支持在进程内读取和更新工程。[桌面协作接口](桌面编辑器.md#与-agent-协作)连接编辑器当前打开的工程，采用提案复核流程，技能访问范围由编辑器的分享设置决定。

## 连接与状态

独立服务入口为 `node mcp/stdio.cjs`，通信采用换行分隔的 JSON-RPC。标准输出仅传输协议消息。客户端配置直接指定 Node.js 可执行文件和脚本路径，可避免 npm 启动信息混入协议流。工具参数以 `tools/list` 返回的定义为准。

| 启动项 | 作用 |
| --- | --- |
| `--workspace DIR` | 限定文件访问范围。目录须已存在，不能为磁盘根目录。省略时优先采用 `MCARCHER_WORKSPACE`，未设置时采用进程工作目录 |
| `--project FILE.mcs` | 首次调用工具时加载已有工程 |
| `--world DIR` | 关联含 `level.dat` 的存档目录，与 `--project` 互斥。`--dimension ID` 指定维度 |
| `--skills NAME,NAME` | 指定启用的技能列表，替换默认列表。也可通过 `MCARCHER_SKILLS` 配置，`none` 表示全部关闭 |
| `--cache-mib N` | 已解码区块的缓存预算，默认 64 MiB，范围 4–512 MiB。索引、工程和计算占用的内存另计 |
| `--chunk-edits copy` 或 `--chunk-edits in_place` | 默认 `copy` 仅允许在新副本中删除区块。`in_place` 额外允许备份后原地删除，执行时需要 JDK 17 或更高版本 |
| `--print-config codex` 或 `--print-config json` | 仅支持作为首个参数。根据其余启动选项生成使用绝对路径的客户端配置，输出后退出 |

**会话与版本**　每个进程独立维护一份工程。未指定工程或存档时，默认创建地面高度为 Y=64 的空白平地工程。未保存的草稿随进程退出而丢失。同一工程应避免多个客户端并发写入。

工具按请求到达顺序执行，成功结果均包含 `revision`。设计试算、修改、导入、保存和导出均校验当前版本，旧版本请求会被拒绝。生成存档副本不改变工程版本。超时或版本冲突后，重试前需通过 `studio_status` 核对当前版本，并检查相关对象和磁盘上的实际结果。

**坐标与范围**　X 向东，Y 向上，Z 向南。坐标为整数，范围包含两端。`area` 的格式为 `{minX,minY,minZ,maxX,maxY,maxZ}`。省略时不沿用上次读取的区域。

## 工程与世界

| 工具 | 调用约定 |
| --- | --- |
| `studio_status` | 返回版本、未保存状态、工程路径、对象数、投影数、世界出生点、维度、区域数、区块范围、缓存统计和区块写入权限 `chunkEdits` |
| `open_project` | `mode=new` 新建平地工程，可指定 `name` 和 `ground`。`open` 按 `path` 续编 `.mcs`，`world` 按 `path` 关联世界。`refresh` 重读关联世界，保留草稿并重置撤销和重做历史 |
| `save_project` | 首次保存需指定 `path`。后续省略路径时更新当前文件，指定新路径时另存。服务拒绝覆盖其他文件或已被外部修改的工程 |
| `manage_design` | `action` 支持 `undo`、`redo`、`remove`、`protect` 和 `unprotect`。删除对象需指定 `ids` 数组，保护区域需指定 `area`，可附加 `name`。解除保护需指定区域 `id` |

切换工程前需保存草稿。仅在明确放弃未保存的修改时才可指定 `discard=true`。

工具中的文件路径相对于工作区解析，禁止使用绝对路径、隐藏目录、`..`、符号链接或目录联接。对含有绝对路径的旧版关联工程，`open_project` 的 `worldPath` 可指定工作区内的对应存档。服务校验世界名称、维度和数据版本。

## 区块管理

| 工具 | 调用约定 |
| --- | --- |
| `inspect_chunks` | 通过 `rect` 或 `chunks` 查询当前维度的区块索引。指定 `mode=copy` 或 `mode=in_place` 时返回删除预览，包含 `affected`、`spawn`、阻断原因 `blocked` 和磁盘空间估算 |
| `delete_chunks` | 选区和模式须与预览一致，`revision` 和 `confirm` 均取自同一次预览。`parent` 可指定已有的父目录，默认为工作区根目录。结果包含实际删除数和相对于该目录的副本名或备份名 |

单次选区最多包含 65,536 个区块，跨越最多 256 个区域坐标。删除覆盖全部高度，包含实体和兴趣点，跳过与工程保护区相交的区块。删除须有明确授权，操作前需退出游戏、停服并完整备份。原地删除无法通过 `manage_design` 撤销，成功后需基于新版本重新试算。详见[区块管理与恢复](区块管理.md)。

## 地图选区

`edit_selection` 读取当前维度的底图与可见草稿。`area` 以方块坐标指定包含边界的三维长方体。整列区块、实体和兴趣点文件由[区块管理](#区块管理)工具处理。

| `action` | 额外参数 | 效果 |
| --- | --- | --- |
| `inspect` | 无 | 只读，返回最常见的 16 种状态及数量、未收录 ID、方块实体数和受保护格数 |
| `copy`、`move` | `target` 必填，`includeAir` 可选 | `target` 是目标选区最小角的绝对坐标。源区快照用于处理重叠，默认跳过空气。`includeAir=true` 时源区空气也会覆盖目标方块 |
| `fill`、`clear` | 填充时需指定 `state` | 填入指定状态或清为空气 |
| `replace` | `match`、`state` | `match` 仅含方块 ID 时匹配全部变体，附带属性时按完整状态匹配 |

**移动预览示例**　源区的 X 范围为 −2 至 1，向东移动一格后为 −1 至 2。

```json
{
  "action": "move",
  "area": {"minX": -2, "maxX": 1, "minY": 65, "maxY": 69, "minZ": 8, "maxZ": 10},
  "target": {"x": -1, "y": 65, "z": 8}
}
```

修改默认按 `dryRun=true` 预览。`changed`、`overwritten` 和 `cleared` 分别列出改动、覆盖和清空的格数，`missingIds` 与 `warnings` 列出未收录的方块 ID 和警告。确认后，提交请求在原参数上增加 `"dryRun":false` 和预览返回的 `revision`。一次提交向草稿追加一个可撤销的手动投影，工程通过 `save_project` 保存。

- **范围**　单次选区和实际改动各不超过 50 万格，源区与目标区各最多覆盖 512 个区块。移动时两端合并包围盒的上限为 4,194,304 格。复制不读取中间地带。远距离移动超出合并包围盒上限时，可先复制至目标区，核对结果后再清空源区。
- **目录**　`unregistered` 统计源区内当前方块目录未收录的格数。`missingIds` 最多列出 16 个相关 ID，可能包含目标位置的方块。缺少模型资源时仍保留原状态。施工涉及未注册的旧值或新值时，需核对目标整合包和 Forge 方块目录。
- **限制**　区块读取不完整时操作停止。含方块实体的源区不支持复制或移动。修改不得覆盖保护区或方块实体。选区操作仅处理方块状态，不复制生物、物品或模组机器的附加数据。
- **导出**　已有存档施工前，`export_design` 需对整个移动对象进行预检，范围须同时包含源区和目标区。

## 按需读图

| 工具 | 查询范围与返回内容 |
| --- | --- |
| `read_map` | 以 `x`、`z` 为中心，默认半径 128 格。`offset` 和 `limit` 控制对象 ID、包围盒、保护区和投影库摘要的分页。对象仅来自工程设计，存档中的方块不会自动转换为参数化对象 |
| `read_surface` | 从 `x`、`z` 开始采样，`width` 和 `depth` 各为 1–32，`step` 为 1–128，最多覆盖 128 个区块。行沿 +Z、列沿 +X 排列。`blocks` 存储 `palette` 索引。默认包含灰度地形，`layer=world` 仅读取原地表 |
| `read_blocks` | `points` 最多包含 512 个 `[x,y,z]` 坐标，最多跨 64 个区块。`layer` 支持 `world`、`design` 或 `combined`。`null` 表示未知状态，不能视为空气 |
| `capture_view` | 以 `x`、`z` 为中心，`size` 为 8–128 格，默认 64 格。指定 `y` 时隐藏更高的方块。MCP 图片内容块返回 PNG，附范围和图例。颜色近似表示材质，地表缺失处另有标记 |
| `list_objects` | 按名称、ID 和 `kind` 在整个工程内分页检索可见对象 |
| `read_object` | 按 `id` 读取对象参数。道路节点、投影调色板和建筑楼层覆盖项支持 `offset` 和 `limit` 分页 |
| `inspect_road` | 按 `id` 检查道路。`maxSlope` 为高差与水平距离的比值，默认 0.125。指定 `offset` 或 `limit` 时返回纵断面。最多采样 1,024 个点和 128 个区块，仅按中心线估算净空与路基 |
| `inspect_building` | 按 `id` 检查建筑。省略 `level` 时返回巡检概览，指定从 0 起的层号时返回该层 ASCII 平面、门、楼梯和家具 |
| `search_blocks` | `query` 支持名称或 ID，可按 `namespace` 和 `registeredOnly` 筛选。施工前需核对 `registered`、`blockEntity`、`properties` 和 `defaultState` |

## 设计与校验

`design_schema` 按 `topic` 返回字段说明与示例，支持 `road`、`building`、`structure`、`prefab`、`edit` 和 `all`。设计批次采用世界坐标，结构中的 `boxes` 等局部坐标除外。

**道路与建筑联合试算**　以下 `validate_design` 请求包含一条道路和一栋商铺。`<revision>` 代表当前工程版本。

```json
{
  "revision": "<revision>",
  "operations": [
    {"type":"road.add","points":[[-16,64,0],[24,64,0]],"width":7,"sidewalk":2,"lamps":false},
    {"type":"building.add","style":"shop","x":1,"y":64,"z":-20,"width":13,"depth":13,"floors":2}
  ]
}
```

`validate_design` 不修改工程。返回结果包含 `valid`、`issues`、`warnings`、`changed` 和建筑巡检信息。有效方案还会返回 `planId`。服务仅保留当前版本最近 3 份有效方案。原存档中的方块冲突需通过 `export_design` 预检。

`apply_design` 支持三种互斥的提交方式。

| 提交方式 | 参数与行为 |
| --- | --- |
| 复用试算 | 仅含 `{"revision":"<revision>","planId":"<planId>"}`，直接应用同一版本的有效方案 |
| 操作批次 | `revision` 和 `operations`，按顺序校验并应用 1–32 项操作 |
| 技能模板 | `revision`、`template` 和 `origin`，可选 `variant`，按模板生成操作批次 |

应用成功后返回 `applied`、对象 `ids` 和新版本。`ids` 按受影响对象在工程中的顺序排列，同一对象多次编辑仅出现一次。

- **道路与建筑**　`road.add` 按中心线生成道路，`edit` 的 `set.pointEdits` 仅修改指定路点。`floorRanges` 批量设置标准层，`floorPlans` 覆盖个别楼层。
- **自定义结构**　`structure.add` 的 `boxes` 以局部坐标表示长方体，重叠部分以最后写入的方块为准。
- **边界与重叠**　选区须完整包含对象修改前后的边界。保护区和对象锁限制修改。重叠警告需结合路口等预期交叉位置复核。
- **撤销历史**　最多保留 12 步，大型资源导入会缩短历史。关联世界的施工记录变更会清空撤销历史。

## 技能与材料

独立服务内置 15 份技能，默认启用 13 份。下列两份建筑预设默认关闭。`--skills facade-depth,china-millennium` 仅启用这两份预设。该选项替换默认列表，同时启用的其他技能需在同一列表中指定。

| 预设 | 分类 | 适用场景 |
|---|---|---|
| [facade-depth](../skills/facade-depth/SKILL.md) | 外墙与屋顶 | 针对平直墙面设计退窗、跨层边框、入口雨棚和转角折檐，附三层阅览室 |
| [china-millennium](../skills/china-millennium/SKILL.md) | 整栋建筑 | [17 套建筑示意](千禧年建筑.md)，含折翼、连桥、围合内院、学校和住宅组团、体育馆、双塔、广场与小建筑 |

两份预设均为通用技能，可通过 `mod: "vanilla"` 筛选。模板仅依赖原版方块，指南列出方块小镇和末日装饰的可选材料。模板原点位于入口或前场地面。外挑件属于独立结构，主体调整后需同步移动或重排。已有建筑的局部改造可仅读取指南，无需放置整栋建筑。

`list_skills` 仅列出已启用的技能，支持按 `category`、`mod` 和 `query` 筛选。分类和模组标签来自技能元数据。`mod` 支持模组 ID、`vanilla`、`modded` 或 `unmarked`。`offset` 和 `limit` 控制分页，`verbose` 控制是否附带说明。导入模组不会自动启用技能。

`read_skill` 按 `name` 和 `part` 读取内容。

| `part` | 返回内容 |
| --- | --- |
| `outline` | 章节目录及编号 |
| `guide` | 设计指南，默认不含模板。`section` 可限定单个章节 |
| `template` | 可复用的设计 JSON，支持用 `variant` 指定模板 |
| `full` | 完整正文、材料和技能说明 |

带模板的技能支持直接试算或应用，`origin` 为模板锚点的世界坐标。街角咖啡屋的请求参数为 `{"revision":"<revision>","template":"corner-shop","origin":{"x":40,"y":64,"z":0}}`。

### 同一技能的多个模板

技能含多个模板时，`list_skills` 和 `read_skill` 返回的 `variants` 仅列出默认模板之外的编号。`china-millennium` 默认模板为家属院单元楼。下表为其中三套模板的相对坐标范围，包含两端和外挑件。图册列出[全部 17 套模板的编号、原点和占地范围](千禧年建筑.md#落位范围)。

| `variant` | 单独放置的内容 | X | Y | Z |
|---|---|---|---|---|
| 省略 | 六层家属院单元楼、封阳台与外机 | −12…13 | 0…32 | −12…3 |
| `landmark` | 十一层电信大厦、两座两层营业厅、弧幕与装饰塔冠 | −23…23 | 0…84 | −18…8 |
| `hall` | 四层百货、带钟面和舷窗的柱廊、侧檐 | −25…25 | 0…25 | −24…8 |

| 工具 | 请求参数 | 结果 |
| --- | --- | --- |
| `validate_design` | `{"revision":"<revision>","template":"china-millennium","variant":"landmark","origin":{"x":40,"y":64,"z":0}}` | 直接试算电信大厦，无需读取方块 JSON。有效方案可通过 `revision` 和 `planId` 应用 |
| `read_skill` | `{"name":"china-millennium","part":"template","variant":"hall"}` | 单独读取钟楼百货模板，适用于局部调整。返回 `nextOffset` 时可继续分页 |

无效的 `variant` 会触发错误。平面模板包括 `l-wing`、`h-wing`、`courtyard` 和 `u-wing`。其中 `h-wing` 和 `courtyard` 采用自定义结构，通行检查以实际方块和门洞为准。`school` 对应单栋教学楼，`campus` 对应整个校园。体育馆和广场的原点间距见[馆前组合示意](千禧年建筑.md#体育馆与广场的衔接)。

### 自定义技能

自定义技能位于工作区的 `skills/<name>/SKILL.md`，需在启动列表中显式启用。`name` 必须与目录名一致，仅含小写英文字母、数字和短横线。格式示例见[方块小镇道路规范](../skills/yuushya-roads/SKILL.md)。

- **模板定义**　`mapstudio` 代码块定义默认模板，附加模板的代码块标签为 `mapstudio <编号>`，如 `mapstudio landmark`。编号遵循技能名格式，不得重复或使用 `default`。
- **读取范围**　每个模板独立包含 `anchor` 和 `operations`。指南不包含模板代码块。
- **容量与更新**　单文件上限 128 KiB，最多启用 64 份自定义技能，总计不超过 4 MiB。文件更新在服务重启后生效。

### 资源导入

`import_asset` 的必填参数为 `revision`、`kind` 和 `path`。

| `kind` | 数据与参数 |
| --- | --- |
| `heightmap` | 8 位或 16 位灰度 PNG。`x`、`z` 为西北角坐标，`y` 为原地面高度。`min` 和 `max` 指定高程范围，`width` 和 `depth` 指定输出尺寸，`sampling` 支持 `linear` 或 `nearest`。支持翻转、反相、地表材料和水位设置 |
| `template` | 读取 `.schem`、`.nbt` 或 `.litematic`，返回 `prefab.add` 使用的 `index`。仅保留方块状态，不恢复容器内容、机器数据或实体 |
| `mods` | 扫描本地 JAR、ZIP 或目录。`paths` 可追加最多 63 个路径。静态资源仅提供候选方块和名称 |
| `catalog` | 读取目标 Forge 环境通过 `/mapstudio catalog` 生成的 JSON。实际注册信息和方块属性以该目录为准 |

## 输出与核对

`export_design` 通过 `revision` 和 `format` 指定工程版本与输出类型。`dryRun=true` 仅预检，不写文件。实际导出需指定新的目标路径 `path`。`area` 限定空间范围，`id` 限定单个对象。

| `format` | 行为 |
| --- | --- |
| `world` | 将平地工程写入新的 Minecraft Java 版 1.20.1 世界目录。单次导出受区块数和方块数限制 |
| `schem` | 将单个对象或指定区域导出为投影。世界选区可包含已有方块 |
| `patch` | 为已有世界生成增量 `.json` 施工包。冲突时返回 `valid=false` 及部分冲突样例 |
| `verify` | 游戏端施工并保存退出后，通过 `open_project` 的 `refresh` 模式刷新世界，再核对全部施工记录。核对时无需 `path`，不支持 `area` 或 `id` |

`patch` 或 `verify` 返回 `saveRequired` 时需再次保存 `.mcs` 工程。设计导出不会改写已有存档。施工前需完整备份存档并核对坐标和维度。单个施工包最多包含 50 万处改动，大型项目可按地段拆分。施工和回退流程见 [Forge 命令](../forge/README.md)。
