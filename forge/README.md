# MCarcher 施工模组

[项目首页](../README.md) · [MCP 接入与工具](../docs/MCP.md) · [开发与构建](../docs/开发与构建.md)

MCarcher 施工模组适用于 Minecraft Java 版 1.20.1、Forge 47.4.0 和 Java 17。已有世界的设计改动保存在工程草稿中，导出施工包时附带原方块状态或群系 ID。游戏逻辑服务端负责校验整包，分批写入方块和三维群系，记录回退信息。独立原版新世界由 `export_design` 的 `format="world"` 模式直接生成，无需安装施工模组。

### 兼容表

| 施工模组 | 纯方块 `mc-map-patch-1` | 纯群系或混合 `mc-map-patch-2` | `/mapstudio catalog` |
| --- | --- | --- | --- |
| 0.1.0 | 支持 | 拒绝整包 | 方块默认状态及属性 |
| 0.2.0 | 支持，保留旧记录回退 | 支持，逐单元预检和回退 | 另含目标群系及按完整状态观测的物性 |

同一实例只安装一个版本。含群系的工程应先升级至 0.2.0，再导出目录并重新预检。禁止修改包版本号、删去群系字段或将水体与支撑拆开绕过预检。

## 已有世界的增量施工

**施工前需关闭游戏或停止服务器并完整备份目标世界。同一存档禁止由多个程序同时修改。** 首次施工可在存档副本中选取小范围验证。

### 模组与方块目录

构建产物 `build/libs/mapstudio-forge-1.20.1-0.2.0.jar` 的安装位置为目标游戏实例或服务端的 `mods` 目录。原存档依赖的其他模组和数据包仍需保留。

世界加载后，`/mapstudio catalog` 将当前方块和群系目录导出至实例的 `config/mapstudio/catalog.json`。导出完成并保存退出或停服后，需将该文件复制到 MCP 工作区。再次导出会覆盖实例中的同名专用文件，更换模组或数据包后需重新导出。静态 JAR 扫描仅提供候选材料。

`mc-map-catalog-1` 顶层 `biomes` 来自当前世界群系注册表。每种方块的 `physics` 按完整规范状态索引，分别列出承重 `support`、可替换 `replaceable`、可穿过 `walkThrough`、重力 `gravity`、流体 `fluid`、需要依附 `attached`、方块实体 `blockEntity` 和可绘制 `paintable`。探测环境四周为空气，规划仍需核对目标处的连续支撑、净空和流体。动态形状或需要真实世界才能回答的状态可能缺失。单种方块超过 512 种状态时只探测默认状态，目录合计最多 65,536 条观测。缺失观测不能作为承重依据。

目录先写入同目录临时文件，再替换已有的普通文件。Windows 上如遇短暂占用，文件线程最多重试 5 次。持续被拒绝时保留原目录并报告错误，请先关闭占用该文件的程序。重试仅用于方块目录，不用于施工或回退记录。

### 工程与施工包

MCP 工具路径均相对于服务工作区。`studio_status` 返回当前工程版本，后续需要版本号的请求均使用最近一次返回的 `revision`。

| 阶段 | 工具与结果 |
| --- | --- |
| 工程定位 | `open_project` 的 `mode="world"` 关联工作区中的世界，`mode="open"` 打开已有的 `.mcs` 工程 |
| 方块目录 | `import_asset` 以 `kind="catalog"` 和 `path="catalog.json"` 导入目标实例的方块目录 |
| 设计修改 | `read_blocks` 读取原方块状态，`apply_design` 更新工程草稿 |
| 冲突检查 | `export_design` 以 `format="patch"`、`dryRun=true` 试算指定范围，`valid=true` 表示校验通过 |
| 导出施工包 | 校验通过后，`export_design` 沿用相同格式和范围，以 `dryRun=false` 和新路径 `path="harbor.json"` 导出 |
| 保存工程 | `saveRequired=true` 表示含施工记录的工程需通过 `save_project` 保存，首次保存须指定 `.mcs` 路径 |

### 游戏内施工与工程复核

施工包的读取目录为目标游戏实例或服务端的 `config/mapstudio/`。文件主名限 1 至 64 个英文字母、数字、下划线或短横线，保留名称包括 `catalog` 和 Windows 设备名。

| 目标维度中的命令 | 作用 |
| --- | --- |
| `/mapstudio check harbor` | 预检 `harbor.json`，返回改动数和首个冲突 |
| `/mapstudio apply harbor` | 校验并应用施工包。执行前需核对当前世界、坐标和完整备份 |
| `/mapstudio apply harbor confirm` | 仅在已核实缺少原值且会覆盖非空气方块的改动后使用 |
| `/mapstudio status` | 查询已受理任务的进度或上次执行结果 |

命令执行权限仅授予单人游戏房主、权限等级不低于 3 的玩家及服务端控制台。控制台命令省略开头的斜杠。每个逻辑服务端同时仅运行一个任务。

施工完成并保存退出或停服后，原工程通过 `open_project` 的 `mode="refresh"` 重新读取存档。若游戏运行的是工作区外的副本，刷新前需将施工后的存档同步至工作区。`export_design` 的 `format="verify"` 模式统计已生效、待施工、有差异和无法读取的数量。核对结果后需重新保存 `.mcs` 工程。

## 冲突、取消和回退

- **区块检查**　预检直接读取已加载的区块，未加载的区块通过游戏的异步存档接口读取。目标区块缺失、生成未完成、版本不符或无法解析时，施工会被阻止。需要生成或升级的区域须由目标整合包处理并保存后重新检查。施工期间游戏可能加载相邻区块。
- **状态冲突**　当前状态已等于目标状态的位置自动跳过。未知方块或群系、非法属性、原值不符、坐标越界、重复坐标和涉及方块实体的改动均会阻止施工。`confirm` 仅允许覆盖缺少原值的非空气方块。群系必须有原值，缺失时一律拒绝。
- **写入校验**　施工开始时重新检查全部方块和群系。全部预检通过后，反向改动先写入当前世界的 `mapstudio/history/`，随后按批次施工。每项写入前重新核对当前状态，每个区块写完后在释放前回读。群系变动会标记区块待保存并同步跟踪该区块的客户端。检测到同一位置被并发修改时，任务停止。
- **取消与回退**　`/mapstudio cancel` 停止剩余工作。取消或中途失败可能保留已施工的部分，正常取消后可回退已尝试的部分。`/mapstudio history` 返回最近六条记录，其中的记录编号对应 `<id>`。`/mapstudio undo <id>` 预检回退范围，确认后由 `/mapstudio undo <id> confirm` 执行回退并生成新记录。
- **历史记录**　日志按世界保存，不自动清理。`.json` 和同名 `.progress` 需一并保留。记录仅包含预检时确有差异的项，按区块 X、Z 排序，同一区块先方块再群系，分别按 Y、Z、X 排序。正常停止会记录尝试过的前缀长度。突然断电时，最后一批最多 2,048 项可能尚未全部写入，回退前需核对施工结果和世界备份。回退也会检查原值，玩家后来改动过的位置可能发生冲突。日志仅记录直接修改的方块状态和群系 ID，无法恢复所有连带变化。
- **多包施工**　按导出顺序逐包预检和施工，记录每包的历史编号。需要恢复时按相反顺序逐包预检和回退。若前一包中断，应暂停后续施工，先复核已写范围。

## 支持范围

支持原版及当前 Forge 注册表中的普通方块和属性。目录包含方块 ID、默认状态、是否含方块实体和属性可选值。为保护容器、告示牌、机器等数据，模组拒绝创建或更改含方块实体的位置。施工包不包含实体、命令或 NBT。

模组按区块和高度排列改动，优先保留设计中的连接和朝向，向客户端同步方块状态，并抑制掉落物和大范围相邻方块更新。静态建筑材料适合首次测试。红石、流体、重力方块及自定义模组行为仍可能改变施工结果。日志不能代替整份存档备份。

单包最多 64 MiB。方块与群系单元合计最多 500,000 处改动，两种调色板各自最多 65,536 项。大型工程支持按安全边界分包，存档总尺寸不受单包限制。每个服务器刻至多写入 256 项，检查阶段至多扫描 4,096 项。每刻目标耗时约 3 毫秒，区块加载、磁盘读写和模组回调可能增加耗时。临时加载票据仅在写入期间添加至当前目标区块。

### 超限关联工程

[分包编译器](../src/patch-bundle.ts)根据实际写入和需要恢复的旧位置划分工作范围。多次涂画同一位置、目标与底图已经一致以及被保护的位置均不会多占改动名额。只改群系的区块也参加分包。所有批次都通过原值和目录校验后，编译器逐包重读相关区块，复核方块、方块实体位置和群系。任一批发生冲突、取消或底图过期时停止整个导出。

在 MCP 中使用 `export_design` 的 `format="bundle"` 和 `dryRun=true` 检查总量与各包范围。核对通过后沿用相同范围，设置 `dryRun=false` 并指定一个新目录，例如 `path="harbor"`。目录中包含各包及 `施工与回退顺序.txt`，施工前请保存更新后的工程。

同一区块内的改动不会拆散。建筑和联动附件、道路、投影及移动选区的源区和目标区保持成组。流体、重力、依附或物性不确定的方块还会约束周围区块的切分。单个不可拆组仍超限时，会提示区块和对象或材料原因。应先在设计中调整不依赖其他施工包的完整区段，不要手动截断施工包。

每组文件会列出正序施工及逆序回退步骤。以首包 `mcarcher-001.json` 为例，先执行 `/mapstudio check mcarcher-001`，通过后再执行 `/mapstudio apply mcarcher-001`。记录本次返回的历史编号，再检查下一包。回退时从最后尝试写入的包开始，每次用该次施工产生的编号单独检查、确认。历史编号与文件编号不同。超过六包时请另行保存全部历史编号，避免较早的记录移出 `/mapstudio history` 的显示范围。

## 文件格式

施工包采用 UTF-8 编码的 JSON 格式。下例将主世界坐标 `(12, 80, -9)` 处的普通空气替换为石头。

```json
{
  "format": "mc-map-patch-1",
  "dimension": "minecraft:overworld",
  "dataVersion": 3465,
  "palette": ["minecraft:air", "minecraft:stone"],
  "changes": [[12, 80, -9, 1, 0]],
  "meta": {"source": "example"}
}
```

`changes` 的每条记录依次为全局 X、Y、Z、目标状态索引和预期原状态索引。`palette` 索引从 0 开始，原状态索引 `-1` 表示无底图原值。`dataVersion` 可省略，提供时必须为 3465。`meta` 为可选的附加信息。方块状态支持显式属性，如 `minecraft:oak_stairs[facing=east,half=top]`。

原值和目标值均按完整状态核对。显式属性覆盖目录中 `defaultState` 的同名属性，省略的属性沿用游戏默认值。属性顺序不影响结果。以下示例取自 Java 版 1.20.1 注册表。

| 简写 | 对应的完整状态 |
| --- | --- |
| `minecraft:grass_block` | `minecraft:grass_block[snowy=false]` |
| `minecraft:water` | `minecraft:water[level=0]` |
| `minecraft:oak_stairs[facing=east]` | `minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]` |
| `minecraft:oak_door[half=upper]` | `minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]` |

原值 `minecraft:water` 仅匹配水源，流水需指定实际的 `level`。普通空气、洞穴空气和虚空空气均有独立的 ID。

下例仅将 X=−4 至 −1、Y=64 至 67、Z=0 至 3 的一个采样单元从平原改为河流。混合包沿用相同字段，并在 `palette`、`changes` 中填写方块改动。

```json
{
  "format": "mc-map-patch-2",
  "dimension": "minecraft:overworld",
  "dataVersion": 3465,
  "palette": [],
  "changes": [],
  "biomePalette": ["minecraft:plains", "minecraft:river"],
  "biomeChanges": [[-1, 16, 0, 1, 0]]
}
```

`biomeChanges` 每项为 `[qx, qy, qz, 目标索引, 原索引]`，索引均指向 `biomePalette`。三个单元坐标分别由全局方块坐标除以 4 后向下取整。每个 16³ 区段有 64 个独立单元。游戏端按存档采样值校验，屏幕上经过混色的边界可能不同。独立世界生成时使用的群系原值 `-1` 只适用于[新世界写入器](../world/README.md)，不可交给游戏施工。

## 构建与验证

构建环境为 JDK 17，以下 PowerShell 命令的工作目录为 `forge/`。首次构建需下载 Gradle 和 Forge 依赖，本地缓存齐全时支持 `--offline`。

```powershell
.\gradlew.bat build
.\gradlew.bat verifySavedTown
.\gradlew.bat -PmcpQa verifyMcpPatch
.\gradlew.bat verifyTerrain
.\gradlew.bat verifyLinkedBundle
.\gradlew.bat strataJar verifyCity
```

`build` 生成经过重映射的发布 JAR，排除测试类。集成测试需 Node.js 22.13 及以上版本。**测试会修改 `build/verification/` 下的独立 Forge GameTest 世界，该目录不得存放真实存档。**

- `verifySavedTown` 使用设计引擎生成两条道路和两栋建筑，在 `game/` 中执行预检、施工和回读，再用存档读取器逐格验证。测试包含三个远处未加载的区块及仅供测试的方块 `mapstudio:fixture_beam`。发布 JAR 不含该方块。
- `-PmcpQa verifyMcpPatch` 依赖项目根目录的 `npm ci` 安装与构建结果。测试通过构建后的 MCP 会话生成独立世界，导出包含 4,722 个位置的增量施工包。Forge 在 `mcp/` 下的独立测试世界中预检并施工，停服后核对方块与回退记录。
- `verifyTerrain` 依赖根目录安装的编译工具及 `verifySavedTown` 导出的测试注册表。保留 0.1.0 发布 JAR 或完整 Git 历史，用于运行旧版解析器兼容测试。新世界输出至全新 `terrain-*/original/`，仅在 `game/world/` 副本上启动三次 Forge。首次在部分施工后人为制造原值冲突，停服后追加半条测试进度记录。第二次重载后核对可回退范围、执行恢复，再验证水沙更新 200 刻、取消和三种施工包。第三次重载并验证重复施工和完整回退。单元比较、原件校验值和日志检查点写入 `terrain-*/verified.json`。GameTest 会自动清场并放置信标，测试框架记录该小片区域的实际原值并还原，停服后对所有导出区块做全量比较。
- 也可在完成上述构建后用 `node --experimental-strip-types test/terrain.mjs v0.7-comparison.zip` 从 `docs/examples/` 下的同名工程重建世界并运行游戏读回。只提取副本所需的 `level.dat` 和 `region/*.mca`，不执行施工。模组地貌和方块需要在测试实例中具有相同注册项。
- `verifyLinkedBundle` 在跨零点、含负坐标的关联测试世界中验证超出 50 万项的施工。逐包检查和应用，停服后重开副本，验证重复应用及逆序回退。与 `verifySavedTown` 和 `verifyTerrain` 合并调用可共用同一次目录导出。已有测试目录和编译输出时，也可直接运行 `node --experimental-strip-types test/terrain.mjs --bundle`。

已归档的[游戏端验收数据](../docs/verification/v0.7-forge.json)列出旧包兼容性、区块读回、回退日志、水沙更新及独立世界 ZIP 核对结果。GameTest 使用真实游戏服务端和存档接口，未检查图形客户端显示效果。

在双包用例中，首包施工 499,722 项，次包施工 24,576 项。两次停服后分别核对全部 289 个区块、28,409,856 个方块和 443,904 个群系采样单元。第一次核对时共 524,290 个方块和 8 个群系采样发生预期变化，施工记录全部生效。重载后，重复施工跳过已生效项，逆序回退后原世界与副本的上述数据完全一致。

### v0.9 联合规划

[MCarcher Strata](src/strata/README.md) 是取样世界和 640 × 512 大型示例使用的可选内容模组。可用 `strataJar` 单独编译。普通施工模组仍使用 0.2.0 协议，不注册纹层岩。此版本的城区测试排除了旧版 GameTest 专用的方块和群系。

`verifyCity` 依次使用新建的独立测试目录，运行下列五项验证。也可单独执行任一项。

| Gradle 任务 | 检查内容 |
| --- | --- |
| [`verifyStrataCatalog`](../docs/verification/v0.9-strata-forge.json) | 比对实际 Forge 目录和示例内的三轴物性记录，检查物品、轴向和开采掉落 |
| [`verifyStrataSource`](../docs/verification/v0.9-strata-source-forge.json) | 打开取样世界 ZIP，三个轴向各应有 1,024 格 |
| [`verifyCityWorld`](../docs/verification/v0.9-city-forge.json) | 逐格复核原版 448 × 288 城区 ZIP 及所有群系单元 |
| [`verifyScaleWorld`](../docs/verification/v0.9-scale-forge.json) | 加载可选内容模组并逐格复核 640 × 512 城区 ZIP，包括全部纹层岩状态 |
| [`verifyCityBundle`](../docs/verification/v0.9-bundle-forge.json) | 将原城区场地重新生成为独立关联存档，在三个 JVM 中分别只读预检、逐包确认施工、重载复查并逆序回退 |

关联用例在原场地保留旧厂房和对外道路，将 32 栋新建筑及完整联合规划结果作为施工目标。为实际触发单包 50 万项限制，同时取大型示例的修订 2 配方与北部 640 × 102 高度图样带，将样带向北平移 64 格，避开城区及原有道路。两个区域由同一次分包编译生成，城区部分在施工后和重新加载时还会单独与交付 ZIP 比较。

测试通过游戏服务端控制台执行 `/mapstudio check`、`/mapstudio apply … confirm`、`/mapstudio undo` 和 `/mapstudio undo … confirm`。生产模组在游戏刻内推进任务，测试观察执行结果，停服后再核对关联工程历史、逆向日志和存档。每项测试输出一个 `verified.json`，完整路径见该项日志末尾。

详见 [v0.9 游戏验收](../docs/verification/v0.9-game.md)，含两种模组的安装条件、交付存档、实测数据及复跑命令。
