# GlossaQuant 版本记录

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
