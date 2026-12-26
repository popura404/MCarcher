---
name: interior-design
description: 用楼层用途和局部摆件组织咖啡厅、会议室、办公室，校验家具与通道。
metadata:
  mapstudio-category: interior
  mapstudio-mods: vanilla
---

# 临河工作室 · 家具与通道

## 按用途分层

模板以地板中心为 origin，25 × 19 格。首层 cafe，二楼 meeting，三楼 office。楼层从 0 编号。先用 inspect_building 读取当前层平面、梯段、门扇和摆件。预留入口到楼梯和内门的连续通道，会车处留两格。

## 摆件坐标

floorPlans 中的 details 每项为 [x1,y1,z1,x2,y2,z2,方块状态]，含两端。坐标基于未旋转的建筑，X 从左墙向右，Z 从背墙向正门，Y 从本层地板上方 1 至 4。用局部 facing 和熟悉的朝向方块构成桌椅，旋转建筑会同时旋转摆件。

## 安全修改

furnished=false 只关闭自动家具。details 会替换整个数组，先保留原件，再增补新项。后写覆盖先写。每层最多 128 项、全楼 1024 项。核对窗边灯具、座位起身空间和室内楼梯，重新巡检修改层。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"临河工作室","style":"shop","x":-12,"y":0,"z":-9,"width":25,"depth":19,"floors":3,"facade":"ribbon","trim":"minecraft:gray_concrete","wall":"minecraft:orange_terracotta","floor":"minecraft:polished_andesite","roof":"minecraft:stone_bricks","crown":"garden","use":"office","finish":"industrial","floorPlans":{"0":{"use":"cafe","finish":"warm","split":false,"facade":"frame"},"1":{"use":"meeting","finish":"warm","floor":"minecraft:oak_planks","split":false,"furnished":false,"details":[[5,1,8,15,1,9,"minecraft:dark_oak_planks"],[6,1,6,6,1,6,"minecraft:spruce_stairs[facing=north]"],[6,1,11,6,1,11,"minecraft:spruce_stairs[facing=south]"],[9,1,6,9,1,6,"minecraft:spruce_stairs[facing=north]"],[9,1,11,9,1,11,"minecraft:spruce_stairs[facing=south]"],[12,1,6,12,1,6,"minecraft:spruce_stairs[facing=north]"],[12,1,11,12,1,11,"minecraft:spruce_stairs[facing=south]"],[14,1,6,14,1,6,"minecraft:spruce_stairs[facing=north]"],[14,1,11,14,1,11,"minecraft:spruce_stairs[facing=south]"],[2,1,4,2,3,13,"minecraft:bookshelf"],[6,1,2,14,3,2,"minecraft:gray_concrete"],[7,2,2,13,3,2,"minecraft:white_concrete"],[6,4,8,14,4,8,"minecraft:sea_lantern"]]}}}
  ]
}
```
