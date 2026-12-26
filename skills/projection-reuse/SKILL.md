---
name: projection-reuse
description: 按投影库序号放置结构，校验锚点、旋转、镜像、空气写入和方块属性。
metadata:
  mapstudio-category: projection
  mapstudio-mods: vanilla
---

# 投影复用 · 锚点与朝向

## 选择原件

保留可编辑的建筑和楼层参数。复用相同外形时从 read_map 的 library 取得 index、宽高深，使用 prefab.add。投影仅包含方块状态，容器内容、机器数据和实体需另外处理。

## 变换原点

x、y、z 指旋转后的包围盒最小角。镜像先于顺时针旋转，90° 和 270° 交换宽深。先用门和楼梯两个不对称部件校验朝向。沿街复制时按旋转后的尺寸加退界计算下一个锚点，留足入口和路灯空间。

## 核验覆盖

默认保留未指定区域。只有明确要求挖空时才设置 includeAir=true。read_blocks 对比原地表和设计后的入口、楼梯、缝隙和边界。发现方块实体或未知区块时，调整位置或缩小施工范围。
