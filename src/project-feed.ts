import type { SymbolNewsSnapshot, SymbolNewsKind } from './symbol-news';
import type { ProjectOptions } from './project-events';
import { invokeResearch } from './research-client';
import { tag, btn, select, field, label as L, term, renderTime } from './project-view';

export type SourceReader = (
  symbol: string,
  kind: SymbolNewsKind,
  signal: AbortSignal,
) => Promise<SymbolNewsSnapshot>;
type Coverage = {
  sources: { batch_id: string; count: number; through: string }[];
  observed: { symbol: string; kind: string; region: string; count: number; latest_fetch: number }[];
  unclassified: number;
};
export function sourcePanel(
  parent: HTMLElement,
  o: ProjectOptions,
  read: SourceReader | undefined,
  refresh: () => void,
) {
  const { p } = o;
  const box = tag('details', 'pr-card');
  const summary = tag('summary', '', L('来源覆盖与长桥采集', 'Coverage and Longbridge collection'));
  const body = tag('div', 'pr-feed');
  const status = tag('p');
  status.role = 'status';
  const overview = tag('div');
  box.append(summary, body);
  parent.append(box);
  const region = select([
    ['mainland', term('mainland')],
    ['global', term('global')],
  ]);
  const symbol = select(p.members.map((m) => [m.symbol, m.symbol]));
  const kind = select([
    ['news', term('news')],
    ['filings', term('filings')],
  ]);
  let revision = p.revision,
    controller: AbortController | undefined,
    timer: number | undefined,
    seq = 0;
  const controls = tag('div', 'pr-row');
  controls.append(
    field('接入环境记录', 'Access label', region),
    field('项目标的', 'Symbol', symbol),
    field('频道', 'Channel', kind),
  );
  const sync = async () => {
    const token = ++seq;
    try {
      const data = await invokeResearch<Coverage>('get_source_coverage', {
        project_id: p.project_id,
        region: region.value,
      });
      if (!o.current() || seq !== token) return;
      overview.replaceChildren(
        tag(
          'small',
          '',
          L('事件包', 'Batches') +
            ' · ' +
            data.sources.map((b) => b.batch_id + ' × ' + b.count + ' → ' + b.through).join(' / '),
        ),
      );
      for (const g of data.observed)
        overview.append(
          tag(
            'p',
            '',
            [
              g.symbol,
              term(g.kind),
              term(g.region),
              g.count,
              renderTime(new Date(g.latest_fetch * 1000).toISOString()),
            ].join(' · '),
          ),
        );
      if (!data.observed.length)
        overview.append(
          tag('p', '', L('本区域暂无收录，覆盖未知。', 'No local records for this region. Coverage unknown.')),
        );
      if (data.unclassified)
        overview.append(tag('small', '', L('早期未标注区域', 'Unclassified region') + ' · ' + data.unclassified));
    } catch (e) {
      if (o.current()) status.textContent = String(e);
    }
  };
  let pending = Promise.resolve();
  function reloadCoverage() {
    pending = pending.then(() => (o.current() ? sync() : undefined));
  }
  region.onchange = reloadCoverage;
  box.ontoggle = () => {
    if (box.open) reloadCoverage();
  };
  const actions = tag('div', 'pr-row');
  const once = btn(L('采集一次', 'Collect once'), () => start(false));
  const track = btn(L('每 5 分钟采集', 'Collect every 5 min'), () => start(true));
  const stop = btn(L('停止采集', 'Stop'), () => {
    finish();
    status.textContent = L('已停止，历史记录保留。', 'Stopped. Saved records retained.');
  });
  const reload = btn(L('查看已收录消息', 'View saved records'), refresh);
  const observer = new MutationObserver(() => {
    if (!box.isConnected || !o.current()) finish();
  });
  function finish() {
    controller?.abort();
    controller = undefined;
    window.clearTimeout(timer);
    observer.disconnect();
    delete box.dataset.collecting;
    for (const c of [once, track, kind, region, symbol]) c.disabled = false;
    stop.hidden = true;
    reload.hidden = revision === p.revision;
  }
  function start(repeat: boolean) {
    if (!read || !o.current() || controller || !symbol.value) return;
    controller = new AbortController();
    const { signal } = controller;
    observer.observe(parent, { childList: true });
    box.dataset.collecting = 'true';
    for (const c of [once, track, kind, region, symbol]) c.disabled = true;
    stop.hidden = false;
    reload.hidden = true;
    const active = () => !signal.aborted && o.current() && box.isConnected;
    const channel = kind.value as SymbolNewsKind;
    const tick = async () => {
      if (!active()) return;
      status.textContent = L('正在核对长桥消息…', 'Checking Longbridge…');
      try {
        await pending;
        if (!active()) return;
        const snapshot = await read(symbol.value, channel, signal);
        if (!active()) return;
        if (snapshot.stale || snapshot.symbol !== symbol.value)
          throw Error(L('快照过期或标的不一致。', 'Stale snapshot or symbol mismatch.'));
        let added = 0,
          duplicates = 0;
        for (const a of snapshot.articles) {
          if (!active()) return;
          try {
            const saved = await invokeResearch<{ revision: number }>('collect_project_article', {
              project_id: p.project_id,
              expected_revision: revision,
              request_id: crypto.randomUUID(),
              symbol: snapshot.symbol,
              kind: channel,
              region: region.value,
              article_id: a.id,
              headline: a.title,
              published_at: a.publishedAt,
              fetched_at: snapshot.fetchedAt,
            });
            revision = saved.revision;
            added++;
          } catch (e) {
            if (!String(e).includes('duplicate_material')) throw e;
            duplicates++;
          }
        }
        if (!active()) return;
        status.textContent = [
          new Date().toLocaleTimeString(),
          L('新增 ', 'Added ') + added,
          L('重复 ', 'Duplicates ') + duplicates,
          repeat ? L('采集中', 'Collecting') : L('已完成', 'Done'),
        ].join(' · ');
        reloadCoverage();
        if (repeat) timer = window.setTimeout(() => void tick(), 300000);
        else finish();
      } catch (e) {
        if (!active()) return;
        finish();
        status.textContent = L('采集停止，本轮有缺口。', 'Collection stopped. Coverage incomplete. ') + String(e);
      }
    };
    void tick();
  }
  finish();
  actions.append(once, track, stop, reload);
  body.append(
    tag(
      'p',
      '',
      L(
        '区域仅标注本次接入环境。保留来源、时间与内容摘要哈希。离开此页即停止，采样可能遗漏消息。',
        'Region labels this session. Only provenance, times and a digest are saved. Leaving this tab stops collection. Snapshots may miss items.',
      ),
    ),
    controls,
    overview,
    status,
  );
  if (o.canWrite && read && p.members.length) body.append(actions);
}
