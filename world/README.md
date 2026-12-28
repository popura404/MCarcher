# 存档读取、区块管理、独立世界输出与资源扫描

[项目首页](../README.md) · [区块管理与恢复](../docs/区块管理.md) · [开发与构建](../docs/开发与构建.md) · [方块生成引擎](../engine/README.md)

存档模块面向 Minecraft Java 版 1.20.1，运行环境为 Node.js 22.13 及以上版本。打开世界时仅读取 `level.dat` 和区域目录，视口移动时按需加载对应的区域索引和区块。地图没有固定长宽，相距较远的地块之间无需填充连续区域。常规读图不写入存档，独立世界输出仅创建新目录。

## 存档读取接口

底层 Node.js 接口使用绝对路径，[MCP 工具](../docs/MCP.md)使用工作区相对路径。接口类型定义位于 [index.d.cts](./index.d.cts)、[mods.d.cts](./mods.d.cts) 和 [height.d.cts](./height.d.cts)。

下例读取出生点所在区块，在区块已生成且该列存在非空气方块时输出地表坐标和方块状态。

```js
const { openWorld, blockAt, biomeAt } = require('./world/index.cjs')
const { scanMods } = require('./world/mods.cjs')
const { readHeight } = require('./world/height.cjs')

async function sample(savePath, dimension = 'minecraft:overworld') {
  const world = await openWorld(savePath, dimension, {cacheMiB: 96, concurrency: 6, regionLimit: 24})
  try {
    const { x, z } = world.info.spawn
    const c = await world.getChunk(Math.floor(x / 16), Math.floor(z / 16), true)
    if (!c || c.partial) return
    const column = (z & 15) * 16 + (x & 15)
    if (c.top[column]) {
      const y = c.heights[column]
      console.log(x, y, z, blockAt(c, x, y, z), biomeAt(c, x, y, z))
    }
  } finally {
    await world.close()
  }
}
```

### 坐标与区块数据

世界坐标 X、Z 分别除以 16 后向下取整得到区块坐标。区块内的格号从 0 起算，世界坐标 X=−1 对应区块坐标 cx=−1，区块内 X=15。维度高度上下界均含端点。

| 接口或字段 | 返回内容 |
| --- | --- |
| `info.dimensions` | 主世界、注册维度及存档中发现的嵌套自定义维度。内嵌配置无法确定自定义维度高度时，`info.assumedHeight` 为真，施工前需在目标整合包中核验高度 |
| `regions()` | 已有区域文件的坐标 |
| `regionMask(rx,rz)` | 单个区域的 32 × 32 字节索引。0 表示缺失，1 表示存在索引记录，2 表示扇区损坏或重叠。有索引记录的区块可能尚未生成完毕 |
| `getChunk(cx,cz)` | 区块表面数据。缺失时返回 `null`，生成中标记为 `partial`，损坏时抛出带错误码的异常。三种情况均不能视为空地 |
| `getChunk(cx,cz,true)` | 详细区段数据，校验方块和群系索引。只在 `sections` 中省略仅含普通空气的方块区段，对应的群系仍在 `biomes` 中。返回值可转移到渲染线程，缓存中的缓冲区保持可用 |
| `biomeAt(chunk,x,y,z)` | 传入全局方块坐标，返回存档采样单元的完整群系 ID。生成未完成、缺少区段或未读取详情时返回 `undefined`。跨区块误查会报错 |
| `blockEntities` | 方块实体的位置和类型，用于保护箱子和模组设备。视口不接收背包内容、命令文本或机器配置 |
| `getChunks(pairs,detail)` | 按输入顺序返回区块，并发数受限。支持按地块分批请求 |
| `stats()` | `bytes` 为已解码数据的缓存估算值。进程总内存还包括临时解压区、JavaScript 运行时、接口返回的副本和其他资源 |

表面模式可跳过完全遮盖的区段，不能作为施工依据。[MCP 地图采样](../mcp/map.ts)分别捕获每次 `getChunk` 调用的错误，单个区块损坏不影响其他区块的采样结果。

群系每 4 × 4 × 4 格采样一次。详细区块的 `biomes` 按区段 Y 升序排列，每项含 `y`、`palette` 和 64 项索引 `cells`。单元坐标 `q = Math.floor(方块坐标 / 4)`，区段内索引为 `(qy & 3) * 16 + (qz & 3) * 4 + (qx & 3)`。X=−1 与 X=−4 属于同一单元。单一及混合调色板都保留原始 ID，遇到缺失的模组依赖也可定位。读取器不会将缺失群系替换成平原。

### 存档一致性与缓存

读取对象须为已保存并退出的存档或一致副本。存档发生外部改动后，`await world.invalidate()` 重新读取元数据和目录并清除旧缓存。全部变更区块和受影响的相邻区块已知时，可传入区块坐标数组。读取结束后，`await world.close()` 释放文件句柄。

关联存档的[分包预检](../src/patch-bundle.ts)按实际触及的区块请求 `getChunks(coords,true)`。同一位置的方块和群系原值需在整组导出期间保持稳定。预检再次读取已查区块并核对内容摘要，保护区、隐藏对象及选区外的历史继续保留。施工和回退均在目标游戏中执行，详见[超限关联工程](../forge/README.md#超限关联工程)。新世界各批次则由下文的写入器一次合并到独立目录。

## 区块查询与删除

`world.manageChunks` 使用当前维度的区块坐标。选区支持包含端点的矩形 `rect` 或坐标列表 `chunks`。底层 API 不持有工程或 MCP 权限配置，接入层负责操作授权和传入工程保护区 `zones`。

```js
const selection = { chunks: [[-1, 2], [5, 3]], zones: project.zones }
const counts = await world.manageChunks({ ...selection, action: 'inspect' })
const preview = await world.manageChunks({ ...selection, action: 'preview', mode: 'copy' })
```

| 操作 | 参数与结果 |
| --- | --- |
| `inspect` | 仅查询区域索引 |
| `preview` | 校验相关区域，估算磁盘需求。存在阻止删除的条件时返回 `blocked`，可执行时返回 `confirm` |
| `delete` | 范围、权限和空间确认后，删除请求须沿用预览的选区和模式，包含 `action: 'delete'`、`confirm: preview.confirm` 和已有父目录的绝对路径 `parent`。支持通过 `signal` 取消。返回的 `output` 或 `backup` 为相对父目录的子目录名 |

**删除前需退出游戏、停止相关服务并核对完整备份。** 默认模式 `copy` 在副本中删除区块，保留原存档。显式指定 `in_place` 后，模块通过 JDK 17 或更高版本获取会话锁，备份后替换原区域文件。备份范围和恢复流程见[区块管理与恢复](../docs/区块管理.md)。

## 平地工程导出为独立世界

`createFlatWorld` 的编码过程占用较多 CPU 资源，桌面端需在工作线程中调用。`parent` 为已有的 `saves` 目录或其他父目录的绝对路径，`patch` 支持工程编译器生成的施工包对象或 JSON 字符串。示例中的 `catalog` 为目标整合包通过配套 Forge 模组导出的方块目录。

大型平地工程可将 `patch` 传为非空数组，每批为 JSON 字符串或 gzip 压缩的 JSON 字节（`Uint8Array`）。按区块边界拆分，每个区块只能出现在一批中。各批可有独立的调色板。写入器逐批编码，合并到同一个世界并统一选择出生点。未指定 `spawn` 时，首批首条改动的 X、Z 是出生点搜索起点。传入 `dryRun: true` 可执行相同的校验和编码，不创建存档。

```js
const { createFlatWorld } = require('./world/new-world.cjs')

async function saveDesign(parent, patch, useMods, catalog) {
  if (useMods && (catalog?.format !== 'mc-map-catalog-1' ||
    catalog.dataVersion !== 3465 || !Array.isArray(catalog.blocks))) {
    throw Error('模组方块需要目标整合包导出的 Java 1.20.1 方块目录')
  }
  return createFlatWorld({
    parent, patch, name: '河谷新城', ground: 64,
    spawn: { x: 0, y: 65, z: 0 }, spawnRadius: 0,
    modBlocks: useMods ? catalog.blocks : undefined,
    modBiomes: useMods ? catalog.biomes : undefined
  })
}
```

### 方块与存档兼容性

默认仅导出原版普通方块及 64 种原版群系。含模组材料的工程可通过 `modBlocks` 传入 Forge 导出的 `BlockInfo[]`，通过 `modBiomes` 传入目标世界的群系 ID 数组。JAR 静态扫描生成的候选清单不适用。原版 ID、属性和方块实体标识以项目内置的 Java 版 1.20.1 目录为准。

输入限于主世界平地工程，所有方块和群系的原值索引均为 `-1`。纯方块使用 `mc-map-patch-1`，纯群系及混合使用 `mc-map-patch-2`，字段见[施工包格式](../forge/README.md#文件格式)。仅改群系时保留空的 `changes` 和 `palette` 数组。同一区块的方块和群系需在同一批内。主世界群系单元的 Y 范围为 −16 至 79，未指定的单元与将来生成的外围区块沿用超平坦预设的平原群系。

写入前自动补齐注册的方块默认属性。未知 ID、无效属性、重复位置、方块实体、目录明确禁止绘制的状态和覆盖 Y=−64 基岩层的操作均无法通过校验。输入仅用于生成方块状态和群系，不执行外部命令或导入自定义 NBT。

**加载世界所用的模组及版本须与导出方块目录时一致。** 存档不包含模组本体，缺少模组时加载并保存可能导致对应方块丢失。碰撞与光照行为由游戏决定，实际外观和通行情况需在游戏内复核。

### 生成范围与输出

- **世界与地层**　新世界为创造模式的超平坦主世界。地表草方块的 Y 坐标范围为 −63 至 317，外围按相同地层生成。
- **高度图与出生点**　含模组方块的区块省略 `Heightmaps`，首次加载时由游戏按当前模组重建。纯原版区块写入四类高度图。出生点按脚部坐标选取，避开含模组方块的整列和净空不足的位置。
- **区块数量**　默认写入施工区块和出生点区块。出生点预生成半径为 0 至 12 个区块。所有批次、出生点和额外预生成范围合计最多 8,192 个区块。
- **容量限制**　每批方块和群系单元合计最多 500,000 处改动，两个调色板各限 65,536 项。JSON 文本不得超过 64 MiB，压缩数据解压后也受此限制。输入的方块目录最多 100,000 条，群系目录最多 65,536 条。存档文件合计最多 256 MiB，磁盘检查按分配单元取整并额外预留 64 MiB。
- **文件写入**　每次导出新建唯一子目录，独占创建各文件，最后写入 `level.dat`。失败时仅尝试清理本次新建且文件身份仍相符的条目。返回字段包括 `path`、`name`、`spawn`、`ground`、改动总数 `changes`、其中的群系单元数 `biomeChanges`、`chunks`、`regions` 和 `bytes`。

## 支持范围

| 项目 | 行为 |
| --- | --- |
| 世界 | Java 版 1.18 起使用的现代调色板布局，实际测试以 1.20.1 为准。识别 gzip、zlib、无压缩及外部 `.mcc`。旧版格式和 LZ4 会明确报错 |
| 材质 | 表面取最上方非空气方块，远景采用近似 RGB 颜色。真实方块状态及属性名保留在调色板 |
| 模组 | `await scanMods(path)` 识别 JAR 或 ZIP，目录仅扫描顶层。扫描内容包括方块状态资源及中英文名称，不执行类文件或解压到磁盘。多变体方块的候选状态仅供预览，注册表和动态方块以配套 Forge 模组为准 |
| 灰度图 | `readHeight(bytes)` 保留 16 位原始样本，8 位样本乘以 257，统一为 0 至 65,535。索引为 `z * width + x`。支持 Adam7、全灰调色板、灰色 RGB 和完全不透明的 Alpha 通道。彩色像素、透明区域、错误 CRC 和过大输入均无法通过校验 |
| 资源上限 | 单张高度图最多 33,554,432 像素，原始扫描线数据最多 128 MiB，超出限制的图像需分片导入。单个区块最大解压量为 32 MiB。单次静态模组扫描最多处理 2,048 个压缩包、100,000 条候选方块和 128 MiB 解压后的 JSON 数据 |

## 复核方法

测试与基准命令的工作目录为项目根目录。

```powershell
node --test world/test/*.test.cjs
node --test tests/patch-bundle.test.mjs
node world/benchmark.cjs
node world/benchmark.cjs 'E:\path\to\closed-test-copy'
node world/benchmark.cjs --stress
```

无参数基准会生成并清理 4 个区域、81 个区块的超平坦测试样本。`MCARCHER_FORGE_WORLD` 指向关闭的 1.20.1 超平坦测试世界副本（原点 Y=-61 为草方块），`MCARCHER_TACZ_JAR` 指向 TaCZ 测试 JAR 或专用模组目录。缺少变量时跳过相应真实资源测试，路径错误则失败。真实存档测试在读取后逐字节核对区域文件。压力测试在测试目录下临时创建 513 个区域文件，覆盖一个连续地块和 512 处相距较远的区块，完成后清理测试数据。

以下基准使用 Node.js 24.14.0，计时范围包括文件读取、解压、NBT 解析、方块与群系解码和返回值复制。文件读取可能命中系统缓存。MCP 端到端基准见[开发与构建](../docs/开发与构建.md)。

| 场景 | 打开世界 | 首次读取中心 81 个详细区块 | 同组再读 11 次中位数 |
| --- | ---: | ---: | ---: |
| [大陆街区独立世界](../docs/examples/MCarcher-Districts-1.20.1.zip)解压副本，6 个区域文件 | 6.93 ms | 42.04 ms | 4.11 ms |
| 稀疏压力夹具，513 个区域文件，每区块 10 个非空区段 | 11.50 ms | 38.42 ms | 3.59 ms |
| v0.6 历史记录，Forge 1.20.1 超平坦测试世界，4 个区域文件 | 20.14 ms | 45.18 ms | 1.23 ms |
| v0.6 历史记录，稀疏压力夹具，513 个区域文件，每区块 10 个非空区段 | 10.75 ms | 67.75 ms | 8.27 ms |

大陆街区的 1,376 个完整区块全部读取并核对每个区块首列的地表状态，详细读取总耗时 420.16 ms。压力测试读取 768 个区块后，缓存保留 142 个区块和 16 个区域句柄，估算数据量未超过测试设定的 12 MiB。

v0.6 的超平坦测试世界含 2,025 条区块记录，529 条已完整生成。旧版基准仅解码方块，未包含 v0.7 新增的群系解码。

[v0.7 Forge 验收数据](../docs/verification/v0.7-forge.json)另含四份河谷存档、旧版压力场景及大陆街区的全量回读结果。每个导出区块以 98,304 个方块位置和 1,536 个群系采样单元核对，包含空气和地下区段。
