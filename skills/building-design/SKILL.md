---
name: building-design
description: 根据临街方向与标高生成可编辑的多层综合楼，按用途组织入口、标准层和屋顶。
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
---

# 滨河商务楼 · 整楼布局

## 占地与朝向

以地块中心地板格为 origin，模板占地 31 × 23，八层，南向。read_surface 采样四角、门槛和路缘，read_blocks 核查门前净空。地板对齐人行道标高，入口留两格过渡空间。转为绝对操作时，building.add 的 x、z 是旋转后包围盒最小角，rotation 为 0、90、180、270 时入口依次向南、西、北、东，转 90 或 270 后交换宽深。

## 垂直分区

用一栋 shop 骨架保留通层楼梯。默认 use=office，floorPlans 只覆盖 0 层大堂、1 层咖啡和 7 层会议室。首层 split=false，玻璃带窗朝街。每层高 5 格，屋顶预留 3 格，crown=plant 放机组。需要屋顶花园可改 garden，另行解决通往屋顶的动线。

## 检查

用 validate_design 检查高度、占地交叠和建筑巡检结果。修改时先按对象 ID 调 inspect_building，再抽查入口层、标准层和顶层。内门、楼梯平台和室外步道都应连通。

```mapstudio
{
  "anchor": "center",
  "operations": [
    {"type":"building.add","name":"滨河商务楼","style":"shop","x":-15,"y":0,"z":-11,"width":31,"depth":23,"floors":8,"facade":"frame","bay":5,"trim":"minecraft:cyan_concrete","wall":"minecraft:smooth_quartz","roof":"minecraft:light_gray_concrete","glass":"minecraft:light_blue_stained_glass","floor":"minecraft:polished_diorite","crown":"plant","finish":"cool","use":"office","floorPlans":{"0":{"use":"lobby","facade":"ribbon","split":false,"floor":"minecraft:smooth_stone"},"1":{"use":"cafe","finish":"warm","split":false,"floor":"minecraft:oak_planks"},"7":{"use":"meeting","split":false,"finish":"warm","facade":"ribbon","floor":"minecraft:dark_oak_planks"}}}
  ]
}
```
