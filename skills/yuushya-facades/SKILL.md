---
name: yuushya-facades
metadata:
  mapstudio-category: facade
  mapstudio-mods: yuushya
description: 方块小镇三层红砖书店，按柱网分配底商橱窗、办公层和阅览层。
---

# 方块小镇 · 红砖书店立面

## 材质

search_blocks 核验方块小镇 2.3.0 墙砖 yuushya:red_bricks、框材 yuushya:dark_oak_framed_planks、屋面 yuushya:smooth_dark_stonetile。缺失材料列为待确认。

## 入口锚点

origin 为正门西侧门扇下的地板格，主体偏移 (-10,0,-15)，宽 21、深 16。双门朝南，占局部 X=10、11，门外留 2 格步道。

## 开间与用途

bay=5 时明框立柱位于局部 X=0、5、10、15、20。floorPlans 第 0 层 ribbon、retail，沿街连续开窗。第 1 层 frame、office，第 2 层 library，窗间留书架背板。屋顶 parapet。

## 验证

bay=4 时四跨变五跨。inspect_building 逐层核对门位、橱窗、柱距和隔墙。旋转后按入口朝向复查门外 2 格通道。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "building.add", "name": "槐街红砖书店",
      "style": "shop", "x": -10, "y": 0, "z": -15,
      "width": 21, "depth": 16, "floors": 3, "rotation": 0,
      "facade": "frame", "bay": 5, "crown": "parapet",
      "wall": "yuushya:red_bricks", "trim": "yuushya:dark_oak_framed_planks",
      "roof": "yuushya:smooth_dark_stonetile", "glass": "minecraft:light_blue_stained_glass",
      "floor": "minecraft:birch_planks", "use": "office", "finish": "warm",
      "split": false, "furnished": true,
      "floorPlans": {
        "0": {"facade": "ribbon", "use": "retail", "floor": "minecraft:smooth_stone"},
        "1": {"use": "office"},
        "2": {"use": "library"}
      }
    }
  ]
}
```
