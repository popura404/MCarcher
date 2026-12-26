---
name: harbor-workshop
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
description: 用单个 structure.add 组合港区高跨车间、低层接待室和室内观察窗。
---

# 港区维修工坊 · 原创结构

## 体量和锚点

模板共 25 × 18 格，origin 在南侧前坪中心。局部原点取西北角，即 origin 加 (-12,0,-17)。左翼为车间，右翼为接待室。只需整体复用时把屋面、设备和陈设放在一个 structure.add 中，平移时仅更新原点。

## 分离人车动线

车辆沿局部 X=5 至 11 从南向北直达 Z=2，Y=1 至 5 保持净空。灯梁抬到 Y=6 以上。人行入口 X=17 至 18 通向接待台，经西墙 Z=11 至 12 的门洞进入车间。观察窗放在同一侧 Z=5 至 9。

## 生成和检查

boxes 写含两端的局部坐标，先地板与墙，再窗洞、三处入口、灯具和设备。显式 minecraft:air 用于清除门洞，未指定位置保留原状。read_blocks 检查车道顶、门洞净空、工位前通路和室内残留方块。延长车间时同步移动墙、黄线、采光带和灯梁。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "structure.add", "name": "潮汐港 · 车辆维修工坊", "x": -12, "y": 0, "z": -17,
      "boxes": [
        [0,0,0,24,0,17,"minecraft:polished_andesite"],
        [1,0,1,15,0,17,"minecraft:smooth_stone"],
        [16,0,4,22,0,16,"minecraft:polished_diorite"],
        [4,0,2,4,0,17,"minecraft:yellow_concrete"],
        [12,0,2,12,0,17,"minecraft:yellow_concrete"],
        [6,0,3,10,0,3,"minecraft:yellow_concrete"],
        [17,0,14,18,0,17,"minecraft:dark_oak_planks"],

        [1,1,1,15,7,1,"minecraft:light_gray_concrete"],
        [1,1,2,1,7,14,"minecraft:light_gray_concrete"],
        [15,1,2,15,7,14,"minecraft:light_gray_concrete"],
        [2,1,14,14,7,14,"minecraft:white_concrete"],
        [1,1,1,15,1,1,"minecraft:polished_deepslate"],
        [1,1,2,1,1,14,"minecraft:polished_deepslate"],
        [15,1,2,15,1,14,"minecraft:polished_deepslate"],
        [2,1,14,14,1,14,"minecraft:polished_deepslate"],
        [1,4,1,15,4,1,"minecraft:cyan_concrete"],
        [1,4,1,1,4,14,"minecraft:cyan_concrete"],
        [15,4,1,15,4,14,"minecraft:cyan_concrete"],
        [1,4,14,15,4,14,"minecraft:cyan_concrete"],
        [2,5,1,14,6,1,"minecraft:light_blue_stained_glass"],
        [1,5,2,1,6,13,"minecraft:light_blue_stained_glass"],
        [15,5,2,15,6,13,"minecraft:light_blue_stained_glass"],
        [2,2,14,3,3,14,"minecraft:light_blue_stained_glass"],
        [13,2,14,14,3,14,"minecraft:light_blue_stained_glass"],
        [5,7,14,11,7,14,"minecraft:light_blue_stained_glass"],
        [1,1,1,1,7,1,"minecraft:polished_basalt[axis=y]"],
        [1,1,7,1,7,7,"minecraft:polished_basalt[axis=y]"],
        [1,1,14,1,7,14,"minecraft:polished_basalt[axis=y]"],
        [8,1,1,8,7,1,"minecraft:polished_basalt[axis=y]"],
        [15,1,1,15,7,1,"minecraft:polished_basalt[axis=y]"],
        [15,5,7,15,7,7,"minecraft:polished_basalt[axis=y]"],
        [15,1,14,15,7,14,"minecraft:polished_basalt[axis=y]"],

        [16,1,3,23,4,3,"minecraft:white_concrete"],
        [23,1,4,23,4,14,"minecraft:white_concrete"],
        [16,1,14,22,4,14,"minecraft:white_concrete"],
        [16,4,14,23,4,14,"minecraft:cyan_concrete"],
        [23,4,3,23,4,13,"minecraft:cyan_concrete"],
        [16,4,3,22,4,3,"minecraft:cyan_concrete"],
        [20,2,14,22,3,14,"minecraft:light_blue_stained_glass"],
        [23,2,5,23,3,8,"minecraft:light_blue_stained_glass"],
        [23,2,10,23,3,12,"minecraft:light_blue_stained_glass"],
        [16,2,3,19,3,3,"minecraft:light_blue_stained_glass"],
        [15,2,5,15,3,9,"minecraft:glass"],
        [15,1,5,15,1,9,"minecraft:stripped_oak_log[axis=z]"],
        [15,1,11,15,3,12,"minecraft:air"],
        [17,1,14,18,3,14,"minecraft:air"],
        [5,1,14,11,5,14,"minecraft:air"],

        [4,1,14,4,5,14,"minecraft:black_concrete"],
        [12,1,14,12,5,14,"minecraft:black_concrete"],
        [4,1,14,4,1,14,"minecraft:yellow_concrete"],
        [4,3,14,4,3,14,"minecraft:yellow_concrete"],
        [4,5,14,4,5,14,"minecraft:yellow_concrete"],
        [12,1,14,12,1,14,"minecraft:yellow_concrete"],
        [12,3,14,12,3,14,"minecraft:yellow_concrete"],
        [12,5,14,12,5,14,"minecraft:yellow_concrete"],
        [3,6,14,13,6,16,"minecraft:orange_concrete"],
        [5,6,15,6,6,15,"minecraft:sea_lantern"],
        [10,6,15,11,6,15,"minecraft:sea_lantern"],
        [16,4,15,19,4,16,"minecraft:orange_concrete"],
        [17,4,15,18,4,15,"minecraft:sea_lantern"],

        [0,8,0,16,8,15,"minecraft:polished_deepslate"],
        [1,8,1,15,8,14,"minecraft:gray_concrete"],
        [5,8,3,11,8,12,"minecraft:light_blue_stained_glass"],
        [4,9,2,12,9,2,"minecraft:cyan_concrete"],
        [4,9,13,12,9,13,"minecraft:cyan_concrete"],
        [4,9,3,4,9,12,"minecraft:cyan_concrete"],
        [12,9,3,12,9,12,"minecraft:cyan_concrete"],
        [2,7,7,14,7,7,"minecraft:iron_block"],
        [3,7,3,3,7,12,"minecraft:sea_lantern"],
        [13,7,3,13,7,12,"minecraft:sea_lantern"],
        [6,6,7,10,6,7,"minecraft:sea_lantern"],
        [16,5,2,24,5,15,"minecraft:polished_deepslate"],
        [16,5,4,22,5,13,"minecraft:gray_concrete"],
        [17,5,6,20,5,6,"minecraft:sea_lantern"],
        [17,5,11,20,5,11,"minecraft:sea_lantern"],
        [18,6,4,19,6,5,"minecraft:iron_block"],
        [21,6,4,22,6,5,"minecraft:iron_block"],
        [18,7,4,19,7,5,"minecraft:iron_trapdoor[half=bottom]"],
        [21,7,4,22,7,5,"minecraft:iron_trapdoor[half=bottom]"],

        [2,1,3,2,1,10,"minecraft:stripped_oak_log[axis=z]"],
        [2,1,4,2,1,4,"minecraft:crafting_table"],
        [2,1,7,2,1,7,"minecraft:smithing_table"],
        [2,2,9,2,2,10,"minecraft:orange_concrete"],
        [13,1,2,14,2,3,"minecraft:dark_oak_planks"],
        [13,2,2,14,2,2,"minecraft:iron_block"],
        [19,1,9,21,1,9,"minecraft:stripped_oak_log[axis=x]"],
        [20,1,7,20,1,7,"minecraft:spruce_stairs[facing=north]"],
        [20,1,4,22,2,4,"minecraft:bookshelf"],
        [21,1,12,22,1,12,"minecraft:spruce_stairs[facing=south]"]
      ]
    }
  ]
}
```
