# 内置指标与示例策略

[文档中心](../README.md) · [English](README.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [日本語](README.ja.md)

可直接选择 **91 个指标、27 个策略**。[TradingView 逐项对照](tradingview-coverage.zh-CN.md)列出本轮新增、同类实现与剩余缺口。

先从[图文速查表](#图文速查表)挑一个想看的现象。打开 **指标与策略**，输入名称或用途，点缩略图看大图和读法。指标会在图上画线或标记，策略还能模拟进出场。周期按当前图表或回测的 K 线根数计。

[查找与预览](#查找与预览) · [形态与趋势信号](#形态与趋势信号) · [EMA 均线交叉](#ema-均线交叉) · [RSI](#rsi) · [MACD](#macd) · [布林带](#布林带) · [Supertrend](#supertrend) · [示例策略](#示例策略) · [按用途选策略](#按用途选策略)

先用指标定位信号，再从策略报告核实模拟成交。[Agent 实验](../agent.md#固定策略和样本)使用单独编写的 EMA 策略，周期与下单数量不同。复现内置示例时以本页的默认值和报告中的实际输入为准。

## 查找与预览

先选 **指标** 或 **策略**，再从 **全部列表** 切到内置、社区、我的脚本、已收藏或图表中。点一个用途可继续输入关键词，再点同一用途就取消它。选 **策略 → 突破**，输入 `放量`，会找到「放量区间突破」。它也能从「量价」找到。用途旁的数字表示当前列表、类型和关键词下的匹配数。同一个脚本可有多种用途，搜索结果总数按脚本去重。个人脚本可按名称或作者查找，不自动推断用途。

侧栏、快捷搜索和独立副图都支持组合查询。试试 `RSI 背离`、`ATR 止损`、`社区 @everget` 或 `BB 策略`。多个词要同时命中，英文不区分大小写，全角缩写也可用。快捷搜索省略主图已显示的预设。侧栏按 **↓** 聚焦首项，按 **Esc** 或点 **×** 清除文本、用途和列表限制，保留选定的脚本类型。

| 想弄清什么 | 试着搜 | 先看哪一项 |
| --- | --- | --- |
| 最近的波动变大了吗 | 波动、布林、`BB` | 布林带看价格与上下轨，BBW 单看带宽，%B 看价格在带内的位置 |
| 这根成交量算大吗 | 放量、量比、`VOL` | VOL 比较量柱和均量线。量比为 2 表示当根成交量是前 20 根均量的两倍 |
| 从高点跌了多少 | 回撤 | 滚动回撤为 −5% 表示收盘比最近 60 根最高收盘价低 5%。这是价格回撤，与账户净值回撤分开看 |
| 同一个信号如何回测 | 吞没、`BBI`、`MOM` | 先在指标栏找信号，再到策略栏对照规则和模拟成交 |

![快捷搜索布林，比较三个指标的用途和示例图](../../readme/indicator-images/preset-quick-search.zh-CN.png)

1. **按用途找。** 打开[指标与策略](../../readme/indicator-images/preset-search.zh-CN.png)，搜“放量”或“回撤”，也能搜名称、缩写、作者和分类。在[窄屏](../../readme/indicator-images/preset-phone.zh-CN.png)上，点顶部的 **指标与策略** 可以直接跳到图表下方的搜索框。
2. **先看说明。** 点缩略图或短说明，按 Esc 返回，原搜索词会保留。快捷搜索里也可以用 ↑ ↓ 选中结果，再按 Tab 和回车打开 **看说明**。预览不会更改图表。
3. **确定后添加。** 在侧栏勾选名称，或在预览里点 **添加到图表**。快捷搜索里点 **添加指标** 或 **添加策略** 的命令名称，或选中后直接按回车，都会立即添加。已隐藏的同一脚本会沿用图上的参数。
4. **核对前提。** 预览里会列出默认需要的 K 线根数和成交量要求。[横屏小窗口](../../readme/indicator-images/preset-compact.zh-CN.png)可滚动中间的说明查看下方链接和曲线。内置预览可展开模拟小时线最后 96 根的曲线，各线独立缩放，不能据此比较线的高低。截图为固定模拟数据，使用当前标的后形状会变。
5. **要做项目对照时**，在「回测脚本 → 新建脚本」从模板选择内置策略，切换时可先读说明、看示例和 Pine 源码。确认脚本用途后点「保存并加入项目」。

在多图布局中，聚焦要操作的副图，按 `/` 打开[副图的指标与策略选择框](../../readme/indicator-images/preset-secondary.zh-CN.png)。这里也可以搜索、看图和添加，主图的勾选不会改变。

![布林带的读法、默认样本、相关链接与添加按钮](../../readme/indicator-images/preset-detail.zh-CN.png)

### 默认参数

| 用途 | 内置指标与默认值 | 使用时留意 |
| --- | --- | --- |
| 均线 | 均线交叉 20/50，单线 SMA、EMA、WMA、HMA、VWMA 各 20 | HMA 需 23 根。VWMA 按滚动窗口成交量加权，不按开盘重置 |
| 趋势 | Supertrend 10/3，DMI/ADX 14/14，Aroon 14，唐奇安通道 20 | DI 从第 15 根、ADX 从第 28 根起。唐奇安指标包含当根，判断突破时可取前一根通道 |
| 动量 | RSI 14，MACD 12/26/9，KDJ 9，Stoch 14/3，Stoch RSI 14，CCI 20，威廉 %R 14，ROC 12，AO 5/34 | KDJ 的 K、D 初值为 50，J 可超出 0–100。Stoch RSI 展示未平滑的相对位置 |
| 波动 | 布林带、BBW 和 %B 均为 20/2，ATR 14，KC 20/1.5，HV 20 | ATR 是价格单位。HV 按对数收益的样本标准差年化，默认每年 252 根，分钟和周线需另设 |
| 量价 | OBV，CMF 20，MFI 14，RVOL 20 | OBV 首根为零。RVOL 比较当根与之前 20 根均量。零分母留空 |
| 量价与波动 | VOL 20，滚动回撤 60 | VOL 的均量线含当根。回撤使用最高收盘价，旧高点移出窗口也会改变结果 |
| 均线与动量 | BBI 3/6/12/24，BIAS 20，MOM 10，PSY 12 | BBI 平均四条均线。BIAS 是相对均线的百分比，MOM 是与过去收盘价的差值。PSY 看上涨次数占比，平收计入分母 |

### 周期均价、枢轴与社区常用信号

| 搜索 | 默认设置和读法 |
| --- | --- |
| VWAP、TWAP、传统枢轴点 | 日内按日、日线按月、周线及以上按年。日内日期分界默认 UTC，可改纽约、香港、上海或新加坡。首段从样本第一根起，跨夜时段按所选自然日切分。VWAP 按成交量、TWAP 按等长 K 线对典型价 (高 + 低 + 收) / 3 求均值。枢轴使用上期高低收，跨期后才显示 |
| BOS、CHoCH、扫单 | 高低点各等左右 5 根严格确认。收盘第一次或同向突破标 BOS，反向标 CH，影线越过后收回标叉。突破后的水平线失效，直到确认新的枢轴。隐藏输出 Break 上破为 1、下破为 −1 |
| FVG | 当根最低价高于两根前最高价为向上缺口，反向同理。只显示最近一个区间，触及远端即清除。收盘确认新缺口时 FVG 分别输出 1 或 −1 |
| RSI 背离 | RSI 14，左右各 5 根。相邻 RSI 低点抬高且对应价格低点下降为常规底背离，顶背离反之。Divergence 在确认当根输出 1 或 −1，无信号为 0 |
| WaveTrend、UT Bot、Vix Fix | 工作台独立实现。WT 10/21/4，UT 用收盘价和 1 倍 ATR(10)，WVF 取最高收盘至当前低点的百分比跌幅，观察窗口 22 根，上轨 20 根、2 倍标准差 |
| HalfTrend | everget 的公开 Pine v6 版，默认振幅 2、通道偏差 2。趋势线先显示，通道及箭头需 ATR(100) 有效。盘中读数可变动 |

### 形态与趋势信号

想核对某根 K 线为什么出现交易，可以先把下表的指标加到图表，再打开[同名或配套策略](#按用途选策略)。例如在 **形态** 中添加 **吞没与孕线**，再运行 **吞没反转**。看涨吞没在收盘时记为 1，默认做多订单最早在下一根开盘成交。孕线有单独的数值，不参与这个策略。

| 用途 | 指标和默认值 | 如何读图 |
| --- | --- | --- |
| 均线 | KAMA 10/2/30，ALMA 20/0.85/6 | KAMA 在第 11 根以收盘价起算，按净位移占总路径的比例调节速度。ALMA 的后两个输入控制高斯权重的中心与宽度 |
| 均线 | DEMA 20，TEMA 20 | 单次 EMA 以完整窗口均值起算，双重和三重组合分别从第 39、58 根有效 |
| 趋势 | 一目均衡表 9/26/52，位移 26 | 转换线和基准线取各窗口最高最低价的中点。云带 A 取两线平均，B 取 52 根区间中点，两者都取 26 根前的值。第 78 根云带才完整，不向历史回填迟行线 |
| 趋势 | VI 14，CHOP 14 | VI+ 比较当根高与前低，VI− 比较当根低与前高。CHOP 衡量真实波幅总和相对区间的大小，不表示涨跌 |
| 形态 | 威廉分形，左右各 2 根 | 第 3 根高点严格高于两侧共 4 根，第 5 根收盘才更新上沿。低点对称。相等不算，确认前保留上一次水平 |
| 形态 | 吞没与孕线，锤子线与射击之星 | 吞没要求反向实体覆盖，孕线要求实体更小且被包含，允许边界相等。长影至少为实体两倍、短影小于实体，射击之星还要求前一根收盘上涨。收盘确认后看涨为 1，看跌为 −1，无形态为 0 |
| 动量 | CMO 14，PPO 12/26，TRIX 15，BOP | CMO 衡量净变化占总变化的比例，PPO 以慢 EMA 为分母，TRIX 取三次 EMA 的单根变动率，BOP 取有方向的实体与振幅之比 |
| 波动 | 历史波动率分位 20/120，Z-Score 20 | 分位从第 140 根起，按简单收益样本标准差在含当根的 120 个值中排名，并列取平均名次。要求连续正收盘价。原有 HV 用对数收益。Z-Score 以收盘价总体标准差为单位，无波动时留空 |
| 量价 | A/D、蔡金振荡器 3/10、PVT、EFI 13 | A/D 从样本首根累积按收盘位置加权的量，蔡金取其快慢 EMA 差。PVT 累积成交量乘简单收益，EFI 平滑成交量乘收盘价差。比较累计值时对齐起点 |

## EMA 均线交叉

对收盘价计算 20 根和 50 根 K 线的指数移动平均线。递推公式为 `EMA = α × 收盘价 + (1 − α) × 上一根 EMA`，其中 `α = 2 / (周期 + 1)`。主图上的三角形标出快线上穿或下穿慢线的位置。两个周期均可调整。均线交叉可能滞后于价格反转，盘整中也可能连续出现交叉。

## RSI

相对强弱指标默认使用 14 根 K 线。分别对收盘价的上涨量和下跌量做 Wilder 平滑，再计算 `100 − 100 / (1 + 平均上涨量 / 平均下跌量)`。副图显示 0 到 100 的振荡曲线，以及固定的 30 和 70 参考线。趋势持续时，曲线可能连续多根 K 线处于参考线外。计算周期可调整。

## MACD

示例固定使用 12、26、9 根 K 线。MACD 线等于收盘价的 12 期 EMA 减去 26 期 EMA。信号线是 MACD 线的 9 期 EMA。柱体等于 MACD 线减去信号线，穿越零轴对应两条线交叉。快慢价格均线的相对位置要看 MACD 线本身在零轴的哪一侧。

## 布林带

中轨是收盘价的 20 期简单移动平均线，上下轨分别在中轨加减两倍收盘价标准差。周期和倍数在此示例中固定。近期收盘价越分散，通道越宽。价格触轨反映它在近期价格分布中的位置，趋势中也可能反复触及同一条轨道。

## Supertrend

默认使用 10 期 ATR 和 3 倍系数。以 `(最高价 + 最低价) / 2 ± 3 × ATR` 为基础，再随趋势调整轨道。Pine 的 `ta.supertrend` 返回追踪线与方向值，负值代表上行，正值代表下行。主图用绿线和红线区分方向，用三角形标出翻转。两个参数均可调整。翻转标记显示的是信号发生在哪根 K 线。

## 示例策略

在 **图表策略** 中点击 **回测**，可以查看实际模拟成交、费用和净值。

| 策略 | 模拟开仓和平仓 | 源码默认值 |
| --- | --- | --- |
| 均线交叉回测 | EMA 快线上穿时开多，下穿时平仓。 | 20／50 期 EMA、初始资金 10,000 美元、按权益 20% 下单、每笔成交费率 0.1%。 |
| Supertrend 回测 | 方向由下转上时开多，由上转下时平仓。 | ATR 10、倍数 3、初始资金 10,000 美元、按权益 20% 下单、每笔成交费率 0.1%。 |
| SMA 交叉复验 | 空仓时快线上穿买入 1 单位，下穿时平仓。副图的 `Decision` 在开仓信号时为 1，平仓时为 −1，其余为 0。 | 收盘价 12／26 期 SMA、初始资金 10,000、每次开仓 1 单位、每笔成交费率 0.1%。 |

上表三项默认做多。均线交叉和 Supertrend 可以切换方向，SMA 复验固定做多。按默认的下一根 K 线成交模式，样本最后一根发出的订单可能没有模拟成交。以报告中记录的生效参数和费用为准，分别核对信号 K 线和成交 K 线。做引擎复验时固定同一份样本，对照各引擎共同支持的字段。

### 按用途选策略

下面 20 项教学策略的 Pine 默认值为 10,000 美元起始资金、按权益 20% 开仓、每次成交收取 0.1% 佣金、滑点 0 跳。按收盘条件生成委托，默认下一根开盘模拟成交。末尾未平仓继续列为持仓。三种方向可选，默认仅做多。仅做空时不反手开多，双向时允许反手。交易属性覆盖后请以实际报告为准。

| 策略 | 做多 / 做空条件 | 退出条件与局限 |
| --- | --- | --- |
| MACD 信号线交叉 | 12/26/9，快慢差上穿 / 下穿信号线 | 反向交叉。震荡中交易可能频繁 |
| ADX 趋势过滤 | ADX ≥ 25，正 DI 占优 / 负 DI 占优 | ADX 回落到 25 以下或方向优势消失 |
| 布林带均值回归 | 从下轨外回到通道下半区 / 从上轨外回到上半区 | 收盘到达或穿过中轨。单边行情可能长期无法回归 |
| KDJ 超买超卖交叉 | D < 25 时 K 上穿 D / D > 75 时 K 下穿 D | 反向交叉。极值区可能持续很久 |
| CCI 极值回归 | 上穿 −100 但仍小于零 / 下穿 100 但仍大于零 | 到达或跨过零轴。跨越整个区间时不追入 |
| 肯特纳通道突破 | 收盘上穿上轨 / 下穿下轨 | 回到 EMA 中轨。窄幅行情可能反复突破 |
| 放量区间突破 | 量比 ≥ 1.2，收盘超过前 20 根最高价 / 跌破最低价 | 回到此前区间中点。区间和均量均排除当根 |
| 趋势与回归量价确认 | EMA 12/26 与 ADX > 25 确认趋势，或布林带外且 RSI 突破 30/70 极值。还需 OBV 在 20 期均线上方 / 下方，排除反向极值 | 相反方向确认后退出。趋势与回归条件可能冲突，仅有价格信号无法入场 |
| KAMA 自适应均线交叉 | 收盘上穿 / 下穿 KAMA | 反向穿越 |
| 一目云趋势确认 | 收盘在云上 / 云下，且收盘与转换线均在基准线上方 / 下方 | 收盘回到或越过基准线。按位置判断，无需当根交叉 |
| VI 旋涡交叉 | VI+ 上穿 / 下穿 VI− | 反向交叉 |
| 分形突破 | 收盘上穿已确认高点 / 下穿已确认低点 | 相反方向突破。等不到新分形时，水平线可能维持很久 |
| 波动率分位回归 | 分位低于 20 / 高于 80 | 多仓回到 50 以上、空仓回到 50 以下，含 50。高低波动与涨跌方向的关系属于待检验假设 |
| Z-Score 均值回归 | 收盘价标准分数低于 −2 / 高于 2 | 收盘回到或越过均值。进入极端区即触发，布林带回归则等价格从外侧返回 |
| 吞没反转 | 看涨吞没 / 看跌吞没 | 出现反向吞没。只比较实体，忽略影线 |
| 蔡金零轴交叉 | 蔡金振荡器上穿 / 下穿零轴 | 反向穿越。依赖成交量 |
| BBI 多空线交叉 | 收盘上穿 / 下穿四条均线的平均值 | 反向穿越。盘整时可能反复交叉 |
| BIAS 乖离回归 | 乖离率低于 −3% / 高于 3% | 回到或穿越均线。单边行情可能持续偏离 |
| MOM 动量过零 | 10 根动量上穿 / 下穿零轴 | 反向穿越。对照的是 10 根前的收盘价 |
| PSY 心理线反转 | 上涨占比上穿 25% 且仍低于 50% / 下穿 75% 且仍高于 50% | 回到或穿越 50%。只统计涨跌次数 |

可先在两个方向分别查看完整成交，再调整手续费与参数重跑。脚本说明用于理解规则，示例没有验证获利能力。

## 图文速查表

点图放大查看，或用浏览器的页面查找搜索名称、用途和作者。内置脚本使用模拟小时线，社区脚本使用模拟 5 分钟线。策略图选取有代表性的信号或成交附近的片段。名称下的根数是按默认参数估算的样本要求，留空时可查原脚本的具体条件。

内置条目链接到 TradingView 同类指标的解释，计算周期、信号和交易规则以工作台为准。例如本地量比使用前 20 根的均量，[TradingView 相对成交量示例](https://www.tradingview.com/support/solutions/43000635874-how-do-we-calculate-relative-volume-and-relative-volume-at-time/)使用前 10 根。横线表示暂未列出合适的参考页。社区条目链接到原作者发布页，工作台适配版与原版可能有差异。不同发行版本随附的社区条目可能不同。

<!-- preset-catalog:start -->

[均线指标](#均线指标) · [动量指标](#动量指标) · [波动指标](#波动指标) · [趋势指标](#趋势指标) · [量价指标](#量价指标) · [形态指标](#形态指标) · [趋势策略](#趋势策略) · [均值回归策略](#均值回归策略) · [突破策略](#突破策略) · [量价策略](#量价策略) · [波动策略](#波动策略) · [形态策略](#形态策略) · [社区指标](#社区指标) · [社区策略](#社区策略)

### 均线指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/example-0.png" width="144" alt="均线交叉示例">](../../readme/indicator-images/catalog/example-0.png) | **均线交叉**<br>50 根 | 快线上穿慢线叫金叉，下穿叫死叉。 | [相关说明](https://www.tradingview.com/support/solutions/43000599879-ma-cross/) |
| [<img src="../../readme/indicator-images/catalog/sma.png" width="144" alt="SMA 简单均线示例">](../../readme/indicator-images/catalog/sma.png) | **SMA 简单均线**<br>20 根 | 看一段时间的平均价格，抹平短期起伏。 | [相关说明](https://www.tradingview.com/support/solutions/43000696841-simple-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/ema.png" width="144" alt="EMA 指数均线示例">](../../readme/indicator-images/catalog/ema.png) | **EMA 指数均线**<br>20 根 | 看近期趋势。越新的价格影响越大。 | [相关说明](https://www.tradingview.com/support/solutions/43000592270-exponential-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/wma.png" width="144" alt="WMA 加权均线示例">](../../readme/indicator-images/catalog/wma.png) | **WMA 加权均线**<br>20 根 | 看价格方向。越近的收盘价按顺序加重。 | [相关说明](https://www.tradingview.com/support/solutions/43000594680-weighted-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/hma.png" width="144" alt="HMA 赫尔均线示例">](../../readme/indicator-images/catalog/hma.png) | **HMA 赫尔均线**<br>23 根 | 看趋势拐点，线条平滑且转向较快。 | [相关说明](https://www.tradingview.com/support/solutions/43000589149-hull-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/vwma.png" width="144" alt="VWMA 成交量加权均线示例">](../../readme/indicator-images/catalog/vwma.png) | **VWMA 成交量加权均线**<br>20 根 · 需成交量 | 看放量时的价格。成交越多，权重越大。 | [相关说明](https://www.tradingview.com/support/solutions/43000592293-volume-weighted-moving-average-vwma/) |
| [<img src="../../readme/indicator-images/catalog/kama.png" width="144" alt="KAMA 考夫曼自适应均线示例">](../../readme/indicator-images/catalog/kama.png) | **KAMA 考夫曼自适应均线**<br>11 根 | 趋势明显时跟紧价格，震荡时放慢。 | [相关说明](https://www.tradingview.com/support/solutions/43000773012-kaufman-s-adaptive-moving-average-kama/) |
| [<img src="../../readme/indicator-images/catalog/alma.png" width="144" alt="ALMA 高斯加权均线示例">](../../readme/indicator-images/catalog/alma.png) | **ALMA 高斯加权均线**<br>20 根 | 平滑短期噪声，可调节最看重哪段价格。 | [相关说明](https://www.tradingview.com/support/solutions/43000594683-arnaud-legoux-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/dema.png" width="144" alt="DEMA 双重指数均线示例">](../../readme/indicator-images/catalog/dema.png) | **DEMA 双重指数均线**<br>39 根 | 减少均线滞后，更快看到价格转向。 | [相关说明](https://www.tradingview.com/support/solutions/43000589132-double-exponential-moving-average-ema/) |
| [<img src="../../readme/indicator-images/catalog/tema.png" width="144" alt="TEMA 三重指数均线示例">](../../readme/indicator-images/catalog/tema.png) | **TEMA 三重指数均线**<br>58 根 | 对转向反应更快，急涨急跌时可能过冲。 | [相关说明](https://www.tradingview.com/support/solutions/43000591346-triple-ema/) |
| [<img src="../../readme/indicator-images/catalog/bbi.png" width="144" alt="BBI 多空均线示例">](../../readme/indicator-images/catalog/bbi.png) | **BBI 多空均线**<br>24 根 | 合看四个周期的均价，判断价格在多空线哪一侧。 | — |
| [<img src="../../readme/indicator-images/catalog/twap.png" width="144" alt="TWAP 周期等时均价示例">](../../readme/indicator-images/catalog/twap.png) | **TWAP 周期等时均价**<br>1 根 | 每根 K 线权重相同。与 VWAP 比较可看放量发生在高位还是低位。 | [相关说明](https://www.tradingview.com/support/solutions/43000692939-time-weighted-average-price/) |
| [<img src="../../readme/indicator-images/catalog/lsma.png" width="144" alt="LSMA 最小二乘均线示例">](../../readme/indicator-images/catalog/lsma.png) | **LSMA 最小二乘均线**<br>20 根 | 每根取拟合直线的末端，可观察趋势转弯时的偏离。 | [相关说明](https://www.tradingview.com/support/solutions/43000599877-least-squares-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/smma.png" width="144" alt="SMMA 平滑均线示例">](../../readme/indicator-images/catalog/smma.png) | **SMMA 平滑均线**<br>20 根 | 比较 Wilder 平滑线与现价，观察较慢的趋势。 | [相关说明](https://www.tradingview.com/support/solutions/43000591343-smoothed-moving-average/) |
| [<img src="../../readme/indicator-images/catalog/ma-ribbon.png" width="144" alt="多周期均线带示例">](../../readme/indicator-images/catalog/ma-ribbon.png) | **多周期均线带**<br>60 根 | 看四条均线的排列，以及它们在收拢还是发散。 | [相关说明](https://www.tradingview.com/support/solutions/43000644913-moving-average-ribbon/) |

### 动量指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/example-1.png" width="144" alt="相对强弱 RSI示例">](../../readme/indicator-images/catalog/example-1.png) | **相对强弱 RSI**<br>15 根 | 看涨跌强弱。常用 70 和 30 观察超买和超卖。 | [相关说明](https://www.tradingview.com/support/solutions/43000502338-relative-strength-index-rsi/) |
| [<img src="../../readme/indicator-images/catalog/macd.png" width="144" alt="MACD 柱图示例">](../../readme/indicator-images/catalog/macd.png) | **MACD 柱图**<br>34 根 | 看动量变化。柱子缩短表示两线正在靠拢。 | [相关说明](https://www.tradingview.com/support/solutions/43000502344-moving-average-convergence-divergence-macd-indicator/) |
| [<img src="../../readme/indicator-images/catalog/kdj.png" width="144" alt="KDJ 随机指标示例">](../../readme/indicator-images/catalog/kdj.png) | **KDJ 随机指标**<br>9 根 | 看收盘在区间里的位置，J 线对变化最敏感。 | [相关说明](https://www.tradingview.com/support/solutions/43000502332-stochastic-stoch/) |
| [<img src="../../readme/indicator-images/catalog/stochastic.png" width="144" alt="Stoch 随机振荡器示例">](../../readme/indicator-images/catalog/stochastic.png) | **Stoch 随机振荡器**<br>16 根 | 看收盘靠近近期高点还是低点。 | [相关说明](https://www.tradingview.com/support/solutions/43000502332-stochastic-stoch/) |
| [<img src="../../readme/indicator-images/catalog/stoch-rsi.png" width="144" alt="Stoch RSI 随机强弱示例">](../../readme/indicator-images/catalog/stoch-rsi.png) | **Stoch RSI 随机强弱**<br>28 根 | 看 RSI 在自身近期范围内偏高还是偏低。 | [相关说明](https://www.tradingview.com/support/solutions/43000502333-stochastic-rsi-stoch-rsi/) |
| [<img src="../../readme/indicator-images/catalog/cci.png" width="144" alt="CCI 顺势指标示例">](../../readme/indicator-images/catalog/cci.png) | **CCI 顺势指标**<br>20 根 | 看价格偏离常态多远，正值表示高于均值。 | [相关说明](https://www.tradingview.com/support/solutions/43000502001-commodity-channel-index-cci/) |
| [<img src="../../readme/indicator-images/catalog/williams-r.png" width="144" alt="威廉指标 %R示例">](../../readme/indicator-images/catalog/williams-r.png) | **威廉指标 %R**<br>14 根 | 越接近 0，收盘越靠近区间高点。 | [相关说明](https://www.tradingview.com/support/solutions/43000501985-williams-r-r/) |
| [<img src="../../readme/indicator-images/catalog/roc.png" width="144" alt="ROC 变动率示例">](../../readme/indicator-images/catalog/roc.png) | **ROC 变动率**<br>13 根 | 看过去一段时间涨跌了百分之几。 | [相关说明](https://www.tradingview.com/support/solutions/43000502343-rate-of-change-roc/) |
| [<img src="../../readme/indicator-images/catalog/awesome.png" width="144" alt="AO 动量振荡器示例">](../../readme/indicator-images/catalog/awesome.png) | **AO 动量振荡器**<br>34 根 | 比较短期和长期的价格中点，正柱表示短期更高。 | [相关说明](https://www.tradingview.com/support/solutions/43000501826-awesome-oscillator-ao/) |
| [<img src="../../readme/indicator-images/catalog/cmo.png" width="144" alt="CMO 钱德动量示例">](../../readme/indicator-images/catalog/cmo.png) | **CMO 钱德动量**<br>15 根 | 看涨跌力度。数值为正时累计涨幅更大。 | [相关说明](https://www.tradingview.com/support/solutions/43000589109-chande-momentum-oscillator-cmo/) |
| [<img src="../../readme/indicator-images/catalog/ppo.png" width="144" alt="PPO 价格振荡器示例">](../../readme/indicator-images/catalog/ppo.png) | **PPO 价格振荡器**<br>26 根 | 看快慢均线相差百分之几，方便跨价格比较。 | [相关说明](https://www.tradingview.com/support/solutions/43000502346-percentage-price-oscillator-ppo/) |
| [<img src="../../readme/indicator-images/catalog/trix.png" width="144" alt="TRIX 三重指数变动率示例">](../../readme/indicator-images/catalog/trix.png) | **TRIX 三重指数变动率**<br>44 根 | 平滑短期起伏，过零时观察动量转向。 | [相关说明](https://www.tradingview.com/support/solutions/43000502331-trix/) |
| [<img src="../../readme/indicator-images/catalog/bop.png" width="144" alt="BOP 多空力度示例">](../../readme/indicator-images/catalog/bop.png) | **BOP 多空力度**<br>1 根 | 看一根内多空谁占优，正值表示收盘高于开盘。 | [相关说明](https://www.tradingview.com/support/solutions/43000589100-balance-of-power-bop/) |
| [<img src="../../readme/indicator-images/catalog/bias.png" width="144" alt="BIAS 乖离率示例">](../../readme/indicator-images/catalog/bias.png) | **BIAS 乖离率**<br>20 根 | 看价格离均线多远。+3% 表示高出均线 3%。 | — |
| [<img src="../../readme/indicator-images/catalog/mom.png" width="144" alt="MOM 价格动量示例">](../../readme/indicator-images/catalog/mom.png) | **MOM 价格动量**<br>11 根 | 看价格比 10 根前涨跌了多少，正数表示上涨。 | [相关说明](https://www.tradingview.com/support/solutions/43000589187-momentum/) |
| [<img src="../../readme/indicator-images/catalog/psy.png" width="144" alt="PSY 心理线示例">](../../readme/indicator-images/catalog/psy.png) | **PSY 心理线**<br>13 根 | 看近期有多少根收涨。超过 50% 表示上涨居多。 | — |
| [<img src="../../readme/indicator-images/catalog/bull-bear.png" width="144" alt="BBP 多空力量示例">](../../readme/indicator-images/catalog/bull-bear.png) | **BBP 多空力量**<br>13 根 | 正柱表示当根高低中点在指数均线上方。 | [相关说明](https://www.tradingview.com/support/solutions/43000717955-bull-bear-power/) |
| [<img src="../../readme/indicator-images/catalog/tsi.png" width="144" alt="TSI 真实强度指数示例">](../../readme/indicator-images/catalog/tsi.png) | **TSI 真实强度指数**<br>38 根 | 看平滑后的净涨跌占总波动的比例，正值偏强。 | [相关说明](https://www.tradingview.com/support/solutions/43000592290-true-strength-index/) |
| [<img src="../../readme/indicator-images/catalog/smi.png" width="144" alt="SMI 随机动量指数示例">](../../readme/indicator-images/catalog/smi.png) | **SMI 随机动量指数**<br>14 根 | 数值越高，平滑后的收盘位置越靠近区间上沿。 | [相关说明](https://www.tradingview.com/support/solutions/43000707882-stochastic-momentum-index-smi/) |
| [<img src="../../readme/indicator-images/catalog/ultimate.png" width="144" alt="UO 终极振荡器示例">](../../readme/indicator-images/catalog/ultimate.png) | **UO 终极振荡器**<br>29 根 | 合看三个窗口内的收盘位置，短期权重最高。 | [相关说明](https://www.tradingview.com/support/solutions/43000502328-ultimate-oscillator-uo/) |
| [<img src="../../readme/indicator-images/catalog/fisher.png" width="144" alt="费舍尔变换示例">](../../readme/indicator-images/catalog/fisher.png) | **费舍尔变换**<br>9 根 | 放大靠近区间两端的变化，与前一根比较方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000589141-fisher-transform/) |
| [<img src="../../readme/indicator-images/catalog/kst.png" width="144" alt="KST 多周期动量示例">](../../readme/indicator-images/catalog/kst.png) | **KST 多周期动量**<br>45 根 | 看四段涨跌幅合成的动量有没有越过信号线。 | [相关说明](https://www.tradingview.com/support/solutions/43000502329-know-sure-thing-kst/) |
| [<img src="../../readme/indicator-images/catalog/rsi-divergence.png" width="144" alt="RSI 确认背离示例">](../../readme/indicator-images/catalog/rsi-divergence.png) | **RSI 确认背离**<br>25 根 | 三角标在确认根。价格更低而 RSI 低点抬高时标向上。 | [相关说明](https://www.tradingview.com/support/solutions/43000589127-rsi-divergence-indicator/) |
| [<img src="../../readme/indicator-images/catalog/wavetrend.png" width="144" alt="WaveTrend 波浪趋势（独立版）示例">](../../readme/indicator-images/catalog/wavetrend.png) | **WaveTrend 波浪趋势（独立版）**<br>39 根 | 在 ±60 附近观察两线交叉，柱体表示两线之差。 | — |

### 波动指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/bollinger.png" width="144" alt="布林带示例">](../../readme/indicator-images/catalog/bollinger.png) | **布林带**<br>20 根 | 看波动大小。带越宽，价格越分散。 | [相关说明](https://www.tradingview.com/support/solutions/43000501840-bollinger-bands-bb/) |
| [<img src="../../readme/indicator-images/catalog/atr.png" width="144" alt="ATR 平均真实波幅示例">](../../readme/indicator-images/catalog/atr.png) | **ATR 平均真实波幅**<br>14 根 | 看每根价格通常波动多少，包含跳空。 | [相关说明](https://www.tradingview.com/support/solutions/43000501823-average-true-range-atr/) |
| [<img src="../../readme/indicator-images/catalog/keltner.png" width="144" alt="KC 肯特纳通道示例">](../../readme/indicator-images/catalog/keltner.png) | **KC 肯特纳通道**<br>20 根 | 看价格是否超出近期常见的波动范围。 | [相关说明](https://www.tradingview.com/support/solutions/43000502266-keltner-channels-kc/) |
| [<img src="../../readme/indicator-images/catalog/bb-width.png" width="144" alt="BBW 布林带宽度示例">](../../readme/indicator-images/catalog/bb-width.png) | **BBW 布林带宽度**<br>20 根 | 看波动是否收缩，数值越小布林带越窄。 | [相关说明](https://www.tradingview.com/support/solutions/43000501972-bollinger-bandwidth-bbw/) |
| [<img src="../../readme/indicator-images/catalog/bb-percent.png" width="144" alt="布林带 %B示例">](../../readme/indicator-images/catalog/bb-percent.png) | **布林带 %B**<br>20 根 | 看价格在布林带中的位置。0 是下轨，1 是上轨。 | [相关说明](https://www.tradingview.com/support/solutions/43000501971-bollinger-bands-b-b/) |
| [<img src="../../readme/indicator-images/catalog/hv.png" width="144" alt="HV 历史波动率示例">](../../readme/indicator-images/catalog/hv.png) | **HV 历史波动率**<br>21 根 | 看过去收益的起伏，数值越大波动越强。 | [相关说明](https://www.tradingview.com/support/solutions/43000589145-historical-volatility/) |
| [<img src="../../readme/indicator-images/catalog/hv-rank.png" width="144" alt="历史波动率分位示例">](../../readme/indicator-images/catalog/hv-rank.png) | **历史波动率分位**<br>140 根 | 看现在的波动相对过去偏高还是偏低。 | [相关说明](https://www.tradingview.com/support/solutions/43000589145-historical-volatility/) |
| [<img src="../../readme/indicator-images/catalog/z-score.png" width="144" alt="Z-Score 价格偏离示例">](../../readme/indicator-images/catalog/z-score.png) | **Z-Score 价格偏离**<br>20 根 | 看价格偏离均值几个标准差，负值在均值下方。 | — |
| [<img src="../../readme/indicator-images/catalog/drawdown.png" width="144" alt="滚动回撤示例">](../../readme/indicator-images/catalog/drawdown.png) | **滚动回撤**<br>60 根 | 看离近期高点跌了多少。回到高点时为 0。 | — |
| [<img src="../../readme/indicator-images/catalog/envelope.png" width="144" alt="ENV 均线包络线示例">](../../readme/indicator-images/catalog/envelope.png) | **ENV 均线包络线**<br>20 根 | 上下轨与均线相差固定百分比，观察价格偏离幅度。 | [相关说明](https://www.tradingview.com/support/solutions/43000502260-envelope-env/) |
| [<img src="../../readme/indicator-images/catalog/ulcer.png" width="144" alt="UI 溃疡指数示例">](../../readme/indicator-images/catalog/ulcer.png) | **UI 溃疡指数**<br>27 根 | 连续或深度回撤会抬高数值，单位是百分比。 | [相关说明](https://www.tradingview.com/support/solutions/43000773115-ulcer-index/) |
| [<img src="../../readme/indicator-images/catalog/vix-fix.png" width="144" alt="Williams Vix Fix 恐慌指标示例">](../../readme/indicator-images/catalog/vix-fix.png) | **Williams Vix Fix 恐慌指标**<br>22 根 | 高柱表示低点远离近期高收盘价。仅用价格，未读取期权 VIX。 | — |

### 趋势指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/supertrend.png" width="144" alt="Supertrend示例">](../../readme/indicator-images/catalog/supertrend.png) | **Supertrend**<br>11 根 | 跟踪趋势。线从价格上方翻到下方表示转强。 | [相关说明](https://www.tradingview.com/support/solutions/43000634738-supertrend/) |
| [<img src="../../readme/indicator-images/catalog/dmi-adx.png" width="144" alt="DMI 趋向与 ADX 强度示例">](../../readme/indicator-images/catalog/dmi-adx.png) | **DMI 趋向与 ADX 强度**<br>28 根 | 看趋势强弱。两条 DI 看方向，ADX 看力度。 | [相关说明](https://www.tradingview.com/support/solutions/43000502250-directional-movement-dmi/) |
| [<img src="../../readme/indicator-images/catalog/aroon.png" width="144" alt="Aroon 阿隆指标示例">](../../readme/indicator-images/catalog/aroon.png) | **Aroon 阿隆指标**<br>15 根 | 看新高和新低哪个更近，判断趋势方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000501801-aroon-indicator/) |
| [<img src="../../readme/indicator-images/catalog/donchian.png" width="144" alt="唐奇安通道示例">](../../readme/indicator-images/catalog/donchian.png) | **唐奇安通道**<br>20 根 | 看近期价格区间，两条边线标出最高和最低价。 | [相关说明](https://www.tradingview.com/support/solutions/43000502253-donchian-channels-dc/) |
| [<img src="../../readme/indicator-images/catalog/ichimoku.png" width="144" alt="一目均衡表示例">](../../readme/indicator-images/catalog/ichimoku.png) | **一目均衡表**<br>78 根 | 看价格在云上、云中还是云下，区分趋势和盘整。 | [相关说明](https://www.tradingview.com/support/solutions/43000589152-ichimoku-cloud/) |
| [<img src="../../readme/indicator-images/catalog/vortex.png" width="144" alt="VI 旋涡指标示例">](../../readme/indicator-images/catalog/vortex.png) | **VI 旋涡指标**<br>15 根 | 看多空方向。VI+ 高于 VI− 表示上行更强。 | [相关说明](https://www.tradingview.com/support/solutions/43000591352-vortex-indicator/) |
| [<img src="../../readme/indicator-images/catalog/chop.png" width="144" alt="CHOP 震荡指数示例">](../../readme/indicator-images/catalog/chop.png) | **CHOP 震荡指数**<br>14 根 | 看走势是否曲折。数值高时更偏震荡。 | [相关说明](https://www.tradingview.com/support/solutions/43000501980-choppiness-index-chop/) |
| [<img src="../../readme/indicator-images/catalog/pivot-standard.png" width="144" alt="传统枢轴点示例">](../../readme/indicator-images/catalog/pivot-standard.png) | **传统枢轴点**<br>2 根 | 上期高低收确定本期中枢及两档支撑阻力，跨期才更新。 | [相关说明](https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/) |
| [<img src="../../readme/indicator-images/catalog/psar.png" width="144" alt="抛物线转向 SAR示例">](../../readme/indicator-images/catalog/psar.png) | **抛物线转向 SAR**<br>2 根 | 圆点从价格下方翻到上方时，观察上升趋势是否结束。 | [相关说明](https://www.tradingview.com/support/solutions/43000502597-parabolic-sar-sar/) |
| [<img src="../../readme/indicator-images/catalog/alligator.png" width="144" alt="威廉鳄鱼线示例">](../../readme/indicator-images/catalog/alligator.png) | **威廉鳄鱼线**<br>21 根 | 三线纠缠常见于盘整，张开时观察方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000592305-williams-alligator/) |
| [<img src="../../readme/indicator-images/catalog/aroon-osc.png" width="144" alt="阿隆振荡器示例">](../../readme/indicator-images/catalog/aroon-osc.png) | **阿隆振荡器**<br>15 根 | 正值说明窗口内的最高价出现得更近。 | [相关说明](https://www.tradingview.com/support/solutions/43000773004-aroon-oscillator/) |
| [<img src="../../readme/indicator-images/catalog/ut-trail.png" width="144" alt="UT Bot 收盘跟踪线（独立版）示例">](../../readme/indicator-images/catalog/ut-trail.png) | **UT Bot 收盘跟踪线（独立版）**<br>10 根 | 普通收盘价穿越 ATR 跟踪线时标箭头，盘整时可能频繁切换。 | — |

### 量价指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/obv.png" width="144" alt="OBV 能量潮示例">](../../readme/indicator-images/catalog/obv.png) | **OBV 能量潮**<br>2 根 · 需成交量 | 收涨时加量、收跌时减量，看量价是否同步。 | [相关说明](https://www.tradingview.com/support/solutions/43000502593-on-balance-volume-obv/) |
| [<img src="../../readme/indicator-images/catalog/cmf.png" width="144" alt="CMF 蔡金资金流量示例">](../../readme/indicator-images/catalog/cmf.png) | **CMF 蔡金资金流量**<br>20 根 · 需成交量 | 看放量时收盘偏高还是偏低，正值偏向高位。 | [相关说明](https://www.tradingview.com/support/solutions/43000501974-chaikin-money-flow-cmf/) |
| [<img src="../../readme/indicator-images/catalog/mfi.png" width="144" alt="MFI 资金流量指数示例">](../../readme/indicator-images/catalog/mfi.png) | **MFI 资金流量指数**<br>15 根 · 需成交量 | 结合价格和成交量，看上涨或下跌哪方占优。 | [相关说明](https://www.tradingview.com/support/solutions/43000502348-money-flow-mfi/) |
| [<img src="../../readme/indicator-images/catalog/volume-ratio.png" width="144" alt="相对成交量 RVOL示例">](../../readme/indicator-images/catalog/volume-ratio.png) | **相对成交量 RVOL**<br>21 根 · 需成交量 | 看是否放量。量比为 2 表示成交量是前 20 根均量的两倍。 | [相关说明](https://www.tradingview.com/support/solutions/43000635874-how-do-we-calculate-relative-volume-and-relative-volume-at-time/) |
| [<img src="../../readme/indicator-images/catalog/ad-line.png" width="144" alt="A/D 累积派发线示例">](../../readme/indicator-images/catalog/ad-line.png) | **A/D 累积派发线**<br>1 根 · 需成交量 | 看成交量更多集中在收盘偏高还是偏低的时段。 | [相关说明](https://www.tradingview.com/support/solutions/43000501770-accumulation-distribution-adl/) |
| [<img src="../../readme/indicator-images/catalog/chaikin.png" width="144" alt="蔡金振荡器示例">](../../readme/indicator-images/catalog/chaikin.png) | **蔡金振荡器**<br>10 根 · 需成交量 | 看累积派发线的动量，过零表示快慢线交叉。 | [相关说明](https://www.tradingview.com/support/solutions/43000501979-chaikin-oscillator/) |
| [<img src="../../readme/indicator-images/catalog/pvt.png" width="144" alt="PVT 价量趋势示例">](../../readme/indicator-images/catalog/pvt.png) | **PVT 价量趋势**<br>2 根 · 需成交量 | 看量价是否同步，涨跌幅越大计入的量越多。 | [相关说明](https://www.tradingview.com/support/solutions/43000502345-price-volume-trend-pvt/) |
| [<img src="../../readme/indicator-images/catalog/efi.png" width="144" alt="EFI 艾尔德强力指数示例">](../../readme/indicator-images/catalog/efi.png) | **EFI 艾尔德强力指数**<br>14 根 · 需成交量 | 看涨跌的力度。量大又涨得多时正值更高。 | [相关说明](https://www.tradingview.com/support/solutions/43000502259-elder-s-force-index-efi/) |
| [<img src="../../readme/indicator-images/catalog/vol.png" width="144" alt="VOL 成交量与均量示例">](../../readme/indicator-images/catalog/vol.png) | **VOL 成交量与均量**<br>20 根 · 需成交量 | 看成交是否活跃，量柱超过黄线表示高于均量。 | [相关说明](https://www.tradingview.com/support/solutions/43000591617-volume/) |
| [<img src="../../readme/indicator-images/catalog/vwap.png" width="144" alt="VWAP 周期成交均价示例">](../../readme/indicator-images/catalog/vwap.png) | **VWAP 周期成交均价**<br>1 根 · 需成交量 | 放量的 K 线对当期均价影响更大，累计量为零时留空。 | [相关说明](https://www.tradingview.com/support/solutions/43000502018-volume-weighted-average-price-vwap/) |
| [<img src="../../readme/indicator-images/catalog/pvo.png" width="144" alt="PVO 成交量振荡器示例">](../../readme/indicator-images/catalog/pvo.png) | **PVO 成交量振荡器**<br>26 根 · 需成交量 | 正值表示近期均量高于长期均量。信号线还需 8 根。 | [相关说明](https://www.tradingview.com/support/solutions/43000591350-percentage-volume-oscillator-pvo/) |
| [<img src="../../readme/indicator-images/catalog/volume-index.png" width="144" alt="正负量指数示例">](../../readme/indicator-images/catalog/volume-index.png) | **正负量指数**<br>1 根 · 需成交量 | 对比放量和缩量时各自积累的涨跌，平量时两条线不变。 | [相关说明](https://www.tradingview.com/support/solutions/43000773006-positive-volume-index-pvi/) |
| [<img src="../../readme/indicator-images/catalog/net-volume.png" width="144" alt="净成交量示例">](../../readme/indicator-images/catalog/net-volume.png) | **净成交量**<br>1 根 · 需成交量 | 按相邻收盘涨跌给量柱加正负号，未使用逐笔方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000589192-net-volume/) |

### 形态指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/fractals.png" width="144" alt="威廉分形示例">](../../readme/indicator-images/catalog/fractals.png) | **威廉分形**<br>5 根 | 标出已确认的局部高低点，观察支撑和阻力。 | [相关说明](https://www.tradingview.com/support/solutions/43000591663-williams-fractal-indicator/) |
| [<img src="../../readme/indicator-images/catalog/engulfing.png" width="144" alt="吞没与孕线示例">](../../readme/indicator-images/catalog/engulfing.png) | **吞没与孕线**<br>2 根 | 看相邻两根实体谁包住谁，辨认吞没和孕线。 | [相关说明](https://www.tradingview.com/support/solutions/43000583771-bullish-engulfing-recognizing-buyers-taking-over-at-a-downtrend-s-base/) |
| [<img src="../../readme/indicator-images/catalog/hammer-star.png" width="144" alt="锤子线与射击之星示例">](../../readme/indicator-images/catalog/hammer-star.png) | **锤子线与射击之星**<br>3 根 | 看价格冲高回落或探底回升留下的长影线。 | [相关说明](https://www.tradingview.com/support/solutions/43000583775-bullish-hammer-detecting-a-possible-bottom-in-a-downtrend/) |
| [<img src="../../readme/indicator-images/catalog/structure.png" width="144" alt="结构突破与流动性扫单示例">](../../readme/indicator-images/catalog/structure.png) | **结构突破与流动性扫单**<br>11 根 | BOS 为首次或同向突破，CH 为反向突破，叉号表示越界后收回。 | [相关说明](https://www.tradingview.com/support/solutions/43000589195-pivot-points-high-low/) |
| [<img src="../../readme/indicator-images/catalog/fvg.png" width="144" alt="FVG 公允价值缺口示例">](../../readme/indicator-images/catalog/fvg.png) | **FVG 公允价值缺口**<br>3 根 | 只跟踪最近一个三根 K 线缺口。新缺口替换旧缺口。 | — |

### 趋势策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/ema-strategy.png" width="144" alt="均线交叉回测示例">](../../readme/indicator-images/catalog/ema-strategy.png) | **均线交叉回测**<br>51 根 | 快均线上穿慢均线时进场，下穿时离场。 | [相关说明](https://www.tradingview.com/support/solutions/43000599879-ma-cross/) |
| [<img src="../../readme/indicator-images/catalog/supertrend-strategy.png" width="144" alt="Supertrend 回测示例">](../../readme/indicator-images/catalog/supertrend-strategy.png) | **Supertrend 回测**<br>11 根 | 跟随趋势线换边，测试一段趋势能持续多久。 | [相关说明](https://www.tradingview.com/support/solutions/43000634738-supertrend/) |
| [<img src="../../readme/indicator-images/catalog/sma-validation.png" width="144" alt="SMA 交叉复验示例">](../../readme/indicator-images/catalog/sma-validation.png) | **SMA 交叉复验**<br>27 根 | 看两条简单均线交叉时，固定一股如何进出。 | [相关说明](https://www.tradingview.com/support/solutions/43000599879-ma-cross/) |
| [<img src="../../readme/indicator-images/catalog/macd-cross.png" width="144" alt="MACD 信号线交叉示例">](../../readme/indicator-images/catalog/macd-cross.png) | **MACD 信号线交叉**<br>35 根 | 看 MACD 穿过信号线后，动量能否延续。 | [相关说明](https://www.tradingview.com/support/solutions/43000502344-moving-average-convergence-divergence-macd-indicator/) |
| [<img src="../../readme/indicator-images/catalog/adx-trend.png" width="144" alt="ADX 趋势过滤示例">](../../readme/indicator-images/catalog/adx-trend.png) | **ADX 趋势过滤**<br>28 根 | 先看趋势够不够强，再按两条方向线判断方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000502250-directional-movement-dmi/) |
| [<img src="../../readme/indicator-images/catalog/kama-cross.png" width="144" alt="KAMA 自适应均线交叉示例">](../../readme/indicator-images/catalog/kama-cross.png) | **KAMA 自适应均线交叉**<br>12 根 | 测试价格穿过自适应均线后能走多远。 | [相关说明](https://www.tradingview.com/support/solutions/43000773012-kaufman-s-adaptive-moving-average-kama/) |
| [<img src="../../readme/indicator-images/catalog/ichimoku-trend.png" width="144" alt="一目云趋势确认示例">](../../readme/indicator-images/catalog/ichimoku-trend.png) | **一目云趋势确认**<br>78 根 | 看价格离开云带后，快慢线是否支持同一方向。 | [相关说明](https://www.tradingview.com/support/solutions/43000589152-ichimoku-cloud/) |
| [<img src="../../readme/indicator-images/catalog/vortex-cross.png" width="144" alt="VI 旋涡交叉示例">](../../readme/indicator-images/catalog/vortex-cross.png) | **VI 旋涡交叉**<br>16 根 | 跟踪正负两条旋涡线交叉后的方向变化。 | [相关说明](https://www.tradingview.com/support/solutions/43000591352-vortex-indicator/) |
| [<img src="../../readme/indicator-images/catalog/bbi-cross.png" width="144" alt="BBI 多空线交叉示例">](../../readme/indicator-images/catalog/bbi-cross.png) | **BBI 多空线交叉**<br>25 根 | 看价格穿过四个周期的综合均线后能否延续。 | — |
| [<img src="../../readme/indicator-images/catalog/mom-cross.png" width="144" alt="MOM 动量过零示例">](../../readme/indicator-images/catalog/mom-cross.png) | **MOM 动量过零**<br>12 根 | 看价格超过 10 根前的收盘价后，涨势能否延续。 | [相关说明](https://www.tradingview.com/support/solutions/43000589187-momentum/) |

### 均值回归策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/bollinger-reversion.png" width="144" alt="布林带均值回归示例">](../../readme/indicator-images/catalog/bollinger-reversion.png) | **布林带均值回归**<br>21 根 | 价格从带外回到带内后，测试能否回到中轨。 | [相关说明](https://www.tradingview.com/support/solutions/43000501840-bollinger-bands-bb/) |
| [<img src="../../readme/indicator-images/catalog/kdj-turn.png" width="144" alt="KDJ 超买超卖交叉示例">](../../readme/indicator-images/catalog/kdj-turn.png) | **KDJ 超买超卖交叉**<br>10 根 | 看超买超卖区的 K、D 交叉能否捕捉反转。 | [相关说明](https://www.tradingview.com/support/solutions/43000502332-stochastic-stoch/) |
| [<img src="../../readme/indicator-images/catalog/cci-recovery.png" width="144" alt="CCI 极值回归示例">](../../readme/indicator-images/catalog/cci-recovery.png) | **CCI 极值回归**<br>21 根 | 等 CCI 离开极端区域，再观察能否回到零轴。 | [相关说明](https://www.tradingview.com/support/solutions/43000502001-commodity-channel-index-cci/) |
| [<img src="../../readme/indicator-images/catalog/z-reversion.png" width="144" alt="Z-Score 均值回归示例">](../../readme/indicator-images/catalog/z-reversion.png) | **Z-Score 均值回归**<br>20 根 | 价格偏离均值较远时，测试能否回到均值。 | — |
| [<img src="../../readme/indicator-images/catalog/bias-reversion.png" width="144" alt="BIAS 乖离回归示例">](../../readme/indicator-images/catalog/bias-reversion.png) | **BIAS 乖离回归**<br>20 根 | 价格偏离均线超过 3% 后，测试能否回归。 | — |
| [<img src="../../readme/indicator-images/catalog/psy-reversal.png" width="144" alt="PSY 心理线反转示例">](../../readme/indicator-images/catalog/psy-reversal.png) | **PSY 心理线反转**<br>14 根 | 上涨占比离开极端区后，观察能否回到一半。 | — |

### 突破策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/keltner-breakout.png" width="144" alt="肯特纳通道突破示例">](../../readme/indicator-images/catalog/keltner-breakout.png) | **肯特纳通道突破**<br>21 根 | 跟随价格突破通道，回到中线时退出。 | [相关说明](https://www.tradingview.com/support/solutions/43000502266-keltner-channels-kc/) |
| [<img src="../../readme/indicator-images/catalog/volume-breakout.png" width="144" alt="放量区间突破示例">](../../readme/indicator-images/catalog/volume-breakout.png) | **放量区间突破**<br>21 根 · 需成交量 | 只测试成交量放大时的区间突破。 | [相关说明](https://www.tradingview.com/support/solutions/43000502253-donchian-channels-dc/) |
| [<img src="../../readme/indicator-images/catalog/fractal-breakout.png" width="144" alt="分形突破示例">](../../readme/indicator-images/catalog/fractal-breakout.png) | **分形突破**<br>6 根 | 等局部高低点确认后，再测试突破。 | [相关说明](https://www.tradingview.com/support/solutions/43000591663-williams-fractal-indicator/) |

### 量价策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/volume-confirmation.png" width="144" alt="趋势与回归量价确认示例">](../../readme/indicator-images/catalog/volume-confirmation.png) | **趋势与回归量价确认**<br>28 根 · 需成交量 | 先找趋势或反转信号，再看成交量是否支持。 | [相关说明](https://www.tradingview.com/support/solutions/43000502593-on-balance-volume-obv/) |
| [<img src="../../readme/indicator-images/catalog/chaikin-cross.png" width="144" alt="蔡金零轴交叉示例">](../../readme/indicator-images/catalog/chaikin-cross.png) | **蔡金零轴交叉**<br>11 根 · 需成交量 | 用蔡金振荡器过零，跟踪量价动量转向。 | [相关说明](https://www.tradingview.com/support/solutions/43000501979-chaikin-oscillator/) |

### 波动策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/hv-regime.png" width="144" alt="波动率分位回归示例">](../../readme/indicator-images/catalog/hv-regime.png) | **波动率分位回归**<br>140 根 | 看波动率处在历史极端时，回到中位要多久。 | [相关说明](https://www.tradingview.com/support/solutions/43000589145-historical-volatility/) |

### 形态策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/engulfing-reversal.png" width="144" alt="吞没反转示例">](../../readme/indicator-images/catalog/engulfing-reversal.png) | **吞没反转**<br>2 根 | 看一根反向大实体吞没前一根后，走势是否反转。 | [相关说明](https://www.tradingview.com/support/solutions/43000583771-bullish-engulfing-recognizing-buyers-taking-over-at-a-downtrend-s-base/) |

### 社区指标

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/interactive-atr.png" width="144" alt="交互式 ATR 止损示例">](../../readme/indicator-images/catalog/interactive-atr.png) | **交互式 ATR 止损**<br>15 根 | 选定起点后，看止损线怎样随波动移动。 | [原发布页](https://www.tradingview.com/script/gUXnDioT-Interactive-ATR-Stop-Loss-TANHEF/) · TanHef |
| [<img src="../../readme/indicator-images/catalog/gaussian-trend.png" width="144" alt="平滑高斯趋势滤波示例">](../../readme/indicator-images/catalog/gaussian-trend.png) | **平滑高斯趋势滤波** | 看平滑线的方向，对比多个周期的趋势是否一致。 | [原发布页](https://www.tradingview.com/script/mCGycOyz-Smoothed-Gaussian-Trend-Filter-AlgoAlpha/) · AlgoAlpha |
| [<img src="../../readme/indicator-images/catalog/volume-variation.png" width="144" alt="成交量变化指数示例">](../../readme/indicator-images/catalog/volume-variation.png) | **成交量变化指数**<br>需成交量 | 上根量减当根量。正柱表示缩量，负柱表示放量。 | [原发布页](https://www.tradingview.com/script/ZfAEZqOJ-Volume-Variation-Index-Indicator/) · The Quant Science |
| [<img src="../../readme/indicator-images/catalog/dsl-oscillator.png" width="144" alt="DSL 振荡器示例">](../../readme/indicator-images/catalog/dsl-oscillator.png) | **DSL 振荡器** | 看平滑后的强弱线何时穿过动态上下界。 | [原发布页](https://www.tradingview.com/script/bVMgRGq8-DSL-Oscillator-BigBeluga/) · BigBeluga |
| [<img src="../../readme/indicator-images/catalog/volume-profile.png" width="144" alt="固定区间成交量分布示例">](../../readme/indicator-images/catalog/volume-profile.png) | **固定区间成交量分布**<br>150 根 · 需成交量 | 按价位汇总一段时间的成交量，找最活跃的区域。 | [原发布页](https://www.tradingview.com/script/kIY0znXs-Volume-Profile-Fixed-Range/) · LonesomeTheBlue |
| [<img src="../../readme/indicator-images/catalog/support-resistance-mtf.png" width="144" alt="多周期支撑阻力示例">](../../readme/indicator-images/catalog/support-resistance-mtf.png) | **多周期支撑阻力** | 看价格在哪些区域多次遇阻、反弹或回踩。 | [原发布页](https://www.tradingview.com/script/3WgfGErN-Support-and-Resistance-MTF-Flux-Charts/) · Flux Charts |
| [<img src="../../readme/indicator-images/catalog/high-volume-boxes.png" width="144" alt="高成交量支撑阻力区示例">](../../readme/indicator-images/catalog/high-volume-boxes.png) | **高成交量支撑阻力区**<br>需成交量 | 用方框标出成交活跃的转折区，观察再次触及的反应。 | [原发布页](https://www.tradingview.com/script/Uz2AJ0i4-Support-and-Resistance-High-Volume-Boxes-ChartPrime/) · ChartPrime |
| [<img src="../../readme/indicator-images/catalog/chandelier-exit-everget.png" width="144" alt="Chandelier Exit 吊灯止损示例">](../../readme/indicator-images/catalog/chandelier-exit-everget.png) | **Chandelier Exit 吊灯止损**<br>22 根 | 看追踪止损线如何随近期高低点和波动移动。 | [原发布页](https://www.tradingview.com/script/AqXxNS7j-Chandelier-Exit-everget/) · everget |
| [<img src="../../readme/indicator-images/catalog/squeeze-momentum-lazybear.png" width="144" alt="Squeeze Momentum 波动挤压示例">](../../readme/indicator-images/catalog/squeeze-momentum-lazybear.png) | **Squeeze Momentum 波动挤压**<br>39 根 | 看波动是否挤压，再看柱子朝哪边放大。 | [原发布页](https://www.tradingview.com/script/nqQ1DT5a-Squeeze-Momentum-Indicator-LazyBear/) · LazyBear |
| [<img src="../../readme/indicator-images/catalog/halftrend.png" width="144" alt="HalfTrend 半趋势示例">](../../readme/indicator-images/catalog/halftrend.png) | **HalfTrend 半趋势**<br>100 根 | 看高低点跟踪线何时换色。ATR 通道和箭头从第 100 根起可用。 | [原发布页](https://www.tradingview.com/script/U1SJ8ubc-HalfTrend-everget/) · everget |

### 社区策略

| 模拟图 | 名称 | 怎么读 | TradingView |
| --- | --- | --- | --- |
| [<img src="../../readme/indicator-images/catalog/supertrend-kivanc.png" width="144" alt="SuperTrend STRATEGY示例">](../../readme/indicator-images/catalog/supertrend-kivanc.png) | **SuperTrend STRATEGY** | 看趋势线何时翻到价格另一侧，对照进出场标记。 | [原发布页](https://www.tradingview.com/script/P5Gu6F8k/) · KivancOzbilgic |
| [<img src="../../readme/indicator-images/catalog/powertrend.png" width="144" alt="Powertrend 量能区间策略示例">](../../readme/indicator-images/catalog/powertrend.png) | **Powertrend 量能区间策略**<br>599 根 · 需成交量 | 结合成交量和价格区间，过滤小幅来回波动。 | [原发布页](https://www.tradingview.com/script/45FlB2qH-Powertrend-Volume-Range-Filter-Strategy-wbburgin/) · wbburgin |
| [<img src="../../readme/indicator-images/catalog/donchian-channel-rafaelpiccolo.png" width="144" alt="Donchian Channel 通道突破示例">](../../readme/indicator-images/catalog/donchian-channel-rafaelpiccolo.png) | **Donchian Channel 通道突破**<br>21 根 | 在近期高低点放置触发单，测试通道突破。 | [原发布页](https://www.tradingview.com/script/ZZ0T9Wc7-Donchian-Channel-Strategy/) · RafaelPiccolo |
| [<img src="../../readme/indicator-images/catalog/rsi-2-tomazetti.png" width="144" alt="RSI-2 均值回归示例">](../../readme/indicator-images/catalog/rsi-2-tomazetti.png) | **RSI-2 均值回归**<br>200 根 | 在长期均线上方，测试短期超卖后的反弹。 | [原发布页](https://www.tradingview.com/script/iHSFQFog/) · Tomazetti |

<!-- preset-catalog:end -->
