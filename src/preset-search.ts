import { examples, type Preset, type PresetTopic } from './examples';
import { onLocaleChange, t } from './i18n';
import { workspaceUiMessages } from './locales/workspace-ui';
import { presetSummaries } from './locales/preset-summaries';
import { presetGuides } from './preset-guide';

const topicAliases: Record<PresetTopic, string> = {
  均线: '均線 移动平均 moving average', 趋势: '趨勢 趋势跟踪 trend following', 动量: '動量 momentum',
  波动: '波動 波动率 volatility', 量价: '量價 成交量 volume', 形态: '形態 pattern', 突破: 'breakout',
  均值回归: '均值回歸 mean reversion', 支撑阻力: '支撐阻力 支阻 压力位 support resistance', 风险: '風險 风控 risk',
};

const fold = (value: string) => value.normalize('NFKC').toLowerCase().trim();
const compact = (value: string) => value.replace(/[\s._-]+/g, '');
const translations = new Map(workspaceUiMessages.map(([name, ...values]) => [name, values]));
const labels = (key: string) => [key, t(key), ...(translations.get(key) ?? [])];
const codes = new Set(examples.flatMap(p => [p.id, ...(p.aliases ?? [])].map(fold).filter(a => /^[a-z]{2,3}$/.test(a))));
const fields: Record<string, string> = {
  指标: 'indicator', 指標: 'indicator', indicator: 'indicator', indicators: 'indicator', インジケーター: 'indicator', 지표: 'indicator',
  策略: 'strategy', 回测: 'strategy', 回測: 'strategy', strategy: 'strategy', strategies: 'strategy', backtest: 'strategy', 戦略: 'strategy', 전략: 'strategy',
  内置: 'builtin', 內建: 'builtin', 內置: 'builtin', builtin: 'builtin', 'built-in': 'builtin',
  社区: 'community', 社群: 'community', 社區: 'community', community: 'community', tradingview: 'community',
};

const words = (field: string) => new Set(field.split(/[^a-z0-9]+/));

function indexPreset(preset: Preset) {
  const { id, name, aliases = [], author, sourceUrl, description } = preset;
  const topics = [preset.category, ...(preset.topics ?? [])];
  const localized = presetSummaries[id];
  const [zh, en] = presetGuides[id];
  const names = [id, ...labels(name), ...aliases].filter((s): s is string => !!s).map(fold);
  const identity = fold([...names, author, sourceUrl?.split('/script/')[1]?.split('/')[0],
    ...topics.flatMap(key => [...labels(key), topicAliases[key]])].join(' '));
  const guide = fold([zh, t(zh), en, localized.ja, localized.ko, description].join(' '));
  return { topics, kind: preset.kind, source: sourceUrl ? 'community' : 'builtin', author: fold(author ?? ''),
    names: names.map(compact), identity, guide, codes: words(identity), guideCodes: words(guide) };
}

const index = new Map<string, ReturnType<typeof indexPreset>>();
function refreshIndex() {
  for (const preset of examples) index.set('preset:' + preset.id, indexPreset(preset));
}
refreshIndex();
onLocaleChange(refreshIndex);

export function scriptTopics(id: string): readonly string[] {
  return index.get(id)?.topics ?? [];
}

interface ScriptInfo {
  id: string;
  name?: string;
  author?: string;
  kind?: string;
  sourceUrl?: string;
}

// Smaller scores sort first. Keep the agent's exact / partial distinction separate from topic matches.
export function scriptQuery(input: string) {
  const query = fold(input);
  const exact = compact(query);
  const terms = query.replace(/^(指标|指標|策略|回测|回測|社区|社區|内置|內置)/u, '$1 ')
    .replace(/(指标|指標|策略|回测|回測)$/u, ' $1')
    .split(/[\s,，、]+/).filter(Boolean).map(term => ({ term, key: compact(term), code: codes.has(term) }));
  return ({ id, name = '', author = '', kind, sourceUrl }: ScriptInfo): number | undefined => {
    if (!query) return 4;
    if (id === input) return 0;
    if (!terms.length) return;
    const preset = index.get(id);
    const names = preset?.names ?? [compact(fold(name))];
    if (exact && names.includes(exact)) return 1;
    const identity = preset?.identity ?? fold([name, id, author, sourceUrl].join(' '));
    const tokens = preset?.codes ?? words(identity);
    let score = 2;
    for (const { term, key, code } of terms) {
      if (Object.hasOwn(fields, term)) {
        if (fields[term] !== (preset?.kind ?? kind) && fields[term] !== preset?.source) return;
      } else if (term.startsWith('@')) {
        const by = preset?.author ?? fold(author);
        if (!by || !by.includes(term.slice(1))) return;
      } else if (code ? tokens.has(term) : identity.includes(term) || (key && names.includes(key))) {
        if (!names.some(n => n.startsWith(key))) score = Math.max(score, 3);
      } else if (code ? preset?.guideCodes.has(term) : preset?.guide.includes(term)) {
        score = 4;
      } else return;
    }
    return score;
  };
}
