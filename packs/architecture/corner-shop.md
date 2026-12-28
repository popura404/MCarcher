---
name: corner-shop
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
description: 原版街角双层商铺，分开控制主体、门前退界和雨棚。
---

# 街角咖啡屋 · 门面与雨棚

## 门前退界

origin 在道路北侧人行道外沿，Y 对齐路面。主体 17 × 15 格，相对范围 (-8,0,-17) 至 (8,0,-3)，门朝南，门到路缘留两格步道。商铺改至路南时，主体旋转 180°，雨棚按新包围盒定位。

## 主体与配件

building.add 保留可编辑楼层，structure.add 单设雨棚。棚底 Y+4，覆盖 X=-4 至 4、Z=-2 至 -1，避开路灯和窗洞。调层用 edit 保留原 ID，入口移动时雨棚同步。

## 街景衔接

配 street-layout 的 boulevard 时，商铺原点放在路心以北 10 格，门槛距路心 13 格，雨棚下方仍可通行。已有街道可用 sidewalk 补单侧步道，树池避开门轴与橱窗。

## 采样

read_blocks 核对门槛、门扇上下两格、棚下通道和路缘高差。已有存档需对照原地表，排除屋顶对地板标高的干扰。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"街角咖啡屋","style":"shop","width":17,"depth":15,"floors":2,"x":-8,"y":0,"z":-17,"wall":"minecraft:bricks","roof":"minecraft:cyan_concrete","rotation":0},
    {"type":"structure.add","name":"入口雨棚","x":-4,"y":4,"z":-2,"boxes":[[0,0,0,8,0,1,"minecraft:orange_terracotta"],[1,0,0,1,0,1,"minecraft:white_concrete"],[4,0,0,4,0,1,"minecraft:white_concrete"],[7,0,0,7,0,1,"minecraft:white_concrete"]]}
  ]
}
```
