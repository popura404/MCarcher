---
name: yuushya-roads
metadata:
  mapstudio-category: road
  mapstudio-mods: yuushya
description: 用方块小镇 Yuushya 的沥青、护栏和箭头铺设双向道路，检查路缘、过街线和交通方向。
---

# 方块小镇 · 双向两车道

## 材料校验

先用 search_blocks 核对注册状态、方块实体标记和属性值。模板按方块小镇 2.3.0 配置，使用 yuushya:asphalt、yuushya:road_marking_arrow_forward、yuushya:road_fence 和 yuushya:white_concrete_top。人行道用 minecraft:smooth_stone。若明确指定末日装饰且已核验，也可用 doomsday_decoration:cement。

## 道路断面

origin 取路段中点，Y 为路面层。先用 road.add 建立东西向中心线，X 从 -24 到 24。width=7、sidewalk=2 时车道 Z=-3 至 3，路缘 Z=±4、±5。路基 1 格、车道上方净空 4 格。读取原地表，避免碰到地下设施或覆盖路口。

## 箭头和过街线

按右侧通行布置。北半幅在 (9,1,-2) 放 facing=west 的箭头，南半幅在 (-9,1,2) 放 facing=east，箭头下保留沥青，周围留 3 × 3 的模型空间。过街条纹用白色顶面方块替换 Y=0、X=-1 至 1、Z=-3、-1、1、3 的路面。

## 护栏和复核

北侧护栏位于 Z=-4、Y=1，facing=south，沿 +X 的 pos 顺序为 right、middle、left。南侧在 Z=4，facing=north，顺序反转。单格 pos=none。保留外侧人行带，过街处和站口留缺口。标线、箭头和护栏是独立的 structure.add，中心线变化时同步移动并用 read_blocks 核对。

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
