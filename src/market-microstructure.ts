export interface DepthLevel {
  position: number;
  price: number;
  volume: number | null;
  orderCount: number | null;
}

export interface MarketDepth {
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface MarketTrade {
  price: number;
  volume: number | null;
  timestamp: number;
  direction: 'up' | 'down' | 'neutral';
  tradeSession: 'regular' | 'pre' | 'post' | 'overnight';
  tradeType: string | null;
}

type SnapshotStatus = 'available' | 'empty' | 'unavailable' | 'error';

export interface MarketMicrostructureSnapshot {
  symbol: string;
  depthStatus: SnapshotStatus;
  tradesStatus: SnapshotStatus;
  depth: MarketDepth | null;
  trades: MarketTrade[] | null;
}

export interface MicrostructurePart<T> {
  phase: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  data?: T;
  updatedAt?: number;
}

export interface MicrostructureViewState {
  symbol?: string;
  refreshing?: boolean;
  depth: MicrostructurePart<MarketDepth>;
  trades: MicrostructurePart<MarketTrade[]>;
}

type ReadSnapshot = (symbol: string) => Promise<MarketMicrostructureSnapshot>;
const refreshDelay = 5_000;
const retryDelay = 15_000;

function applySnapshot<T>(previous: MicrostructurePart<T>, status: SnapshotStatus, data: T | null, now: number): MicrostructurePart<T> {
  if (status === 'unavailable') return { ...previous, phase: 'unavailable' };
  if (status === 'error' || data == null) return { ...previous, phase: 'error' };
  return { phase: 'ready', data, updatedAt: now };
}

export function createMicrostructureFeed(load: ReadSnapshot, render: (state: MicrostructureViewState) => void) {
  let state: MicrostructureViewState = { depth: { phase: 'idle' }, trades: { phase: 'idle' } };
  let active = false;
  let revision = 0;
  let pending = false;
  let timer: number | undefined;

  function stopTimer() {
    window.clearTimeout(timer);
    timer = undefined;
  }

  function show(next: MicrostructureViewState) {
    state = next;
    render(state);
  }

  async function refresh(manual = true) {
    const { symbol } = state;
    if (!active || !symbol || pending) return;
    stopTimer();
    pending = true;
    const requested = revision;
    show(manual ? { symbol, refreshing: true,
      depth: { ...state.depth, phase: 'loading' }, trades: { ...state.trades, phase: 'loading' } }
      : { ...state, refreshing: true });
    try {
      const result = await load(symbol);
      if (!active || revision !== requested) return;
      if (result.symbol !== symbol) throw new Error('Market snapshot symbol mismatch');
      const now = Date.now();
      show({ symbol, depth: applySnapshot(state.depth, result.depthStatus, result.depth, now),
        trades: applySnapshot(state.trades, result.tradesStatus, result.trades, now) });
    } catch {
      if (active && revision === requested) {
        show({ symbol, depth: { ...state.depth, phase: 'error' }, trades: { ...state.trades, phase: 'error' } });
      }
    } finally {
      pending = false;
      if (active && revision !== requested) void refresh();
      else if (active) {
        const delay = state.depth.phase === 'ready' || state.trades.phase === 'ready' ? refreshDelay : retryDelay;
        timer = window.setTimeout(() => { void refresh(false); }, delay);
      }
    }
  }

  function update(symbol: string | undefined, visible: boolean) {
    const enabled = Boolean(symbol && visible);
    const changed = symbol !== state.symbol;
    if (!changed && enabled === active) return;
    stopTimer();
    active = enabled;
    if (changed) {
      revision++;
      const phase = active ? 'loading' : 'idle';
      show({ symbol, refreshing: active, depth: { phase }, trades: { phase } });
    }
    if (active) void refresh();
  }

  return { update, refresh: () => { void refresh(); } };
}
