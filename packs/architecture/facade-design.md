---
name: facade-design
description: 保持入口和室内布局，按开间、窗组和屋檐选择立面参数。
metadata:
  mapstudio-category: facade
  mapstudio-mods: vanilla
---

# 红砖阅览馆 · 外墙与屋顶

## 立面节奏

占地 25×21 格，四层，南向。origin 为地板中心。read_object 查 rotation、bay 及各层覆盖。bay 按面宽和进深取 3 至 9 格，端部留角柱，转角保持完整窗洞。

## 选窗与收边

masonry 用窄窗和砖墙为书架留背板，浅砂岩 trim 统一过梁与檐口。首层大堂用 frame 明框大窗。ribbon 横窗适合连续橱窗，loggia 外廊适合公寓。crown 可选 parapet 天窗围檐、plant 屋面机组或 garden 绿地。

## 街树与开间

临街时先从人行道两端看入口。对照 street-layout 的步道宽度，把树干排在窗间墙前，树冠与挑檐留缝。门前铺地延续门洞的中线，路灯移到相邻开间。

## 局部改窗

仅改二层窗型时，edit.set 传 `{"floorPlans":{"1":{"facade":"ribbon"}}}`，保留其余楼层和摆件。整楼材质用 wall、trim、glass、roof。inspect_building 核对窗边隔墙、主门、灯具及街角两侧末跨。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"红砖阅览馆","style":"shop","x":-12,"y":0,"z":-10,"width":25,"depth":21,"floors":4,"wall":"minecraft:bricks","trim":"minecraft:smooth_sandstone","glass":"minecraft:glass","roof":"minecraft:deepslate_tiles","floor":"minecraft:oak_planks","facade":"masonry","bay":5,"crown":"parapet","use":"library","finish":"warm","split":false,"floorPlans":{"0":{"facade":"frame","use":"lobby","floor":"minecraft:polished_andesite"}}}
  ]
}
```
