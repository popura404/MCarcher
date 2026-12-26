---
name: terrain-site
description: 将已有灰度 PNG 映射到地形，按样点比较原地表与设计标高、评估挖填。
metadata:
  mapstudio-category: terrain
  mapstudio-mods: vanilla
---

# 地形选址 · 灰度与标高

## 高度源

使用用户提供的 8 或 16 位灰度 PNG。图像左上角对应西北，向右为 +X，向下为 +Z。先核对起点、输出宽深、黑白端 Y、翻转和水位。保持像素源，平缓坡用双线性，台地边缘用最近邻。地形对象的 edit.set 支持 min、max、sea、water、invert 和 material。

## 两级采样

先用 read_surface 在同一网格分别读取 layer=world、terrain。第一轮粗采样判断坡向，第二轮缩小 step 核对四角、地块中心、门槛、路缘和楼梯落点。未知地表保留为空。用 read_blocks 排查树冠、水体、洞口与屋顶。

## 挖填边界

比较地块最大高差与入口落差，优先安排台基、挡墙、顺坡道路。核对地下保护区和水岸边界，先验证小范围再扩展。
