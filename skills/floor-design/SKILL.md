---
name: floor-design
description: 以楼层范围复用标准层参数，保留局部用途、隔断与摆件覆盖。
metadata:
  mapstudio-category: floor
  mapstudio-mods: vanilla
---

# 花园公寓 · 标准层与例外层

## 对齐楼层

以地板中心为 origin，模板占地 29 × 21 格，共七层。level 从 0 计数，地板 Y=基准 Y+5×level。室内局部 Y=1 至 4。warehouse 高跨主厅没有上层楼板，只对办公翼分层。

## 合并设置

先用 read_object 核查已有覆盖，edit.set 只写差异。floorRanges 含起止两端，按顺序合并，再应用 floorPlans。例如给二到六楼增加隔墙，只让四楼换冷色内装，传 {"floorRanges":[{"from":1,"to":5,"set":{"split":true}}],"floorPlans":{"3":{"finish":"cool"}}}。首层和顶层不变。

## 核验例外

用 inspect_building 分别核对 level=0、1、3、6 的楼梯平台、内门和隔断。resetFloors:[3] 先清除四楼全部覆盖及手工摆件，再应用范围设置。仅在需要整体还原时使用。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"花园公寓","style":"residential","x":-14,"y":0,"z":-10,"width":29,"depth":21,"floors":7,"facade":"loggia","trim":"minecraft:stripped_spruce_log[axis=y]","bay":6,"crown":"garden","wall":"minecraft:white_concrete","floor":"minecraft:oak_planks","roof":"minecraft:smooth_stone","use":"apartment","finish":"warm","floorRanges":[{"from":1,"to":5,"set":{"split":true,"doorOffset":1,"partition":"minecraft:smooth_sandstone"}}],"floorPlans":{"0":{"use":"lobby","split":false,"facade":"frame","floor":"minecraft:polished_andesite"},"3":{"finish":"cool","floor":"minecraft:birch_planks"},"6":{"use":"library","split":false,"facade":"ribbon"}}}
  ]
}
```
