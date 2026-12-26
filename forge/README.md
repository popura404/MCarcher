# MCarcher 施工模组

[项目首页](../README.md) · [MCP 接入与工具](../docs/MCP.md) · [开发与构建](../docs/开发与构建.md)

适用 Minecraft Java 1.20.1、Forge 47.4.0、Java 17。MCarcher MCP 服务只读现有世界，Agent 可以生成带原值的施工包。由游戏逻辑服务端检查施工包、分批放置方块并记录回退信息。仅生成独立原版新世界时可直接调用 `export_design`，设置 `format="world"`，无需安装此模组。

## 从 MCP 工程到已有世界

工具路径均相对于服务工作区。Agent 先调用 `studio_status`，对以下每个需要版本号的请求使用上一次返回的 `revision`。请勿让多个程序同时修改同一存档。

1. 关闭游戏或服务器，完整备份目标世界。优先在副本上试做一小片。把 `build/libs/mapstudio-forge-1.20.1-0.1.0.jar` 放到目标游戏实例或服务端的 `mods` 目录。保留原存档需要的其他模组。
2. 打开世界，执行 `/mapstudio catalog`。等待导出完成，保存退出或停服。将实例的 `config/mapstudio/catalog.json` 复制到工作区。再次导出会覆盖这一专用文件。更换模组后需要重新导出。
3. Agent 用 `open_project` 的 `mode="world"` 打开工作区中的世界，续编时用 `mode="open"` 打开对应的 `.mcs`。调用 `import_asset`，设置 `kind="catalog"` 和 `path="catalog.json"`。静态 JAR 扫描只提供候选材料。用 `read_blocks` 核对原值，调用 `apply_design` 更新草稿。
4. 用 `export_design` 的 `format="patch"`、`dryRun=true` 检查冲突。确认 `valid=true` 后使用相同范围，设置 `dryRun=false` 和新的 `path="harbor.json"` 导出。收到 `saveRequired=true` 后用 `save_project` 保存含施工记录的工程，首次保存须指定 `.mcs` 路径。
5. 将施工包放入**目标实例或服务端**的 `config/mapstudio/`。文件主名限 1 到 64 个英文字母、数字、下划线或短横线，避开 `catalog` 和 Windows 设备名。进入目标维度执行 `/mapstudio check harbor`，查看改动数和首个冲突。确认当前世界、坐标和备份无误后执行 `/mapstudio apply harbor`。若有缺少原值且会覆盖非空气的改动，核实后使用 `/mapstudio apply harbor confirm`。
6. 等待完成，保存退出或停服。让 Agent 在同一工程中调用 `open_project` 的 `mode="refresh"`，再调用 `export_design` 的 `format="verify"`。核对已生效、待施工、有差异和无法读取的数量后重新保存 `.mcs`。若游戏运行的是工作区外的副本，请先同步施工后的存档到工作区。

可通过单人游戏房主、具有 3 级或更高权限的玩家或直接服务端控制台执行命令。每个逻辑服务端同时运行一个任务。命令返回已受理后，使用 `/mapstudio status` 查看进度或上次结果。控制台直接执行时省略开头的斜杠。

## 冲突、取消和回退

- 检查时会读取已加载的区块。对于未加载的区块，使用游戏的异步存档读取接口。缺失、生成未完成、版本不符或无法解析的目标区块会阻止施工。先用目标整合包生成或升级所需区域，保存后再检查。施工期间，游戏可能加载邻区。
- 同一位置的当前值已等于目标值会跳过。未知方块、非法属性、原值不符、越界和涉及方块实体的改动会阻止施工。`confirm` 仅允许覆盖缺少原值的非空气方块，无法跳过这些检查。单个施工包禁止重复坐标。
- 施工会再次检查整个包。所有预检通过后先将反向改动写入当前世界的 `mapstudio/history/`，再分批放置。每格写入前都重新核对当前状态，每个区块写完后会在释放区块前回读。发现其他玩家或模组同时修改该处时，任务会停止。
- `/mapstudio cancel` 停止剩余工作。取消或中途失败可能保留已施工的部分。用 `/mapstudio history` 查看最近六条记录。先执行 `/mapstudio undo <id>` 预检，确认后执行 `/mapstudio undo <id> confirm`。将 `<id>` 替换成回显中的记录编号。回退本身也会建立记录。
- 日志按世界保存。`.json` 和同名 `.progress` 需要一起保留。正常取消后可回退已尝试的部分。突然断电时，最后一批至多 2,048 格有可能尚未全部写入。检查结果和世界备份后再回退。日志仅记录直接修改的方块状态，无法恢复全部游戏副作用。历史记录不会自动清理。

## 支持范围

支持原版及当前 Forge 注册表中的普通方块和属性。目录包含方块 ID、默认状态、是否含方块实体和属性可选值。为保护容器、告示牌、机器等数据，模组拒绝创建或更改含方块实体的位置。施工包不包含实体、命令或 NBT。

模组按区块和高度排列改动，优先保留设计中的连接和朝向，向客户端同步，抑制掉落物和大范围邻居更新。红石、流体、重力方块及自定义模组行为仍可能改变施工结果。建议先用静态建筑材料测试。日志不能代替整份存档备份。

单包最多 64 MiB、500,000 个坐标、65,536 种状态。较大工程按区域分包，不限制整个存档的尺寸。每个服务器刻至多放置 256 格，检查阶段至多扫描 4,096 格。每刻目标预算约 3 毫秒，区块加载、磁盘和模组回调可能增加耗时。只在写入期间给当前目标区块添加临时加载票据。

## 文件格式

UTF-8 JSON。以下示例在主世界 `(12, 80, -9)` 的原有空气处放置石头。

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

每行依次为全局 X、Y、Z、目标状态索引、预期原状态索引。索引从 0 开始，原状态索引 `-1` 表示无底图原值。`dataVersion` 可省略，提供时必须是 3465。`meta` 是可选的附加信息。状态可使用 `minecraft:oak_stairs[facing=east,half=top]` 这样的写法，省略的属性使用游戏默认值。

原值和目标值都按完整状态核对。先读取目录的 `defaultState`，再用显式属性覆盖同名默认值。属性顺序不影响结果。以下示例取自 1.20.1 的注册表。

| 简写 | 对应的完整状态 |
| --- | --- |
| `minecraft:grass_block` | `minecraft:grass_block[snowy=false]` |
| `minecraft:water` | `minecraft:water[level=0]` |
| `minecraft:oak_stairs[facing=east]` | `minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]` |
| `minecraft:oak_door[half=upper]` | `minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]` |

例如，原值为 `minecraft:water` 只能匹配水源。流水需要指明实际 `level`。普通空气、洞穴空气和虚空空气均有独立的 ID。

## 构建与验证

在本目录使用 JDK 17。首次构建需要取得 Gradle 和 Forge 依赖。本机缓存齐全时可加 `--offline`。可从 PowerShell 运行以下命令。

```powershell
.\gradlew.bat build
.\gradlew.bat verifySavedTown
.\gradlew.bat -PmcpQa verifyMcpPatch
```

`build` 生成经过重映射的发布 JAR，排除测试类。后两项为可选集成测试，需要 Node.js 22.13+。测试会修改 `build/verification/` 下独立的 Forge GameTest 世界。请勿在此路径存放真实存档。

- `verifySavedTown` 使用设计引擎生成两条道路和两栋建筑，在 `game/` 中执行预检、施工和回读，再用存档读取器逐格验证。测试包含三个远处未加载的区块及仅供测试的方块 `mapstudio:fixture_beam`。发布 JAR 不含该方块。
- `-PmcpQa verifyMcpPatch` 需要先在仓库根目录运行 `npm ci`。它直接调用构建后的 MCP 会话，生成独立世界，再导出包含 4,722 个位置的增量施工包。Forge 在 `mcp/` 下单独的测试世界中预检并执行，停服后核对方块与回退记录。
