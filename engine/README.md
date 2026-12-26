# 方块设计引擎

[项目首页](../README.md) · [开发与构建](../docs/开发与构建.md) · [存档与资源读取](../world/README.md)

本目录是 MCP 服务使用的 TypeScript 方块生成引擎。它只接收对象、区间和字节数组，不访问磁盘或网络。读图、冲突检查、导出和游戏内施工由服务及配套 Forge 模组处理。

## 坐标与局部更新

入口见 [index.ts](./index.ts)，工程对象见 [model.ts](./model.ts)。

- X 向东，Z 向南。地坪 Y 和道路 Y 是脚下支撑方块的坐标。选区六个边界都包含在内，可仅提供其中几项。
- 道路先合并为一层，建筑和投影按对象数组中的顺序放置。相同坐标的后一次写入生效。只接到一个空气方块时，该格应当被清空。没有接到写入时保留原方块。
- `objectBounds(obj)` 返回保守的包围盒。移动、旋转和删除对象后，刷新旧、新范围与相邻网格的接缝。对长路可只传局部区间给 `generate`，该区间须同时包含其他相交道路，才能正确计算路口。
- 建筑与投影的 X、Z 对应旋转后占地的最小角。旋转角度为 0、90、180、270，正方向顺时针。默认建筑正立面朝南。镜像在旋转前沿本地 X 方向翻转。

```ts
import { makeRoad, makeBuilding, generate } from './engine/index.ts'

const road = makeRoad('main', [{x:-60,y:64,z:8}, {x:90,y:64,z:8}], {
  width:7, sidewalk:2, lamps:true, lampSpacing:16, clearance:4
})
const warehouse = makeBuilding('depot', -12, 64, -17, {
  style:'warehouse', floors:2, width:31, depth:21, split:true
})
const changes = new Map<string,string>()
generate([road,warehouse], (x,y,z,state) => {
  changes.set([x,y,z].join(','), state)
}, {minX:-16,maxX:-1,minZ:0,maxZ:15})
```

## 道路

车道宽与单侧人行道宽分别设置。正交路段的偶数宽度偏向正坐标一侧半格，调换起终点后边缘不会错位。路面沿相邻路点的高度线性插值，转折处用圆形端部衔接。坡度过大仍会出现台阶，需在设计中调整节点高度。此模块不自行挖山或判断桥梁承重。

- `material`、`sidewalkMaterial`、`markingMaterial` 接受原版和模组的方块 ID 与状态。路灯在连续的路径里程上按间距放置，路缘宽为零时只补灯座。
- `clearance` 为要清空的路面上方格数。`foundation` 为要向下补的石质路基层数。默认均为零。在已有世界应先确认是否有建筑、地下室或设备。
- 同高度或相差一格的交叉道路合并，车道优先于人行道。不同标高的路面可并存。净空不足时会跳过路灯，但通过性仍需游戏内检查。
- 路径按连续 32 段建立范围索引并保留累计里程。长距离请求沿段落扫过的区域分批处理，不创建整张地图的体素数组。点位变化时自动使索引失效。

## 建筑

可用 `warehouse`、`residential` 和 `shop` 三种参数化布局。可改宽深、层数、门偏移、隔断、陈设和四类主要材质。室内空位显式写空气，施工前检查与已有建筑的重叠。基础构件采用普通方块，自动陈设避免使用容器等需要附加数据的方块。

默认仓库为 31 × 21 格，西侧挑空，东侧办公，含五格装卸门、独立西侧人行门和楼梯。每层五格，地坪 Y=0 时二层地板 Y=5。屋顶占地坪以上的第 `层数 × 5` 到 `层数 × 5 + 2` 格。实际走廊、楼梯和门口坐标可由 `buildingPlan` 读取。小地块自动压缩隔间。单体宽深为 11 至 512 格，层数为 1 至 48，仍须遵守目标维度的高度范围。

## 建筑投影

| 调用 | 支持范围 |
| --- | --- |
| `captureTemplate(name,bounds,readBlock)` | 按选区读取完整状态字符串。返回 `undefined` 的位置不施工。缺失位置、可能有附加数据的内容会写入警告 |
| `importTemplate(bytes,filename)` | 检查 NBT 内容，识别原版结构、[Sponge v2 与 v3](https://github.com/SpongePowered/Schematic-Specification)、[Litematica](https://github.com/maruohon/litematica/issues/53) 常见 v4 至 v7 方块结构。支持 GZIP、zlib 与未压缩大端 NBT |
| `makePrefab(id,x,y,z,template,options)` | 旋转、镜像并按需放置。默认不粘贴空气。选择 `includeAir:true` 才清空投影中明确记录的空气格 |
| `exportSchem(template)` | 输出 GZIP 压缩的 Sponge v2 字节数组。未选中间隙编码为 `minecraft:structure_void`，导回本程序时跳过 |

导入时以最小角归一化，保留原始 `offset` 供参考。Litematica 支持有符号尺寸与多个区域，间隙保持留空。重叠块以后读的区域为准并提示。门铰链、楼梯形状、方向属性、轴向、轨道和告示牌角度等常见方块状态会随变换调整。

每个投影的包围体积最多 4,194,304 格，压缩前后各不超过 64 MiB，单边不超过 65,535 格。这个上限与世界总尺寸无关。解析时另限制嵌套、标签和子区数量。

投影保存方块状态。未迁移容器物品、告示牌文字、命令、实体、计划更新、生物群系、机器网络和其他方块实体附加数据。发现相关内容后返回 `template.warnings`，应保留原文件并在游戏内复核。模组自定义朝向规则、不同版本数据和外部软件对空位的解释不能保证一致。

## 验证

在项目根目录使用 Node.js 24 执行。

```powershell
node --test engine/tests/*.test.mjs
node engine/tests/bench.mjs
```

测试覆盖负坐标、跨区接缝、坡度取整、平交和立交、不同旋转下的门和楼梯、逐层步行路径、投影稀疏回读、多区域负尺寸、位打包边界、损坏文件与压缩读写。步行测试按方块占用、两格净高与有向阶梯检查，不模拟完整游戏碰撞。

基准连续预热后测量 31 次，输出中位数和第 95 百分位。只计 CPU 方块生成与包围盒查询，不包含存档读取、网格构建、渲染帧率或 Forge 写入。
