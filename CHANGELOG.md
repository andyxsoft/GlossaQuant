# GlossaQuant 版本记录

## 未发布

- 图表先显示本地行情，设置中可调整新图和切换周期默认显示的 K 线根数，缺省为 120 根。
- 图表回测默认跟随所选图的周期和可见已确认 K 线，支持手选周期与日期。
- 增加资金与仓位配置入口、固定数量／固定金额／净值比例下单、风险阈值和逐根回放。
- 对齐回测表单控件，内置 SuperTrend 使用本地化策略参数标签。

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
