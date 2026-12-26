---
name: facade-depth
description: 改善火柴盒建筑的外墙凹凸。用跨层边框、窗洞、雨棚和转角形成阴影。原版通用，可选方块小镇（像素小镇）或末日装饰。
metadata:
  mapstudio-category: facade
  mapstudio-mods: vanilla
---

# 外墙凹凸 · 窗洞、挑檐与退台

模板仅需原版方块，可单用或混用方块小镇、末日装饰。旧楼保留用途、材质基调与门窗位置。

## 沿街立面分析

工程建筑用 read_object、inspect_building 定位正门、楼板、窗轴和转角。存档建筑用 read_blocks 取墙脚、窗高、屋檐三道横切面及入口竖切面。墙外进深扣除邻房、道路、树冠、保护区和门前通道。正面突出主入口与一组重复开间，背面侧重服务空间。

## 体块错动与阴影

墙面为 0，向街为正。先错开跨层体块，再内退窗洞，形成两级阴影。临街空间不足时，新楼预留凹廊。旧墙外不足半格时保留边界，不占室内。

- 入口退至两翼间。翼柱、跨层边框、门上雨棚依次外挑 1、2、3 格。门外净宽连续，净高至少 2 格。薄檐接墙，厚挑板由柱、墙或托臂支撑。
- 每跨 5 格，两端设柱，玻璃退至柱后，下设窗台、上设过梁。按窗组设框，每隔几跨留实墙。转角檐线延至侧面第一跨，山墙可设楼梯间竖窗。
- 远景突出高低与进退，斜视可见侧壁，近景补充格栅、花槽和落水管。横线过密时，一道腰线可改为贯通两层的竖向体块。

进深仅 1 格时，柱只设在实墙前，门楣用上半砖外挑 1 格。门邻橱窗时省略旁柱。折檐外角补对角格，与两侧檐线共面相接。外角无空间时收至正面柱顶。

新建长楼端部两跨可作低一层的侧翼，开口与标高对齐主楼。顶层可局部退后 2 格，退台设防护和排水。单个矩形 building.add 难以表达退台时，可拼接相邻且不重叠的体块。

## 材料与落位

原版用砖柱、石英半砖和深色木格栅。方块小镇用 yuushya:side_slab_smooth_stonetile 作窗侧薄板，yuushya:rain_shed_2 作局部雨棚。末日装饰用 doomsday_decoration:cementsteps 作薄檐，doomsday_decoration:ventilationopening_2 贴设备间实墙。search_blocks 核验注册、朝向及半砖状态。缺项保留原版，薄件仍占整格。

## 套用与复核

原点为南门左扇下的地板格，主墙 Z=0，层高 5 格。旧楼仅复用对应附加件。正面与侧面分用 structure.add，避开主体占格。部件位置和方块朝向绕同一原点同步旋转。validate_design 试算的建筑巡检只覆盖主体，檐下净空、窗前遮挡及街界需单独核查。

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
