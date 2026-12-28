---
name: street-layout
description: 按中心线确定车道、路缘和建筑退界，兼顾道路微调和店铺入口。
metadata:
  mapstudio-category: road
  mapstudio-mods: vanilla
---

# 河岸支路 · 沿街排布

## 路缘与净空

origin 取东西向路段中点，路面 Y=0。中心线 X=-24 至 24。width=7 时车道占 Z=-3 至 3，sidewalk=2 时人行道外缘在 Z=±5。圆头、弯道和路灯扩大包围盒，以 validate_design 试算为准。

## 店铺退界

北侧商铺朝南，南侧朝北。北侧店门在 Z=-8，门前两格铺地接人行道。read_surface 核对门前地坪和路面标高，read_blocks 查门扇上方、路灯和车道净空。

## 局部改线

read_object 取节点索引，edit.set 用 `{"pointEdits":[{"index":1,"y":65}]}` 设绝对标高。共用交点需逐路更新，支路不自动跟随。地下设施与路口冲突时优先绕行或分段调坡。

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
