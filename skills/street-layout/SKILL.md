---
name: street-layout
description: 按中心线确定车道、路缘和建筑退界，兼顾道路微调和店铺入口。
metadata:
  mapstudio-category: road
  mapstudio-mods: vanilla
---

# 河岸支路 · 沿街排布

## 路缘与净空

模板以东西向路段中点为 origin，路面相对 Y=0。中心线两端 X=-24、24。width=7 时车道占 Z=-3 至 3，sidewalk=2 时人行道外缘在 ±5。圆头、转弯和路灯会扩大包围盒，用 validate_design 核对实际范围。

## 店铺退界

把北侧商铺朝南布置，南侧朝北。模板北侧店门在 Z=-8，门前用两格铺地接到人行道。read_surface 检查门前地坪与路面标高，read_blocks 检查门扇上方、路灯和车道净空。

## 局部改线

read_object 取得节点索引，给 edit.set 传 {"pointEdits":[{"index":1,"y":65}]}，坐标为绝对值。多条路共用的交点分别更新，支路不会自动跟随。路口和地下设施有冲突时优先绕行或分段调坡。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"road.add","name":"河岸支路","points":[[-24,0,0],[24,0,0]],"width":7,"sidewalk":2,"material":"minecraft:gray_concrete","markings":true,"lamps":false,"clearance":5},
    {"type":"building.add","name":"沿街杂货铺","style":"shop","x":-9,"y":0,"z":-22,"width":19,"depth":15,"floors":2,"use":"office","facade":"frame","crown":"parapet","floorPlans":{"0":{"use":"retail","split":false}}},
    {"type":"structure.add","name":"门前铺地","x":-9,"y":0,"z":-7,"boxes":[[0,0,0,18,0,1,"minecraft:smooth_stone"]]}
  ]
}
```
