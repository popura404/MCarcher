---
name: terrain-site
description: 将已有灰度 PNG 映射到地形，按样点比较原地表与设计标高、评估挖填。
metadata:
  mapstudio-category: terrain
  mapstudio-mods: vanilla
---

# 地形选址 · 灰度与标高

## 高度源

输入为已有的 8 或 16 位灰度 PNG，保留原图。左上角为西北，右为 +X，下为 +Z。核对起点、输出宽深、黑白端 Y、翻转和水位。缓坡用双线性，台地边缘用最近邻。地形 edit.set 支持 min、max、sea、water、invert、material。

## 两级采样

read_surface 同网格对比 layer=world 与 layer=terrain。先粗采样判断坡向，再缩小 step 核对四角、中心、门槛、路缘和楼梯落点。未知地表保留 null。read_blocks 排查树冠、水体、洞口与屋顶。

## 挖填边界

按地块最大高差和入口落差布置台基、挡墙、顺坡道路。挖填避开地下保护区和水岸边界，小范围验证后再扩展。
