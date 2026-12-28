---
name: interior-design
description: 用楼层用途和局部摆件组织咖啡厅、会议室、办公室，校验家具与通道。
metadata:
  mapstudio-category: interior
  mapstudio-mods: vanilla
---

# 临河工作室 · 家具与通道

## 按用途分层

占地 25×19 格，origin 为地板中心。楼层从 0 起，依次为 cafe、meeting、office。inspect_building 查本层平面、梯段、门扇与摆件。入口至楼梯和内门保持通畅，交会处留两格。

## 摆件坐标

floorPlans 中 details 每项为 `[x1,y1,z1,x2,y2,z2,方块状态]`，含两端。按未旋转建筑定位，X 从左墙向右，Z 从背墙向正门，Y 为本层地板上方 1 至 4 格。桌椅等采用局部 facing，随建筑旋转。

## 安全修改

furnished=false 仅关闭自动家具。details 整组替换，增补时须保留原项。同格以后写为准。每层最多 128 项，全楼 1024 项。修改层复查窗边灯具、座位起身空间及室内楼梯。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"临河工作室","style":"shop","x":-12,"y":0,"z":-9,"width":25,"depth":19,"floors":3,"facade":"ribbon","trim":"minecraft:gray_concrete","wall":"minecraft:orange_terracotta","floor":"minecraft:polished_andesite","roof":"minecraft:stone_bricks","crown":"garden","use":"office","finish":"industrial","floorPlans":{"0":{"use":"cafe","finish":"warm","split":false,"facade":"frame"},"1":{"use":"meeting","finish":"warm","floor":"minecraft:oak_planks","split":false,"furnished":false,"details":[[5,1,8,15,1,9,"minecraft:dark_oak_planks"],[6,1,6,6,1,6,"minecraft:spruce_stairs[facing=north]"],[6,1,11,6,1,11,"minecraft:spruce_stairs[facing=south]"],[9,1,6,9,1,6,"minecraft:spruce_stairs[facing=north]"],[9,1,11,9,1,11,"minecraft:spruce_stairs[facing=south]"],[12,1,6,12,1,6,"minecraft:spruce_stairs[facing=north]"],[12,1,11,12,1,11,"minecraft:spruce_stairs[facing=south]"],[14,1,6,14,1,6,"minecraft:spruce_stairs[facing=north]"],[14,1,11,14,1,11,"minecraft:spruce_stairs[facing=south]"],[2,1,4,2,3,13,"minecraft:bookshelf"],[6,1,2,14,3,2,"minecraft:gray_concrete"],[7,2,2,13,3,2,"minecraft:white_concrete"],[6,4,8,14,4,8,"minecraft:sea_lantern"]]}}}
  ]
}
```
