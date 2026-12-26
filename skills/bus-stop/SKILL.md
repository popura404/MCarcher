---
name: bus-stop
metadata:
  mapstudio-category: street
  mapstudio-mods: yuushya,doomsday_decoration
description: 组合方块小镇和末日装饰设计公交站，保留双向车道净空、路侧候车带及无障碍通道。
---

# 北岸公交站 · 站台与净空

## 沿路定位

方块小镇 2.3.0、末日装饰 1.1.3。origin 在东西向路面中心，Y=0 为路面。yuushya:asphalt 车道宽 9 格，Z=-4 至 4，净空 5 格。北侧人行道 Z=-6、-5，设施从 Z=-7 向北布置。

## 候车带

站台用 doomsday_decoration:cement，Z=-13 至 -7，黄色候车线嵌在 Z=-7。两组 doomsday_decoration:bench 间留 3 格。doomsday_decoration:bus_stop_board 下设 yuushya:medieval_street_light_pole。站牌、长椅和 doomsday_decoration:trashcan 朝南。doomsday_decoration:trafficcone 位于东端检修角。

## 适配已有道路

沿用路面时读取模板，省略首项 road.add，其余结构原点对齐现场，boxes 保持相对坐标。换侧时坐标与 facing 同步变换。read_blocks 抽查座位至路缘的支撑和头部净空，雨棚柱、锥桶不得占道。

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
