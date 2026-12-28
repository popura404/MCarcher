---
name: civic-signal
description: 在路口外侧布置信号灯，核对净空和控制方式。
metadata:
  mapstudio-category: street
  mapstudio-mods: civic
---

# 路口信号灯

## 选点

先读路面与人行道标高，避开盲道、过街口和已有灯杆。以路缘顶面为基准，在可放置的一格上标记灯位。提交前检查底座上方至少两格净空。

## 控制方式

查询 `civic:signal` 的注册状态和 `mode` 可用值。模板采用手动模式，联动路口应先确认目标目录支持自动模式。缺少材料时先报告，不直接替换为其他方块。

```mapstudio
{"anchor":"center","operations":[{"type":"structure.add","name":"路口信号灯","x":0,"y":1,"z":0,"boxes":[[0,0,0,0,0,0,"civic:signal[mode=manual]"]]}]}
```
