---
name: china-districts
description: 中国大陆 1990 年代和千禧年前后的连片街区，原版大厦与商业街，可分区拼接。
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
---

# 大陆街区 · 九十年代到千禧年

## 大厦与商业街 · 默认 / electronics

默认北苑会展城用白色宾馆、公寓、写字楼和会议厅围合喷泉花园。晶华电子街 electronics 用弧形灯门标出入口，主街两边是连续骑楼和彩色竖招，背街设装卸巷。

## 拼接与修改

原点是南侧大道中心，向东平移 224 格，向北平移 192 格。相邻道路端部由路网合并。平地 Y=64，避免覆盖已有建筑。主体、道路与细部可分别编辑，改动楼层或位置后请同步调整附属投影。通过 inspect_district 检查主门到人行道的通路。

```mapstudio
{"anchor":"center","district":"convention"}
```

```mapstudio electronics
{"anchor":"center","district":"electronics"}
```
