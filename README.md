# 方域 MCarcher

**供 AI Agent 直接调用的 Minecraft Java 1.20.1 地图设计 MCP 服务。** Codex 等客户端通过本地 stdio 读取大存档、采样地形、规划道路、设计整栋建筑与室内细节，并把修改保存为可续编工程。服务可以独立运行。需要查看、微调或复核 AI 的方案时，可以启动同一仓库里的[方域桌面编辑器](docs/桌面编辑器.md)。

[独立 MCP](docs/MCP.md) · [桌面编辑与 AI 协作](docs/桌面编辑器.md) · [区块管理与恢复](docs/区块管理.md) · [Agent 指令](skills/map-studio/SKILL.md) · [设计技能](skills/) · [Forge 施工](forge/README.md) · [性能与验证](docs/开发与构建.md)

## 接入独立 MCP

需要 Node.js 22.13+ 和 npm。安装时自动构建服务。以下命令会生成使用本机绝对路径的 Codex 配置。

```sh
git clone https://github.com/popura404/MCarcher.git
cd MCarcher
npm ci
mkdir workspace
node mcp/stdio.cjs --print-config codex --workspace workspace
```

把输出合并到 Codex 的 `.codex/config.toml` 或用户配置。其他 stdio 客户端使用 `--print-config json`。命令只打印配置，不改动客户端设置。可把 `workspace` 换成已有的地图工作目录。

MCP 客户端实际启动的命令如下。路径含空格时，将每个完整路径作为单独的参数。

```sh
node /path/to/MCarcher/mcp/stdio.cjs --workspace /path/to/maps
```

- **继续工程**　追加 `--project district.mcs`。也可以在连接后通过 `open_project` 切换。
- **从现有世界开工**　追加 `--world saves/Town`，按需指定 `--dimension minecraft:overworld`。世界目录中应包含 `level.dat`。
- **控制资源**　`--cache-mib 64` 设置解码区块缓存预算。只开放指定技能可用 `--skills street-layout,building-design`，全部禁用用 `--skills none`。
- **最小安装**　仅运行服务可用 `npm ci --omit=dev`。源码变更后执行 `npm run build` 并重启 MCP 进程。

## 可选桌面编辑器

已在根目录执行 `npm ci` 后，首次使用时安装桌面依赖。以后只需 `npm run desktop`。

```sh
npm --prefix desktop ci
npm run desktop
```

在编辑器左下角打开 **MCP 连接**，选择 **开启当前工程**，将面板生成的设置交给 Codex 等客户端。桌面协作入口 `mcp/editor.cjs` 提供 15 个工具，Agent 可以读图和提交方案，人在地图上预览、逐项接受或撤销。独立入口 `mcp/stdio.cjs` 提供 23 个工具，可以直接修改和保存草稿、管理存档区块。两种方式能接续编辑同一份 `.mcs`，只有桌面协作入口连接正在编辑的内存草稿。

[![方域桌面编辑器，三维仓储区和建筑属性](docs/images/editor.png)](docs/桌面编辑器.md)

## 独立 MCP 的 AI 调用路径

| 任务 | 建议调用 |
| --- | --- |
| 确认世界和设计范围 | `studio_status` → `read_map`。远处地块直接给世界坐标，无需移动相机 |
| 核对真实地形 | `read_surface` 粗采样 → `read_blocks` 查精确位置。需要俯视图或楼层剖切时再调用 `capture_view` |
| [编辑地图选区](docs/MCP.md#地图选区) | `edit_selection` 检查模组方块与保护范围，预览复制、移动、填充、替换或清空，再按版本提交到草稿 |
| [管理区块](docs/区块管理.md) | `inspect_chunks` 查区块索引，指定 `mode` 预览删除范围和磁盘用量。确认后用 `delete_chunks` 处理，默认保留原存档 |
| 规划道路和建筑 | 按需读取 `design_schema`。使用 `road.add`、`building.add`、`structure.add` 或 `prefab.add`，用 `edit` 微调 |
| 检查方案 | `inspect_road` 查坡度、挖填和路基，`inspect_building` 查楼梯、门、通道及单层平面 |
| 高效提交 | `validate_design` 返回 `planId`，直接交给 `apply_design`。也可以单次调用 `apply_design` 完成校验和修改 |
| 复用材料与规范 | `import_asset` 导入灰度 PNG、投影、模组资源或 Forge 目录。按需查询 `search_blocks`、`list_skills`、`read_skill` |
| 持久化与输出 | `save_project` 保存 `.mcs`，`export_design` 输出新世界、施工包或 `.schem` 投影 |

**每个独立 MCP 进程维护一份工程。** 写操作携带最新 `revision`，每批最多 32 项设计，整批校验通过后直接进入草稿。版本冲突时重新读取受影响的对象。可用 `manage_design` 撤销、重做、保护区域或移除对象。断开前必须显式保存工程。

## 独立 MCP 的数据边界

工作区限定文件访问范围，工具参数使用工作区相对路径。选择专用目录，避免放入无关的敏感文件。已有世界默认只读，按需载入区块。缺失区块标为未知。地图预览由方块数据生成，不截取屏幕。

**删除区块前先退出游戏、停服并备份。** 默认在新副本中删除。独立服务只有以 `--chunk-edits in_place` 启动，才允许指定原地删除。原地操作需要 JDK 17 或更高版本，会先备份受影响的区域文件。工程撤销无法恢复区块。详见[区块管理与恢复](docs/区块管理.md)。

新世界由平地工程生成。将道路、建筑等设计应用到已有世界时，先完整备份，导出增量施工包并保存工程，再由目标游戏实例中的 [Forge 模组](forge/README.md) 检查和应用。MCP 不执行游戏命令，也不执行导入的 JAR 或技能脚本。

15 份内置技能按作者标注的分类和模组筛选，其中 13 份带可定位模板。[外墙凹凸](skills/facade-depth/SKILL.md) 和 [中国大陆千禧年建筑](skills/china-millennium/SKILL.md) 默认关闭，启用方式见[技能与材料](docs/MCP.md#技能与材料)。[千禧年建筑图册](docs/千禧年建筑.md)收录 17 套可单独预览和放置的模板，含 L 形、H 形、回字形、U 形建筑、校园、商住组团、小区、厂房、广场和双塔。目录查询仅返回元数据，正文、分节和模板按需读取。第三方模组、真实存档和模型均不随仓库分发。
