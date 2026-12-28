---
name: yuushya-roads
metadata:
  mapstudio-category: road
  mapstudio-mods: yuushya
description: 用方块小镇 Yuushya 的沥青、护栏和箭头铺设双向道路，检查路缘、过街线和交通方向。
---

# 方块小镇 · 双向两车道

## 材料校验

search_blocks 核验注册状态、方块实体标记和属性值。方块小镇 2.3.0 用 yuushya:asphalt、yuushya:road_marking_arrow_forward、yuushya:road_fence、yuushya:white_concrete_top。人行道用 minecraft:smooth_stone，仅在明确指定并核验末日装饰后可用 doomsday_decoration:cement。

## 道路断面

origin 为路段中点，Y 为路面。road.add 东西向中心线 X=-24 至 24。width=7、sidewalk=2 时车道 Z=-3 至 3，路缘 Z=±4、±5。路基 1 格，车道净空 4 格。铺设前核对原地表，避开地下设施和路口。

## 箭头和过街线

右侧通行。北半幅箭头 (9,1,-2) facing=west，南半幅 (-9,1,2) facing=east。箭头下保留沥青，周围留 3 × 3 格模型空间。过街条纹用白色顶面方块替换 Y=0、X=-1 至 1、Z=-3、-1、1、3 的路面。

## 护栏和复核

护栏 Y=1。北侧 Z=-4，facing=south，沿 +X 的 pos 依次为 right、middle、left。南侧 Z=4，facing=north，顺序反转。单格 pos=none。外侧留人行带，过街处和站口留缺口。标线、箭头和护栏用独立的 structure.add，随中心线同步移动，read_blocks 复核。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "road.add", "name": "滨河路 · 双向两车道",
      "points": [[-24,0,0],[24,0,0]], "width": 7, "sidewalk": 2,
      "material": "yuushya:asphalt", "sidewalkMaterial": "minecraft:smooth_stone",
      "markings": true, "markingMaterial": "minecraft:yellow_concrete",
      "foundation": 1, "clearance": 4, "lamps": false
    },
    {
      "type": "structure.add", "name": "过街线与导向箭头", "x": 0, "y": 0, "z": 0,
      "boxes": [
        [-1,0,-3,1,0,-3,"yuushya:white_concrete_top"],
        [-1,0,-1,1,0,-1,"yuushya:white_concrete_top"],
        [-1,0,1,1,0,1,"yuushya:white_concrete_top"],
        [-1,0,3,1,0,3,"yuushya:white_concrete_top"],
        [9,1,-2,9,1,-2,"yuushya:road_marking_arrow_forward[facing=west]"],
        [-9,1,2,-9,1,2,"yuushya:road_marking_arrow_forward[facing=east]"]
      ]
    },
    {
      "type": "structure.add", "name": "两侧护栏", "x": 0, "y": 1, "z": 0,
      "boxes": [
        [-20,0,-4,-20,0,-4,"yuushya:road_fence[facing=south,pos=right]"],
        [-19,0,-4,-16,0,-4,"yuushya:road_fence[facing=south,pos=middle]"],
        [-15,0,-4,-15,0,-4,"yuushya:road_fence[facing=south,pos=left]"],
        [15,0,4,15,0,4,"yuushya:road_fence[facing=north,pos=left]"],
        [16,0,4,19,0,4,"yuushya:road_fence[facing=north,pos=middle]"],
        [20,0,4,20,0,4,"yuushya:road_fence[facing=north,pos=right]"]
      ]
    }
  ]
}
```
