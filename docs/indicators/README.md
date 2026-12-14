# Built-in indicators and example strategies

[Documentation](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [日本語](README.ja.md)

In **Indicators and strategies**, open **Built-in indicators** to add an indicator or **Built-in strategies** to run a backtest. Periods count bars at the chart or backtest interval. The indicator list and the strategy editor show the Pine v6 scripts used by the workbench.

[EMA crossovers](#ema-crossovers) · [RSI](#rsi) · [MACD](#macd) · [Bollinger Bands](#bollinger-bands) · [Supertrend](#supertrend) · [Example strategies](#example-strategies)

Use the indicators to locate signals, then check simulated fills in a strategy report. The [agent tutorial](../agent.md#固定策略和样本) uses a separate EMA script with different periods and order sizing.

## Patterns and trend signals

Search by name or use, such as **drawdown** or **volume**. Select the thumbnail or reading tip to see a larger sample chart and available TradingView references. Esc returns to the same search. Check the name in the sidebar to add it. In Quick search, choose **Preview** to read first. Clicking the add command or pressing Enter in the search field adds the selected script immediately. See the [illustrated catalog in Chinese](README.zh-CN.md#图文速查表).

Search for **Engulfing** to compare the two candle patterns with the reversal strategy. Only engulfing drives orders. A bullish pattern reads 1 at the close and the earliest default fill is the next open. Williams fractals wait for two closed bars on the right. The full Ichimoku cloud needs 78 bars and the historical volatility percentile needs 140.

## EMA crossovers

The indicator computes a 20-bar EMA and a 50-bar EMA of closing prices. An EMA updates as `EMA = α × close + (1 − α) × previous EMA`, where `α = 2 / (length + 1)`. The price chart marks when the fast EMA crosses above or below the slow EMA. Both lengths can be edited. A crossover can arrive after a price reversal, and short ranges can produce repeated signals.

## RSI

The Relative Strength Index uses 14 bars by default. It applies Wilder’s moving average to positive and negative close-to-close changes separately, then computes `100 − 100 / (1 + average gain / average loss)`. The oscillator runs from 0 to 100 in a separate pane with fixed guides at 30 and 70. A reading can stay beyond either guide for several bars in a persistent trend. The lookback length can be edited.

## MACD

This example uses fixed periods of 12, 26, and 9 bars. MACD is the 12-bar EMA of closing prices minus the 26-bar EMA. The signal line is the 9-bar EMA of MACD. The histogram shows MACD minus the signal line, so crossing zero corresponds to the two lines crossing. Above or below zero describes the gap between those lines. Inspect the MACD line itself to compare the fast and slow price EMAs.

## Bollinger Bands

The center line is the 20-bar SMA of closing prices. The upper and lower bands are two standard deviations of those prices above and below the center. Both settings are fixed in this example. The shaded channel widens as the dispersion of the closes increases. A band touch shows where the close sits relative to the recent range of prices and can occur repeatedly in a trend.

## Supertrend

The defaults are a 10-bar ATR and a multiplier of 3. The calculation starts with `(high + low) / 2 ± 3 × ATR` and adjusts the bands as the trend progresses. Pine’s `ta.supertrend` returns the trailing line and a direction value. Negative indicates an uptrend, and positive indicates a downtrend. On the chart, green and red segments show direction. Triangles mark flips. Both parameters are editable. A direction flip is a chart signal.

## Example strategies

Run a backtest from **Chart strategies** to see which signals filled, their costs, and their effect on equity.

| Strategy | Simulated entry and exit | Defaults in the script |
| --- | --- | --- |
| EMA crossover backtest | Open long on an upward EMA cross. Close on a downward cross. | 20/50-bar EMA, USD 10,000 initial equity, 20% of equity per order, 0.1% commission per fill. |
| Supertrend backtest | Open long when direction turns up. Close when it turns down. | ATR 10, multiplier 3, USD 10,000 initial equity, 20% of equity per order, 0.1% commission per fill. |
| SMA crossover verification | Open one unit if flat and the fast SMA crosses up. Close the position on a downward cross. The `Decision` plot is 1 on an entry signal, −1 on an exit signal, and 0 otherwise. | 12/26-bar SMA of closing prices, 10,000 initial equity, one unit per entry, 0.1% commission per fill. |

These examples generate long entries and exits. With the default next-bar fill mode, an order signal on the last bar may have no fill in the sample. Check the run report for the effective inputs and costs, then compare the signal bar and fill bar. For engine verification, run on a single frozen sample and compare only the fields supported by each engine.
