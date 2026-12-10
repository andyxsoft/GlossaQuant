import './watchlist-order.css';
import type { WatchlistItem } from './symbols';

export interface WatchlistDrop {
  sectionId?: string;
  anchor?: string;
  edge?: 'before' | 'after';
}

export function moveWatchlistItem(items: readonly WatchlistItem[], symbol: string, target: WatchlistDrop): WatchlistItem[] | undefined {
  const source = items.find((item) => item.symbol === symbol);
  if (!source || symbol === target.anchor) return;
  const remaining = items.filter((item) => item !== source);
  const hasSection = (item: WatchlistItem) => item.sectionId === target.sectionId;
  const anchor = target.anchor
    ? remaining.findIndex((item) => item.symbol === target.anchor && hasSection(item))
    : remaining.reduce((last, item, index) => hasSection(item) ? index : last, -1);
  if (anchor < 0 && target.anchor) return;
  const index = anchor < 0 ? remaining.length : target.edge === 'before' ? anchor : anchor + 1;
  remaining.splice(index, 0, { ...source, sectionId: target.sectionId });
  if (source.sectionId === target.sectionId) {
    const destination = remaining.filter(hasSection);
    if (items.filter(hasSection).every((item, position) => item.symbol === destination[position]?.symbol)) return;
  }
  return remaining;
}

export function bindWatchlistDrag(
  list: HTMLElement,
  canMove: () => boolean,
  move: (symbol: string, target: WatchlistDrop) => void,
) {
  let source: string | undefined;
  let highlighted: HTMLElement | undefined;

  function clearTarget() {
    if (highlighted) delete highlighted.dataset.watchlistDrop;
    highlighted = undefined;
  }

  function clearDrag() {
    source = undefined;
    clearTarget();
  }

  function targetFor(event: DragEvent): { target: WatchlistDrop; element: HTMLElement } | undefined {
    if (!source || !canMove() || !(event.target instanceof Element)) return;
    const element = event.target.closest<HTMLElement>('[data-watchlist-symbol], .watchlist-section-header');
    if (!element || !list.contains(element)) return;
    const { watchlistSymbol, watchlistSection } = element.dataset;
    if (watchlistSymbol === source) return;
    const box = element.getBoundingClientRect();
    const edge = watchlistSymbol ? (event.clientY < box.top + box.height / 2 ? 'before' : 'after') : undefined;
    return { target: { sectionId: watchlistSection || undefined, anchor: watchlistSymbol, edge }, element };
  }

  list.addEventListener('dragstart', (event) => {
    if (!canMove() || !event.dataTransfer || !(event.target instanceof Element)) return;
    const opener = event.target.closest('.watchlist-open[draggable="true"]');
    const symbol = opener?.closest<HTMLElement>('[data-watchlist-symbol]')?.dataset.watchlistSymbol;
    if (!symbol) return;
    source = symbol;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', symbol);
  });
  list.addEventListener('dragover', (event) => {
    const destination = targetFor(event);
    if (!destination || !event.dataTransfer) { clearTarget(); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (highlighted !== destination.element) clearTarget();
    highlighted = destination.element;
    highlighted.dataset.watchlistDrop = destination.target.edge ?? 'section';
  });
  list.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node) || !list.contains(event.relatedTarget)) clearTarget();
  });
  list.addEventListener('drop', (event) => {
    const destination = targetFor(event);
    const moved = source;
    clearDrag();
    if (!destination || !moved) return;
    event.preventDefault();
    move(moved, destination.target);
  });
  list.addEventListener('dragend', clearDrag);
}
