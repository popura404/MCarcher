---
name: facade-depth
description: 改善火柴盒建筑的外墙凹凸。用跨层边框、窗洞、雨棚和转角形成阴影。原版通用，可选方块小镇（像素小镇）或末日装饰。
metadata:
  mapstudio-category: facade
  mapstudio-mods: vanilla
---

# 外墙凹凸 · 窗洞、挑檐与退台

原版可独立完成。方块小镇和末日装饰可单独或混合替换。改造已有建筑时保留其用途、材质基调和门窗位置。

## 从街道看哪面最平

工程建筑用 read_object 和 inspect_building 找正门、楼板、窗轴和转角。存档建筑用 read_blocks 读取墙脚、窗高、屋檐三条横切及入口竖切。记录墙外可用深度，扣掉邻房、道路、树冠、保护区和门前通道。选一处主入口和一组重复开间，背面重点处理服务空间。

## 让体块投出阴影

以墙面为 0，向街为正。优先让一组跨层体块前后错开，再做窗洞。沿街没有余地时，在新建体量中预留凹廊。旧墙外若连半格也放不下，保留边界，不擅自挖室内。

- 入口退在两翼之间。两翼柱面出 1 格，跨层边框出 2 格，门上雨棚出 3 格。门外保留连续净宽和至少 2 格净高。薄檐回接墙体，厚挑板落到柱、墙或托臂。
- 一跨宽 5 格时，两端立柱，中间让玻璃退在柱后。窗台低于玻璃，过梁高于玻璃。每隔几跨留一段完整墙面。转角把檐线折到侧面第一跨，山墙可改做楼梯竖窗。不要给每扇窗套同样的边框。
- 远看有高低和前后，斜看有侧壁，近看才补格栅、花槽和落水管。若只剩横条，删一条腰线，换成一组贯通两层的竖向体块。

若只有 1 格进深，只在实墙前加柱，门楣用上半砖挑 1 格。门边紧贴橱窗就取消旁柱。折檐要补外角对角格，两个方向都与它共面相接。角外不可用就收在正面柱顶。

新建长楼可把端部两跨做成低一层的侧翼，或让顶层局部退后 2 格，退台补防护和排水。先把侧翼与主楼的开口、标高对齐。单一矩形 building.add 表达不了退台时，用相邻且不重叠的体块组织。

## 材料与落位

原版用砖柱、石英半砖和深色木格栅。方块小镇用 yuushya:side_slab_smooth_stonetile 做窗侧薄板，yuushya:rain_shed_2 做局部雨棚。末日装饰用 doomsday_decoration:cementsteps 做薄檐，doomsday_decoration:ventilationopening_2 贴设备间实墙。用 search_blocks 核验注册、朝向和半砖状态。缺项保留原版，薄件也要留出所在方块。

## 套用与复核

样例原点为南门左扇地板，主墙 Z=0，楼层高 5 格。旧楼只取对应附加件。用 structure.add 分开正面和侧面，避免与主体重写同一格。改朝向时绕同一原点转各部件位置和方块方向。用 validate_design 试算，另查檐下净空、窗前遮挡和街界。建筑巡检只覆盖主体。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {
      "type": "building.add",
      "name": "槐荫街阅览室",
      "x": -10,
      "y": 0,
      "z": -14,
      "width": 21,
      "depth": 15,
      "floors": 3,
      "rotation": 0,
      "style": "shop",
      "use": "library",
      "facade": "frame",
      "bay": 5,
      "crown": "plant",
      "wall": "minecraft:bricks",
      "trim": "minecraft:smooth_quartz",
      "roof": "minecraft:gray_concrete",
      "glass": "minecraft:light_blue_stained_glass",
      "floor": "minecraft:oak_planks",
      "finish": "warm",
      "split": false,
      "floorPlans": {
        "0": {
          "use": "lobby",
          "facade": "ribbon"
        }
      }
    },
    {
      "type": "structure.add",
      "name": "临街双翼与门廊",
      "x": 0,
      "y": 0,
      "z": 0,
      "boxes": [
        [-10, 0, 1, -10, 1, 1, "minecraft:polished_andesite"],
        [-10, 2, 1, -10, 14, 1, "minecraft:bricks"],
        [-5, 0, 1, -5, 1, 1, "minecraft:polished_andesite"],
        [-5, 2, 1, -5, 14, 1, "minecraft:bricks"],
        [5, 0, 1, 5, 1, 1, "minecraft:polished_andesite"],
        [5, 2, 1, 5, 14, 1, "minecraft:bricks"],
        [10, 0, 1, 10, 1, 1, "minecraft:polished_andesite"],
        [10, 2, 1, 10, 14, 1, "minecraft:bricks"],
        [-10, 5, 2, -10, 15, 2, "minecraft:smooth_quartz"],
        [-5, 5, 2, -5, 15, 2, "minecraft:smooth_quartz"],
        [-10, 5, 1, -5, 5, 2, "minecraft:smooth_quartz"],
        [-10, 15, 1, -5, 15, 2, "minecraft:smooth_quartz"],
        [-9, 10, 1, -6, 10, 1, "minecraft:quartz_slab[type=top]"],
        [-9, 6, 1, -9, 14, 1, "minecraft:stripped_spruce_log[axis=y]"],
        [-6, 6, 1, -6, 14, 1, "minecraft:stripped_spruce_log[axis=y]"],
        [-9, 0, 1, -6, 0, 1, "minecraft:polished_andesite"],
        [-9, 1, 1, -6, 1, 1, "minecraft:azalea_leaves[persistent=true]"],
        [5, 5, 2, 5, 15, 2, "minecraft:smooth_quartz"],
        [10, 5, 2, 10, 15, 2, "minecraft:smooth_quartz"],
        [5, 5, 1, 10, 5, 2, "minecraft:smooth_quartz"],
        [5, 15, 1, 10, 15, 2, "minecraft:smooth_quartz"],
        [6, 10, 1, 9, 10, 1, "minecraft:quartz_slab[type=top]"],
        [6, 6, 1, 6, 14, 1, "minecraft:stripped_spruce_log[axis=y]"],
        [9, 6, 1, 9, 14, 1, "minecraft:stripped_spruce_log[axis=y]"],
        [6, 0, 1, 9, 0, 1, "minecraft:polished_andesite"],
        [6, 1, 1, 9, 1, 1, "minecraft:azalea_leaves[persistent=true]"],
        [-4, 4, 1, 4, 4, 2, "minecraft:smooth_quartz"],
        [-4, 4, 3, 4, 4, 3, "minecraft:dark_prismarine_slab[type=top]"],
        [-4, 0, 2, -4, 3, 2, "minecraft:polished_basalt[axis=y]"],
        [-4, 5, 1, -4, 14, 1, "minecraft:smooth_quartz"],
        [4, 0, 2, 4, 3, 2, "minecraft:polished_basalt[axis=y]"],
        [4, 5, 1, 4, 14, 1, "minecraft:smooth_quartz"],
        [-4, 15, 1, 4, 15, 1, "minecraft:quartz_slab[type=bottom]"],
        [-3, 10, 1, 3, 10, 1, "minecraft:quartz_slab[type=top]"]
      ]
    },
    {
      "type": "structure.add",
      "name": "东山墙折檐",
      "x": 11,
      "y": 0,
      "z": 0,
      "boxes": [
        [0, 5, -14, 0, 5, 1, "minecraft:quartz_slab[type=top]"],
        [0, 10, -14, 0, 10, 1, "minecraft:quartz_slab[type=top]"],
        [0, 15, -14, 0, 15, 1, "minecraft:quartz_slab[type=bottom]"],
        [0, 0, 0, 0, 14, 0, "minecraft:bricks"],
        [0, 0, -5, 0, 14, -5, "minecraft:bricks"],
        [0, 0, -9, 0, 14, -9, "minecraft:bricks"],
        [0, 0, -14, 0, 14, -14, "minecraft:bricks"]
      ]
    }
  ]
}
```
