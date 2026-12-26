---
name: yuushya-facades
metadata:
  mapstudio-category: facade
  mapstudio-mods: yuushya
description: 方块小镇三层红砖书店，按柱网分配底商橱窗、办公层和阅览层。
---

# 方块小镇 · 红砖书店立面

## 材质

用 search_blocks 核对方块小镇 2.3.0 的 yuushya:red_bricks 墙砖、yuushya:dark_oak_framed_planks 框材和 yuushya:smooth_dark_stonetile 屋面。缺失时保留待确认材料清单。

## 入口锚点

模板 origin 为正门西半扇的地板格，主体起点相对偏移 (-10,0,-15)，宽 21、深 16。入口朝南，双门占局部 X=10、11。南侧留两格步道。

## 开间与用途

bay=5 时明框立柱按局部 X=0、5、10、15、20 排列。floorPlans 的 0 层用 ribbon 和 retail，沿街连续开窗。1 层用 frame 和 office，2 层用 library，窗间留书架背板。屋顶选 parapet。

## 验证

改 bay=4 可从四跨变成五跨。对照 inspect_building 的各层平面，检查门位、橱窗、柱距和隔墙。旋转后按实际入口外侧再读两格通道。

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
