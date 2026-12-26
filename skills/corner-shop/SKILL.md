---
name: corner-shop
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
description: 原版街角双层商铺，分开控制主体、门前退界和雨棚。
---

# 街角咖啡屋 · 门面与雨棚

## 门前退界

origin 设在道路北侧的人行道外沿，Y 对齐路面。模板的 17 × 15 格主体从相对坐标 (-8,0,-17) 到 (8,0,-3)，门朝南。入口与路缘之间保留两格步行缓冲。道路在北侧时将主体旋转 180°，按新包围盒重新定位雨棚。

## 主体与配件

building.add 保留可编辑楼层，structure.add 独立生成雨棚。棚底位于 Y+4，覆盖 X=-4 至 4、Z=-2 至 -1。检查是否与路灯和立面开窗冲突。后续调整层数时用 edit 保留原 ID，移动入口时同步调整雨棚。

## 采样

用 read_blocks 对照门槛、门扇上下两格、棚下通道和路缘高差。对已有世界同时读原始地表，避免将屋顶当作店铺地板。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"街角咖啡屋","style":"shop","width":17,"depth":15,"floors":2,"x":-8,"y":0,"z":-17,"wall":"minecraft:bricks","roof":"minecraft:cyan_concrete","rotation":0},
    {"type":"structure.add","name":"入口雨棚","x":-4,"y":4,"z":-2,"boxes":[[0,0,0,8,0,1,"minecraft:orange_terracotta"],[1,0,0,1,0,1,"minecraft:white_concrete"],[4,0,0,4,0,1,"minecraft:white_concrete"],[7,0,0,7,0,1,"minecraft:white_concrete"]]}
  ]
}
```
