# MCarcher 施工模组

[项目首页](../README.md) · [MCP 接入与工具](../docs/MCP.md) · [开发与构建](../docs/开发与构建.md)

MCarcher 施工模组适用于 Minecraft Java 版 1.20.1、Forge 47.4.0 和 Java 17。已有世界的设计改动保存在工程草稿中，MCP 服务可将改动导出为带原方块状态的增量施工包。游戏逻辑服务端负责校验施工包、分批放置方块并记录回退信息。独立原版新世界由 `export_design` 的 `format="world"` 模式直接生成，无需安装施工模组。

## 已有世界的增量施工

**施工前需关闭游戏或停止服务器并完整备份目标世界。同一存档禁止由多个程序同时修改。** 首次施工可在存档副本中选取小范围验证。

### 模组与方块目录

构建产物 `build/libs/mapstudio-forge-1.20.1-0.1.0.jar` 的安装位置为目标游戏实例或服务端的 `mods` 目录。原存档依赖的其他模组仍需保留。

世界加载后，`/mapstudio catalog` 将当前方块目录导出至实例的 `config/mapstudio/catalog.json`。导出完成并保存退出或停服后，需将该文件复制到 MCP 工作区。再次导出会覆盖实例中的同名专用文件，更换模组后需重新导出。静态 JAR 扫描仅提供候选材料。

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
- **状态冲突**　当前状态已等于目标状态的位置自动跳过。未知方块、非法属性、原值不符、坐标越界、重复坐标和涉及方块实体的改动均会阻止施工。`confirm` 仅允许覆盖缺少原值的非空气方块，无法跳过其他检查。
- **写入校验**　施工开始时重新检查整个施工包。全部预检通过后，反向改动先写入当前世界的 `mapstudio/history/`，随后按批次放置方块。每格写入前重新核对当前状态，每个区块写完后在释放前回读。检测到同一位置被并发修改时，任务停止。
- **取消与回退**　`/mapstudio cancel` 停止剩余工作。取消或中途失败可能保留已施工的部分，正常取消后可回退已尝试的部分。`/mapstudio history` 返回最近六条记录，其中的记录编号对应 `<id>`。`/mapstudio undo <id>` 预检回退范围，确认后由 `/mapstudio undo <id> confirm` 执行回退并生成新记录。
- **历史记录**　日志按世界保存，不自动清理。`.json` 和同名 `.progress` 需一并保留。突然断电时，最后一批最多 2,048 格可能尚未全部写入，回退前需核对施工结果和世界备份。日志仅记录直接修改的方块状态，无法恢复所有连带变化。

## 支持范围

支持原版及当前 Forge 注册表中的普通方块和属性。目录包含方块 ID、默认状态、是否含方块实体和属性可选值。为保护容器、告示牌、机器等数据，模组拒绝创建或更改含方块实体的位置。施工包不包含实体、命令或 NBT。

模组按区块和高度排列改动，优先保留设计中的连接和朝向，向客户端同步方块状态，并抑制掉落物和大范围相邻方块更新。静态建筑材料适合首次测试。红石、流体、重力方块及自定义模组行为仍可能改变施工结果。日志不能代替整份存档备份。

单包最多 64 MiB、500,000 个坐标、65,536 种状态。大型工程支持按区域分包，存档总尺寸不受单包限制。每个服务器刻至多放置 256 格，检查阶段至多扫描 4,096 格。每刻目标耗时约 3 毫秒，区块加载、磁盘读写和模组回调可能增加耗时。临时加载票据仅在写入期间添加至当前目标区块。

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

## 构建与验证

构建环境为 JDK 17，以下 PowerShell 命令的工作目录为 `forge/`。首次构建需下载 Gradle 和 Forge 依赖，本地缓存齐全时支持 `--offline`。

```powershell
.\gradlew.bat build
.\gradlew.bat verifySavedTown
.\gradlew.bat -PmcpQa verifyMcpPatch
```

`build` 生成经过重映射的发布 JAR，排除测试类。两项可选集成测试均需 Node.js 22.13 及以上版本。**测试会修改 `build/verification/` 下的独立 Forge GameTest 世界，该目录不得存放真实存档。**

- `verifySavedTown` 使用设计引擎生成两条道路和两栋建筑，在 `game/` 中执行预检、施工和回读，再用存档读取器逐格验证。测试包含三个远处未加载的区块及仅供测试的方块 `mapstudio:fixture_beam`。发布 JAR 不含该方块。
- `-PmcpQa verifyMcpPatch` 依赖项目根目录的 `npm ci` 安装与构建结果。测试通过构建后的 MCP 会话生成独立世界，导出包含 4,722 个位置的增量施工包。Forge 在 `mcp/` 下的独立测试世界中预检并施工，停服后核对方块与回退记录。
