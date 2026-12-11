import { getLocale, translateLabel } from './i18n';
import supertrend from './presets/supertrend-kivanc.pine?raw';

type Translation = readonly [zh: string, ja: string, ko: string];

const supertrendName = ['超级趋势策略', 'スーパートレンド戦略', '슈퍼트렌드 전략'] as const;
const supertrendInputs: Readonly<Record<string, Translation>> = {
  'ATR Period': ['ATR 周期', 'ATR 期間', 'ATR 기간'],
  Source: ['价格来源', '価格ソース', '가격 소스'],
  'ATR Multiplier': ['ATR 倍数', 'ATR 倍率', 'ATR 배수'],
  'Change ATR Calculation Method ?': ['使用标准 ATR 算法', '標準の ATR 計算を使用', '표준 ATR 계산 사용'],
  'Show Buy/Sell Signals ?': ['显示买卖信号', '売買シグナルを表示', '매수·매도 신호 표시'],
  'Highlighter On/Off ?': ['高亮趋势区域', 'トレンド領域を強調', '추세 영역 강조'],
  'Bar Coloring On/Off ?': ['K 线着色', 'ローソク足に色を付ける', '캔들 색상 표시'],
  'From Month': ['起始月', '開始月', '시작 월'],
  'From Day': ['起始日', '開始日', '시작 일'],
  'From Year': ['起始年', '開始年', '시작 연도'],
  'To Month': ['结束月', '終了月', '종료 월'],
  'To Day': ['结束日', '終了日', '종료 일'],
  'To Year': ['结束年', '終了年', '종료 연도'],
};

function localize(original: string, [zh, ja, ko]: Translation) {
  const locale = getLocale();
  if (locale === 'ja') return ja;
  if (locale === 'ko') return ko;
  return translateLabel([zh, original], locale);
}

export function supertrendBacktestLabels(name: string, source?: string) {
  if (name !== 'SuperTrend STRATEGY' || source !== supertrend) return;
  return {
    name: localize(name, supertrendName),
    input: (title: string) => Object.hasOwn(supertrendInputs, title) ? localize(title, supertrendInputs[title]) : title,
  };
}
