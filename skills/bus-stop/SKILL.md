---
name: bus-stop
metadata:
  mapstudio-category: street
  mapstudio-mods: yuushya,doomsday_decoration
description: 组合方块小镇和末日装饰设计公交站，保留双向车道净空、路侧候车带及无障碍通道。
---

# 北岸公交站 · 站台与净空

## 沿路定位

模板基于方块小镇 2.3.0 和末日装饰 1.1.3。origin 在东西向路面中心，Y=0 为路面。yuushya:asphalt 车道宽 9 格，Z=-4 至 4，北侧人行道为 Z=-6、-5。车道上方净空 5 格，设施从 Z=-7 向北布置。

## 候车带

用 doomsday_decoration:cement 把站台从 Z=-13 铺到 -7。黄色候车线嵌在 Z=-7。两排 doomsday_decoration:bench 中间留三格。doomsday_decoration:bus_stop_board 下方加 yuushya:medieval_street_light_pole。站牌、长椅和 doomsday_decoration:trashcan 都朝南。doomsday_decoration:trafficcone 设在东端检修角。

## 适配已有道路

已有路面时读取模板，去掉第一项 road.add，将剩余结构原点对齐现场，boxes 保持相对坐标。站台换侧时同时变换坐标和 facing。用 read_blocks 沿座位至路缘抽查脚下和头部，确保没有雨棚柱或锥桶挡住通道。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "road.add", "name": "北岸大道 · 双向车道",
      "points": [[-32,0,0],[32,0,0]],
      "width": 9, "sidewalk": 2, "foundation": 1, "clearance": 5,
      "material": "yuushya:asphalt", "sidewalkMaterial": "doomsday_decoration:cement",
      "markings": true, "markingMaterial": "minecraft:yellow_concrete", "lamps": false
    },
    {
      "type": "structure.add", "name": "站台与候车线", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [-12,0,-13,12,0,-7,"doomsday_decoration:cement"],
        [-12,0,-13,12,0,-13,"minecraft:polished_andesite"],
        [-10,0,-7,7,0,-7,"minecraft:yellow_concrete"],
        [-11,0,-7,-11,0,-7,"minecraft:sea_lantern"],
        [8,0,-7,8,0,-7,"minecraft:sea_lantern"],
        [-1,0,-11,1,0,-8,"minecraft:smooth_stone"]
      ]
    },
    {
      "type": "structure.add", "name": "双座区玻璃候车棚", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [-6,1,-12,6,3,-12,"minecraft:light_blue_stained_glass"],
        [-6,1,-12,-6,3,-12,"minecraft:polished_basalt[axis=y]"],
        [0,1,-12,0,3,-12,"minecraft:polished_basalt[axis=y]"],
        [6,1,-12,6,3,-12,"minecraft:polished_basalt[axis=y]"],
        [-6,1,-11,-6,3,-10,"minecraft:light_blue_stained_glass"],
        [6,1,-11,6,3,-10,"minecraft:light_blue_stained_glass"],
        [-6,1,-9,-6,3,-9,"minecraft:polished_basalt[axis=y]"],
        [6,1,-9,6,3,-9,"minecraft:polished_basalt[axis=y]"],
        [-7,4,-13,7,4,-8,"minecraft:cyan_concrete"],
        [-5,4,-11,5,4,-10,"minecraft:light_blue_stained_glass"],
        [-5,4,-9,-3,4,-9,"minecraft:sea_lantern"],
        [3,4,-9,5,4,-9,"minecraft:sea_lantern"],
        [-7,4,-8,7,4,-8,"minecraft:white_concrete"],
        [-1,4,-8,1,4,-8,"minecraft:orange_concrete"]
      ]
    },
    {
      "type": "structure.add", "name": "北岸站牌与支杆", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [-9,1,-9,-9,1,-9,"yuushya:medieval_street_light_pole[facing=south]"],
        [-9,2,-9,-9,2,-9,"doomsday_decoration:bus_stop_board[facing=south]"]
      ]
    },
    {
      "type": "structure.add", "name": "面街长椅与垃圾桶", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [-4,1,-10,-2,1,-10,"doomsday_decoration:bench[facing=south]"],
        [2,1,-10,4,1,-10,"doomsday_decoration:bench[facing=south]"],
        [7,1,-10,7,1,-10,"doomsday_decoration:trashcan[facing=south]"]
      ]
    },
    {
      "type": "structure.add", "name": "东端检修角 · 锥桶", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [9,1,-10,9,1,-10,"doomsday_decoration:trafficcone"],
        [10,1,-12,10,1,-12,"doomsday_decoration:trafficcone"],
        [11,1,-10,11,1,-10,"doomsday_decoration:trafficcone"]
      ]
    }
  ]
}
```
