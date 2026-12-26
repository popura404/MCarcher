---
name: doomsday-interiors
metadata:
  mapstudio-category: interior
  mapstudio-mods: doomsday_decoration
description: 用末日装饰的桌椅和小件布置双层维修铺，检查支撑、朝向、楼梯与门厅通路。
---

# 末日装饰 · 收音机维修铺

## 坐标和通道

模板按末日装饰 1.1.3 配置。origin 为正门西半扇地板格，楼宽 19、深 15，朝南。未旋转局部原点位于西北角。两层都设 split=false、furnished=false。预留 X=9、10 主通道和 X=14 至 17 的楼梯与平台。

## 首层维修台

在局部 Y=1、Z=3、X=3 至 5 放 doomsday_decoration:classroomdesk[facing=south]。Z=4 两端放 doomsday_decoration:chair[facing=north]。桌面 Y=2 依次放 doomsday_decoration:toolbox、doomsday_decoration:tablelamp、doomsday_decoration:radio。收件台放 doomsday_decoration:coffee。

## 二楼围桌

floorPlans 的 1 层地板比首层高 5 格，摆件的 Y 仍从 1 计算。Z=6、7 两排课桌背靠背，南北两侧椅子对坐。北窗木台放 doomsday_decoration:kettle。

## 核验支撑与旋转

用 inspect_building 复核门到平台的动线。read_blocks 抽查摆件下方支撑和椅背上方净空。整楼顺时针旋转 90° 后南门朝西，北向椅子朝东。保留局部 facing，避免重复旋转。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "building.add", "name": "南街收音机维修铺",
      "style": "shop", "x": -9, "y": 0, "z": -14,
      "width": 19, "depth": 15, "floors": 2, "rotation": 0,
      "facade": "frame", "bay": 6, "crown": "plant",
      "wall": "minecraft:light_gray_concrete", "trim": "minecraft:cyan_terracotta",
      "roof": "minecraft:deepslate_tiles", "glass": "minecraft:glass",
      "floor": "minecraft:polished_andesite", "use": "office", "finish": "industrial",
      "split": false, "furnished": false,
      "floorPlans": {
        "0": {
          "split": false, "furnished": false,
          "details": [
            [3,1,3,5,1,3,"doomsday_decoration:classroomdesk[facing=south]"],
            [3,1,4,3,1,4,"doomsday_decoration:chair[facing=north]"],
            [5,1,4,5,1,4,"doomsday_decoration:chair[facing=north]"],
            [3,2,3,3,2,3,"doomsday_decoration:toolbox[facing=south]"],
            [4,2,3,4,2,3,"doomsday_decoration:tablelamp[facing=south]"],
            [5,2,3,5,2,3,"doomsday_decoration:radio[facing=south]"],
            [2,1,7,2,1,9,"doomsday_decoration:classroomdesk[facing=east]"],
            [3,1,7,3,1,7,"doomsday_decoration:chair[facing=west]"],
            [3,1,9,3,1,9,"doomsday_decoration:chair[facing=west]"],
            [2,2,7,2,2,7,"doomsday_decoration:radio[facing=east]"],
            [2,2,8,2,2,8,"doomsday_decoration:tablelamp[facing=east]"],
            [2,2,9,2,2,9,"doomsday_decoration:toolbox[facing=east]"],
            [5,1,11,7,1,11,"minecraft:spruce_planks"],
            [5,2,11,5,2,11,"doomsday_decoration:radio[facing=south]"],
            [7,2,11,7,2,11,"doomsday_decoration:coffee[facing=south]"]
          ]
        },
        "1": {
          "use": "meeting", "floor": "minecraft:spruce_planks",
          "split": false, "furnished": false,
          "details": [
            [5,1,6,8,1,6,"doomsday_decoration:classroomdesk[facing=north]"],
            [5,1,7,8,1,7,"doomsday_decoration:classroomdesk[facing=south]"],
            [5,1,5,5,1,5,"doomsday_decoration:chair[facing=south]"],
            [7,1,5,7,1,5,"doomsday_decoration:chair[facing=south]"],
            [6,1,8,6,1,8,"doomsday_decoration:chair[facing=north]"],
            [8,1,8,8,1,8,"doomsday_decoration:chair[facing=north]"],
            [6,2,7,6,2,7,"doomsday_decoration:coffee[facing=south]"],
            [7,2,6,7,2,6,"doomsday_decoration:radio[facing=north]"],
            [5,2,6,5,2,6,"doomsday_decoration:tablelamp[facing=north]"],
            [2,1,2,2,2,6,"minecraft:bookshelf"],
            [11,1,2,13,1,2,"minecraft:spruce_planks"],
            [12,2,2,12,2,2,"doomsday_decoration:kettle[facing=south]"]
          ]
        }
      }
    }
  ]
}
```
