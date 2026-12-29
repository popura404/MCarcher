---
name: building-design
description: 根据地块选择矩形整楼、折翼或异形建筑，按用途组织入口、标准层和屋顶。附可编辑的多层综合楼。
metadata:
  mapstudio-category: building
  mapstudio-mods: vanilla
---

# 滨河商务楼 · 整楼布局

## 占地与朝向

占地 31×23 格，八层，南向。origin 为地块中心地板格。read_surface 采样四角、门槛与路缘，read_blocks 查门前净空。地板与人行道齐平，入口留两格过渡。

沿斜街建矩形楼时，building.add 的 rotation 可直接填写顺时针角度，支持小数和负值。0、90、180、270 度时入口依次朝南、西、北、东。width 和 depth 填未旋转的面宽和进深，x、z 取旋转后包围盒最小角的世界坐标。改朝向时用 edit 的 set.rotation，复核包围盒和门前步道。独立投影与 structure.add 只支持上述四个正交朝向。

## 垂直分区

shop 主体设通层楼梯。默认 use=office，floorPlans 仅覆盖 0 层大堂、1 层咖啡厅和 7 层会议室。首层 split=false，玻璃带窗朝街。层高 5 格，屋顶留 3 格。crown=plant 设屋面机组，改用 garden 需另设花园通路。

## 地块不方正时

先沿街画出门前步道，标出要留下的树、院子和视线。L 形转角可用两栋不重叠的矩形楼，各自开门设梯，用有顶步道接通。U 形把开口朝向前庭，H 形把连桥落在两翼同高的平台。若要求室内贯通，在共用墙上预留门洞，按一个 structure.add 绘制整层。floorPlans 只能改矩形楼的内部布置和立面参数。

斜墙、弧形大厅或逐层退台可按 Z 逐排记录左右端点，沿相同轮廓铺地、立墙，相邻排用横段接实。挑空处从上层楼板扣除，先留楼梯和护栏位置。屋面按剖面高度逐条铺，转折处补竖边。需要穹顶、楔形、波浪屋面、退台或扭转塔时，可在已启用的设计资料中查找「异形建筑」irregular-building。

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
