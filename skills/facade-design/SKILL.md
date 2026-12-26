---
name: facade-design
description: 保持入口和室内布局，按开间、窗组和屋檐选择立面参数。
metadata:
  mapstudio-category: facade
  mapstudio-mods: vanilla
---

# 红砖阅览馆 · 外墙与屋顶

## 立面节奏

模板以地板中心为 origin，南向 25 × 21 格，四层。先从 read_object 取 rotation、bay 和各层覆盖。bay 取 3 到 9 格，兼顾面宽与进深，端部留出角柱，避免半个窗洞紧贴转角。

## 选窗与收边

masonry 用窄窗和砖墙保护书架背板，浅砂岩 trim 统一过梁与檐口。首层大堂单独用 frame 明框大窗。ribbon 横窗适合连续橱窗，loggia 外廊适合公寓。crown=parapet 用天窗围檐，plant 放屋面机组，garden 留绿地。

## 局部改窗

仅改二层时给 edit.set 传 {"floorPlans":{"1":{"facade":"ribbon"}}}。整楼材质用 wall、trim、glass、roof。保留已设置的其他楼层和摆件。用 inspect_building 核对窗边隔墙、主门和灯具，再检查街角两侧末跨。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"红砖阅览馆","style":"shop","x":-12,"y":0,"z":-10,"width":25,"depth":21,"floors":4,"wall":"minecraft:bricks","trim":"minecraft:smooth_sandstone","glass":"minecraft:glass","roof":"minecraft:deepslate_tiles","floor":"minecraft:oak_planks","facade":"masonry","bay":5,"crown":"parapet","use":"library","finish":"warm","split":false,"floorPlans":{"0":{"facade":"frame","use":"lobby","floor":"minecraft:polished_andesite"}}}
  ]
}
```
