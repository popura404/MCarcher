# MCarcher MCP 工具契约

[项目首页](../README.md) · [区块管理与恢复](区块管理.md) · [Agent 指令](../skills/map-studio/SKILL.md) · [构建与测试](开发与构建.md) · [Forge 施工](../forge/README.md)

本文描述独立服务的 23 个工具。连接正在运行的编辑器时，请使用[桌面协作入口](桌面编辑器.md#与-agent-协作)。两者使用不同的提交方式和技能授权范围。

## 连接与状态

入口为 `node mcp/stdio.cjs`，通信使用换行分隔的 JSON-RPC。标准输出仅传输协议消息。接入 MCP 客户端请直接配置 Node 和脚本路径，避免 npm 的启动横幅混入协议流。实际工具参数以 `tools/list` 为准。

| 启动项 | 作用 |
| --- | --- |
| `--workspace DIR` | 已存在的专用工作目录。默认采用 `MCARCHER_WORKSPACE`，未设置时用进程工作目录。禁止以磁盘根目录作为工作区 |
| `--project FILE.mcs` | 会话首次调用自动加载存档工程 |
| `--world DIR` | 直接打开含 `level.dat` 的世界，和 `--project` 二选一。可追加 `--dimension ID` |
| `--skills NAME,NAME` | 显式启用名单，替代默认列表。也可配置 `MCARCHER_SKILLS`。用 `none` 全部关闭 |
| `--cache-mib N` | 已解码区块的缓存预算，从 4 到 512 MiB，默认 64。进程还会使用索引、工程和计算内存 |
| `--chunk-edits copy` 或 `--chunk-edits in_place` | 默认 `copy` 仅允许在新副本中删除区块。`in_place` 额外允许备份后原地删除，执行时需要 JDK 17 或更高版本 |
| `--print-config codex` 或 `--print-config json` | 放在参数首位，将其余启动选项转成绝对路径客户端配置，输出后退出 |

**会话隔离。** 每个进程持有一份工程。首次连接默认创建地面 Y=64 的空白平地。不同客户端不要同时更新同一工程。所有结果均带 `revision`。试算、修改、导入、保存和导出需要当前版本。按发送顺序执行，版本更新后会拒绝携带旧版本的修改。生成存档副本不更新工程版本。发生超时或版本冲突时先读 `studio_status`，核对对象和磁盘结果后再决定是否重试。

**坐标。** X 向东，Y 向上，Z 向南。坐标取整，范围含两端。所有 `area` 使用 `{minX,minY,minZ,maxX,maxY,maxZ}`。省略范围不会自动将任务限制在上次读取的区域。

## 工程与世界

| 工具 | 调用约定 |
| --- | --- |
| `studio_status` | 返回版本、是否有未保存变动、工程文件、对象及投影数、世界出生点、维度、区域数、区块范围、缓存统计和区块写入权限 `chunkEdits` |
| `open_project` | `mode=new` 可指定 name、ground。用 `open` 加 path 续编 .mcs；用 `world` 加 path 关联世界。用 `refresh` 刷新关联世界，保留草稿并重置撤销栈。切换有未保存内容的工程须先保存，只有明确放弃时用 discard=true |
| `save_project` | 新工程提供 path。以后省略 path 更新当前文件，传新的 path 则另存。拒绝覆盖其他文件以及被外部修改的工程 |
| `manage_design` | action 为 undo、redo、remove、protect 或 unprotect。删除用 ids 数组，保护用 area 和可选 name，解除保护用区域 id |

相对路径以工作区为准。不要使用绝对路径、隐藏目录、`..`、符号链接或联接。旧版关联工程如果包含绝对路径，应使用 `open_project` 的 `worldPath` 指向工作区中的对应世界。服务校验名称、维度和版本。未保存的进程内改动不会跨进程恢复。

## 区块管理

| 工具 | 调用约定 |
| --- | --- |
| `inspect_chunks` | 传 `rect` 或 `chunks` 查询当前维度的区块索引。加 `mode=copy` 或 `mode=in_place` 预览删除，检查 `affected`、`spawn`、`blocked` 和空间估算 |
| `delete_chunks` | 重复预览选区和模式，携带预览返回的 `revision` 和 `confirm`。可指定已存在的父目录 `parent`，默认工作区根目录。返回实际删除数和相对该目录的副本名或备份名 |

每次最多 65,536 个区块、256 个区域坐标。删除覆盖全部高度，包含实体和兴趣点，跳过与工程保护区相交的区块。操作前退出游戏、停服并备份。原地删除不能用 `manage_design` 撤销，成功后须使用新版本并重新试算设计。详见[调用示例与恢复步骤](区块管理.md)。

## 地图选区

`edit_selection` 读取当前维度的底图与可见草稿。使用方块坐标，`area` 是包含两端的三维长方体。若要处理整列区块和实体文件，见上面的区块管理。

| action | 额外参数 | 效果 |
| --- | --- | --- |
| `inspect` | 无 | 只读。返回最常见的 16 种状态及数量、未收录 ID、方块实体数和受保护格数 |
| `copy`、`move` | `target` 必填，`includeAir` 可选 | 把选区最小角落在目标绝对坐标。先获取快照，再处理重叠。默认跳过空气，设为 true 会在目标位置写入空气 |
| `fill`、`clear` | 填充时传 `state` | 填入指定状态或清为空气 |
| `replace` | `match`、`state` | 只给方块 ID 匹配全部变体，附带属性时按完整状态匹配 |

例如，将 X 从 −2 到 1 的一段结构向东移动一格，先预览以下参数。

```json
{
  "action": "move",
  "area": {"minX": -2, "maxX": 1, "minY": 65, "maxY": 69, "minZ": 8, "maxZ": 10},
  "target": {"x": -1, "y": 65, "z": 8}
}
```

默认 `dryRun=true`。检查 `changed`、`overwritten`、`cleared`、`missingIds` 与 `warnings` 后，重复原参数并补上 `"dryRun":false` 和预览返回的 `revision`。提交只追加一个可撤销的手动投影。保存用 `save_project`，关联存档施工前用 `export_design` 预检整个移动对象，避免只导出搬入端或清除端。

- 单次选区和实际改动各不超过 50 万格，源、目标各最多覆盖 512 个区块。移动时两端的合并包围盒上限为 4,194,304 格，超远距离可先复制，核对后再清除源。复制不读取中间地带。
- `unregistered` 是源选区内当前目录未收录的格数。`missingIds` 最多列出 16 个相关 ID，可能包括目标位置。缺少模型资源时仍保留原状态。实际施工涉及未注册的旧值或新值时，先核对目标整合包和 Forge 目录。
- 读不到完整区块时停止。复制和移动拒绝含方块实体的源选区，其他修改也会阻止覆盖受保护格与方块实体。只处理方块状态，不复制生物、物品或模组机器的附加数据。

## 按需读图

| 工具 | 返回内容与预算 |
| --- | --- |
| `read_map` | 以 x、z 为中心，默认半径 128，按 offset 和 limit 返回对象 ID、包围盒、保护区和投影库摘要。仅工程设计对象，不从世界反推参数化对象 |
| `read_surface` | 从 x、z 开始，width、depth 各 1–32，step 为 1–128。行朝 +Z，列朝 +X，blocks 索引 palette。默认包含灰度地形，layer=world 只读原地表。最多 128 个区块 |
| `read_blocks` | points 为最多 512 个 [x,y,z]，最多跨 64 个区块。layer 为 world、design 或 combined。未知值为 null，不能视作空气 |
| `capture_view` | x、z 为中心，size 为 8–128 格，默认 64。可指定 y 隐藏更高方块。PNG 通过 MCP 图片内容块返回，附范围及图例。颜色为近似材质，缺失地表有单独标记 |
| `list_objects` | 全局按名称、ID、kind 分页检索，返回可见对象 |
| `read_object` | 按 id 读取参数，长道路的点、投影调色板和建筑楼层覆盖按 offset、limit 分页 |
| `inspect_road` | id 指定道路，maxSlope 为高差与水平距离比，默认 0.125。按需给 offset 或 limit 获取纵断面。最多采样 1,024 点和 128 区块，净空与路基只按中心线估计 |
| `inspect_building` | id 指定建筑。省略 level 先读巡检概览，传从 0 起的层号获取该层 ASCII 平面、门、楼梯及家具 |
| `search_blocks` | query 支持名称或 ID，可筛选 namespace、registeredOnly。施工前核对 registered、blockEntity、properties 和 defaultState |

## 设计与校验

`design_schema` 根据 topic 返回 road、building、structure、prefab、edit 或 all 的字段说明与示例。先读取需要的主题，再按世界实际坐标组织批次。以下是一次 `validate_design` 的参数形状。将 revision 替换为当前值。

```json
{
  "revision": "<revision>",
  "operations": [
    {"type":"road.add","points":[[-16,64,0],[24,64,0]],"width":7,"sidewalk":2,"lamps":false},
    {"type":"building.add","style":"shop","x":1,"y":64,"z":-20,"width":13,"depth":13,"floors":2}
  ]
}
```

- `validate_design` 不改工程。检查 valid、issues、warnings、changed 和建筑巡检结果。有效方案返回 planId，最多保留当前版本最近 3 份。试算不代表已检查原世界每一个方块。
- `apply_design` 传 `{"revision":"<revision>","planId":"<planId>"}` 可复用试算。也可直接传整批 operations，或 template 与 origin。三种方式互斥。成功返回 applied、对象 ids 和新版本。ids 按工程中的受影响对象排序，同一对象多次编辑只出现一次。
- 每批最多 32 项。road.add 用中心线，edit 的 set.pointEdits 只修改指定路点。建筑用 floorRanges 批量指定标准层，再用 floorPlans 覆盖个别层。structure.add 的 boxes 以局部坐标表达长方体，后写覆盖先写，适合自定义结构。
- 选区需完整包含被修改对象的新旧边界。保护区和锁定对象受约束。重叠警告允许路口等有意交叉，务必检查。撤销最多保留 12 步，大型资源导入会缩短历史。关联世界的施工记录变更会清空撤销历史。

## 技能与材料

独立服务默认开放原有的 13 份技能。两份建筑预设随项目提供，默认关闭。用 `--skills facade-depth,china-millennium` 可单独开放这两份。此参数会替换默认名单，如还需要其他技能，请把它们的名称一并列出。

| 预设 | 分类 | 适用场景 |
|---|---|---|
| [facade-depth](../skills/facade-depth/SKILL.md) | 外墙与屋顶 | 针对平直墙面设计退窗、跨层边框、入口雨棚和转角折檐，附三层阅览室 |
| [china-millennium](../skills/china-millennium/SKILL.md) | 整栋建筑 | [17 套建筑示意](千禧年建筑.md)，含折翼、连桥、围合内院、学校和住宅组团、体育馆、双塔、广场与小建筑 |

两份都归在通用范围，用 `mod: "vanilla"` 筛选。模板只依赖原版，指南列出方块小镇与末日装饰的可选替换。模板原点在入口或前场地面，外挑件是独立结构，调整主体时需同步移动或重排。改造已有建筑时可只读指南，避免重复放入整栋楼。

`list_skills` 仅列启用项，支持作者标记的 category、mod，以及 query、offset、limit、verbose。mod 可为模组 ID，或 vanilla、modded、unmarked。导入模组不会启用技能。用 `read_skill` 指定 name 和 part。outline 先取目录，guide 可加 section，template 读取设计 JSON，full 才含完整内容。

有模板的技能可直接送入试算或应用，例如 `{"revision":"<revision>","template":"corner-shop","origin":{"x":40,"y":64,"z":0}}`。原点为模板锚点。

### 同一技能的多个模板

`list_skills` 和 `read_skill` 在有可选模板时返回 `variants`，仅列额外的编号。`china-millennium` 默认选择家属院。下表为三个示例，全部 17 套的[编号、原点和占地范围](千禧年建筑.md#落位范围)均含外挑件，坐标相对各自原点，包含两端。

| `variant` | 单独放置的内容 | X | Y | Z |
|---|---|---|---|---|
| 省略 | 六层家属院单元楼、封阳台与外机 | −12…13 | 0…32 | −12…3 |
| `landmark` | 十一层电信大厦、两座两层营业厅、弧幕与装饰塔冠 | −23…23 | 0…84 | −18…8 |
| `hall` | 四层百货、带钟面和舷窗的柱廊、侧檐 | −25…25 | 0…25 | −24…8 |

直接试算大厦时，将 `{"revision":"<revision>","template":"china-millennium","variant":"landmark","origin":{"x":40,"y":64,"z":0}}` 传给 `validate_design`，无需先取方块 JSON。确认后只用 `revision` 和返回的 `planId` 应用。需要修改时，通过 `read_skill` 传 `{"name":"china-millennium","part":"template","variant":"hall"}` 单独取出商场，按 `nextOffset` 续读。编号不存在会报错。

按平面选 `l-wing`、`h-wing`、`courtyard` 或 `u-wing`，单独取教学楼用 `school`，整座学校用 `campus`。体育馆与广场可按[馆前组合示意](千禧年建筑.md#把广场接到馆前)落位。`h-wing` 和 `courtyard` 采用自定义结构，直接检查方块与门洞。

### 自定义技能

自定义技能放在工作区的 `skills/<name>/SKILL.md`，通过启动名单显式开放。名称用小写英文、数字和短横线，必须和目录相同。格式见[道路规范](../skills/yuushya-roads/SKILL.md)。一个 `mapstudio` 代码块定义默认模板，附加模板用 `mapstudio landmark` 这样的代码块标签。编号遵循技能名的格式，禁止重复或使用 `default`。每个模板独立包含 `anchor` 与 `operations`，均从指南中移除。单文件上限 128 KiB，最多 64 个自定义项，共 4 MiB。更改后重启服务。

`import_asset` 统一使用 revision、kind 和 path。

| kind | 数据 |
| --- | --- |
| heightmap | 用户提供的 8 或 16 位灰度 PNG。x、z 为西北角，y 为原地面。min/max 设置高程，width/depth 设置输出大小，sampling 为 linear 或 nearest。可翻转、反相、设置材料与水位 |
| template | 读取 .schem、.nbt 或 .litematic，返回 prefab.add 使用的 index。只保留方块状态，不恢复容器、机器或实体数据 |
| mods | 扫描本地 JAR、ZIP 或目录。可在 paths 追加最多 63 个路径。静态资源只提供候选方块与名称 |
| catalog | 导入目标 Forge 环境用 `/mapstudio catalog` 生成的 JSON。实际方块注册和属性以该目录为准 |

## 输出与核对

`export_design` 使用 revision、format 和目标 path。先传 dryRun=true 可不写文件。除 verify 外，实际输出只能使用新路径。可选 area 限制范围，id 限定单个对象。

| format | 行为 |
| --- | --- |
| world | 将平地工程写入新的 Java 1.20.1 世界目录。大跨度区域遵守单次区块和方块预算 |
| schem | 导出单个对象或指定区域为投影。世界选区可包含已有方块 |
| patch | 为已有世界生成增量 .json 施工包。遇到冲突时返回 valid=false 及部分样例。收到 saveRequired 后保存 .mcs |
| verify | 在游戏施工并保存退出后核对全部施工记录。不传 path、area 或 id。收到 saveRequired 后再次保存 |

导出设计不会改写已有世界。施工前完整备份并核对坐标和维度。实际应用和回退见 [Forge 命令](../forge/README.md)。单个施工包最多 50 万处改动，大型项目按地段处理。
