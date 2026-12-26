---
name: projection-reuse
description: 按投影库序号放置结构，校验锚点、旋转、镜像、空气写入和方块属性。
metadata:
  mapstudio-category: projection
  mapstudio-mods: vanilla
---

# 投影复用 · 锚点与朝向

## 选择原件

原工程保留可编辑的建筑和楼层参数。复用外形时从 read_map 的 library 取 index 和宽高深，按序号调用 prefab.add。投影仅含方块状态，容器内容、机器数据和实体另行处理。

## 变换原点

x、y、z 为变换后包围盒最小角。先镜像，再顺时针旋转，90° 或 270° 交换宽深。以门和楼梯校验朝向。沿街锚点间距取旋转后尺寸加退界，预留入口和路灯空间。

## 核验覆盖

未指定区域保持原状。仅在明确需要挖空时设 includeAir=true。read_blocks 对比编辑前后的入口、楼梯、缝隙与边界。遇方块实体或未知区块时调整位置或缩小施工范围。
