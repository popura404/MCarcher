# 方域 MCarcher

**供 AI Agent 直接调用的 Minecraft Java 1.20.1 地图设计 MCP 服务。** Codex 等客户端通过本地 stdio 读取大存档、采样地形、规划道路、设计整栋建筑与室内细节，并把修改保存为可续编工程。服务独立运行，无需桌面程序、浏览器、API Key 或内置模型。

[工具契约](docs/MCP.md) · [Agent 指令](skills/map-studio/SKILL.md) · [设计技能](skills/) · [Forge 施工](forge/README.md) · [性能与验证](docs/开发与构建.md)

## 接入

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

## AI 调用路径

| 任务 | 建议调用 |
| --- | --- |
| 确认世界和设计范围 | `studio_status` → `read_map`。远处地块直接给世界坐标，无需移动相机 |
| 核对真实地形 | `read_surface` 粗采样 → `read_blocks` 查精确位置。需要俯视图或楼层剖切时再调用 `capture_view` |
| 规划道路和建筑 | 按需读取 `design_schema`。使用 `road.add`、`building.add`、`structure.add` 或 `prefab.add`，用 `edit` 微调 |
| 检查方案 | `inspect_road` 查坡度、挖填和路基，`inspect_building` 查楼梯、门、通道及单层平面 |
| 高效提交 | `validate_design` 返回 `planId`，直接交给 `apply_design`。也可以单次调用 `apply_design` 完成校验和修改 |
| 复用材料与规范 | `import_asset` 导入灰度 PNG、投影、模组资源或 Forge 目录。按需查询 `search_blocks`、`list_skills`、`read_skill` |
| 持久化与输出 | `save_project` 保存 `.mcs`，`export_design` 输出新世界、施工包或 `.schem` 投影 |

**每个 MCP 进程维护一份工程。** 写操作携带最新 `revision`，每批最多 32 项设计，整批校验通过后直接进入草稿。版本冲突时重新读取受影响的对象。可用 `manage_design` 撤销、重做、保护区域或移除对象。断开前必须显式保存工程。

## 数据边界

工作区限定文件访问范围，工具参数使用工作区相对路径。选择专用目录，避免放入无关的敏感文件。已有世界只读，按需载入区块。缺失区块标为未知。地图预览由方块数据生成，不截取屏幕。

新世界由平地工程生成。修改已有世界时，先完整备份，导出增量施工包并保存工程，再由目标游戏实例中的 [Forge 模组](forge/README.md) 检查和应用。MCP 不执行游戏命令，也不执行导入的 JAR 或技能脚本。

13 份内置技能按作者标注的分类和模组筛选，11 份带可定位模板。目录查询仅返回元数据，正文、分节和模板按需读取。第三方模组、真实存档和模型均不随仓库分发。
