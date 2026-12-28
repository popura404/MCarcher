---
name: street-layout
description: 通用街景与沿街排布。河岸支路、林荫主街、单侧步道和小区前庭。按路幅布置铺地、行道树、树池与路灯，留出店门、校门和车行入口。
metadata:
  mapstudio-category: road
  mapstudio-mods: vanilla
---

# 通用街景 · 沿街排布

先定位门、横街和车库，再选街宽。已有路只补缺少的一侧。店招、树种和铺地跟随周围建筑。以下相对坐标都以路面或庭院地面为 Y=0，北为 −Z。

## 河岸支路 · 默认

origin 是东西向路段中点。中心线 X=−24…24，车道 7 格，两侧人行道各 2 格，外缘在 Z=±5。杂货铺朝南，店门在 Z=−8，留两格铺地衔接。狭窄支路可在街角加树池，先保连续步道。

## 林荫主街 · boulevard

新建东西向道路时用。origin 是中心线中点，X=−40…40，含圆头的范围为 X=−47…47、Z=−12…12。两排外墙落在 Z=±13，之间共 25 格。11 格车道外，每侧依次留 1 格树灯带、5 格净步道和 1 格沿街铺装。路缘自带的两格已计入。路面和街景不带楼。以路心为基准，北侧可将 corner-shop 放在 (0,0,−10)，facade-design 放在 (25,0,−23)，两者的正门都落在 Z=−13。

南北两侧树位错开，主入口两边各留两格。树和树座可单独平移。先在门前通到车道，再把树移到窗间墙对应处，避开雨棚和灯臂。路口少种一棵，给转弯留视线。

## 单侧林荫步道 · sidewalk

在已有直路北侧找 33×7 格空带。origin 放在已有铺装外第一排空地中点，X=−16…16，Z=0 是树灯带，Z=−1…−5 通行，Z=−6 贴门。树冠向车道伸出最多 5 格。按门轴对齐中间五格，可沿 X 每隔 33 格续接。只补一侧，不另铺车道。

## 林荫前庭 · court

小区、图书馆或校门前可用。origin 在南入口，X=−12…12、Z=−32…0。七格主步道直达北门，东西向穿行沿 Z=−17…−15。长椅朝步道，花池和庭灯退到两侧。入口用浅色石带接门。若南口在 (0,0,0)，可将 floor-design 公寓放在 (0,0,−43)，门正对北端。

## 净空与改线

用 read_surface 对齐门槛与路面，read_blocks 核对步道上方三格、车道上方五格。用 validate_design 复核树冠、道路圆头和保护范围。read_object 取节点索引，edit.set 的 pointEdits 设绝对标高。改线后同步调整共用交点、沿街铺地和树灯，支路和投影不会自动跟随。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"road.add","name":"河岸支路","points":[[-24,0,0],[24,0,0]],"width":7,"sidewalk":2,"material":"minecraft:gray_concrete","markings":true,"lamps":false,"clearance":5},
    {"type":"building.add","name":"沿街杂货铺","style":"shop","x":-9,"y":0,"z":-22,"width":19,"depth":15,"floors":2,"use":"office","facade":"frame","crown":"parapet","floorPlans":{"0":{"use":"retail","split":false}}},
    {"type":"structure.add","name":"门前铺地","x":-9,"y":0,"z":-7,"boxes":[[0,0,0,18,0,1,"minecraft:smooth_stone"]]}
  ]
}
```

```mapstudio boulevard
{"anchor":"center","district":"street-boulevard"}
```

```mapstudio sidewalk
{"anchor":"center","district":"street-sidewalk"}
```

```mapstudio court
{"anchor":"center","district":"street-court"}
```
