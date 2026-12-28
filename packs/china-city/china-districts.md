---
name: china-districts
description: 中国大陆 1990 年代和千禧年前后的连片街区，榕荫路林荫商住街、原版大厦、商业街、职工新村、花园小区、棉纺厂、电子工业园、中学校园和大学新校区。
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
---

# 大陆街区 · 九十年代到千禧年

## 大厦与商业街 · 默认 / electronics

默认北苑会展城用白色宾馆、公寓、写字楼和会议厅围合喷泉花园。晶华电子街 electronics 用「2000」灯门标出入口，主街两边是连续骑楼和彩色竖招，背街设装卸巷。

## 小区 · workers / garden

机电新村 workers 四排住宅朝南，各巷有晒衣架、树池、棋桌和拼花门坪。晴岚花园 garden 按四个小院布局，多层瓦顶住宅面向有睡莲和步桥的水庭，两座小高层靠北，南面设商铺和会所。

## 厂区 · mill / industrial

江桥一棉 mill 四间锯齿顶车间沿南北方向开高窗，西侧设铁路专用线，东侧保留烟囱和水塔。海丰工业园 industrial 的六栋标准厂房按工序分排，货运专道与职工主路分设，东侧有宿舍、食堂和球场。

## 校园 · middle / university

城南一中 middle 将三排外廊教学楼和实验楼布置在校道两旁，东侧有跑道、看台、升旗台和球场。江湾理工 university 用图书馆钟楼对景，三座步桥串联南北教学区，宿舍在北。

## 榕荫路 · shaded

双侧底商各有独立店门，住宅从侧边门厅进入。两排行道树沿路缘交错，里弄通往职工楼和车棚，东端为百货。原点在十字路口中央，这是独立街段。改楼时请一并移动同号门面与阳台。

## 原有八区的拼接与修改

八区公共大道共 25 格，11 格车道，两侧各有 1 格树池灯带、5 格净步道和 1 格沿街铺装。新村和花园的主路也留 25 格，入户巷按院落收窄。一棉厂内保留 21 格的路幅，给旧管架和水塔留位。

原点是南侧大道中心，向东平移 224 格，向北平移 192 格。相邻道路端部由路网合并。平地 Y=64，避免覆盖已有建筑。主体、道路与细部可分别编辑，改动楼层或位置后请同步调整附属投影。通过 inspect_district 检查主门到人行道的通路。

```mapstudio
{"anchor":"center","district":"convention"}
```

```mapstudio electronics
{"anchor":"center","district":"electronics"}
```

```mapstudio workers
{"anchor":"center","district":"workers"}
```

```mapstudio garden
{"anchor":"center","district":"garden"}
```

```mapstudio mill
{"anchor":"center","district":"mill"}
```

```mapstudio industrial
{"anchor":"center","district":"industrial"}
```

```mapstudio middle
{"anchor":"center","district":"middle"}
```

```mapstudio university
{"anchor":"center","district":"university"}
```

```mapstudio shaded
{"anchor":"center","district":"shaded"}
```
