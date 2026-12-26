# 存档读取、区块管理、独立世界输出与资源扫描

[项目首页](../README.md) · [区块管理与恢复](../docs/区块管理.md) · [开发与构建](../docs/开发与构建.md) · [方块生成引擎](../engine/README.md)

面向 Minecraft Java 版 1.20.1，需要 Node.js 22.13 或更高版本。常规读图不会写入存档。打开时读取 `level.dat` 和区域目录，移动视口后再读对应区域索引及区块。独立世界输出只创建新文件夹。没有固定地图长宽，也不会为了连通两个相距很远的地点而填充中间坐标。

## 调用

```js
const { openWorld, blockAt } = require('./world/index.cjs')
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
      console.log(x, y, z, blockAt(c, x, y, z))
    }
  } finally {
    await world.close()
  }
}
```

这里的底层 Node 接口使用绝对路径。通过 [MCP](../docs/MCP.md) 调用时只传工作区相对路径。完整类型声明见 [index.d.cts](./index.d.cts)、[mods.d.cts](./mods.d.cts) 和 [height.d.cts](./height.d.cts)。

- `info.dimensions` 包含主世界、注册维度和存档中发现的嵌套自定义维度。高度上下界均含端点。无法从内嵌配置确定自定义维度高度时，`assumedHeight` 为真，施工前应在目标整合包校验。
- `regions()` 返回已有区域文件坐标。`regionMask(rx,rz)` 读取一个区域的索引，返回 32 × 32 的字节数组。0 表示缺失，1 表示索引中存在，2 表示扇区损坏或重叠。索引中存在的区块也可能尚未生成完毕。
- `getChunk(cx,cz)` 读取表面。缺失返回 `null`，生成中的区块标注 `partial`，损坏内容抛出带错误码的异常。不要将这三种情况视作空地。
- `getChunk(cx,cz,true)` 读取详细区段并验证所有方块索引。表面模式可以跳过完全被遮盖的区段，不能用作施工依据。仅含普通空气的区段省略。返回值支持转移到渲染线程，不会分离缓存中的缓冲区。
- `blockEntities` 仅传递方块实体的位置及类型，便于保护箱子与模组设备。背包、命令文本和机器配置不会传给视口。
- `getChunks(pairs,detail)` 保持输入顺序，内部并发有界。建议按地块小批请求。要求单个损坏区块不影响其他结果时，可像 [MCP 地图采样](../mcp/map.ts) 一样分别捕获每个 `getChunk` 调用的错误。
- `stats()` 的 `bytes` 为已解码数据的估算缓存量。进程总内存还包含临时解压区、JS 运行时、调用方保留的副本和其他资源。
- 世界坐标换算为区块索引时使用向下取整。例如 X = −1 位于区块 −1 的第 15 格，格号从 0 起算。
- 读取已保存退出的存档或一致副本。游戏外发生改动后调用 `await world.invalidate()` 重新读取元数据和目录，并丢弃此前缓存。已知所有变更区块及受影响的邻区时可以传入区块坐标数组。结束时调用 `await world.close()` 释放文件句柄。

## 查询和删除区块

`world.manageChunks` 使用当前维度的区块坐标。传入含端点的 `rect` 或 `chunks` 坐标列表。调用方需传入工程的 `zones` 保护区并负责授权。底层 API 不持有工程或 MCP 权限配置。

```js
const selection = { chunks: [[-1, 2], [5, 3]], zones: project.zones }
const counts = await world.manageChunks({ ...selection, action: 'inspect' })
const preview = await world.manageChunks({ ...selection, action: 'preview', mode: 'copy' })
```

`inspect` 只查区域索引。`preview` 额外校验相关区域和估算磁盘需求。确认范围、权限和空间后，用同一选区和模式传 `action: 'delete'`、`confirm: preview.confirm` 及已有父目录的绝对路径 `parent`。可传 `signal` 取消。返回的 `output` 或 `backup` 是相对父目录的子目录名。

默认 `copy` 保留原存档。显式选择 `in_place` 会以 JDK 17 或更高版本获取会话锁，先备份再替换原区域文件。操作前退出游戏并停服，核对完整备份。详见[区块管理与恢复](../docs/区块管理.md)。

## 将平地工程生成为独立世界

在工作线程调用 `createFlatWorld`。将 `parent` 设为已有的 saves 文件夹或其他父目录的绝对路径，`patch` 接受工程编译器生成的施工包对象或 JSON 字符串。示例中的 `catalog` 是目标整合包通过 Forge 配套模组导出的方块目录。

```js
const { createFlatWorld } = require('./world/new-world.cjs')

async function saveDesign(parent, patch, useMods, catalog) {
  if (useMods && (catalog?.format !== 'mc-map-catalog-1' ||
    catalog.dataVersion !== 3465 || !Array.isArray(catalog.blocks))) {
    throw Error('请选择目标整合包导出的 Java 1.20.1 目录')
  }
  return createFlatWorld({
    parent, patch, name: '河谷新城', ground: 64,
    spawn: { x: 0, y: 65, z: 0 }, spawnRadius: 0,
    modBlocks: useMods ? catalog.blocks : undefined
  })
}
```

- 默认仅导出原版普通方块。用户明确选择含模组世界后才传 `modBlocks`。它只接受 Forge 导出的 `BlockInfo[]`，不能用 JAR 静态扫描得到的候选清单替代。原版 ID、属性和方块实体标识始终以随程序提供的 Java 1.20.1 目录为准。
- 仅接受 `mc-map-patch-1` 主世界平地工程，所有位置的原方块索引均为 `-1`。写入前补齐注册的默认属性，拒绝未知 ID、无效属性、重复位置、方块实体和覆盖 Y = −64 基岩层的操作。输入只用于生成方块状态，不执行外部命令，不导入自定义 NBT。
- **使用原来导出目录的同一套模组和版本打开世界。** 存档不包含模组本体。缺少模组时加载并保存可能丢失对应方块。模组的碰撞与光照行为由游戏负责，实际外观和通行情况需在游戏内检查。
- 含模组方块的区块省略 `Heightmaps`，首次加载时由游戏依据当前模组重建。纯原版区块仍写入四类高度图。出生点按脚部坐标选取，避开含模组方块的整列和缺少净空的地点。
- 新世界为创造模式超平坦主世界。地面草方块 Y 范围为 −63 至 317，外围按相同地层生成。默认写入施工区块和出生点区块，可选出生点预生成半径 0 至 12 个区块。
- 单包最多 50 万处施工、65,536 条调色板记录、8,192 个施工区块。启用额外预生成时包含新增范围共计不超过 8,192 个区块。模组注册表最多 10 万条。存档文件合计最多 256 MiB，磁盘检查按分配单元取整并额外预留 64 MiB。
- 每次新建唯一子目录，独占创建各文件，最后写入 `level.dat`。失败时仅尝试清理本次新建且文件身份仍相符的条目。返回值含 `path`、`name`、`spawn`、`ground`、`changes`、`chunks`、`regions` 和 `bytes`。

## 支持范围

| 项目 | 行为 |
| --- | --- |
| 世界 | Java 版 1.18 起使用的现代调色板布局，实际测试以 1.20.1 为准。识别 gzip、zlib、无压缩及外部 `.mcc`。旧版格式和 LZ4 会明确报错 |
| 材质 | 表面取最上方非空气方块，远景采用近似 RGB 颜色。真实方块状态及属性名保留在调色板 |
| 模组 | `await scanMods(path)` 识别 JAR 或 ZIP，目录仅扫描顶层。读取方块状态资源及中文、英文名称，不执行类文件，不提取到磁盘。多变体给出的状态是预览建议，注册表和动态方块须以配套 Forge 模组为准 |
| 灰度图 | `readHeight(bytes)` 保留 16 位原始样本，8 位样本乘 257，统一为 0 至 65535。索引为 `z * width + x`。支持 Adam7、全灰调色板、灰色 RGB 和完全不透明的 Alpha 通道。彩色像素、透明区域、错误 CRC 和过大输入会提示错误 |
| 资源上限 | 单张高度图最多 33,554,432 像素，原始扫描线数据最多 128 MiB。超大图请切片导入。单个区块最大解压量 32 MiB。静态模组扫描每次最多 2048 个压缩包、100,000 条候选方块、128 MiB 解压 JSON |

## 复核方法

在项目根目录执行以下命令。

```powershell
node --test world/test/*.test.cjs
node world/benchmark.cjs 'E:\path\to\closed-save'
node world/benchmark.cjs --stress
```

本机有现成的 Forge QA 存档和 TaCZ 模组时会额外运行实际文件测试，否则对应两项跳过。真实存档测试在读取后逐一核对区域文件字节。压力测试在测试目录下临时构造 513 个区域文件，含一个连续地块和 512 处相距很远的区块，完成后清理测试夹具。

下表为 Node.js 24.14.0 本机实测。数据只覆盖文件读取、解压、NBT 解析、方块解码和返回值复制。文件可能已有系统缓存。MCP 端到端基准见[性能与验证](../docs/开发与构建.md)。

| 场景 | 打开世界 | 首次读取中心 81 个详细区块 | 同组再读 11 次中位数 |
| --- | ---: | ---: | ---: |
| Forge 1.20.1 超平坦测试世界，4 个区域文件 | 20.14 ms | 45.18 ms | 1.23 ms |
| 稀疏压力夹具，513 个区域文件，每区块 10 个非空区段 | 10.75 ms | 67.75 ms | 8.27 ms |

实际存档的 2025 条区块记录中有 529 条完整生成。压力夹具读取了 768 个区块后，缓存保留 142 个区块和 16 个区域句柄，估算数据量未超过测试设定的 12 MiB。
