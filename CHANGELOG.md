# GlossaQuant 版本记录

## 未发布

- 公开仓库恢复为 [GlossaQuant](https://github.com/andyxsoft/GlossaQuant)。如果旧版检查更新失败，请在原安装位置执行一次[最新安装命令](https://github.com/andyxsoft/GlossaQuant/blob/main/readme/README.zh-CN.md)。
- [版本规则](docs/architecture.md#软件版本与升级)区分源码同步和正式发版。更新 `main` 不触发应用内升级。

## 0.4.0 · 2026-12-14

- 新增 50 个内置指标和 20 个示例策略。现有 64 个指标和 27 个策略，均附模拟图和读图提示。可按用途、缩写或作者搜索，在添加前查看参数及可用的 TradingView 资料。
- 主图、独立副图、快捷搜索与项目策略模板共用图文说明。调整小窗口、大字号与五种界面语言的显示，修复并排图表在工具栏换行时无法选中副图的问题。
- [接入示例](docs/agent.md)覆盖 Codex、Claude Code、Qoder 和 WorkBuddy。工作台与 MCP 服务版本为 0.4.0，沿用契约 6 和 96 个工具。
- [图文速查表](docs/indicators/README.zh-CN.md#图文速查表) · [English guide](docs/indicators/README.md)

## 0.3.0 · 2026-12-14

- 研究项目可固定多份 Pine 脚本修订和行情快照，按项目查看事件、因子、实验、报告与研究记录。
- 新增美联储声明日历、消息批次导入和时间对齐。可用同一份数据对照超级趋势的多空方向、开仓窗口和手续费。
- 可计算并组合因子，检查共同样本和预测相关性。批量研究任务支持预检、继续、取消和重试失败项。
- MCP 服务升级到 0.3.0。契约 6 下的 96 个工具均声明结构化输出。新增项目、数据、因子、计划和报告五个 Skill，创建项目和写入指定项目需分别授权。
- 升级后可在「设置 → Agent 接入」按提示更新 9 个随包 Skill。已有本地修改时，安装器保留冲突文件。新会话中用 `get_workbench_capabilities` 核对连接版本与工作区。
- [研究项目入门 · Research projects](docs/projects.md) 包含按步骤复现和中断恢复示例。

## 0.2.0 · 2026-12-11

- 工作台在设置中显示当前版本，每天检查 GitHub 正式标签。发现新版时在顶部提醒，可一键升级并重新打开工作台。

## 0.1.2 · 2026-12-11

- 顶部「回测工作区」专用于进入回测，全页使用「返回图表」或 Esc 退出。「新建回测」直接展开配置。
- 最大化回测展示当前报告和对应的 Pine 脚本或 Python 模板。
- 回测资金、仓位、费用和风控可直接编辑，首次修改会应用于本次回测。
- 图表回测默认采用所选图表的周期和可见已收盘 K 线，仍可手动调整日期与周期。
- 主图连续切换时立即读取最新选择的缓存，近期行情和相同输入的 Pine 预览结果可复用。

## 0.1.1 · 2026-12-11

- 公开仓库更名为 [GlossaQuant](https://github.com/andyxsoft/GlossaQuant)，更新安装地址和首页产品介绍。
- 公开 README 将完整浏览器工作台作为安装后的启动入口，并单独说明从源码运行前端。
- 公开 README 的五种语言均提供详细操作、行情对照、内置指标、三引擎回测与报告示例。
- Ubuntu 一键安装在下载源码前补齐 curl 和 CA 证书，并显式准备 AppArmor 和 pkg-config。三端都按锁文件安装构建所需的 npm 原生组件。
- Windows 安装器检查并补齐 x64 Windows SDK，复用支持虚拟环境的 64 位 Python 3.12，并处理首次登录时 WinGet 尚未注册的情况。
- Ubuntu 和 Windows 会复用安装器已准备的 Rust 工具链，首次安装后可直接重试或检查环境。
- Shell 安装器下载源码包或 Ubuntu 的 Rust 安装入口遇到短暂网络中断时会重试。

## 0.1.0 · 2026-12-11

- 网页、桌面应用、系统启动入口和新生成的离线回测报告统一使用 GlossaQuant。本机工作区和已配置的 MCP 入口可继续使用。
- 支持四屏看盘、Pine 指标与策略、本机行情冻结和可恢复的参数与成本实验。回测结果可按运行 ID 重开、对照或导出为离线 HTML。
- 首页增加功能对比表，以及基于内置行情录制的指标和策略演示。公开源码仓库使用 [tradingview-free-backtester](https://github.com/andyxsoft/tradingview-free-backtester)。
