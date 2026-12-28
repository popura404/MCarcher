# MCarcher Strata · 纹层岩

这个独立的 Forge 1.20.1 内容模组提供一种可旋转的沉积岩。大场景和取样世界使用了它的三个轴向。施工工具和纹层岩分别打包，普通原版场景无需安装纹层岩。

## 游玩与取样

1. 在独立的 Minecraft Java 1.20.1、Forge 47 实例中，把 `mcarcher-strata-1.20.1-0.1.0.jar` 放进 `mods/`。联机游玩时，服务端与客户端都应安装同一版本。测试版本为 Forge 47.4.0。
2. 将[北岭采样世界](../../../docs/examples/v0.9-strata-source.zip)解压到该实例的 `saves/`。若要游览松沙港，打开[大型城区工程](../../../docs/examples/v0.9-scale.mcs)并点 **生成存档**。每个存档目录的下一层应能直接看到 `level.dat`。如果游戏报告缺失方块，请退出并检查模组，保留原始压缩包。
3. 在创造模式的自然方块分页查找“纹层岩”或“Banded Stone”。也可以执行 `/give @s mcarcher_strata:banded_stone`。与原木类似，点击顶面或底面时轴向为 Y，点击侧面时为 X 或 Z。用镐开采可获得方块物品。

在编辑器中复核配方时，先使用配套工程内的方块目录，或在匹配实例中由施工模组运行 `/mapstudio catalog` 后导入实际的 `config/mapstudio/catalog.json`。静态 JAR 扫描只能用于名称和贴图等资源预览。此处的 [catalog.json](catalog.json) 为游戏导出目录中单独保留的纹层岩记录，示例生成工具将它与内置原版目录合并。

取样选区的 X、Z 均为 −16 到 15，Y 为 58 到 67，向地表下方取样 7 层，最后一层石头延伸至填充底界。每个深度有 1,024 个样本。固定种子为 1997。

| 地层 | [初始配方](../../../docs/examples/v0.9-scale-recipe.json) | [修订 2](../../../docs/examples/v0.9-scale-recipe-r2.json) |
| --- | --- | --- |
| Y64 | 草方块 | 草方块 |
| Y63、62 | 泥土 | 泥土 |
| Y61 | `axis=y` | `axis=y` |
| Y60 | `axis=x` | `axis=z` |
| Y59 | `axis=z` | `axis=x` |
| Y58 | 石头 | 石头 |

[640 × 512 高度图](../../../docs/examples/v0.9-scale-heightmap.png) 为 16 位灰度 PNG。一个像素对应一列，像素值为目标高程乘 257。映射至 0–255，最近邻采样，左上角位于 X=−320、Z=−256。地层从高程表面向下计算。地质剖面随丘陵升高，底部石头接到 Y57 及以下的原始超平坦基底，Y−64 为基岩。替换配方只改变中下两层纹理方向，河道和道路等后续设计可能会改写部分地层。

## 构建与验证

工作目录为 `forge/`，使用 JDK 17。Gradle 缓存齐全时可离线运行。第一次构建需要先取得 Forge 和 Gradle 依赖。单独构建纹层岩无需安装编辑器或施工模组。

```powershell
.\gradlew.bat --offline strataJar
```

可分发文件位于 `build/libs/mcarcher-strata-1.20.1-0.1.0.jar`。构建会重新映射游戏名称，并附带 [MIT 许可证](LICENSE.txt)。纹层岩的代码、模型定义、物品、掉落规则和两张原创 16 × 16 像素贴图均包含在这个独立模组内。贴图对应的原始色表和逐像素数据见 [textures.mjs](textures.mjs)，需要重建时可用 Node.js 22 运行 `node src/strata/textures.mjs`。

在项目根目录完成 `npm ci` 后，可从 `forge/` 运行以下验证。每次均使用 `build/verification/terrain-*/` 下新建的测试世界或副本。

```powershell
.\gradlew.bat --offline verifyStrataCatalog
.\gradlew.bat --offline verifyStrataSource verifyScaleWorld
```

注册表测试检查实际注册项、物品、轴向旋转、挖掘标签、掉落和状态物性。存档测试比较整份 ZIP 的全部区块、实际游戏读回及停服后的区域文件。GameTest 是无图形服务端，客户端画面的视觉展示需在游戏中查看。
