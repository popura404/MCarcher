---
name: floor-design
description: 以楼层范围复用标准层参数，保留局部用途、隔断与摆件覆盖。
metadata:
  mapstudio-category: floor
  mapstudio-mods: vanilla
---

# 花园公寓 · 标准层与例外层

## 对齐楼层

占地 29×21 格，七层。origin 为地板中心。level 从 0 起，地板 Y=基准 Y+5×level，室内局部 Y=1 至 4。warehouse 高跨主厅无上层楼板，仅办公翼分层。

## 一层与前庭

首层大堂朝向小区步道。配 street-layout 的 court 时，把公寓原点放在前庭南入口以北 43 格，保持同一标高。长椅面向通路，单元门与横向出口前不种树。

## 合并设置

read_object 查已有覆盖，edit.set 只写差异。floorRanges 含首尾层，按顺序合并后应用 floorPlans。二至六楼加隔墙、仅四楼改冷色内装，首层和顶层不变，参数为 `{"floorRanges":[{"from":1,"to":5,"set":{"split":true}}],"floorPlans":{"3":{"finish":"cool"}}}`。

## 核验例外

inspect_building 核对 level=0、1、3、6 的楼梯平台、内门和隔断。`resetFloors:[3]` 先清除四楼全部覆盖和手工摆件，再应用范围设置，仅适用于整层还原。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"花园公寓","style":"residential","x":-14,"y":0,"z":-10,"width":29,"depth":21,"floors":7,"facade":"loggia","trim":"minecraft:stripped_spruce_log[axis=y]","bay":6,"crown":"garden","wall":"minecraft:white_concrete","floor":"minecraft:oak_planks","roof":"minecraft:smooth_stone","use":"apartment","finish":"warm","floorRanges":[{"from":1,"to":5,"set":{"split":true,"doorOffset":1,"partition":"minecraft:smooth_sandstone"}}],"floorPlans":{"0":{"use":"lobby","split":false,"facade":"frame","floor":"minecraft:polished_andesite"},"3":{"finish":"cool","floor":"minecraft:birch_planks"},"6":{"use":"library","split":false,"facade":"ribbon"}}}
  ]
}
```
