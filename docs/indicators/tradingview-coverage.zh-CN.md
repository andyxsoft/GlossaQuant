# TradingView 指标覆盖核对

[返回图文速查表](README.zh-CN.md#图文速查表) · 2026-12-31 · GlossaQuant 公开版

| 比较对象 | 原有 | 补充后 | 还缺 |
| --- | ---: | ---: | ---: |
| 官方帮助目录筛出的 125 项技术指标，按主要输出 | 48（38.4%） | **70（56.0%）** | **55** |
| 下列 10 个经典社区样本，按作者和标题 | 1 | **2** | 8 个作者版本 |
| 社区热门首页 24 个指标，按原发布 ID | 0 | 0 | 24 |
| 编辑精选首页 23 个指标，按原发布 ID | 0 | 0 | 23 |

工作台可直接选的指标从 **64 增至 91**，含 81 个本地实现和 10 个作者版。另有 27 个策略，未计入指标。新增的 26 个本地实现里，21 个提供 22 项此前缺少的官方核心输出（正负量指数合在一起），5 个补社区常见用法。另收录作者版 HalfTrend。热门榜用于了解需求，未比较收益或给脚本打交易分。

## 优先看哪些

| 用途 | 在「指标与策略」中搜索 | 实际得到的内容和边界 |
| --- | --- | --- |
| 日内交易基准 | VWAP、TWAP、传统枢轴点 | 比较量加权和等权典型价，结合上期高低收形成的支撑阻力。日内默认按 UTC 日期，可调纽约、香港、上海和新加坡。包含样本里可见的时段，跨午夜夜盘不会自动归入下一交易日。首段从样本起点算 |
| 趋势追踪 | PSAR、HalfTrend、UT Bot | SAR 跟踪极值，HalfTrend 提供通道和转向，UT 独立版用普通收盘价与 ATR。震荡期可能反复翻转 |
| 结构和缺口 | BOS、CHoCH、扫单、FVG | 结构突破默认用左右各 5 根的严格枢轴。收盘越界只触发一次，影线穿过再收回标叉。FVG 单独跟踪最新一处三柱缺口，触及远端或新缺口出现后旧区间失效 |
| 动量和背离 | WaveTrend、RSI 背离、UO、TSI、SMI | 背离只比较相邻同类 RSI 枢轴的常规背离。标在右侧窗口收盘确认处。WT1 默认第 39 根开始，WT2 第 42 根开始 |
| 回撤和量能 | Ulcer、Vix Fix、PVO、PVI、NVI | 区分持续回撤和单根低点冲击。WVF 仅由本标的价格计算。正负量指数分别累计放量、缩量时的收益 |
| 其他新增 | 阿隆振荡器、均线带、LSMA、SMMA、鳄鱼线、包络线、费舍尔、KST、Bull Bear Power、净成交量 | BBP 已被布林 %B 用作别名。要找艾尔德指标可搜 Bull Bear Power。净量的正负取决于收盘涨跌，无法表示真实主动买卖 |

## 官方目录的统计方法

以 [TradingView 内置指标帮助目录](https://www.tradingview.com/support/folders/43000587405-built-in-indicators/)当次英文页面的 210 个链接为起点，按页面顺序从 1 编号，保留重复的帮助页。去掉链上、衍生品基础数据、分析师预测、财务指标、概览和策略说明等 85 个链接，保留技术计算、市场宽度、图形、日历和复合指标。排除序号为 1、4–6、10、21、25、27–28、45、49、51、55、58–65、68–72、76、81–82、85–87、89、92–101、103–110、116–118、123、131–132、134、140–141、153、155、160–161、165、167–168、171–180、182–186、193、195–196。帮助页会调整，这份快照不代表所有套餐、图形工具或脚本总量。

按工作台能直接选择、可运行并输出主要计算结果计数。重复实现同一功能只计一次。DMI 与 ADX、PVI 与 NVI 按官方不同条目分开计。左右窗口相等的高低枢轴由原有严格分形提供。只在策略或手绘工具中出现、仅有计算零件的功能都列入缺口。例如，已有手画锚定 VWAP 和固定区间成交量分布，仍未覆盖自动锚定与逐笔 Delta。

这是功能对照。默认值、平滑初值、显示偏移、交易时段和附加选项可能不同。双均线交叉用 EMA，一目云省略向历史回填的迟行线，随机 RSI 仅输出原始位置，均线带为四条 SMA，传统枢轴仅含 P 和前两档，背离不含隐藏背离。相同名称不保证与 TradingView 逐点一致。

### 本轮补齐的 22 项

| 目录序号与工作台 ID | 目录序号与工作台 ID |
| --- | --- |
| 13 阿隆振荡器 → `aroon-osc` | 129 传统枢轴点 → `pivot-standard` |
| 33 多空力量 → `bull-bear` | 130 PVI → `volume-index` |
| 57 包络线 → `envelope` | 152 RSI 背离 → `rsi-divergence` |
| 67 费舍尔变换 → `fisher` | 159 SMMA → `smma` |
| 80 KST → `kst` | 163 SMI → `smi` |
| 83 LSMA → `lsma` | 170 TWAP → `twap` |
| 115 均线带 → `ma-ribbon` | 190 真实强度 TSI → `tsi` |
| 120 NVI → `volume-index` | 191 溃疡指数 → `ulcer` |
| 121 净成交量 → `net-volume` | 192 UO → `ultimate` |
| 124 抛物线 SAR → `psar` | 201 VWAP → `vwap` |
| 126 PVO → `pvo` | 207 鳄鱼线 → `alligator` |

### 原有的 48 项

| 目录序号与工作台 ID | 目录序号与工作台 ID |
| --- | --- |
| 3 累积派发 ADL → `ad-line` | 77 KAMA → `kama` |
| 11 ALMA → `alma` | 78 肯特纳通道 → `keltner` |
| 12 阿隆 → `aroon` | 88 双均线交叉 → `example-0` |
| 20 ADX → `dmi-adx` | 111 动量 → `mom` |
| 22 ATR → `atr` | 112 MFI → `mfi` |
| 23 AO → `awesome` | 114 MACD → `macd` |
| 24 BOP → `bop` | 122 OBV → `obv` |
| 29 布林带 → `bollinger` | 125 PPO → `ppo` |
| 30 布林 %B → `bb-percent` | 128 高低枢轴 → `fractals` |
| 31 布林带宽 → `bb-width` | 135 PVT → `pvt` |
| 34 CMF → `cmf` | 138 ROC → `roc` |
| 35 蔡金振荡 → `chaikin` | 142 RSI → `example-1` |
| 37 CMO → `cmo` | 156 SMA → `sma` |
| 38 吊灯止损 → `chandelier-exit-everget` | 162 随机指标 → `stochastic` |
| 40 CHOP → `chop` | 164 随机 RSI → `stoch-rsi` |
| 41 CCI → `cci` | 166 超级趋势 → `supertrend` |
| 50 DMI → `dmi-adx` | 188 TEMA → `tema` |
| 52 唐奇安通道 → `donchian` | 189 TRIX → `trix` |
| 53 DEMA → `dema` | 199 成交量 → `vol` |
| 56 EFI → `efi` | 202 VWMA → `vwma` |
| 66 EMA → `ema` | 203 旋涡 → `vortex` |
| 73 历史波动率 → `hv` | 205 WMA → `wma` |
| 74 HMA → `hma` | 206 威廉 %R → `williams-r` |
| 75 一目云 → `ichimoku` | 208 威廉分形 → `fractals` |

### 剩余的 55 项

| 分组 | 数量 | 目录序号和缺项 |
| --- | ---: | --- |
| 常规量价与趋势 | 12 | 19 平均日振幅 ADR、26 BBTrend、32 布林着色柱、36 Chande Kroll 止损、39 Chop Zone、54 简易波动 EOM、79 Klinger、90 梅斯线 Mass Index、91 McGinley 动态线、102 中位数通道、144 相对波动、198 波动止损 |
| 动量与强度 | 12 | 42 Connors RSI、43 Coppock、48 去趋势振荡 DPO、133 价格动量 PMO、136 Pring Special K、137 秩相关 RCI、139 RCI 带、143 相对活力、157 SMI Ergodic 指标、158 SMI Ergodic 振荡器、187 趋势强度（相关系数）、209 Woodies CCI |
| 区间、绘图与日历 | 12 | 14 自动斐波延伸、15 自动斐波回撤、16 自动关键位、17 自动音叉、18 自动趋势线、84 线性回归通道、113 月相、154 季节性、181 交易时段图层、197 可见区间均价、204 自动锚定 VWAP、210 ZigZag |
| 有额外取数或对齐要求 | 12 | 2 24 小时量、7 涨跌家数线、8 涨跌家数比、9 涨跌柱数比、44 跨标的相关系数、46 累计成交量差 CVD、47 累计涨跌量指数 CVI、119 多周期 K 线、127 多标的表现、145 分时相对量、194 涨跌成交量分解、200 成交量差 Delta |
| 组合指标与专用信号 | 7 | 146 Booker ADX 突破、147 Knoxville 背离、148 Booker 日内枢轴、149 Booker 遗漏枢轴、150 Booker 反转、151 Booker 幽灵枢轴、169 综合技术评级 |

下一批优先考虑分时相对量、CVD / Delta、自动锚定 VWAP、ZigZag、Connors RSI 和综合技术评级。分时相对量需要按交易日和同一时段对齐。量差需明确低周期数据或逐笔来源，不能从一根日线反推。ZigZag 末段可能变动，应把已确认转折与暂估端点分开。

## 社区样本

[社区热门](https://www.tradingview.com/scripts/)和[编辑精选](https://www.tradingview.com/scripts/editors-picks/)各取首页的 24 个公开条目，后者排除 PineTunnel 脚本库。以页面标注类型为准，名称含 Strategy 的 TASC 条目标注为指标。按发布 ID 对照 [社区目录](../../src/community-presets.ts)，避免把相似名称当成同一作者版本。两个榜单会滚动，此处只反映当次样本。图表内的长期 Top 面板未能加载，经典样本另列。

### 经典样本与对应关系

前七项来自 [Technical Trading 在 2026-10-06 记录的热门榜](https://www.youtube.com/watch?v=MS5r6ZplYfE)，后三项选取有作者原帖且覆盖动量、跟踪止损和趋势通道的常用指标。用作者和标题核对历史名单，命中时核对原发布 ID。合计 2 个作者版本、5 个同类核心实现、2 个仅有部分组件、1 个主要能力缺失。按作者版本算，这 57 个外部样本合计命中 2 个。另有 13 个已收录的社区指标不在这个集合，不能据此推算全社区覆盖率。

| 样本与作者 | 本地状态 | 主要区别 |
| --- | --- | --- |
| Smart Money Concepts · LuxAlgo | 部分组件 | 新增结构突破、扫单与单个 FVG，缺订单块、等高等低和多层结构 |
| [Squeeze Momentum · LazyBear](https://www.tradingview.com/script/nqQ1DT5a-Squeeze-Momentum-Indicator-LazyBear/) | 已有作者版 | 本地 v6 适配版 |
| SuperTrend · KivancOzbilgic | 已有同类 | 工作台提供通用 Supertrend。作者的策略另算，未计成指标 |
| 多周期 MACD · ChrisMoody | 部分组件 | 有单周期 MACD，缺高周期对齐和原版显示选项 |
| Williams Vix Fix · ChrisMoody | 新增同类 | `vix-fix` 只含低点跌幅和动态上轨，缺原版百分位等选项 |
| 支撑阻力突破 · LuxAlgo | 已有同类 | Flux Charts 的多周期支阻及 ChartPrime 的放量区域可用，突破过滤不同 |
| 结构突破与订单块 · EmreKb | 主要能力缺失 | 可查 BOS，仍缺订单块生成、失效和区域管理 |
| [WaveTrend · LazyBear](https://www.tradingview.com/script/2KE8wTuF-Indicator-WaveTrend-Oscillator-WT/) | 新增同类 | `wavetrend` 独立计算双线和差值，阈值 ±60，未复刻全部参考线 |
| [UT Bot Alerts · QuantNomad](https://www.tradingview.com/script/n8ss8BID-UT-Bot-Alerts/) | 新增同类 | `ut-trail` 采用普通收盘价，首个有效值从下方起算，未移植平均 K 线选项与原提醒 |
| [HalfTrend · everget](https://www.tradingview.com/script/U1SJ8ubc-HalfTrend-everget/) | 新增作者版 | [作者 Pine v6](https://github.com/everget/tradingview-pinescript-indicators/blob/master/trailing_stops/halftrend.pine) 按 GPL-3.0 收录，保留通道、箭头和标签 |

### 热门与精选的原发布 ID

下表按主题列出当次全部样本。中文短名链接到原帖，网址保留发布 ID，便于榜单变化后复核。

| 页面 | 观察到的主题 | 原帖 |
| --- | --- | --- |
| 热门 | 结构、扫单、订单块、缺口 | [RSI 形态](https://www.tradingview.com/script/XZsbnYfH/)、[摆动扫单](https://www.tradingview.com/script/vghfzOw9/)、[扫单与 CISD](https://www.tradingview.com/script/s224mQJ0/)、[订单块目标](https://www.tradingview.com/script/rl1E869P/)、[Viprasol 订单块](https://www.tradingview.com/script/j6JGRYiW/)、[流动性价位](https://www.tradingview.com/script/lWNDT18H/)、[多周期 FVG](https://www.tradingview.com/script/fY2h7tpz/) |
| 热门 | 足迹、吸收、时段、隔夜风险 | [买卖足迹](https://www.tradingview.com/script/vPZjlHjo/)、[成交与吸收热图](https://www.tradingview.com/script/fjydDV4b/)、[日内轨迹](https://www.tradingview.com/script/4bsTMv0d/)、[隔夜跳空](https://www.tradingview.com/script/oL4xONf9/) |
| 热门 | 趋势、通道、反转、市场状态 | [市场状态分类](https://www.tradingview.com/script/3hd6Bv3f/)、[t 分布趋势](https://www.tradingview.com/script/EtwZzxWi/)、[趋势线突破](https://www.tradingview.com/script/eTmoTOzD/)、[自适应通道](https://www.tradingview.com/script/iAw7ilSr/)、[自适应结构](https://www.tradingview.com/script/3OGsljXS/)、[ZAPPA 反转](https://www.tradingview.com/script/YIHbBfG9/)、[RSI 蜡烛](https://www.tradingview.com/script/vTFJtvcg/) |
| 热门 | 形态、关键价与概率统计 | [斐波反应概率](https://www.tradingview.com/script/X7uIyF6D/)、[双底时机](https://www.tradingview.com/script/iESdTRp4/)、[整数关口概率](https://www.tradingview.com/script/iwvcScwc/)、[Magee 基点](https://www.tradingview.com/script/OBCH0VC0/)、[挤压统计](https://www.tradingview.com/script/fFtVhIoa/)、[沃尔夫波](https://www.tradingview.com/script/zx30SgTk/) |
| 精选 | 量价分布与支阻 | [孔径分布](https://www.tradingview.com/script/3iB9D4Bl/)、[分布与量差](https://www.tradingview.com/script/WmHz18gf/)、[分布形态](https://www.tradingview.com/script/cpHBt1Ra/)、[价位汇聚](https://www.tradingview.com/script/ERScIMjp/)、[滚动量价分布](https://www.tradingview.com/script/u1L7iXmp/)、[买卖分布与支阻](https://www.tradingview.com/script/bEcZR3nB/) |
| 精选 | 周期、形态、开盘与关键价 | [顶底概率](https://www.tradingview.com/script/dNWYVcAe/)、[道氏周期](https://www.tradingview.com/script/oV7ifK09/)、[威科夫吸筹](https://www.tradingview.com/script/uZMJkrwq/)、[开盘强度](https://www.tradingview.com/script/lnISSfbN/)、[关键价雷达](https://www.tradingview.com/script/AmwVr0kF/)、[等幅目标](https://www.tradingview.com/script/1RUxLln5/)、[整数关口](https://www.tradingview.com/script/NIeh6DCZ/) |
| 精选 | 市场宽度、横向比较和组合工具 | [任期表现](https://www.tradingview.com/script/rOOY71mT/)、[看涨比例](https://www.tradingview.com/script/Q36kvzsh/)、[相对强度轮动](https://www.tradingview.com/script/ePkzYxM8/)、[市场矩阵](https://www.tradingview.com/script/r72jbjT4/)、[ETF 轮换](https://www.tradingview.com/script/2S4BqQzQ/) |
| 精选 | 波动、动量、滤波和多周期 | [波动冲击](https://www.tradingview.com/script/oaleFbQz/)、[量能加速 CCI](https://www.tradingview.com/script/lygT3bP0/)、[高周期趋势](https://www.tradingview.com/script/NpyJirpi/)、[自适应卡尔曼](https://www.tradingview.com/script/06GCx5qL/)、[指标放大](https://www.tradingview.com/script/1cv4PUad/) |

## 验证范围

在工作台 PineTS 0.13.1 上检查默认输出、预热、平价零量、历史截断和盘中确认。用小时线及 5 分钟线运行全部新增指标，并逐根复核纽约日界的 VWAP。缩略图使用固定模拟行情。未使用 TradingView 原生引擎逐柱比对，未评估实盘收益。
