"""Run the workbench's fixed long-only templates with ML4T's simulated broker."""

from collections import deque
from contextlib import redirect_stdout
from dataclasses import dataclass
from datetime import UTC
from importlib.metadata import PackageNotFoundError, version
import json
from math import isfinite
import sys

ASSET = "WORKBENCH"
ENGINE_VERSION = "0.2.2"
MAX_BARS = 30_000
TEMPLATES = {"sma-cross", "ema-cross"}
PRICE_FIELDS = ("open", "high", "low", "close", "volume")


class RunInputError(ValueError):
    pass


@dataclass(frozen=True)
class RunSettings:
    template: str
    fast: int
    slow: int
    quantity: float
    capital: float
    commission: float
    quantity_type: str
    stop_loss: float
    take_profit: float
    max_drawdown: float


def number(value, label):
    if isinstance(value, bool) or not isinstance(value, (float, int)):
        raise RunInputError(f"{label}需为有限数值。")
    try:
        result = float(value)
    except OverflowError:
        raise RunInputError(f"{label}需为有限数值。") from None
    if not isfinite(result):
        raise RunInputError(f"{label}需为有限数值。")
    return result


def read_parameters(raw):
    if not isinstance(raw, dict):
        raise RunInputError("缺少 ML4T 策略参数。")
    template = raw.get("template")
    if not isinstance(template, str) or template not in TEMPLATES:
        raise RunInputError("请选择 SMA 或 EMA 均线交叉模板。")
    fast, slow = (raw.get(name) for name in ("fast", "slow"))
    if type(fast) is not int or type(slow) is not int or not 1 <= fast < slow <= MAX_BARS:
        raise RunInputError("均线周期需为正整数，且快线周期小于慢线周期。")
    quantity = number(raw.get("quantity"), "每笔数量")
    capital = number(raw.get("initial_capital"), "初始资金")
    commission = number(raw.get("commission_percent"), "手续费率")
    if quantity <= 0 or capital <= 0:
        raise RunInputError("每笔数量与初始资金需大于零。")
    if not 0 <= commission <= 100:
        raise RunInputError("手续费率需在 0% 至 100% 之间。")
    quantity_type = raw.get("quantity_type", "fixed")
    if quantity_type == "fixed":
        valid_quantity = quantity.is_integer() and 1 <= quantity <= 100_000
    elif quantity_type == "cash":
        valid_quantity = 0.01 <= quantity <= 10_000_000_000
    elif quantity_type == "percent_of_equity":
        valid_quantity = 0.01 <= quantity <= 100
    else:
        valid_quantity = False
    if not valid_quantity:
        raise RunInputError("请输入所选下单方式允许的股数、金额或净值百分比。")

    def percentage(key, label, maximum):
        value = number(raw.get(key, 0), label)
        if not 0 <= value <= maximum:
            raise RunInputError(f"{label}需在 0% 至 {maximum}% 之间。")
        return value

    return RunSettings(
        template, fast, slow, quantity, capital, commission, quantity_type,
        percentage("stop_loss_pct", "持仓止损", 100),
        percentage("take_profit_pct", "持仓止盈", 10_000),
        percentage("max_drawdown_pct", "账户回撤停机", 100),
    )


def read_bars(dataset):
    if not isinstance(dataset, dict):
        raise RunInputError("缺少本次回测的行情快照。")
    bars = dataset.get("candles")
    if not isinstance(bars, list) or not 2 <= len(bars) <= MAX_BARS:
        raise RunInputError(f"回测需要 2 至 {MAX_BARS} 根 K 线。")
    times = []
    columns = {field: [] for field in PRICE_FIELDS}
    for bar in bars:
        if not isinstance(bar, dict):
            raise RunInputError("行情快照含有无效的 K 线。")
        time = bar.get("time")
        if type(time) is not int or not -62_135_596_800 <= time <= 253_402_300_799:
            raise RunInputError("K 线时间需为有效的 Unix 秒。")
        if times and time <= times[-1]:
            raise RunInputError("K 线时间需严格递增且没有重复值。")
        times.append(time)
        opening, high, low, close = (number(bar.get(field), f"K 线 {field}") for field in PRICE_FIELDS[:-1])
        raw_volume = bar.get("volume")
        volume = 0.0 if raw_volume is None and dataset.get("hasVolume") is False else number(raw_volume, "K 线 volume")
        if high < max(opening, close) or low > min(opening, close) or volume < 0:
            raise RunInputError("行情快照含有无效的高低价或成交量。")
        for field, value in zip(PRICE_FIELDS, (opening, high, low, close, volume)):
            columns[field].append(value)
    name = dataset.get("name")
    market = name.upper().rpartition(".")[2] if isinstance(name, str) and "." in name else ""
    currency = {"HK": "HKD", "SH": "CNY", "SZ": "CNY", "SG": "SGD"}.get(market, "USD")
    return times, columns, currency


class MovingAverage:
    def __init__(self, length, exponential):
        self.window = deque(maxlen=length)
        self.length = length
        self.exponential = exponential
        self.alpha = 2 / (length + 1)
        self.total = 0.0
        self.value = None

    def update(self, price):
        if self.exponential and self.value is not None:
            self.value = self.alpha * price + (1 - self.alpha) * self.value
            return self.value
        self.total += price - (self.window[0] if len(self.window) == self.length else 0.0)
        self.window.append(price)
        if len(self.window) < self.length:
            return None
        # PineTS seeds EMA with the first full SMA; subsequent values use the recursion.
        self.value = self.total / self.length
        return self.value


def unix_seconds(timestamp):
    return int((timestamp if timestamp.tzinfo else timestamp.replace(tzinfo=UTC)).timestamp())


def summarize_run(result, times, settings, currency, warnings, risk_events, polars):
    portfolio = result.to_portfolio_state_dataframe().filter(polars.col("observation_kind") == "bar")
    equity = [
        {"time": unix_seconds(timestamp), "value": float(equity)}
        for timestamp, equity in portfolio.select("timestamp", "equity").iter_rows()
    ]
    if [point["time"] for point in equity] != times:
        raise RunInputError("ML4T 的净值时间与快照中的 K 线时间不一致。")
    closed_trades, open_trades = [], []
    open_profit = 0.0
    for index, trade in enumerate(result.trades, 1):
        values = {
            "id": f"ml4t-{index}",
            "entryId": "Long",
            "entryTime": unix_seconds(trade.entry_time),
            "entryPrice": float(trade.entry_price),
            "size": float(trade.quantity),
            "commission": float(trade.fees),
        }
        if trade.is_open:
            open_trades.append(values)
            open_profit += trade.net_pnl
        else:
            closed_trades.append(dict(
                values,
                exitId="Close Long",
                exitTime=unix_seconds(trade.exit_time),
                exitPrice=float(trade.exit_price),
                profit=float(trade.net_pnl),
            ))

    peak = settings.capital
    drawdown = drawdown_percent = 0.0
    for point in equity:
        peak = max(peak, point["value"])
        depth = peak - point["value"]
        drawdown = max(drawdown, depth)
        drawdown_percent = max(drawdown_percent, 100 * depth / peak)
    return {
        "initialCapital": settings.capital,
        "finalEquity": equity[-1]["value"],
        "netProfit": sum(trade["profit"] for trade in closed_trades),
        "openProfit": open_profit,
        "maxDrawdown": drawdown,
        "maxDrawdownPercent": drawdown_percent,
        "currency": currency,
        "wins": sum(trade["profit"] > 0 for trade in closed_trades),
        "positionSize": sum(trade["size"] for trade in open_trades),
        "processOrdersOnClose": False,
        "calcOnOrderFills": False,
        "slippage": 0,
        "commissionType": "percent",
        "commissionValue": settings.commission,
        "defaultQtyType": settings.quantity_type,
        "defaultQtyValue": settings.quantity,
        "riskEvents": risk_events,
        "equity": equity,
        "closedTrades": closed_trades,
        "openTrades": open_trades,
        "warnings": warnings,
    }


def run(request):
    if not isinstance(request, dict):
        raise RunInputError("需要有效的 ML4T 回测请求。")
    if version("ml4t-backtest") != ENGINE_VERSION:
        raise RunInputError(f"请安装 ML4T Backtest {ENGINE_VERSION}。")

    import polars as pl
    from ml4t.backtest import BacktestConfig, ContractSpec, Strategy, run_backtest
    from ml4t.backtest.config import CommissionType, ExecutionPrice, ShareType, SlippageType
    from ml4t.backtest.types import ExecutionMode

    if request.get("mode") == "probe":
        return {"engine": "ML4T Backtest", "version": ENGINE_VERSION}

    settings = read_parameters(request.get("parameters"))
    times, columns, currency = read_bars(request.get("dataset"))
    warmup_bars = request.get("warmupBars", 0)
    if type(warmup_bars) is not int or not 0 <= warmup_bars <= len(times) - 2:
        raise RunInputError("预热根数无效。")
    score_start = times[warmup_bars]

    class MovingAverageCross(Strategy):
        def __init__(self):
            self.fast = MovingAverage(settings.fast, settings.template == "ema-cross")
            self.slow = MovingAverage(settings.slow, settings.template == "ema-cross")
            self.previous = None
            self.last_order_time = None
            self.peak = settings.capital
            self.halted = False
            self.risk_events = []

        def risk_exit(self, close, equity, position):
            self.peak = max(self.peak, equity)
            if settings.max_drawdown and (1 - equity / self.peak) * 100 >= settings.max_drawdown - 1e-9:
                self.halted = True
                return "max_drawdown"
            if position is None or position.quantity <= 0 or position.entry_price <= 0:
                return None
            change = (close / position.entry_price - 1) * 100
            if settings.stop_loss and change <= -settings.stop_loss + 1e-9:
                return "stop_loss"
            if settings.take_profit and change >= settings.take_profit - 1e-9:
                return "take_profit"
            return None

        def on_data(self, timestamp, data, context, broker):
            close = data[ASSET]["close"]
            fast_average = self.fast.update(close)
            slow_average = self.slow.update(close)
            if slow_average is None:
                return
            delta = fast_average - slow_average
            previous, self.previous = self.previous, delta
            time = unix_seconds(timestamp)
            if time < score_start or self.halted:
                return

            position = broker.get_position(ASSET)
            held = position.quantity if position is not None else 0
            reason = self.risk_exit(close, broker.get_account_value(), position)
            order = None
            if reason:
                self.risk_events.append({"time": time, "kind": reason})
                if held > 0:
                    order = broker.submit_order(ASSET, -held)
            elif previous is None:
                return
            elif previous <= 0 < delta and held == 0:
                if settings.quantity_type == "cash":
                    order = broker.order_target_value(ASSET, settings.quantity)
                elif settings.quantity_type == "percent_of_equity":
                    order = broker.order_target_percent(ASSET, settings.quantity / 100)
                else:
                    order = broker.submit_order(ASSET, settings.quantity)
            elif previous >= 0 > delta and held > 0:
                order = broker.submit_order(ASSET, -held)
            if order is not None:
                self.last_order_time = time

    prices = pl.DataFrame({"timestamp": times, **columns}).with_columns(
        pl.from_epoch("timestamp", time_unit="s"), pl.lit(ASSET).alias("asset"),
    )
    strategy = MovingAverageCross()
    config = BacktestConfig(
        calendar=None,
        initial_cash=settings.capital,
        allow_short_selling=False,
        allow_leverage=False,
        share_type=ShareType.FRACTIONAL,
        execution_mode=ExecutionMode.NEXT_BAR,
        execution_price=ExecutionPrice.OPEN,
        commission_type=CommissionType.PERCENTAGE,
        commission_rate=settings.commission / 100,
        slippage_type=SlippageType.NONE,
        reject_on_insufficient_cash=True,
    )
    result = run_backtest(
        prices,
        strategy,
        config=config,
        contract_specs={ASSET: ContractSpec(ASSET, currency=currency)},
    )
    warnings = []
    if len(times) < settings.slow + 2:
        warnings.append(f"当前快照少于 {settings.slow + 2} 根 K 线，均线交叉无法在下一根开盘成交。")
    if strategy.last_order_time == times[-1]:
        warnings.append("最后一根 K 线发出了订单，快照尚无下一根开盘价。")
    if result.rejected_orders:
        warnings.append(f"ML4T 拒绝了 {len(result.rejected_orders)} 笔订单。")
    summary = summarize_run(result, times, settings, currency, warnings, strategy.risk_events, pl)
    return {"result": {"overlay": False, "plots": {}, "inputs": [], "strategy": summary}}


def main():
    error = None
    try:
        request = json.load(sys.stdin)
        with redirect_stdout(sys.stderr):
            response = run(request)
        output = json.dumps(response, ensure_ascii=False, allow_nan=False)
    except (PackageNotFoundError, ImportError):
        error = f"请安装 ML4T Backtest {ENGINE_VERSION} 和依赖。"
    except (json.JSONDecodeError, UnicodeError):
        error = "无法读取 ML4T 回测请求。"
    except RunInputError as failure:
        error = str(failure)
    except Exception:
        error = "ML4T 回测未能完成，请检查行情和参数。"
    if error is not None:
        output = json.dumps({"error": error}, ensure_ascii=False)
    sys.stdout.buffer.write((output + "\n").encode("utf-8"))
    return int(error is not None)


if __name__ == "__main__":
    sys.exit(main())
