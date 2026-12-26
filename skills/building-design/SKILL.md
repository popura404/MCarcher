---
name: building-design
description: 根据临街方向与标高生成可编辑的多层综合楼，按用途组织入口、标准层和屋顶。
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
---

# 滨河商务楼 · 整楼布局

## 占地与朝向

占地 31×23 格，八层，南向。origin 为地块中心地板格。read_surface 采样四角、门槛与路缘，read_blocks 查门前净空。地板与人行道齐平，入口留两格过渡。building.add 的 x、z 取旋转后包围盒最小角的世界坐标。rotation 为 0、90、180、270 时入口依次朝南、西、北、东，90° 和 270° 时宽深互换。

## 垂直分区

shop 主体设通层楼梯。默认 use=office，floorPlans 仅覆盖 0 层大堂、1 层咖啡厅和 7 层会议室。首层 split=false，玻璃带窗朝街。层高 5 格，屋顶留 3 格。crown=plant 设屋面机组，改用 garden 需另设花园通路。

## 检查

validate_design 核查高度、占地交叠与建筑巡检结果。修改前按对象 ID 调用 inspect_building，抽查入口层、标准层、顶层的内门、楼梯平台及室外步道连通性。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"滨河商务楼","style":"shop","x":-15,"y":0,"z":-11,"width":31,"depth":23,"floors":8,"facade":"frame","bay":5,"trim":"minecraft:cyan_concrete","wall":"minecraft:smooth_quartz","roof":"minecraft:light_gray_concrete","glass":"minecraft:light_blue_stained_glass","floor":"minecraft:polished_diorite","crown":"plant","finish":"cool","use":"office","floorPlans":{"0":{"use":"lobby","facade":"ribbon","split":false,"floor":"minecraft:smooth_stone"},"1":{"use":"cafe","finish":"warm","split":false,"floor":"minecraft:oak_planks"},"7":{"use":"meeting","split":false,"finish":"warm","facade":"ribbon","floor":"minecraft:dark_oak_planks"}}}
  ]
}
```
