# MCarcher MCP 工具契约

[项目首页](../README.md) · [联合规划说明](联合规划.md) · [v0.9 验收](verification/v0.9.md) · [区块管理与恢复](区块管理.md) · [Agent 指令](../skills/map-studio/SKILL.md) · [构建与测试](开发与构建.md) · [Forge 施工](../forge/README.md)

**MCarcher v0.11.0**　[独立服务的 42 个工具](../mcp/tools.cjs)读写本进程的工程草稿。[桌面协作的 21 个工具](../mcp/editor-tools.cjs)连接作者当前分享的工程，设计变更须经作者复核。两端都支持[自然地貌与城市联合规划](#自然地貌与城市联合规划)。使用前先核对 `studio_status`，两个进程的版本号、候选和提案编号不能互用。

## 连接与状态

独立服务入口为 `node mcp/stdio.cjs`，通信采用换行分隔的 JSON-RPC。标准输出仅传输协议消息。客户端配置直接指定 Node.js 可执行文件和脚本路径，可避免 npm 启动信息混入协议流。工具参数以 `tools/list` 返回的定义为准。

[桌面协作](桌面编辑器.md#与-agent-协作)使用 `node mcp/editor.cjs`，配置从编辑器的“MCP 连接”面板复制。两端标准输入每行上限为 2 MiB。桌面端与编辑器之间的[本机连接](../mcp/pipe.cjs)另限制请求为 512 KiB、响应为 6 MiB，均按 UTF-8 字节计。下文的 JSON 均为工具参数，调用时由客户端封装为 `tools/call`。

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
| `studio_status` | 返回版本、未保存状态、工程路径、对象数、投影数、世界出生点、维度、区域数、区块范围、缓存统计和区块写入权限 `chunkEdits`。两端均可从 `cityPlans` 查找能[原位续编](#重开工程与原位续编)的规划 |
| `open_project` | `mode=new` 新建平地工程，可指定 `name` 和 `ground`。`open` 按 `path` 续编 `.mcs`，`world` 按 `path` 关联世界。`refresh` 重读关联世界，保留草稿并重置撤销和重做历史 |
| `save_project` | 首次保存需指定 `path`。后续省略路径时更新当前文件，指定新路径时另存。服务拒绝覆盖其他文件或已被外部修改的工程 |
| `manage_design` | `action` 支持 `undo`、`redo`、`remove`、`detach_group`、`protect` 和 `unprotect`。删除对象需指定 `ids` 数组，联动组只传主体 ID。解除整组关联传任一成员 `id`。保护区域需指定 `area`，可附加 `name`。解除保护需指定区域 `id` |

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
- **导出**　施工包须覆盖移动的源区与目标区。只导出一端时，预检和写入都会停止并给出所需范围。旧工程中没有操作标记、同时写入空气和非空气的手动投影，也需完整导出。
- **移动完整性**　若待施工的移动被后来设置的保护区、不同状态的覆盖或单对象导出时的其他对象接管截断，整包会被拒绝并定位坐标。源区和目标区之间未写入的空隙仍可另行施工。只提取对象时保留原始材质简写，提取地图区域时按目录补齐默认属性，与剪贴板一致。

## 自然环境

独立服务复用[桌面参数](自然环境.md)、材料校验与生成器。所有操作传最新 `revision`，坐标含两端。单边至多 1,024 格，水平面积至多 393,216。用 `terrainId` 指定进程中的草稿。最多保留最近三份候选，切换工程、修改版本、取消或结束进程后应重新预览。

| 工具 | 参数和结果 |
| --- | --- |
| `inspect_terrain` | 提供 `area` 或已通过的 `terrainId`。默认 `inspect.kind=map`，可选剖切高度 `y`。单柱用 `column` 和 `at:{x,z}`，任意断面用 `section` 和 `start`、`end`，取样配方用 `extract` 和 `options`，目录用 `biomes`。地图和断面用 `offset`、`limit` 分页，每页至多 128 条，若有 `next` 则将它用作下一页的 `offset` |
| `preview_terrain` | 传 `area`、`spec`，可选 `name`。修改已有层需传 `replaceId`。返回 `ready`、`terrainId`、挖填统计、缺失项和首个冲突坐标。无工程写入 |
| `apply_terrain` | 传 `terrainId` 和 `confirm=true`。重读实际取样区块，拒绝过期候选。成功写入一个可撤销图层，另行保存工程 |
| `cancel_terrain` | 传 `terrainId`，丢弃候选。长任务也可以通过 MCP 取消请求 |

示例使用[原始河谷](examples/v0.7-source.zip)的坐标。将三个同名文件放入工作区。以下为 `preview_terrain` 参数，`revision` 应替换为当前值。

```json
{
  "revision": "当前工程版本",
  "area": {"minX":-32,"maxX":31,"minY":52,"maxY":79,"minZ":-24,"maxZ":23},
  "spec": {"kind":"heightmap","baseY":52,"waterY":63,"field":{"min":0,"max":255,"sampling":"nearest"}},
  "heightPath": "v0.7-heightmap.png",
  "maskPaths": {"wet":"v0.7-wet.png"},
  "recipePath": "v0.7-recipe.json"
}
```

`maskPaths` 还可指定 `zone`、`preserve` 和 `weight`。仅独立服务接受相对工作区路径。支持 8/16 位灰度图，`field` 还可指定 `x`、`z`、`width`、`depth`、`flipX`、`flipZ` 与 `invert`。将 `spec.kind` 换为 `strata` 可按原高程重绘，`roles:["rock"]` 仅替换岩层。

取存档时使用 `snapshot` 或 `surface`，`bounds` 为源范围，`area` 为偏移后的目标范围。可设置 `offset:{x,y,z}`、`copyBiomes`、`lossless`。指定 `independent=true` 后，使用 `save_project` 并传入 `terrainId`、`confirm=true` 和新的 `path` 保存离线副本，当前关联和草稿不变。

在空白场地可将 `spec` 设为 `{"kind":"brush","mode":"raise","path":[{"x":0,"z":0}],"radius":6,"hardness":1,"amount":4,"seed":1997}`。沿河绘制用 `river`、`level`、`points`，湖泊和海湾用 `lake` 或 `coast` 加 `boundary` 和 `origin`。岸带用 `shore`，植被用 `plants`。群系用 `{"kind":"biome","id":"minecraft:river","mode":"column"}`，改动范围按 4³ 采样。参数详见[工具类型](../src/terrain/tool-types.ts)与[来源类型](../src/terrain/source-types.ts)。

桌面协作用 `inspect_terrain` 和 `submit_terrain`，禁止传文件路径。已有选区时，取样、替换的原图层和目标范围必须在选区内。大图请在编辑器中导入。提案必须由作者在桌面确认，外部进程不能借此写入存档。

### 分段河道

在 `preview_terrain` 或 `submit_terrain` 中传入 `area` 和下列 `spec`。这条河从西向东流。前段为带沙洲的自然河，后段为手绘断面的城市内河，北侧是带步道、栏杆、路灯和树木的阶梯砖堤，南侧为缓坡。在空白平地试算，可用 X −64 至 63、Z −32 至 31、Y 48 至 80 的范围。

```json
{
  "kind": "river",
  "level": 63,
  "points": [{"x":-46,"z":-6},{"x":0,"z":4},{"x":46,"z":4}],
  "segments": [
    {"preset":"natural","nature":{"meander":0.6,"erosion":0.4,"bars":0.5}},
    {
      "preset":"urban","width":8,"profile":[1,2,4,5,5,3,3,1],
      "left":{
        "width":6,"steps":[1,1,2,2,4,4],
        "cap":[{"state":"minecraft:smooth_stone","weight":1}],
        "wall":[{"state":"minecraft:bricks","weight":1}],
        "base":[{"state":"minecraft:stone","weight":1}],
        "facilities":{"path":true,"rail":true,"lampSpacing":16,"treeSpacing":10}
      },
      "right":{"width":4,"height":1,"slope":0.5}
    }
  ]
}
```

控制点顺流排列，共 2–512 个。`segments[i]` 连接第 i 个点与下一个点，段数必须等于点数减一。五种 `preset` 为 `natural`、`urban`、`canal`、`flood` 和 `irrigation`，对应[河道图册](桌面编辑器.md#河流与水系)。每段可指定 `width`（2–512 格）、`depth`（1–128 格）、`bankSlope`（0.05–16，矩形断面忽略）、`bed`、`left` 和 `right`。

| 可选项 | 生成规则 |
| --- | --- |
| `profile` | 长度等于段宽的整数数组，顺流从左到右每列水深 1–128。覆盖自动断面，最大值成为该段水深。 |
| `nature` | 仅自然河。曲折度 `meander`、侵蚀程度 `erosion`、沙洲密度 `bars` 均为 0–1，省略为 0。依赖全线种子。 |
| `left`、`right` | 各有 `width`（0–64）、`height`（0–32）和 `material`。宽 0 保留原岸。未设置坡度或台阶时，高 0 贴地铺材。 |
| 岸内的 `slope` 和 `steps` | 坡度 0–16，从 `height` 开始，每向外一格抬升指定值，四舍五入并封顶 32。台阶优先，数组长度等于该岸宽度，从水边向外各列相对高度 0–32，0 齐水面。 |
| 岸内的 `cap`、`wall` 和 `base` | 顶部、墙身、基座可分别设置加权材料，格式同 `bed`，省略时沿用 `material`。贴地铺材只用顶部。 |
| 岸内的 `facilities` | `path`、`rail` 分别启用步道和栏杆。`lampSpacing`、`treeSpacing` 为 0–256 的整数，0 关闭，正值按至少 4 格灯距、6 格树距安排。设施默认全关。 |

省略的段参数取预设值，试算后完整保存到工程。水面在带 `"drop":true` 和更低 `level` 的控制点下降。仅开挖时设 `"fillWater":false`。跨界水面需明确开放范围，如 `"outlets":[{"edge":"east","min":0,"max":7}]`。分段模式不接收顶层 `bed`、`shore`、`recipe`。省略 `segments` 时继续使用逐点宽深与配方。

### 核对地层材料替换

将[松沙港初始场地](examples/v0.9-scale-site.mcs)、[高度图](examples/v0.9-scale-heightmap.png)和[修订 2 配方](examples/v0.9-scale-recipe-r2.json)复制到独立工作区。打开场地副本，向独立服务的 `preview_terrain` 发送以下参数。`replaceId` 指向现有可见、未锁定的自然图层，重算须沿用原图层类型。用原范围可避免改变已建对象的基础覆盖范围。

```json
{
  "revision":"<revision>",
  "replaceId":"city-banded-ground",
  "name":"北岭 · 高程与纹层岩",
  "area":{"minX":-320,"maxX":319,"minY":36,"maxY":155,"minZ":-256,"maxZ":255},
  "spec":{"kind":"heightmap","baseY":58,"field":{"min":0,"max":255,"sampling":"nearest"}},
  "heightPath":"v0.9-scale-heightmap.png",
  "recipePath":"v0.9-scale-recipe-r2.json"
}
```

在原位重算 `heightmap` 或 `strata` 并生成候选图层后，查看 [`replacement`](../src/terrain/replacement.ts)。它比较同一底图上的新旧图层。`stats.changed` 统计本次图层生成量，不能用它推算两版材料的差异。

| 返回字段 | 检查内容 |
| --- | --- |
| `before`、`after`，可选 `recipeBefore`、`recipeAfter` | 图层和配方各自的修订号，与工程 `revision` 分开 |
| `changedColumns`、`changedBlocks`、`surfaceColumns`、`first` | 变化列数、方块状态差异格数、地表信息变化列数及首处差异坐标。无差异时可省略 `first` |
| `neighbourhood` | 变化列及周围一格的去重列数，可能超出选区边缘 |
| `foundations`、`entrances`、`waterways` | 触发地基复查的建筑数、触发入口复查的建筑数和复查的关联水系数。出现问题时看 `stats.problems` 的 `reason`、`point` 和 `fatal` |

本例的图层和配方均从修订 1 变为 2。两条接入路保护了 372 列，实际变化 **327,308 列、654,616 格**，`surfaceColumns=0`。交付的[修订 2 场地](examples/v0.9-scale-site-r2.mcs)先换配方再铺接入路，路下地层也采用修订 2。复现交付的[松沙港城区](examples/v0.9-scale.mcs)时请从该修订 2 场地开始。

用 `inspect_terrain` 核对候选的一列。下例在 Y61、60、59 依次读到 `mcarcher_strata:banded_stone` 的 `axis=y`、`axis=z`、`axis=x`。

```json
{"revision":"<revision>","terrainId":"<terrainId>","inspect":{"kind":"column","at":{"x":-320,"z":-256}}}
```

`retained` 列出保留在上方且与重算范围相交的前 128 个对象编号，`retainedCount` 给出总数。`stats.materials` 和 `stats.rules` 各按数量降序保留前 128 项。确认换材后，原街区候选随工程版本变化而失效。对已确认的城区，重新勘测会读取同一地层来源的最新修订，再核对入口、地基和水系。仅试读时可用 `cancel_terrain` 丢弃候选。

## 多级道路与交通

独立服务的 `preview_network` 返回 `networkId`，桌面端的 `submit_network` 使用同一个 `spec`，另需 `title`，只送入待审队列。替换为 `studio_status` 返回的修订，在 Y64 空白平地试算一条支路。

```json
{
  "revision": "当前修订",
  "spec": {
    "area": {"minX":-80,"maxX":79,"minY":40,"maxY":100,"minZ":-32,"maxZ":31},
    "roads": [{
      "id":"quay","grade":"L4","ends":["external","end"],
      "controls":[{"x":-54,"y":64,"z":0},{"x":52,"y":64,"z":0}],
      "options":{"crossings":[{"id":"gate","x":16,"y":64,"z":0,"width":3}]}
    }]
  }
}
```

- 旧路改级传 `id`、`grade` 和 `replace:true`。移除使用 `remove`。范围外或锁定项不可修改。`keepIds` 和 `noBuild` 仅为本次试算附加保留项与禁建框。
- 自动布线传 `auto.connections`、`auto.grades` 和可选的 `auto.targets`。查看[参数表](../mcp/network-schema.cjs)和[青湾样例](../tools/network-example.mjs)。Y 表示脚下的支撑方块。坡度填升高与水平长度之比。
- 两端的 `inspect_network` 可传 `area` 和 `routes`。独立服务也能传已试算的 `networkId`，此时沿用已有选区和路线。用 `topic` 查道路、接点、边、问题、纵断面、路线或某条道路的控制点、分段、端口、断面、禁转及过街。按 `grade`、`layer` 过滤，按 `offset`、`limit` 分页。查 `path` 须带 `routeId`，查 `section` 等须带 `roadId`。
- 仅独立服务有 `apply_network` 和 `cancel_network`。两者需当前 `revision` 与 `networkId`，应用另需 `confirm:true`。最多暂存三份路网。工程、底图变化后重新试算。确认只改草稿，不执行施工。`preview_style` 指定选区时还可传 `grade` 筛选 L1–L7 或 `old`。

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
| `inspect_district` | 按 `ids` 或 `area` 在组合场景逐门检查到人行道的通路。必填 `revision`。独立服务可附普通设计的 `planId` 或街区的 `districtId` |
| `search_blocks` | `query` 支持名称或 ID，可按 `namespace` 和 `registeredOnly` 筛选。施工前需核对 `registered`、`blockEntity`、`properties` 和 `defaultState` |

## 离线规划街区

可在新街区或联合规划中指定 `"appearance":"frontage-v1"`，对相邻的新建住宅和商铺使用不同外观。指定的整区和局部风格优先，仓库保持原有风格。省略时沿用原算法。此选项不适用于 `shaded`。在 `issues` 的 `APPEARANCE` 信息中可核对各用途尺寸、相邻重复率和最长连续重复数。

中文意图会区分保留、新建和禁建。“不建仓库和商铺，只建10栋住宅”只增加住宅，原有建筑保留。若同一用途同时被禁止和要求新增，需先澄清。模型的建议也须满足禁建范围。

**林荫商住街**　在普通平地规划参数中传 `shaded: true`，或用「榕荫路」起草方案。默认目标为 12 栋商住楼，每栋有四间底商。用 `counts.residential` 指定楼栋数，独立商铺和仓库均为 0。主路限东西向或南北向平直段，最多两个接点，`spacing` 为 0，单侧人行道至少 2 格，退距默认 7 格，可选 5–12 格。预览的 `shadedStreet` 返回底商与树木数量。支持排除地块后重新试算，不支持局部重排或联合规划。

先读取 `studio_status` 的 `revision`，在平地或已关联的 Java 1.20.1 世界调用 `plan_district`。以下参数适合 224 × 192 格平地。将 `revision` 换成当前值。

```json
{
  "revision": "当前工程版本",
  "area": {"minX":-112,"maxX":111,"minY":-64,"maxY":319,"minZ":-96,"maxZ":95},
  "connections": [{"x":-100,"y":64,"z":0},{"x":99,"y":64,"z":0}],
  "counts": {"warehouse":6,"residential":4,"shop":2},
  "mainWidth":7,"branchWidth":5,"sidewalk":2,"spacing":54,
  "setback":2,"gap":3,"waterBuffer":2,"maxSlope":6,"seed":1997
}
```

- `area` 包括两端。每边水平长度最多 1,024 格，水平面积最多 393,216 格。预留地基、灯杆、屋顶和净空高度。
- `connections` 可填 0 至 8 个路面接点。少于两点时会补选终点。点的 `roadId` 必须指向真实可见、相同标高的道路。主干路宽度与支路宽度仅计车道。`sidewalk` 是单侧人行道宽度。`spacing` 为支路间距，至少 24 格，填 0 仅生成主路。`maxSlope` 是每升降一格需要的最少水平格数，6 表示最大纵坡约 16.7%。
- `counts` 省略时默认仓库 6、住宅 4、商铺 2。提供时未列出的用途为 0。仅规划路网可传空对象。`setback` 是道路外缘到建筑之间的退距，`gap` 是楼间净距，`waterBuffer` 是水面外再退让的格数。
- `noBuild` 为额外禁建范围数组，`keepIds` 为保留对象编号。保护区和锁定对象始终保留。没有可用空间时会列出缺额。查看 `lots` 后把不想使用的地块编号放入 `excludedLotIds`，再用同一版本试算。
- 返回的 `districtId` 绑定当前工程和本次试算结果。对象的 `objectId` 可供 `inspect_district` 使用，传入 `revision`、`districtId`、`ids` 和 `includePath: true` 核对主入口到人行道的通路。地块和道路的局部编号只用于本次规划关系。查看 `issues`、`access`、`shortfall` 和 `ready` 后再决定是否接受。
- 放弃时调用 `cancel_district` 并提供 `revision`、`districtId`。接受时调用 `apply_district`，除上述两个参数外还必须明确传入 `confirm: true`。每个会话最多暂存 4 个街区候选，满额时优先移除最早未通过复核的一份，否则移除最早的一份。版本变化或重启后候选失效。普通设计的 `planId` 不可混用。
- 确认时重读参与分析的原始区块，数据变化则重新试算。整片只产生一条撤销记录。用 `manage_design` 的 `undo` 或 `redo` 回退或恢复，`save_project` 另行保存。对关联世界仍需独立预检、导出施工包及游戏内确认。

### 复核净宽、树木和道路关联

调用 `inspect_district` 并传 `mode="sidewalkWidth"`、`roadId`。比较 `presetMinimum`、`savedWidth`、`required`、`minimum` 和 `minimumSide`。省略 `clearWidth` 优先使用工程记录，显式传值只改变本次查询。检查 `extent` 是整路 `road`、局部 `frontage` 还是未完成 `incomplete`。坡段另查 `headroom`，不要把净高结果当作整路净宽。普通道路可选 `sidewalkDetail` 的 `corners`、`guide`、`drain` 或 `full`，见[人行道说明](城市绿化与人行道.md)。

只换铺面时传 `street.roadId`、`pavingOnly:true` 和 `paving`，不要更改约束。绿化结果中的 `registeredTrees` 是登记数，`trees` 是最终场景中核实的数量，`treesComplete` 表示复核是否完成。可选 `windowSight:true` 对真实窗位退让。滨水绿化另可传 `landscape.promenade:true`。

独立服务的 `manage_design` 传最新 `revision` 和原道路 `id`，用 `action="detach_street"` 解除关联，或用 `action="rebind_street"` 加 `targetRoadId` 改绑。两者保留原物件，允许整体撤销。桌面使用 **文件 → 街道绿化关联**。已有失联记录的修复提示在 `studio_status.streets[].repair`。

### 参数包与年代

从 `studio_status.generators` 选择[对应类型的生成器](建筑包与街区填充.md)。小区、围墙和步道使用 `estate.generator`，种植、街具和新建自动填充使用顶层 `parameterPack`。首次传 `{"ref":"包编号/生成器编号@1"}`，试算和确认按原版本与内容摘要复核。重复当前年代保留参数，改年代可用 `edit.estate.eraMode` 指定 `keep`、`keepWall` 或 `reset`。切换单院年代不会把修改扩散到其他院落。

### 沿街填充与只读重放

未关联存档的平地工程可按[自动填充示例](建筑包与街区填充.md#沿路自动填充)提交 `area` 和 `fill`。每院住宅 `homesPerEstate` 为 2–12 栋，另有沿街楼上限 `maxFrontages`。每批按 `maxParks`、`maxParking`、`maxActivity` 分配公共空间，三项各为 0–4，省略时各 1。

从 `studio_status.fills` 选择一条记录，使用它的 `area` 和 `"fill":{"from":"<该条记录的 from>","mode":"replay"}` 调用 `plan_district`。返回的 `fill.readOnly=true` 表示只能预览。原批次已经手改或锁定时，请改用 `mode="vacant"` 只补空地。核对候选后可按正常流程确认新增物件。桌面 `submit_district` 将相同的 `area` 和 `fill` 放入 `spec`。

### 新建小区时自动避障

在未关联存档的平地上，先准备一条可见的普通道路。下例沿用[青荫里](住宅小区.md)的场地，南路 `public-south` 从 (−45, 64, 46) 到 (45, 64, 46)，车道宽 7 格、单侧人行道宽 3 格、无路灯。向独立服务的 `plan_district` 提交以下参数。门前中线有一小块禁建区，主门省略 `offset` 让规划器另选门位。

```json
{
  "revision":"<revision>",
  "area":{"minX":-56,"maxX":55,"minY":-64,"maxY":319,"minZ":-42,"maxZ":54},
  "noBuild":[{"minX":-3,"maxX":3,"minY":64,"maxY":66,"minZ":37,"maxZ":38}],
  "counts":{"residential":6},
  "estate":{
    "key":"qingyin-01",
    "boundary":{"minX":-48,"maxX":47,"minZ":-36,"maxZ":35},
    "gates":[{"key":"south-main","side":"south","width":7,"targetRoadIds":["public-south"]}]
  }
}
```

- 一院可设 1–4 扇门，第一扇是主门。每门指定一条目标道路。净宽为 3–15 的奇数且不窄于院内主路。`use` 可选 `pedestrian` 步行门（默认）、`mixed` 混合门或 `vehicle` 车行门。车行门也检查门洞和接驳，但不计为楼栋步行出口。`required` 默认为 `true`，全院至少有一扇必达的步行门或混合门。
- 新建时，`estate.boundary` 和 `estate.anchor` 二选一。例如，删除固定院界后传 `"anchor":{"x":0,"z":0}`，在 `area` 内试选包含该点的院界。最多尝试 32 个布局。核对返回的 `spec.estate.boundary` 和各门位置再确认。重访只能使用已保存的院界。
- 仅新建时自动选位。省略 `offset` 时在指定侧靠近中线搜索，省略 `side` 时默认南侧。若要一并搜索四个方向，将 `side` 设为 `auto`，优先选院外接驳较短的可用门位。显式填写的偏移保持固定，南北侧从院界最小 X 起算，东西侧从最小 Z 起算。
- 搜索会避开保护区、禁建区、已有障碍和其他门柱，核对连接带能否直达指定道路的同高人行道。`area` 要包含院外新铺的接驳段。
- 在 `spec.estate.gates` 读取实际偏移，再查 `estate.exit.gates` 中各门的 `status`、`targetRoadId`、`targetFoot` 和 `buildingIds`。自动选位仍需通过逐楼通行复核。未找到可行位置时，检查禁建区、门距、选区和指定路缘。

### 原位增删彩色门牌

已确认的小区从 `studio_status.estates` 取同一条记录的 `area` 和 `revisit`，只附当前 `revision` 调用 `plan_district`。重勘沿用已保存的门位。取得通过复核的候选后，以下列参数调用 `replan_district`。

```json
{
  "revision":"<revision>",
  "districtId":"<重勘返回的 districtId>",
  "edit":{"estate":{"wall":{"plaques":true}}}
}
```

`plaques` 默认关闭，传 `false` 可撤下门牌。门牌是两侧实心门柱外表面的混凝土色块，按 `gates` 顺序使用红、蓝、黄、绿。启用时可一并修改 `wall.style` 和 `walk.surface`。改用敞开矮绿篱时传 `{"estate":{"wall":{"style":"openHedge","plaques":false}}}` 作为 `edit`。若要移门，另用 `{"estate":{"gateKey":"south-main","gateOffset":56}}`，省略 `gateKey` 即选主门。复核新候选的 `ready`、`diff` 和 `estate.exit`，确认时用最新的 `districtId`。

### 单棵换种

两端的 `studio_status.streets` 和 `studio_status.landscapes` 各列出最近 16 条已确认记录。其中 `objects` 是数量。要查对象编号，可在独立服务原方案试算结果的 `street.objects` 或 `landscape.objects` 中找到 `key` 以 `tree-` 开头的目标条目，取该条目的 `id`。请把下例中的编号换成当前工程的值。

每次换种都重新调用 `plan_district`。将同一条已确认记录的完整 `area` 和原 `street` 或 `landscape` 参数原样传回，顶层另加 `tree`。以下两例分别适用于[青荫里行道树和花荫园](城市绿化与人行道.md)的原始绿化方案。

```json
{
  "revision":"<revision>",
  "area":{"minX":-80,"maxX":80,"minY":-64,"maxY":319,"minZ":-55,"maxZ":85},
  "street":{
    "roadId":"public-south","density":85,"spacing":9,"setback":5,
    "seed":1997,"palette":"mixed","clearWidth":3,"minimumTrees":0,
    "furniture":true,"yard":true
  },
  "tree":{"id":"<街道乔木对象编号>","palette":"banyan"}
}
```

```json
{
  "revision":"<revision>",
  "area":{"minX":-36,"maxX":35,"minY":-64,"maxY":319,"minZ":-28,"maxZ":27},
  "landscape":{
    "kind":"park","targetId":"park-avenue","key":"grove-01",
    "seed":1997,"density":82,"spacing":9,"setback":3,"palette":"mixed",
    "furniture":true,"minimumTrees":2,"clearWidth":2
  },
  "tree":{"id":"<公园乔木对象编号>","palette":"flame"}
}
```

`tree.palette` 选不同于现状的 `camphor`、`banyan` 或 `flame`。仅替换目标树的树种材料，保留原编号、位置和树形。锁定、隐藏或另有手工修改的树受保护。后续整片重种会保留单独换过种的树。不能同时调整范围、铺装或全局参数，也不能用 `replan_district` 追加或继续修改单棵换种。桌面端调用 `submit_district` 时将 `area`、`street` 或 `landscape` 以及 `tree` 一起放进 `spec`，外层传 `revision` 和 `title`。

确认前核对 `ready`、`issues` 和 `diff`，应仅有目标编号出现在 `diff.changed`，`added` 和 `removed` 均为空。独立服务确认后另用 `save_project` 保存。

### 核对证据是否截断

| 返回位置 | 如何读取 |
| --- | --- |
| `plan_district` 和 `replan_district` 顶层 | `issueCount` 为问题总数，`issues` 优先列出错误，最多 128 条。`issuesTruncated` 表示还有未列出的问题 |
| `street` 或 `landscape` | `skippedCount` 为跳过的点位总数，`skipped` 最多列出 32 条。`truncated` 只描述这份点位清单 |
| 联合规划的 `city` | `routeCount` 和 `dependencyCount` 为完整数量，`routesTruncated` 和 `dependenciesTruncated` 分别对应 256 条路线和 512 条依赖的返回上限。路线超过 64 条道路时另带 `roadCount` 和 `roadsTruncated:true`。每项依赖的 `total` 可与最多 32 个 `needs` 对照 |
| 试算的 `estate.exit` | `issueCount` 单独统计院落巡检的问题，最多将其中 32 条合入顶层 `issues`。`truncated` 也会标记超长路径。试算的顶层 `access.buildings` 仅给摘要 |
| `inspect_district` 的 `estateExit` 结果 | `issues` 最多 32 条。开启 `includePath` 后，`access.buildings[]` 的路径最多保留 64 个端点或转折点，超长时 `pathTruncated=true`，仅展示前 60 点和末 4 点。列表或任一路径被截短时 `truncated=true` |

`truncated` 表示返回内容受限，`complete` 表示巡检是否完成。遇到截短路径，不要直连中间缺失的两段。可用 `{"revision":"<revision>","mode":"estateExit","estateKey":"qingyin-01","includePath":true}` 调用 `inspect_district` 核对已确认小区。独立服务另附 `districtId` 可检查对应候选。逐楼对照 `gateKey`、`gateInsideFoot`、`gateOutsideFoot`、`target` 和 `distance`，路径点数不能用作步行距离。

通过 `validate_design` 检查道路变更时，`districtAudit.estateRoads` 列出受影响院落数量、复核结果和问题点。改路、移除道路或叠加同层新路都可能改变院门通行。必达出口失效或证据不足时，先修复道路再提交。

封闭院墙即使墙体完好，也可能有台阶或搭桥形成绕行。若 `issues` 出现 `code="BOUNDARY_LEAK"` 且 `cause="WALL_CROSSING"`，可按 `point` 和 `blockerId` 定位院墙外侧的落脚支撑。敞开矮绿篱不做封闭性检查。

## 自然语言与局部重算

复制[合成河岸工程](examples/v0.6-site.mcs)到 MCP 工作区，打开后读取 `studio_status` 的工程版本。每一步均使用当前版本。可先通过 `interpret_district` 查看中文理解结果。

```json
{
  "revision": "当前工程版本",
  "prompt": "沿河建一片九十年代工业区。仓库靠货运路，工人住宅靠东，沿街放几间商铺。保留旧厂房和河岸绿带，别堵住原来的入口。",
  "base": {"area":{"minX":-224,"maxX":223,"minY":-64,"maxY":319,"minZ":-144,"maxZ":143}}
}
```

1. 检查 `questions` 和 `summary`。有待补问题时不会返回 `spec`。独立服务默认在本地解析中文，也可用 `reply` 传入由客户端取得的模型 JSON 字符串。仅接收[声明的参数](../src/urban/intent-reply.ts)，模型不能提供节点坐标、方块列表或工程命令。
2. 将 `spec` 中的字段与 `revision` 并列传入 `plan_district`。`zoning` 为每种用途指定 `west`、`east`、`north`、`south`、`main` 或 `any`。前四项要求整块地在相应半区，`main` 优先临主路。`styles` 按 `road`、`warehouse`、`residential`、`shop` 引用 `{"id":"industrial-90s","revision":1}` 这样的预设。使用 `list_styles` 获取当前可用版本。手填完整参数可省略理解步骤。
3. 检查 `ready`、`roads`、`lots`、`access`、`shortfall`、`issues`、`construction` 和 `batches`。有备选路网时 `alternatives` 列出通行、目标缺额、可用地块面积及全宽挖填量。`selected` 标出采用的路网。`issues` 最多返回 128 条，优先返回错误，`issueCount` 为总数。
4. 在已通过的候选上调用 `interpret_district`，传 `revision`、`districtId` 和 `prompt: "只把东侧住宅改得更疏"`，此时省略 `base`。核对返回的 `edit` 后，调用 `replan_district`。下面是相应的手动参数。

```json
{
  "revision": "当前工程版本",
  "districtId": "试算返回的候选编号",
  "edit": {
    "area":{"minX":0,"maxX":223,"minY":-64,"maxY":319,"minZ":-144,"maxZ":143},
    "uses":["residential"],"counts":{"residential":7},"gap":8,
    "lockAreas":[{"minX":-224,"maxX":-1,"minY":-64,"maxY":319,"minZ":-144,"maxZ":143}]
  }
}
```

5. 调整范围和锁框以地块为单位，Y 的上下界必须和原选区相同。`counts` 是整片目标，包含保留的建筑。`lockLotIds` 使用 `lots[].id`，省略锁定参数会继承上次的锁，传空数组可清空对应锁。可局部更改 `gap`、`seed`、`styles` 或 `excludedLotIds`。`removeRoadIds` 使用 `roads[].id`。涉及依赖时先读 `diff.affected`，经作者同意后在**上一份合格方案**重试并指定 `rebuildAffected: true`。必要主干路、锁定或越界的依赖仍不得移除。
6. 使用新 `districtId` 核对 `diff.added/changed/removed/retained` 和整片通行。`apply_district` 需要 `confirm: true`。一次 `manage_design` 的 `undo` 可恢复规划前状态。不要用多次 `apply_design` 拼接。打开原工程时建议用新路径 `save_project`。平地导出 `export_design` 时可传 `"format":"world","spawn":{"x":0,"z":4}`，仅用于生成新世界。

最多规划 128 栋新建筑。每批含联动展开最多 32 项、预计 100 万格、试写 125 万次。先在私有草稿叠加，再分组巡检入口，全部通过后才可提交。缺少地形、过期版本、缺失材料、失败或取消不能保留已完成批次。候选编号和本轮设置的锁仅在复核期间有效。已确认的联合规划可随工程保存地块、局部参数和依赖关系。

## 自然地貌与城市联合规划

### 从原场地试算

以[南汀机厂原场地](examples/v0.9-city-site.mcs)的副本为例。独立服务通过 `open_project` 打开工程，桌面端由作者打开并分享。可向任一端的 `interpret_district` 提交以下参数。

```json
{
  "revision":"<revision>",
  "prompt":"北边做低缓山丘。让一条宽窄变化的河从西北流向东南，内弯留沙滩。沿河修滨河大道和步道，南侧建九十年代工业区。主干道接外部公路，支路通到厂门。住宅之间留小巷和绿化，保留旧厂房与现有入口。",
  "base":{
    "area":{"minX":-224,"maxX":223,"minY":36,"maxY":155,"minZ":-144,"maxZ":143},
    "counts":{"warehouse":18,"residential":10,"shop":4}
  }
}
```

先看 `questions`、`summary` 和 `defaults`。要求保留原河但找不到贯通水系、同时要求保留和开挖、同名道路无法区分或新河缺少出入口时，先澄清再重新理解。两端均可离线运行。`prompt` 最多 4,096 个字符，可选的 `reply` 为最多 16,384 个字符的模型建议 JSON 字符串。模型可建议[水位、河宽、群系及道路等级等参数](../src/city/intent-params.ts)，不能指定河道坐标、来源图层、对象锁或写入指令。

独立服务将理解结果的 `spec` 展开，与 `revision` 并列传给 `plan_district`。以下手填请求可直接复现同一方案。接点引用原工程的两条接入路，`keepIds` 保留旧厂房。

```json
{
  "revision":"<revision>",
  "area":{"minX":-224,"maxX":223,"minY":36,"maxY":155,"minZ":-144,"maxZ":143},
  "connections":[{"x":13,"y":64,"z":-132,"roadId":"north"},{"x":-212,"y":64,"z":82,"roadId":"west"}],
  "counts":{"warehouse":18,"residential":10,"shop":4},
  "keepIds":["old-building"],
  "seed":1997,
  "zoning":{"warehouse":"west","residential":"east","shop":"main"},
  "styles":{"warehouse":{"id":"industrial-90s","revision":1},"road":{"id":"industrial-90s","revision":1}},
  "city":{
    "water":"new","minWidth":12,"maxWidth":24,"waterY":62,"depth":4,"bank":5,
    "hills":12,"trees":22,"beach":true,"biomes":true,
    "boulevard":"L2","street":"L4","walk":true,"required":true
  }
}
```

省略 `city` 沿用普通街区规划。使用 `city` 时按[参数定义](../mcp/district-schema.cjs)和[场地校验](../src/city/spec.ts)选择以下字段。

| 字段 | 用法 |
| --- | --- |
| `water`、`river` | `water` 必填。`new` 新建，`existing` 保留现有河床及水源，`none` 不安排水系。新河可省略 `river` 使用默认控制线，或手填 2–64 个选区内的 `{x,z}`。X 严格递增，首尾分别在西、东边界。其余模式不填控制线 |
| `minWidth`、`maxWidth`、`waterY`、`depth`、`bank` | 新河宽 2–96 格，最大值不低于最小值，水位在选区 Y 范围内，深度 1–32 格，岸宽 1–16 格 |
| `hills`、`trees`、`beach`、`biomes` | 低丘相对高度 0–64 格，树冠目标覆盖率 0–100%，0 关闭对应生成。沙滩、群系分别开关。`waterBiome`、`bankBiome`、`hillBiome` 须在当前群系目录内 |
| `boulevard`、`street`、`walk`、`required` | 滨河大道选 L2 或 L3，街道选 L3–L5，`walk` 控制步道。`required` 默认开启，未达到建筑目标时阻止确认 |
| `source` | 选区内仅有一个可见高度图或地层时自动绑定。可显式引用来源及配方修订，如松沙港的 `{"id":"city-banded-ground","revision":2,"recipeId":"city-banded","recipeRevision":2}`。修订必须和当前图层一致 |

### 核对候选

南汀机厂的自动方案共 29 批、68 个新增对象。`access.passed=33` 含旧厂房，`city.routes` 的 37 条货运、步行等路线均可达。确认前检查 `ready`、`shortfall`、`access`、`construction` 和 `issues`。[独立服务的报告](../mcp/district.ts)按以下方式截取明细，不传出完整区块、地貌栅格或图层调色板。

| 结果 | 复核要点 |
| --- | --- |
| `city.stages`、`city.before`、`survey`、`city.layers` | `site → land → banks → network → lots → buildings → finish` 对应场地、地貌、岸带、道路、地块、建筑和最终复核。比较原场地和设计后勘测数据。图层含编号、变化量、群系、区块及批次数 |
| `city.scores`、`city.decisions`、`city.variant` | 逐项查看备选布局及同序的[取舍说明](../src/city/comparison.ts)。`selected` 标记选中项，`variant` 从 0 起算。每个备选的 `reasons` 最多列出 16 条错误 |
| `city.routes` | 最多列出 256 条路线，每条最多列出 64 个经过的道路编号。结合 `mode` 和 `reachable` 检查货运与步行通路 |
| `roads`、`city.dependencies` | 每条分级道路的 `points` 最多列出 64 个控制点，`controls` 为总数，`spans` 最多列出 32 段。依赖最多列出 512 项，每项 `needs` 最多 32 个编号，`total` 为该项依赖总数 |
| `issueCount`、`issues` | 问题按错误优先取前 128 条。结合 `stage`、`id`、`point`、`message` 和 `suggestion` 定位问题。截取后的数组长度不能替代总数或 `ready` |

例如向独立服务的 `inspect_district` 提交以下参数，可查旧厂房和第一栋新仓库的入口路径。该请求不改变工程版本。

```json
{"revision":"<revision>","districtId":"<districtId>","ids":["old-building","urban-lot-s--45-60-64"],"radius":32,"includePath":true}
```

### 重开工程与原位续编

从[南汀机厂自动方案](examples/v0.9-city.mcs)继续编辑，或在独立服务运行 `apply_district` 并 `save_project` 另存后，再用 `open_project` 打开。调用 `studio_status`，从 `cityPlans` 选取一条记录。两端最多列出最近 16 条含地块明细与对象摘要的记录，每条含 `revisit`、`area`、`seed` 和 `objects`。旧工程没有这些明细时仍可打开，需要回到原场地重新规划。

1. **重勘原址。** 将记录中的 `revisit` 和完整三维 `area` 连同当前 `revision` 传给独立服务的 `plan_district`。下面是南汀机厂的实际值。不同工程可能使用相同的首对象编号，请从当前工程读取。此步不能夹带数量、改级、替换对象清单或旧的候选编号。

```json
{
  "revision":"<revision>",
  "revisit":"city-hills-west",
  "area":{"minX":-224,"maxX":223,"minY":36,"maxY":155,"minZ":-144,"maxZ":143}
}
```

2. **取得新候选。** `revisit` 只定位保存的规划。重勘会重新读取来源、复核依赖和通路。未经修改的示例应通过 33 个入口，`diff.retained` 有 68 项，变化 0 项。用返回的 `districtId` 进行局部重算。也可在原场地首次试算通过后直接使用该次的 `districtId`。

3. **疏化东侧住宅。** 调用 `replan_district`。下例锁定西侧和一栋指定仓库，复现[疏化版](examples/v0.9-city-sparse.mcs)。要锁定全部 18 栋新仓库，可先用 `interpret_district` 传同一 `revision`、`districtId` 和 `prompt: "锁定仓库和西侧区域，只把东侧住宅从 10 栋减至 7 栋、楼距改为 8 格。"`，核对返回的 `edit.city.lockIds`，再将整份 `edit` 交给 `replan_district`。

```json
{
  "revision":"<revision>",
  "districtId":"<districtId>",
  "edit":{
    "area":{"minX":0,"maxX":223,"minY":36,"maxY":155,"minZ":-144,"maxZ":143},
    "uses":["residential"],"counts":{"residential":7},"gap":8,
    "lockAreas":[{"minX":-224,"maxX":-1,"minY":36,"maxY":155,"minZ":-144,"maxZ":143}],
    "city":{"lockIds":["urban-lot-s--45-60-64"]}
  }
}
```

4. **复核和保存。** 本例保留 44 项、变化 9 项、移除 15 项、新增 2 项，余下 30 个入口均可达。取得作者确认后，用**局部重算返回的新编号**调用 `apply_district`，传 `{"revision":"<revision>","districtId":"<newDistrictId>","confirm":true}`。本次返回 `reviewed=55`、`added=2`、`removed=15` 和 `saveRequired=true`。原街区在原位置更新，保留其他对象和书签。将响应中的新 `revision` 传给 `save_project`，可指定新路径另存。一次撤销可恢复原来的 72 个工程对象。

### 锁定与手工修改

- **候选内的锁**　`edit.city.lockIds` 和 `unlockIds` 分别追加和解除对象锁，各最多 4,096 个候选对象编号。同一编号不能同时出现在两组中。省略时沿用原锁，当前集合见 `city.locks`。另用 `lockLotIds` 锁地块、`lockAreas` 锁范围。侵犯锁区或越出局部范围会报告 `CITY_LOCK`。
- **水系和道路调整**　`edit.city.params` 只填待调整的联合规划参数。将 `{"city":{"params":{"waterY":65}}}` 作为南汀机厂的 `edit`，会返回 `city-water` 错误并阻止确认。单独改级用 `{"city":{"grades":[{"id":"city-main","grade":"L5"}]}}`，每次至多 128 条，同一道路不能同时移除和改级。复核失败时检查 `diff.affected`，从上一份 `ready=true` 的候选重试。
- **确认后的手工修改**　系统保留手改的路面材料和单栋楼参数。若再次改级或重新分配地块将覆盖这些修改，`CITY_MANUAL` 会指出对象和坐标，且 `ready=false`。手改保护随工程重开继续生效，候选的 `unlockIds` 不能解除它。
- **须先核对工程的情况**　原规划成员已删除、隐藏、锁定、手工拆分或顺序变化，后加可见图层与街区水平范围重叠，或原地层来源缺失、隐藏时，重勘会报错，原工程保持不变。先在副本中核对图层，再决定恢复改动或从原场地另建方案。详见[重勘保护用例](../tests/city-revisit.test.mjs)。

### 桌面协作端提交

桌面端 `studio_status` 的 `mode` 为 `review-only`。`interpret_district` 可沿用编辑器当前选区，也可在 `base.area` 指定范围。作者已框选时，规划范围须落在选区内。`submit_district` 要求 `revision`、`title` 和嵌套的 `spec`。新建时传完整规划参数，重勘时按下例仅在 `spec` 中放 `area` 和 `revisit`。

```json
{
  "revision":"<revision>",
  "title":"南汀机厂 · 重勘原址",
  "spec":{
    "revisit":"city-hills-west",
    "area":{"minX":-224,"maxX":223,"minY":36,"maxY":155,"minZ":-144,"maxZ":143}
  }
}
```

提案返回 `proposalId`，用 `proposal_status` 查询处理结果。各类待审提案合计最多 3 份，同一份待审街区参数再次提交会返回原回执。作者在编辑器内试算、局部调整、确认或拒绝。工程或选区变化后，待审提案会标记为 `stale`。切换工程或断开连接会清空待审队列。

桌面端不接收独立服务的 `districtId`，也没有 `plan_district`、`replan_district`、`apply_district`、`cancel_district` 或文件保存、导出与施工工具。`inspect_district` 仅检查当前草稿。作者接受后重新读取 `studio_status` 并核对实际对象，再进行下一步。

## 管理工程风格

`list_styles` 分页读取内置示例和最多 256 个工程预设。顶层 `revision` 是工程版本字符串，嵌套在 `ref` 里的 `revision` 是风格修订号。改名和更新会增加修订号。预设是可复用的外观参数，实际对象独立保存套用后的值。

| 工具 | 参数与结果 |
| --- | --- |
| `edit_style` | 传工程 `revision` 和 `action`。新建用 `create` 加 `draft`，从可见道路或建筑提取用 `extract` 加 `objectId` 和 `name`。复制和改名用 `copy` 或 `rename` 加 `ref` 和 `name`。更新用 `update` 加 `ref` 和完整 `draft`，删除用 `delete` 加 `ref`。内置风格仅可复制 |
| `preview_style` | 传工程 `revision`、`ref` 和 `target`，后者只填 `id` 或 `area`。可另传 `excludeIds`。检查 `affected`、`materials`、`issues`、`skipped` 与 `changes`。每轮最多涉及 4,096 个对象，变更、问题和跳过明细各展示前 128 条 |
| `apply_style` | 仅接受 `ready` 为真的预览。带工程 `revision`、`previewId` 和 `confirm: true`，复核底图后一次写入草稿 |
| `cancel_style` | 传工程 `revision` 和 `previewId`。会话只留最近四份风格预览。取消、工程版本变更或服务重启后需重新生成 |

以下请求可用于 `preview_style`。单体试用时可改用 `"target":{"id":"old-street"}`。回退和重做使用 `manage_design`，另行调用 `save_project` 保存。

```json
{
  "revision":"当前工程版本",
  "ref":{"id":"industrial-90s","revision":1},
  "target":{"area":{"minX":-112,"maxX":111,"minY":-64,"maxY":319,"minZ":-96,"maxZ":95}}
}
```

新建和更新的 `draft` 须有 `name`、`appliesTo` 和适用的 `building` 或 `road`。支持字段见[风格类型](../src/styles/types.ts)。例如 `{"name":"砖砌车间","appliesTo":["warehouse"],"building":{"wall":"minecraft:bricks","facade":"masonry","finish":"industrial"}}`。未知模组材质可写入预设，套用前必须能在当前方块目录验证。

## 街区通行巡检

`validate_design` 对有效候选的受影响入口做快检，核对门内通道、门槛和门外支撑与净空。已配置门廊时还会沿平台、直梯检查到梯脚。即使只新增一面墙，也会检查附近既有住宅。`districtAudit.entryOnly=true` 时，`errors` 是必达入口确定受阻的建筑数，`affectedIds` 最多列出 32 栋。状态 `not_run` 表示没有受影响入口，`partial` 需要分区或补读，`complete` 仅表示快检完成。独立建筑的普通封门仍可作为入口提示处理。带台基的楼体、平台和梯段下两层支撑按最终叠层核验，若缺失、积水或无法核实，试算与提交都会受阻。

**已确认小区** 额外检查受影响院落的几何归属、每扇必达门和住宅通路。查看 `districtAudit.estateRoads.issues` 中的院落、门或楼、原因及坐标。普通改台基会得到 `ESTATE_GEOMETRY`。请先按 `studio_status.estates` 返回的 `area`、`revisit` 调用 `plan_district`，再调用 `replan_district`，传 `"edit":{"estate":{"home":1,"plinthHeight":1}}`。核对结果后用 `apply_district` 确认。移除、选区写入、改路和更换方块物性也要经过复核。

**有意封门** 仅限原本正常的小区单独新增已知实心构件，构件须在门洞内且无其他错误。

1. 独立服务的 `validate_design` 返回 `valid:false`、`requiresEstateClosureConfirmation:true` 和 `planId` 时，先用 `inspect_district` 指定该 `planId`、`mode:"estateExit"` 和 `estateKey`，查看受影响住宅。直接提交操作或只传编号都会被拒绝。
2. 确认失去通行是预期效果后，才可用 `apply_design` 传 `{"revision":"<revision>","planId":"<planId>","confirmEstateClosure":true}`。确认只对这份未过期候选有效。桌面服务则通过 `submit_design` 的 `requestEstateClosure:true` 请求用户在界面勾选并确认，服务不能代为批准。
3. 在 `studio_status.estates` 中查看 `pendingClosure:true`。首次保存带此标记的工程须另存。独立服务可用 `manage_design` 的 `action:"remove"` 和封挡编号数组 `ids` 移除封挡。复核通过后标记自动消失。撤销修复时可从 `historyWarning` 查看恢复的问题。

要查通路，调用只读工具 `inspect_district`。例如，先用 `validate_design` 试算住宅门外的墙体，再用墙体计划编号和原住宅 ID 检查候选。

```json
{
  "revision":"<revision>",
  "planId":"<planId>",
  "ids":["<buildingId>"],
  "radius":16,
  "includePath":true
}
```

- 独立服务指定 `planId` 或 `districtId` 其一来检查候选，两者均省略时检查当前草稿。巡检不会消费计划或改变版本。版本过期、计划被淘汰需重新试算。桌面 MCP 只读当前草稿，候选在编辑器复核面板中检查。
- `ids` 接受 1–32 个可见对象编号，联动子项解析到主体并去重。也可改用六个坐标字段的 `area`，框选任一门洞或门外通道上的脚位。命中一扇门会检查整栋楼的全部入口。框内没有参数化入口时可列出命中的独立投影。空结果不代表通行。
- 多门楼或启用门廊的楼在 `buildings[].entries` 逐门返回 `key`、`required`、`status`、`minWidth`、`openWidth` 及路径结果。用 `issues[].entryKey` 定位问题。建筑的通行结论按必达门汇总，可选门受阻会单列警告。同一宽门按最大连续净宽判断，默认至少 1 格。
- 普通人行道和分级步道按最终路面归属识别。同一高度的交汇会检查道路等级是否允许步行接入。立交分层独立判定。禁止通行时可查看 `blockerId` 和 `roadId`，归属资料不全会提示 `UNKNOWN_ROAD`。过街线可供穿行，单独的过街线不算人行道目标。
- `radius` 为 4–64，默认 16。每个门外落脚点向外扩展搜索，脚部高差最多 ±4 格。目标为道路合并后仍归属道路的人行道。按四邻域取最短路，支持常规实心方块、可开木门及有净空的直楼梯，禁止跳墙和斜穿。距离从门外第一格算起，已位于目标时为 0。可选 `includePath` 返回最多 64 个转折与端点。
- `scope` 为 `draft` 或 `candidate`。`buildings` 按建筑返回 `entry`、`start`、`target`、`roadId`、`distance` 和采样 `bounds`。`issues` 提供坐标 `at`、状态 `state`、来源 `source`、责任对象 `blockerId` 和建议。覆盖入口时可附 `previousId`。最多返回 32 条问题，详见 `issueCount` 与 `truncated`。
- `summary` 分别计数。已证实有路为 `pass`，堵门、缺支撑或已知封闭为 `fail`，缺块、形状不明或搜索受限为 `unknown`，没有入口资料或可识别人行道为 `not_applicable`。双扇门部分受阻会提示 `ENTRY_PARTIAL`。已知路径通过时，远处缺块仍可能使 `complete=false`。
- `stats` 报告读取区块、缺块、采样、设计写入及搜索出队数。每次最多 128 个详细区块、50 万采样、50 万次叠加写入、10 万出队节点。超限时缩小半径或分批巡检。街区巡检不替代施工冲突预检。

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

应用成功后返回 `applied`、对象 `ids`、联动组 `groups` 和新版本。`ids` 按受影响对象在工程中的顺序排列，同一对象多次编辑仅出现一次。提交 `planId` 沿用试算返回的编号。

- **道路与建筑**　`road.add` 按中心线生成道路，`edit` 的 `set.pointEdits` 仅修改指定路点。`floorRanges` 批量设置标准层，`floorPlans` 覆盖个别楼层。
- **自定义结构**　`structure.add` 的 `boxes` 以局部坐标表示长方体，重叠部分以最后写入的方块为准。
- **边界与重叠**　选区须完整包含对象修改前后的边界。保护区和对象锁限制修改。重叠警告需结合路口等预期交叉位置复核。
- **撤销历史**　最多保留 12 步，大型资源导入会缩短历史。关联世界的施工记录变更会清空撤销历史。

### 沿斜街旋转建筑

普通建筑的 `building.add.rotation` 和 `edit.set.rotation` 接受任意有限数值，单位为度。带台基或门廊的建筑和联动商住楼仅支持 90° 的整数倍。从上方看，正值顺时针，0° 时正门朝南，90° 时朝西。负角度和超过一圈的角度都按 360° 归一化。例如以下商铺的 `-38.8` 保存为 `321.2`。

```json
{"revision":"<revision>","operations":[{"type":"building.add","style":"shop","x":-32,"y":64,"z":-16,"width":17,"depth":13,"floors":3,"rotation":-38.8}]}
```

`width` 和 `depth` 是旋转前的面宽和进深，`x,z` 始终定位旋转后包围盒的最小角。角落可能没有方块。若要保持门口对准同一段人行道，改角度后可在同一个 `edit.set` 中调整 `x,z`。先用 `validate_design` 检查新范围和入口，再用 `read_object` 查看应用后的角度和边界。

`inspect_building` 的楼层平面和家具坐标沿用建筑局部方向。斜向墙面在方块网格上呈阶梯状，门、楼梯等方块朝向受游戏支持的方向限制。指定 `level: 0` 时，斜向建筑的 `plan.frontVector` 给出正面朝向，`plan.worldEntrances` 列出首层门格的世界坐标 `x,z` 和向外一步的偏移 `dx,dz`。可用 `read_blocks` 核实门口净空。

`prefab.add`、`structure.add` 和独立投影的 `edit` 仍只接受 0、90、180、270 度。建筑角度不改变工程格式编号，但仅支持四个朝向的旧客户端会拒绝打开含斜向建筑的工程。需要兼容旧版时请另存副本。

### 建筑与附属构件联动

要放置沿街商住楼，请使用 `template: "china-millennium"` 和 `variant: "shop-house"`。也可直接在 `building.add` 传入 `"assembly":{"recipe":"shop-house","version":1}`。每组包含主体和一件门面投影，占两项操作额度。默认六层，支持 2–17 层、25×13 住宅、入口偏移 +10，限直角旋转。降层保留已编辑的装修，增层补齐新住宅。覆盖依次执行 `resetFloors`、`floorRanges` 和 `floorPlans`，`details: []` 明确清空摆件。首层保持零售用途及五条通道。

**独立住宅** 的 `entranceDesign.base.kind` 支持 `solid`、`piers`、`stepped`、`retaining` 和 `basement`。后四种只在未关联存档的草稿地面或设计地形上采样。传 `base.plinthHeight` 设置 1–4 格高度，`base.maxCut`、`base.maxFill` 分别限制切方和填方。门廊 `porch.approach` 可设为直梯 `straight`、折返梯 `switchback` 或半砖坡道 `ramp`。参考[独立住宅的基座与入口](住宅小区.md#独立住宅的基座与入口)设置净空和预算。用 `inspect_building` 检查当前住宅的 `foundation`。

**给第二间店单设门廊**　在地面 Y 为 64 的空白工程中，用 `studio_status` 返回的当前版本替换 `<revision>`，将以下参数传给 `validate_design`。整楼台基高 3 格，省略 `y` 时首层地板为 Y 67。第二间店的平台深 4 格，直梯 3 级，含梯脚共需预留 8 格。

```json
{
  "revision": "<revision>",
  "operations": [
    {"type":"road.add","points":[[-40,64,18],[40,64,18]],"width":7,"sidewalk":6,"lamps":false},
    {
      "type":"building.add","x":-12,"z":-12,
      "assembly":{"recipe":"shop-house","version":1},
      "entranceDesign":{
        "plinthHeight":3,
        "porch":{"width":5,"depth":2,"stairWidth":3},
        "entries":[
          {"key":"shop-2","required":false,"porch":{"width":3,"depth":4,"stairMaterial":"oak_stairs"}}
        ]
      }
    }
  ]
}
```

把试算返回的 `planId` 和 `groups[0].rootId` 用于[街区通行巡检](#街区通行巡检)，将主体编号放入 `ids`。本例的四扇铺门 `shop-1` 至 `shop-4` 和住宅主门 `main` 均可到达人行道。五门默认必达，只有铺门可设 `required:false`。即使标为可选，首层家具仍须避开店内通道。

每门的 `porch` 将未填字段从共用门廊复制一次，后续独立保留。相邻平台不得重叠。编辑前用 `read_object` 读出主体，在 `edit.set.entranceDesign` 提交完整配置。删除某门的 `porch` 可恢复共用设置，保留该门的 `required:false` 可继续将它设为可选门。首次引入独立门廊或可选门时请另存新文件。商住楼解除联动前须先传 `"entranceDesign":null` 关闭整楼台基和门廊。

启用 `--skills china-millennium` 后，使用默认模板新建家属楼。省略 `variant` 即可得到原来的六层外观。

```json
{"revision":"<revision>","template":"china-millennium","origin":{"x":0,"y":64,"z":0}}
```

在 `groups[0]` 中取 `rootId`，把它作为建筑的 `id` 修改。家属楼主体支持任意角度，正面和东侧构件随主体一起旋转，保留每个槽位的 `childIds`。可一次撤销。

```json
{"revision":"<revision>","operations":[{"type":"edit","id":"<rootId>","set":{"floors":3,"rotation":90}}]}
```

也可直接在 `building.add` 指定 `"assembly":{"recipe":"cn-residence","version":1}`，无需启用模板。限 25×13 的 `residential`、居中入口 `doorOffset=0`。每组按展开后的 3 个对象计入 32 项上限。主体和构件都检查选区、保护区和生成量。更改宽深、入口偏移或建筑类型会触发 `ASSEMBLY_UNSUPPORTED_EDIT`。

`list_objects` 与 `read_object` 提供主体的 `assembly.slots` 和投影的 `binding.parentId`、`binding.slot`。`bounds` 仍为单体范围，`read_object` 另给 `groupBounds`。需要单独修改外挑件时，先用 `manage_design` 提交 `{"revision":"<revision>","action":"detach_group","id":"<rootId>"}`。解绑保留当前方块和编号，支持撤销。

`studio_status` 和 `save_project` 的 `format` 表示当前草稿的保存格式。含联动的工程写入 `mc-map-studio-2`，旧客户端无法读取。旧工程首次加入 `shop-house` 配方或保存 `frontage-v1` 联合规划参数时必须另存新文件，即使格式号没有变化。没有联动和自然图层的普通方块工程保存为 v1。包含自然图层或群系施工记录的工程保存为 `mc-map-studio-3`，从早期版本升级时必须指定不同的新路径。包含分级道路时改用 `mc-map-studio-4`，首次升级也要另存。旧档不会自动认领附近投影。联动规则内置，关闭技能后仍可编辑。重开时若规则未知、绑定损坏或几何快照不一致，程序会拒绝加载。

## 技能与材料

独立 MCP 与桌面协作端均在 `studio_status.packs` 返回已启用的扩展包编号、版本和可选命名空间。提供 `namespace` 的包还返回 `rulesLoaded`，只有当前实际选中的材料规则来源为 `true`。启用包后即使其材料规则未被选中，仍可按授权使用设计文档。旧字段 `adapters.namespaces` 和 `adapters.warnings` 继续提供当前材料规则和加载提示数。通过 `list_skills` 查询已分享的设计文档，`packId` 表示来源。安装[扩展包](扩展包.md)后独立服务需重启，新文档必须通过 `--skills` 明确授权。`search_blocks` 可按中文别名查找候选，使用 `registeredOnly: true` 核对注册状态。

独立服务内置 17 份技能，默认启用 13 份。下列四份建筑预设默认关闭。`--skills building-design,irregular-building` 可同时启用整楼布局和异形建筑。该选项替换默认列表，同时启用的其他技能需在同一列表中指定。

| 预设 | 分类 | 适用场景 |
|---|---|---|
| [irregular-building](../packs/architecture/irregular-building.md) | 整栋建筑 | 弧墙与穹顶、楔形斜墙、波浪屋面、庭院退台、扭转楼板，附[五馆巡览工程](examples/v0.9-irregular.mcs) |
| [facade-depth](../packs/architecture/facade-depth.md) | 外墙与屋顶 | 针对平直墙面设计退窗、跨层边框、入口雨棚和转角折檐，附三层阅览室 |
| [china-millennium](../packs/china-city/china-millennium.md) | 整栋建筑 | [18 套建筑示意](千禧年建筑.md)，含折翼、连桥、围合内院、学校和住宅组团、体育馆、双塔、广场与小建筑 |
| [china-districts](../packs/china-city/china-districts.md) | 整栋建筑 | [8 套连片街区和独立的榕荫路](大陆街区图册.md)，含沿街底商、大厦、住宅小区、厂区和校园 |

四份预设均为通用技能，可通过 `mod: "vanilla"` 筛选。模板仅依赖原版方块。千禧年模板中，默认家属楼和 `shop-house` 支持联动。其余变体、林荫商住整街及旧静态楼的独立外挑件仍需单独移动或重排。读取模板时可查看 `editScope`。已有建筑的局部改造可仅读取指南，无需放置整栋建筑。

默认启用的 [通用街景](扩展包.md#通用街景) 可用 `{"template":"street-layout","variant":"boulevard","origin":{"x":0,"y":64,"z":0}}` 试算林荫主街。用 `sidewalk` 补已有道路的一侧，用 `court` 放置步行前庭。省略 `variant` 沿用河岸支路和杂货铺。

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

技能含多个模板时，`list_skills` 和 `read_skill` 返回的 `variants` 仅列出默认模板之外的编号。读取较长模板时，如有 `nextOffset`，将它作为下一次请求的 `offset`，拼接各页 `markdown` 后再解析 JSON。

`irregular-building` 的五套模板均以南侧入口步道中心的地板格为原点，范围含两端。用 `validate_design` 试算扭转塔可传 `{"revision":"<revision>","template":"irregular-building","variant":"twist","origin":{"x":40,"y":64,"z":0}}`。每栋由一项 `structure.add` 生成，落位后按投影移动或旋转。需要改跨度、角度或楼层时，先取模板重排 `boxes`。落位后用 `read_blocks` 核查门洞和楼梯。

| `variant` | [方块模型](images/irregular-building.png) | X | Y | Z |
|---|---|---|---|---|
| 省略 | 椭圆穹顶天文馆 | −11…11 | 0…13 | −21…0 |
| `wedge` | 楔形斜街展厅 | −13…13 | 0…14 | −28…0 |
| `wave` | 双峰波浪顶市集 | −16…16 | 0…11 | −21…0 |
| `terrace` | 双翼退台阅览馆 | −14…14 | 0…11 | −26…0 |
| `twist` | 五层扭转观景楼 | −10…10 | 0…25 | −22…0 |

`china-millennium` 默认模板为家属院单元楼。下表为其中三套模板的相对坐标范围，包含两端和外挑件。图册列出[全部 18 套模板的编号、原点和占地范围](千禧年建筑.md#落位范围)。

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

### 大陆街区

使用 `--skills china-districts` 单独启用。省略 `variant` 放置北苑会展城。其他编号为 `electronics`、`workers`、`garden`、`mill`、`industrial`、`middle`、`university`、`shaded`。一次请求放置一片，建议先试算并检查 `districtAudit` 和 `inspect_district`，再按返回的 `planId` 和当前 `revision` 应用。

```json
{"revision":"<revision>","template":"china-districts","variant":"mill","origin":{"x":0,"y":64,"z":-192}}
```

榕荫路 `shaded` 的原点是十字路口地面。单栋楼使用 `china-millennium` 下的 `shop-house`。原有八区的原点位于南侧大道中心线，建筑向北展开。相邻地块向东加 224 格、向北减 192 格。街道端部会重叠，相接时由路网合并。地块边界、楼高、连片工程和分批导出范围见[街区图册](大陆街区图册.md#拼接与分批施工)。

读取 `{"name":"china-districts","part":"template","variant":"mill"}` 时按响应的 `nextOffset` 继续请求，将各页 `markdown` 依次拼接后解析 JSON。桌面端和独立服务均使用 `part: "template"`，试算及提案用 `template: "china-districts"`。旧版桌面参数 `exercise` 可兼容读取及提交，请勿与 `template` 混用。只需放置时可直接使用模板名和编号，省去分页读取。

### 自定义技能

推荐在[扩展包](扩展包.md)的 `documents` 中声明设计文档。旧版自定义技能仍可位于工作区的 `skills/<name>/SKILL.md`，需在启动列表中显式启用。`name` 必须与目录名一致，仅含小写英文字母、数字和短横线。格式示例见[方块小镇道路规范](../packs/yuushya/yuushya-roads.md)。

- **模板定义**　`mapstudio` 代码块定义默认模板，附加模板的代码块标签为 `mapstudio <编号>`，如 `mapstudio landmark`。编号遵循技能名格式，不得重复或使用 `default`。
- **读取范围**　每个展开后的模板独立包含 `anchor` 和 `operations`。指南不包含模板代码块。
- **内置街区引用**　可用 `{"anchor":"center","district":"convention"}` 引用北苑会展城。其他街区及单栋商住楼的 `district` 值与各自的 `variant` 一致。同一文档内每个街区只能引用一次。引用只接受这两个字段，不能传入路径或外部资源。读取模板时仍返回常规操作，放置时仍经过规划器校验。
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

`export_design` 通过 `revision` 和 `format` 指定工程版本与输出类型。`dryRun=true` 仅预检，不写文件。实际导出需指定新的目标路径 `path`。`area` 限定空间范围，`id` 限定单个对象或整个联动组。传主体或任一子项会得到相同的组范围。显式裁剪时留意 `warnings`。投影只保存方块，新世界同时保存群系，继续编辑联动参数需保存 `.mcs`。

单组施工包还会检查各成员持有的旧坐标。缩层和移动时按首包前的原值恢复，保护区、选区外和已由其他设计接管的位置保留历史。由其他对象接管的坐标需要通过对应对象或全工程导出处理。删除整组后请导出包含旧位置的全工程施工包。

| `format` | 行为 |
| --- | --- |
| `world` | 将平地工程自动分批编译到同一个 Java 版 1.20.1 新世界目录，`batches` 返回批次数。含出生点最多 8,192 个区块，预计存档最大 256 MiB |
| `schem` | 仅指定 `area` 时包含底图，平地工程包含草地、泥土、石头和基岩。指定 `id` 时仅提取对象或联动组，未设计的位置保留为空气 |
| `patch` | 为已有世界生成增量 `.json` 施工包。冲突时返回 `valid=false` 及部分冲突样例 |
| `bundle` | 关联世界超限时按依赖分组。先用 `dryRun=true` 核对 `apply`、`undo` 数组，再在相同修订与范围下指定全新的输出目录。单包超限时 `patch` 预检也会返回 `bundle` 结果。没有安全切分点时拒绝写出 |
| `verify` | 游戏端施工并保存退出后，通过 `open_project` 的 `refresh` 模式刷新世界，再核对全部施工记录。核对时无需 `path`，不支持 `area` 或 `id` |

关联存档的 `patch` 预检成功后，同一 MCP 进程会记录当前 `revision`、对象组和选区对应的施工内容。正式导出会重新读取底图。若待写坐标、原值或目标值改变，返回 `valid=false`、`previewStale=true`，不写文件或施工历史。检查差异并再次预检后再导出。近期预检可返回最多 8 处差异样例。更换范围、切换版本或重启进程后请重新预检，未预检的范围仍支持直接导出。

`patch`、`bundle` 或 `verify` 返回 `saveRequired` 时需再次保存 `.mcs` 工程。设计导出不会改写已有存档。施工前需完整备份存档并核对坐标和维度。单个施工包最多包含 50 万处改动，方块与群系单元合计。分包请逐一预检、施工，回退时逆序执行。施工和回退流程见 [Forge 命令](../forge/README.md)。
