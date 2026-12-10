import { workspaceStorage } from './workspace-storage';
import './chart-objects.css';
import { canMoveDrawingGroup, drawingGroupName, maxDrawingGroups } from './chart-drawing-groups';
import { maxChartTextLength, maxChartTextLines, normalizeChartText } from './chart-drawing-shapes';
import { drawingPeriodBands, drawingVisibilityHasIntervals, formatDrawingPeriod, parseDrawingPeriod, readDrawingVisibility,
  sameDrawingVisibility, type DrawingPeriodBand, type DrawingVisibility } from './chart-drawing-visibility';
import { positionMetrics, type PositionPrices } from './chart-position-drawing';
import type { ChartDrawingBatchAction, ChartDrawingGroup, ChartDrawingObject, ChartDrawingObjectPatch, ChartDrawingObjectSnapshot } from './chart-tools';
import { getLocale, onLocaleChange, t, translateLabel } from './i18n';
import { chartPalette } from './theme';

interface ChartObjectsOptions {
  readObjects(): ChartDrawingObjectSnapshot;
  subscribeObjects(listener: () => void): () => void;
  selectObject(id: string): void;
  selectObjects(ids: readonly string[]): void;
  applyObjectBatch(action: ChartDrawingBatchAction, ids?: readonly string[]): number;
  canApplyObjectBatch(action: ChartDrawingBatchAction, ids?: readonly string[]): boolean;
  undoDrawing(): boolean;
  redoDrawing(): boolean;
  createObjectGroup(name: string, ids: readonly string[], parentId?: string): string | undefined;
  renameObjectGroup(id: string, name: string): boolean;
  moveObjectGroup(id: string, parentId?: string): boolean;
  assignObjectGroup(ids: readonly string[], groupId?: string): boolean;
  ungroupObjectGroup(id: string): boolean;
  updateObject(id: string, patch: ChartDrawingObjectPatch): void;
  removeObject(id: string): void;
}

interface DrawingContext {
  slot?: number;
  opener?: HTMLElement;
}

const copy = {
  title: ['画线对象', 'Drawings'],
  close: ['关闭', 'Close'],
  search: ['搜索画线', 'Search drawings'],
  empty: ['使用图表工具添加一条画线。', 'Use a chart tool to add a drawing.'],
  noMatch: ['没有匹配的画线。', 'No matching drawings.'],
  readOnly: ['当前画线处于只读状态。', 'Drawings are read-only here.'],
  show: ['显示', 'Show'],
  hide: ['隐藏', 'Hide'],
  lock: ['锁定', 'Lock'],
  unlock: ['解锁', 'Unlock'],
  edit: ['属性', 'Properties'],
  remove: ['删除', 'Delete'],
  duplicate: ['复制', 'Duplicate'],
  undo: ['撤销', 'Undo'],
  redo: ['重做', 'Redo'],
  name: ['名称', 'Name'],
  nameHint: ['留空使用自动名称', 'Leave blank for the automatic name'],
  text: ['正文', 'Text'],
  textHint: [`最多 ${maxChartTextLength} 个字符、${maxChartTextLines} 行。`, `Up to ${maxChartTextLength} characters and ${maxChartTextLines} lines.`],
  textInvalid: ['输入可显示的文字，并检查字符和行数。', 'Enter visible text within the character and line limits.'],
  textChanged: ['正文已在另一处更改。取消后重新打开属性。', 'The text changed elsewhere. Cancel and reopen properties.'],
  prices: ['价位', 'Price levels'],
  entry: ['入场价', 'Entry price'],
  target: ['止盈价', 'Target price'],
  stop: ['止损价', 'Stop price'],
  positionInvalidPrice: ['请输入有效的入场、止盈和止损价格。', 'Enter valid entry, target and stop prices.'],
  positionInvalidLong: ['多头止盈价须高于入场价，止损价须低于入场价，且风险与回报须可计算。', 'For a long position, place the target above entry and the stop below entry, with calculable risk and reward.'],
  positionInvalidShort: ['空头止盈价须低于入场价，止损价须高于入场价，且风险与回报须可计算。', 'For a short position, place the target below entry and the stop above entry, with calculable risk and reward.'],
  positionChanged: ['价位已在另一处更改。取消后重新打开属性。', 'The price levels changed elsewhere. Cancel and reopen properties.'],
  color: ['颜色', 'Color'],
  themeColor: ['使用主题颜色', 'Use theme color'],
  lineWidth: ['线宽', 'Line width'],
  lineStyle: ['线型', 'Line style'],
  toolDefault: ['工具默认', 'Tool default'],
  solid: ['实线', 'Solid'],
  dashed: ['虚线', 'Dashed'],
  dotted: ['点线', 'Dotted'],
  showCaption: ['图上显示自定义名称', 'Show custom name on chart'],
  periodVisibility: ['周期可见性', 'Interval visibility'],
  allPeriods: ['所有周期', 'All intervals'],
  onlyCurrentPeriod: ['仅当前周期', 'Current interval only'],
  limitedPeriods: ['已限制', 'Restricted'],
  periodBands: ['周期类型', 'Interval types'],
  seconds: ['秒', 'Seconds'],
  minutes: ['分钟', 'Minutes'],
  hours: ['小时', 'Hours'],
  days: ['日', 'Days'],
  weeks: ['周', 'Weeks'],
  months: ['月', 'Months'],
  quarters: ['季', 'Quarters'],
  years: ['年', 'Years'],
  shortestPeriod: ['最短周期', 'Shortest interval'],
  longestPeriod: ['最长周期', 'Longest interval'],
  periodHint: ['按所选类型和范围显示。示例 30s、7m、2h、1D、1W、1M，留空表示不限。',
    'The interval must match the selected types and range. Use values like 30s, 7m, 2h, 1D, 1W or 1M. Blank limits are open.'],
  badPeriod: ['请输入有效周期。', 'Enter a valid interval.'],
  badPeriodOrder: ['最短周期不得超过最长周期。', 'The shortest interval must be at or below the longest interval.'],
  emptyPeriodBands: ['至少选择一种周期类型。', 'Select at least one interval type.'],
  disjointPeriodRange: ['所选周期类型与范围没有重叠。请调整类型或范围。',
    'The selected interval types and range do not overlap. Adjust the types or range.'],
  periodChanged: ['周期可见性已在另一处更改。取消后重新打开属性。', 'Interval visibility changed elsewhere. Cancel and reopen properties.'],
  outsidePeriod: ['当前周期不显示', 'Hidden on this interval'],
  cancel: ['取消', 'Cancel'],
  save: ['应用', 'Apply'],
  select: ['选择', 'Select'],
  autoSelect: ['定位并选择', 'Locate and select'],
} as const;

type CopyKey = keyof typeof copy;
type PositionError = 'positionInvalidPrice' | 'positionInvalidLong' | 'positionInvalidShort' | 'positionChanged';
type PeriodError = 'badPeriod' | 'badPeriodOrder' | 'emptyPeriodBands' | 'disjointPeriodRange' | 'periodChanged';
const label = (key: CopyKey) => translateLabel(copy[key]);
const searchText = (text: string) => text.normalize('NFKC').toLocaleLowerCase(getLocale()).replace(/\s+/g, ' ').trim();
const widths = [1, 2, 3, 4] as const;
const styles = ['solid', 'dashed', 'dotted'] as const;
const positionLevels = ['entry', 'target', 'stop'] as const;
const batchLabels: Record<ChartDrawingBatchAction, string> = {
  hide: '隐藏所选画线', show: '显示所选画线', lock: '锁定所选画线', unlock: '解锁所选画线',
  duplicate: '复制所选画线', remove: '删除所选画线',
};
const batchActions = Object.keys(batchLabels) as ChartDrawingBatchAction[];
type DrawingHistory = 'undo' | 'redo';
type GroupEdit =
  | { action: 'create' | 'assign'; ids: string[] }
  | { action: 'rename' | 'move'; group: ChartDrawingGroup };
type GroupNode = {
  group: ChartDrawingGroup;
  children: GroupNode[];
  items: ChartDrawingObject[];
  members: ChartDrawingObject[];
};

const groupTitles = { create: '创建分组', assign: '移动所选画线', rename: '重命名', move: '移动分组' } as const;
const collapsedGroupsKey = 'local-indicator-workbench.collapsed-drawing-groups.v1';

function readCollapsedGroups() {
  try {
    const value: unknown = JSON.parse(workspaceStorage.getItem(collapsedGroupsKey) ?? '[]');
    if (Array.isArray(value)) return new Set<string>(value.filter((id) => typeof id === 'string'));
  } catch { /* Group expansion remains available for this session. */ }
  return new Set<string>();
}

function groupAncestors(id: string | undefined, groups: ReadonlyMap<string, ChartDrawingGroup>) {
  const ancestors: ChartDrawingGroup[] = [];
  const visited = new Set<string>();
  while (id && !visited.has(id)) {
    const group = groups.get(id);
    if (!group) break;
    ancestors.push(group);
    visited.add(id);
    id = group.parentId;
  }
  return ancestors;
}

function samePositionPrices(left: PositionPrices | undefined, right: PositionPrices | undefined) {
  return positionLevels.every((level) => left?.[level] === right?.[level]);
}

function strokePreview(element: HTMLElement, color: string | undefined, width: number | undefined, style: string) {
  if (color) element.style.setProperty('--object-color', color);
  else element.style.removeProperty('--object-color');
  if (width !== undefined) element.style.setProperty('--object-line-width', `${width}px`);
  else element.style.removeProperty('--object-line-width');
  element.style.setProperty('--object-line-style', style);
}

function toolLineStyle(item: ChartDrawingObject) {
  return item.kind === 'horizontal' ? 'dashed' : 'solid';
}

function button(text: string, action: () => void) {
  const result = document.createElement('button');
  result.type = 'button';
  result.className = 'button subtle';
  result.textContent = text;
  result.addEventListener('click', action);
  return result;
}

export function createChartObjects(launcher: HTMLButtonElement, primary: ChartObjectsOptions) {
  const panel = document.createElement('section');
  panel.id = 'chart-objects-panel';
  panel.className = 'chart-objects-panel';
  panel.hidden = true;
  panel.dataset.i18nIgnore = '';
  panel.setAttribute('aria-labelledby', 'chart-objects-title');
  panel.innerHTML = `
    <header class="chart-objects-header">
      <div>
        <h2 id="chart-objects-title" data-copy="title"></h2>
        <p class="chart-objects-symbol" hidden></p>
      </div>
      <button type="button" class="button subtle" data-copy="close"></button>
    </header>
    <div class="chart-objects-filter">
      <label class="sr-only" data-copy="search" for="chart-objects-search"></label>
      <input id="chart-objects-search" type="search" autocomplete="off" spellcheck="false">
      <p class="chart-objects-readonly" data-copy="readOnly" hidden></p>
    </div>
    <div class="chart-objects-batch" hidden>
      <div class="chart-objects-selection">
        <label><input id="chart-objects-select-visible" type="checkbox"> <span data-batch-copy="选择当前筛选结果"></span></label>
        <div class="chart-objects-history" role="group">
          <button type="button" class="button subtle" data-batch-history="undo" data-copy="undo"></button>
          <button type="button" class="button subtle" data-batch-history="redo" data-copy="redo"></button>
        </div>
      </div>
      <div class="chart-objects-selection-details" hidden>
        <p id="chart-objects-selected-count"></p>
        <button type="button" class="button subtle" data-batch-clear data-batch-copy="清除选择"></button>
        <p class="chart-objects-selected-outside" hidden></p>
      </div>
      <div class="chart-objects-batch-actions" role="group" hidden>
        ${batchActions.map((action) => `<button type="button" class="button subtle" data-batch-action="${action}" data-copy="${action}"></button>`).join('')}
        <button type="button" class="button subtle" data-group-action="create" data-batch-copy="创建分组"></button>
        <button type="button" class="button subtle" data-group-action="assign" data-batch-copy="移动所选画线"></button>
      </div>
      <p class="chart-objects-batch-status" role="status" aria-atomic="true" hidden></p>
    </div>
    <form id="chart-objects-group-form" class="chart-objects-group-form" aria-labelledby="chart-objects-group-title" hidden novalidate>
      <h3 id="chart-objects-group-title"></h3>
      <label class="chart-objects-group-name"><span data-batch-copy="分组名称"></span>
        <input id="chart-objects-group-name" maxlength="80" autocomplete="off" type="text">
      </label>
      <label class="chart-objects-group-parent"><span></span><select id="chart-objects-group-parent"></select></label>
      <p class="chart-objects-group-status" role="status"></p>
      <div class="chart-objects-group-form-actions">
        <button type="button" class="button subtle" data-group-cancel data-copy="cancel"></button>
        <button type="submit" class="button primary" data-group-submit data-copy="save"></button>
      </div>
    </form>
    <p class="chart-objects-empty" role="status" hidden></p>
    <ul class="chart-objects-list" aria-labelledby="chart-objects-title"></ul>
    <form class="chart-objects-edit" aria-labelledby="chart-object-properties-title" aria-describedby="chart-object-properties-target" hidden>
      <div class="chart-objects-edit-heading">
        <h3 id="chart-object-properties-title" data-copy="edit"></h3>
        <p id="chart-object-properties-target"></p>
      </div>
      <div class="chart-objects-name">
        <label data-copy="name" for="chart-object-name"></label>
        <input id="chart-object-name" type="text" maxlength="80" autocomplete="off">
      </div>
      <div class="chart-objects-text" hidden>
        <label data-copy="text" for="chart-object-text"></label>
        <textarea id="chart-object-text" rows="3" aria-describedby="chart-object-text-hint"></textarea>
        <p id="chart-object-text-hint" data-copy="textHint"></p>
        <p id="chart-object-text-status" role="status" aria-live="polite" aria-atomic="true"></p>
      </div>
      <fieldset class="chart-objects-position" hidden>
        <legend data-copy="prices"></legend>
        <div class="chart-objects-position-prices">
          ${positionLevels.map((level) => `<div>
            <label data-copy="${level}" for="chart-object-position-${level}"></label>
            <input id="chart-object-position-${level}" type="number" step="any" autocomplete="off" aria-describedby="chart-object-position-status">
          </div>`).join('')}
        </div>
        <p id="chart-object-position-status" role="status" aria-live="polite" aria-atomic="true"></p>
      </fieldset>
      <div class="chart-objects-color">
        <label data-copy="color" for="chart-object-color"></label>
        <input id="chart-object-color" type="color">
        <label><input id="chart-object-theme" type="checkbox"> <span data-copy="themeColor"></span></label>
      </div>
      <div class="chart-objects-stroke">
        <div>
          <label data-copy="lineWidth" for="chart-object-width"></label>
          <select id="chart-object-width">
            <option value="" data-copy="toolDefault"></option>
            ${widths.map((width) => `<option value="${width}">${width} px</option>`).join('')}
          </select>
        </div>
        <div>
          <label data-copy="lineStyle" for="chart-object-style"></label>
          <select id="chart-object-style">
            <option value="" data-copy="toolDefault"></option>
            ${styles.map((style) => `<option value="${style}" data-copy="${style}"></option>`).join('')}
          </select>
        </div>
      </div>
      <label class="chart-objects-caption">
        <input id="chart-object-caption" type="checkbox"> <span data-copy="showCaption"></span>
      </label>
      <div class="chart-objects-preview" aria-hidden="true">
        <span class="chart-object-swatch"></span><span class="chart-objects-preview-caption"></span>
      </div>
      <details class="chart-objects-visibility">
        <summary><span data-copy="periodVisibility"></span> <span class="chart-object-period-summary"></span></summary>
        <div class="chart-object-period-fields">
          <div class="chart-object-period-actions">
            <button type="button" class="button subtle" data-copy="allPeriods"></button>
            <button type="button" class="button subtle" data-copy="onlyCurrentPeriod"></button>
          </div>
          <fieldset class="chart-object-period-bands" aria-describedby="chart-object-period-status">
            <legend data-copy="periodBands"></legend>
            <div>${drawingPeriodBands.map((band) => `<label><input type="checkbox" value="${band}"> <span data-copy="${band}"></span></label>`).join('')}</div>
          </fieldset>
          <div class="chart-object-period-bounds">
            <div><label for="chart-object-period-from" data-copy="shortestPeriod"></label>
              <input id="chart-object-period-from" type="text" autocomplete="off" spellcheck="false" placeholder="30s" aria-describedby="chart-object-period-hint chart-object-period-status"></div>
            <div><label for="chart-object-period-through" data-copy="longestPeriod"></label>
              <input id="chart-object-period-through" type="text" autocomplete="off" spellcheck="false" placeholder="1D" aria-describedby="chart-object-period-hint chart-object-period-status"></div>
          </div>
          <p id="chart-object-period-hint" data-copy="periodHint"></p>
          <p id="chart-object-period-status" role="status" aria-live="polite" aria-atomic="true"></p>
        </div>
      </details>
      <div class="chart-objects-edit-actions">
        <button type="button" class="button subtle" data-copy="cancel"></button>
        <button type="submit" class="button primary" data-copy="save"></button>
      </div>
    </form>`;
  document.body.append(panel);

  const title = panel.querySelector<HTMLElement>('#chart-objects-title')!;
  const symbol = panel.querySelector<HTMLElement>('.chart-objects-symbol')!;
  const search = panel.querySelector<HTMLInputElement>('#chart-objects-search')!;
  const readOnly = panel.querySelector<HTMLElement>('.chart-objects-readonly')!;
  const batchPanel = panel.querySelector<HTMLElement>('.chart-objects-batch')!;
  const selectVisible = panel.querySelector<HTMLInputElement>('#chart-objects-select-visible')!;
  const selectionDetails = panel.querySelector<HTMLElement>('.chart-objects-selection-details')!;
  const selectedCount = panel.querySelector<HTMLElement>('#chart-objects-selected-count')!;
  const selectedOutside = panel.querySelector<HTMLElement>('.chart-objects-selected-outside')!;
  const clearSelection = panel.querySelector<HTMLButtonElement>('[data-batch-clear]')!;
  const batchHistory = panel.querySelector<HTMLElement>('.chart-objects-history')!;
  const undoButton = panel.querySelector<HTMLButtonElement>('[data-batch-history="undo"]')!;
  const redoButton = panel.querySelector<HTMLButtonElement>('[data-batch-history="redo"]')!;
  const batchTools = panel.querySelector<HTMLElement>('.chart-objects-batch-actions')!;
  const batchButtons = [...batchTools.querySelectorAll<HTMLButtonElement>('[data-batch-action]')];
  const createGroup = batchTools.querySelector<HTMLButtonElement>('[data-group-action="create"]')!;
  const assignGroup = batchTools.querySelector<HTMLButtonElement>('[data-group-action="assign"]')!;
  const batchStatus = panel.querySelector<HTMLElement>('.chart-objects-batch-status')!;
  const groupForm = panel.querySelector<HTMLFormElement>('#chart-objects-group-form')!;
  const groupTitle = groupForm.querySelector<HTMLElement>('#chart-objects-group-title')!;
  const groupName = groupForm.querySelector<HTMLInputElement>('#chart-objects-group-name')!;
  const groupParent = groupForm.querySelector<HTMLSelectElement>('#chart-objects-group-parent')!;
  const groupStatus = groupForm.querySelector<HTMLElement>('.chart-objects-group-status')!;
  const empty = panel.querySelector<HTMLElement>('.chart-objects-empty')!;
  const list = panel.querySelector<HTMLUListElement>('.chart-objects-list')!;
  const form = panel.querySelector<HTMLFormElement>('.chart-objects-edit')!;
  const target = panel.querySelector<HTMLElement>('#chart-object-properties-target')!;
  const name = panel.querySelector<HTMLInputElement>('#chart-object-name')!;
  const textProperties = panel.querySelector<HTMLElement>('.chart-objects-text')!;
  const textBody = panel.querySelector<HTMLTextAreaElement>('#chart-object-text')!;
  const textStatus = panel.querySelector<HTMLElement>('#chart-object-text-status')!;
  const positionProperties = panel.querySelector<HTMLFieldSetElement>('.chart-objects-position')!;
  const positionEntry = panel.querySelector<HTMLInputElement>('#chart-object-position-entry')!;
  const positionTarget = panel.querySelector<HTMLInputElement>('#chart-object-position-target')!;
  const positionStop = panel.querySelector<HTMLInputElement>('#chart-object-position-stop')!;
  const positionInputs = [positionEntry, positionTarget, positionStop] as const;
  const positionStatus = panel.querySelector<HTMLElement>('#chart-object-position-status')!;
  const color = panel.querySelector<HTMLInputElement>('#chart-object-color')!;
  const useTheme = panel.querySelector<HTMLInputElement>('#chart-object-theme')!;
  const width = panel.querySelector<HTMLSelectElement>('#chart-object-width')!;
  const style = panel.querySelector<HTMLSelectElement>('#chart-object-style')!;
  const caption = panel.querySelector<HTMLInputElement>('#chart-object-caption')!;
  const strokeFields = form.querySelector<HTMLElement>('.chart-objects-stroke')!;
  const captionField = form.querySelector<HTMLElement>('.chart-objects-caption')!;
  const preview = form.querySelector<HTMLElement>('.chart-objects-preview')!;
  const previewStroke = form.querySelector<HTMLElement>('.chart-object-swatch')!;
  const previewCaption = form.querySelector<HTMLElement>('.chart-objects-preview-caption')!;
  const visibility = form.querySelector<HTMLDetailsElement>('.chart-objects-visibility')!;
  const visibilitySummary = visibility.querySelector<HTMLElement>('.chart-object-period-summary')!;
  const visibilityStatus = visibility.querySelector<HTMLElement>('#chart-object-period-status')!;
  const periodFrom = visibility.querySelector<HTMLInputElement>('#chart-object-period-from')!;
  const periodThrough = visibility.querySelector<HTMLInputElement>('#chart-object-period-through')!;
  const bandControls = [...visibility.querySelectorAll<HTMLInputElement>('.chart-object-period-bands input')];
  const allPeriods = visibility.querySelector<HTMLButtonElement>('[data-copy="allPeriods"]')!;
  const currentPeriod = visibility.querySelector<HTMLButtonElement>('[data-copy="onlyCurrentPeriod"]')!;
  let editing: ChartDrawingObject | undefined;
  let editingSymbol: string | undefined;
  let textError: 'textInvalid' | 'textChanged' | undefined;
  let positionError: PositionError | undefined;
  let periodError: PeriodError | undefined;
  let rendered = '';
  let returnFocus: HTMLElement | undefined;
  let unsubscribe: (() => void) | undefined;
  let options = primary;
  let context: DrawingContext = {};
  let rangeAnchor: string | undefined;
  let selectionSymbol: string | undefined;
  let batchFeedback: { message: string; count?: number } | undefined;
  const collapsedGroups = readCollapsedGroups();
  const collapsedSearchGroups = new Set<string>();
  let groupMenu: string | undefined;
  let groupEdit: GroupEdit | undefined;
  let groupEditorOpener: { action: string; id?: string } | undefined;

  const readWidth = () => widths.find((value) => String(value) === width.value);
  const readStyle = () => styles.find((value) => value === style.value);

  function groupMap(snapshot: ChartDrawingObjectSnapshot) {
    return new Map((snapshot.groups ?? []).map((group) => [group.id, group]));
  }

  function visibleItems(snapshot: ChartDrawingObjectSnapshot) {
    const query = searchText(search.value);
    if (!query) return snapshot.items;
    const groups = groupMap(snapshot);
    return snapshot.items.filter((item) => searchText(`${item.name ?? ''} ${item.label} ${item.kind} ${item.text ?? ''} ${
      groupAncestors(item.groupId, groups).map(({ name }) => name).join(' ')
    }`).includes(query));
  }

  function showBatchFeedback(message?: string, count?: number) {
    batchFeedback = message ? { message, count } : undefined;
    paintBatchFeedback();
  }

  function paintBatchFeedback() {
    batchStatus.hidden = !batchFeedback;
    batchStatus.textContent = batchFeedback ? t(batchFeedback.message, { count: batchFeedback.count ?? 0 }) : '';
  }

  function selectMany(id: string, range: boolean) {
    const snapshot = options.readObjects();
    if (!snapshot.editable) return;
    const visible = [...list.querySelectorAll<HTMLElement>('[data-object-id]')]
      .filter((row) => !row.closest('[hidden]')).map((row) => row.dataset.objectId!);
    const index = visible.indexOf(id);
    if (index < 0) return;
    const selected = new Set(snapshot.items.filter((item) => item.selected).map((item) => item.id));
    const anchor = rangeAnchor === undefined ? -1 : visible.indexOf(rangeAnchor);
    if (range && anchor >= 0) {
      for (const itemId of visible.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)) selected.add(itemId);
    } else {
      rangeAnchor = id;
      if (!range && selected.has(id)) selected.delete(id);
      else selected.add(id);
    }
    showBatchFeedback();
    options.selectObjects([...selected]);
    render();
  }

  function selectAllVisible(checked: boolean) {
    const snapshot = options.readObjects();
    if (!snapshot.editable) return;
    const visible = new Set(visibleItems(snapshot).map((item) => item.id));
    const selected = snapshot.items.filter((item) => visible.has(item.id) ? checked : item.selected);
    rangeAnchor = undefined;
    showBatchFeedback();
    options.selectObjects(selected.map((item) => item.id));
    render();
  }

  function drawBatch(snapshot: ChartDrawingObjectSnapshot, matches: readonly ChartDrawingObject[]) {
    const targets = matches.filter((item) => item.selected).map((item) => item.id);
    const outside = snapshot.items.filter((item) => item.selected).length - targets.length;
    batchPanel.hidden = !snapshot.editable;
    selectVisible.disabled = !matches.length;
    selectVisible.checked = matches.length > 0 && targets.length === matches.length;
    selectVisible.indeterminate = targets.length > 0 && targets.length < matches.length;
    undoButton.disabled = !snapshot.canUndo;
    redoButton.disabled = !snapshot.canRedo;
    selectionDetails.hidden = targets.length + outside === 0;
    selectedCount.textContent = t('已选择 {count} 个画线对象', { count: targets.length });
    selectedOutside.hidden = !outside;
    selectedOutside.textContent = t('{count} 个已选对象在当前筛选之外', { count: outside });
    batchTools.hidden = targets.length === 0;
    createGroup.disabled = !targets.length || snapshot.groups.length >= maxDrawingGroups;
    assignGroup.disabled = !targets.length || !snapshot.groups.length;
    for (const button of batchButtons) {
      button.disabled = !targets.length || !options.canApplyObjectBatch(button.dataset.batchAction as ChartDrawingBatchAction, targets);
    }
  }

  function applyBatch(action: ChartDrawingBatchAction) {
    if (!canOpen()) return;
    const snapshot = options.readObjects();
    if (!snapshot.editable) return;
    const selected = visibleItems(snapshot).filter((item) => item.selected).map((item) => item.id);
    if (!selected.length || !options.canApplyObjectBatch(action, selected)) return;
    const focused = document.activeElement;
    const count = options.applyObjectBatch(action, selected);
    if (!count) return;
    if (action === 'duplicate') {
      const outside = snapshot.items.filter((item) => item.selected && !selected.includes(item.id));
      if (outside.length) {
        const copies = options.readObjects().items.filter((item) => item.selected);
        options.selectObjects([...copies, ...outside].map((item) => item.id));
      }
    }
    rangeAnchor = undefined;
    showBatchFeedback('已处理 {count} 个画线对象。', count);
    render();
    if (focused instanceof HTMLButtonElement && batchTools.contains(focused) && (focused.disabled || batchTools.hidden)) {
      (undoButton.disabled ? search : undoButton).focus({ preventScroll: true });
    }
  }

  function moveHistory(action: DrawingHistory) {
    if (!canOpen() || !options.readObjects().editable) return;
    const focused = document.activeElement;
    const changed = action === 'undo' ? options.undoDrawing() : options.redoDrawing();
    if (!changed) return;
    rangeAnchor = undefined;
    showBatchFeedback(action === 'undo' ? '已撤销画线操作。' : '已重做画线操作。');
    render();
    if (focused instanceof HTMLButtonElement && batchHistory.contains(focused) && focused.disabled) {
      ([undoButton, redoButton].find((button) => !button.disabled) ?? search).focus({ preventScroll: true });
    }
  }

  function editableObject(snapshot: ChartDrawingObjectSnapshot, id: string) {
    return snapshot.editable ? snapshot.items.find((item) => item.id === id && !item.locked) : undefined;
  }

  function describeTarget(item: ChartDrawingObject) {
    const description = item.name && item.name !== item.label ? `${item.name} · ${item.label}` : item.label;
    if (target.textContent !== description) target.textContent = target.title = description;
  }

  function updatePreview() {
    if (!editing) return;
    color.disabled = useTheme.checked;
    if (editing.kind === 'text') return;
    strokePreview(previewStroke, useTheme.checked ? undefined : color.value, readWidth(), readStyle() ?? toolLineStyle(editing));
    previewCaption.textContent = caption.checked ? name.value.trim() : '';
    previewCaption.hidden = !previewCaption.textContent;
  }

  function paintTextStatus(error = textError) {
    textError = error;
    textStatus.textContent = error ? label(error) : '';
    if (error === 'textInvalid') textBody.setAttribute('aria-invalid', 'true');
    else textBody.removeAttribute('aria-invalid');
    textBody.setAttribute('aria-describedby', error ? `chart-object-text-hint ${textStatus.id}` : 'chart-object-text-hint');
  }

  function paintPositionStatus(error = positionError) {
    positionError = error;
    positionStatus.textContent = error ? label(error) : '';
    for (const input of positionInputs) {
      const invalid = error === 'positionInvalidPrice' ? !Number.isFinite(input.valueAsNumber)
        : error === 'positionInvalidLong' || error === 'positionInvalidShort';
      if (invalid) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  function paintVisibilityStatus() {
    const restricted = periodFrom.value.trim() || periodThrough.value.trim() || bandControls.some((input) => !input.checked);
    visibilitySummary.textContent = label(restricted ? 'limitedPeriods' : 'allPeriods');
    visibilityStatus.textContent = periodError ? label(periodError) : '';
  }

  function setPeriodError(error?: PeriodError, invalid: readonly HTMLInputElement[] = []) {
    periodError = error;
    for (const field of [periodFrom, periodThrough, bandControls[0]]) {
      if (invalid.includes(field)) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
    }
    paintVisibilityStatus();
    if (error) visibility.open = true;
    invalid[0]?.focus();
  }

  function writeVisibilityDraft(rule?: DrawingVisibility) {
    periodFrom.value = formatDrawingPeriod(rule?.from);
    periodThrough.value = formatDrawingPeriod(rule?.through);
    for (const input of bandControls) input.checked = rule?.bands?.includes(input.value as DrawingPeriodBand) ?? true;
    if (periodError !== 'periodChanged') setPeriodError();
    else paintVisibilityStatus();
  }

  function refreshCurrentPeriod(interval?: number) {
    const value = parseDrawingPeriod(interval);
    const caption = label('onlyCurrentPeriod');
    currentPeriod.disabled = value === undefined;
    currentPeriod.textContent = value === undefined ? caption : `${caption} · ${formatDrawingPeriod(value)}`;
  }

  function focusEdit() {
    const field = !positionProperties.hidden ? positionEntry : editing?.kind === 'text' ? textBody : name;
    field.focus({ preventScroll: true });
  }

  function edit(item: ChartDrawingObject, symbol?: string, interval?: number) {
    editing = item;
    editingSymbol = symbol;
    describeTarget(item);
    name.value = item.name ?? '';
    textBody.value = item.text ?? '';
    const isText = item.kind === 'text';
    textProperties.hidden = textBody.disabled = !isText;
    strokeFields.hidden = captionField.hidden = preview.hidden = isText;
    const isPosition = item.kind === 'long-position' || item.kind === 'short-position';
    positionProperties.hidden = positionProperties.disabled = !isPosition;
    form.noValidate = isPosition;
    const prices = item.position;
    positionEntry.value = prices ? String(prices.entry) : '';
    positionTarget.value = prices ? String(prices.target) : '';
    positionStop.value = prices ? String(prices.stop) : '';
    positionError = undefined;
    paintPositionStatus();
    textError = undefined;
    paintTextStatus();
    color.value = item.color ?? chartPalette().line;
    useTheme.checked = !item.color;
    width.value = item.lineWidth === undefined ? '' : String(item.lineWidth);
    style.value = item.lineStyle ?? '';
    caption.checked = item.showCaption === true;
    visibility.open = false;
    periodError = undefined;
    writeVisibilityDraft(item.visibility);
    refreshCurrentPeriod(interval);
    updatePreview();
    form.hidden = false;
    form.scrollTop = 0;
    focusEdit();
  }

  function rowControl(id: string, action: string) {
    const row = [...list.querySelectorAll<HTMLElement>('[data-object-id]')]
      .find((element) => element.dataset.objectId === id && !element.closest('[hidden]'));
    return row?.querySelector<HTMLButtonElement | HTMLInputElement>(`[data-action="${action}"]:not(:disabled)`);
  }

  function finishEdit(restoreFocus = false) {
    const id = editing?.id;
    editing = undefined;
    editingSymbol = undefined;
    textError = undefined;
    textBody.value = '';
    positionError = undefined;
    periodError = undefined;
    for (const input of positionInputs) input.value = '';
    form.hidden = true;
    if (restoreFocus && id) (rowControl(id, 'edit') ?? search).focus({ preventScroll: true });
  }

  function objectRow(item: ChartDrawingObject, editable: boolean) {
    const row = document.createElement('li');
    row.dataset.objectId = item.id;
    row.dataset.selected = String(item.selected);
    row.dataset.visible = String(!item.hidden && !item.outsidePeriod);
    if (item.outsidePeriod) row.dataset.outsidePeriod = '';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'chart-object-check';
    checkbox.dataset.action = 'batch-select';
    checkbox.checked = item.selected;
    checkbox.disabled = !editable;
    checkbox.setAttribute('aria-label', t('选择画线 {name}', { name: item.name || item.label }));
    checkbox.onclick = (event) => selectMany(item.id, event.shiftKey);
    checkbox.onkeydown = (event) => {
      if (event.key !== ' ' || !event.shiftKey || event.isComposing) return;
      event.preventDefault();
      selectMany(item.id, true);
    };
    const heading = document.createElement('button');
    heading.type = 'button';
    heading.onclick = (event) => {
      if (event.shiftKey || event.metaKey || event.ctrlKey) selectMany(item.id, event.shiftKey);
      else {
        rangeAnchor = item.id;
        showBatchFeedback();
        options.selectObject(item.id);
      }
    };
    heading.className = 'chart-object-heading';
    heading.dataset.action = 'select';
    heading.setAttribute('aria-pressed', String(item.selected));
    heading.title = label(item.hidden || item.outsidePeriod ? 'select' : 'autoSelect');
    const swatch = document.createElement('span');
    swatch.className = 'chart-object-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    if (item.kind === 'text') {
      swatch.dataset.textDrawing = '';
      swatch.textContent = 'T';
    }
    strokePreview(swatch, item.color, item.lineWidth, item.lineStyle ?? toolLineStyle(item));
    const summary = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = item.name || item.label;
    summary.append(title);
    if (item.kind === 'text' && item.text) {
      const detail = document.createElement('small');
      detail.className = 'chart-object-text-preview';
      detail.textContent = item.text;
      detail.title = item.text;
      summary.append(detail);
    } else if (item.name) {
      const detail = document.createElement('small');
      detail.textContent = item.label;
      summary.append(detail);
    }
    if (item.outsidePeriod) {
      const badge = document.createElement('small');
      badge.className = 'chart-object-period-badge';
      badge.textContent = label('outsidePeriod');
      summary.append(badge);
    }
    heading.append(swatch, summary);

    const tools = document.createElement('div');
    tools.className = 'chart-object-actions';
    function tool(action: string, key: CopyKey, enabled: boolean, run: () => void) {
      const control = button(label(key), run);
      control.dataset.action = action;
      control.disabled = !enabled;
      control.setAttribute('aria-label', `${label(key)} · ${item.name || item.label}`);
      tools.append(control);
    }
    const unlocked = editable && !item.locked;
    tool('visibility', item.hidden ? 'show' : 'hide', unlocked, () => options.updateObject(item.id, { hidden: !item.hidden }));
    tool('lock', item.locked ? 'unlock' : 'lock', editable, () => options.updateObject(item.id, { locked: !item.locked }));
    tool('edit', 'edit', unlocked, () => { openProperties(item.id, options, context); });
    tool('remove', 'remove', unlocked, () => options.removeObject(item.id));
    row.append(checkbox, heading, tools);
    return row;
  }

  function groupControl(id: string, action: string) {
    const group = [...list.querySelectorAll<HTMLElement>('[data-object-group-id]')]
      .find((element) => element.dataset.objectGroupId === id && !element.closest('[hidden]'));
    const controls = group?.querySelectorAll<HTMLButtonElement>(`:scope > .chart-object-group-header [data-group-action="${action}"]:not(:disabled)`);
    return controls && [...controls].find((control) => !control.closest('[hidden]'));
  }

  function collapseSet() { return searchText(search.value) ? collapsedSearchGroups : collapsedGroups; }

  function rememberGroupExpansion() {
    try { workspaceStorage.setItem(collapsedGroupsKey, JSON.stringify([...collapsedGroups])); }
    catch { /* The current session can still expand and collapse groups. */ }
  }

  function groupTree(groups: readonly ChartDrawingGroup[], matches: readonly ChartDrawingObject[]) {
    const nodes = new Map<string, GroupNode>(groups.map((group) => [group.id, { group, children: [], items: [], members: [] }]));
    const roots: GroupNode[] = [];
    const ungrouped: ChartDrawingObject[] = [];
    for (const node of nodes.values()) {
      const parent = node.group.parentId && nodes.get(node.group.parentId);
      (parent ? parent.children : roots).push(node);
    }
    for (const item of matches) {
      let node = item.groupId ? nodes.get(item.groupId) : undefined;
      if (node) node.items.push(item);
      else ungrouped.push(item);
      while (node) {
        node.members.push(item);
        node = node.group.parentId ? nodes.get(node.group.parentId) : undefined;
      }
    }
    return { roots, ungrouped };
  }

  function groupRow(node: GroupNode, editable: boolean, depth = 0): HTMLLIElement {
    const { group: { id, name }, members, children, items } = node;
    const row = document.createElement('li');
    row.className = 'chart-object-group';
    row.dataset.objectGroupId = id;
    const head = document.createElement('div');
    head.className = 'chart-object-group-header';
    const collapsed = collapseSet().has(id);
    const content = document.createElement('ul');
    content.id = `drawing-group-${id}`;
    content.className = 'chart-object-group-children';
    content.style.setProperty('--drawing-group-indent', depth < 4 ? '7px' : '0px');
    content.hidden = collapsed;
    const disclosure = button(name, () => {
      const set = collapseSet();
      if (collapsed) set.delete(id);
      else set.add(id);
      if (set === collapsedGroups) rememberGroupExpansion();
      if (!collapsed) groupMenu = undefined;
      render();
    });
    disclosure.className = 'chart-object-group-title';
    disclosure.dataset.groupAction = 'collapse';
    disclosure.setAttribute('aria-controls', content.id);
    disclosure.setAttribute('aria-expanded', String(!collapsed));
    disclosure.setAttribute('aria-label', t(collapsed ? '展开分组 {name}' : '折叠分组 {name}', { name }));
    const count = document.createElement('span');
    count.className = 'chart-object-group-count';
    count.textContent = String(members.length);
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'chart-object-check';
    check.dataset.groupAction = 'select';
    check.setAttribute('aria-label', t('选择分组 {name} 的筛选结果', { name }));
    check.disabled = !editable;
    const selected = members.filter((item) => item.selected).length;
    check.checked = selected > 0 && selected === members.length;
    check.indeterminate = selected > 0 && selected < members.length;
    check.onchange = () => {
      const current = options.readObjects();
      if (!current.editable) return;
      const groups = groupMap(current);
      const ids = new Set(visibleItems(current).filter((item) => groupAncestors(item.groupId, groups).some((parent) => parent.id === id))
        .map((item) => item.id));
      const next = current.items.filter((item) => ids.has(item.id) ? check.checked : item.selected);
      rangeAnchor = undefined;
      showBatchFeedback();
      options.selectObjects(next.map((item) => item.id));
    };
    head.append(disclosure, count, check);
    if (editable) {
      const actionLabel = t('{name} 的分组操作', { name });
      const menu = document.createElement('div');
      menu.className = 'chart-object-group-actions';
      menu.setAttribute('role', 'group');
      menu.setAttribute('aria-label', actionLabel);
      menu.hidden = groupMenu !== id;
      const more = button('⋯', () => {
        groupMenu = groupMenu === id ? undefined : id;
        render();
      });
      more.dataset.groupAction = 'options';
      more.title = actionLabel;
      more.setAttribute('aria-label', actionLabel);
      more.setAttribute('aria-expanded', String(!menu.hidden));
      for (const action of ['rename', 'move', 'ungroup'] as const) {
        const control = button(t(action === 'ungroup' ? '解散分组' : groupTitles[action]), () => {
          if (action !== 'ungroup') { openGroupEdit({ action, group: node.group }); return; }
          if (!canOpen() || !options.ungroupObjectGroup(id)) return;
          groupMenu = undefined;
          showBatchFeedback('分组已解散，画线保留。');
          render();
        });
        control.dataset.groupAction = action;
        menu.append(control);
      }
      head.append(more, menu);
    }
    row.append(head, content);
    if (!collapsed) content.append(...children.filter((child) => child.members.length).map((child) => groupRow(child, editable, depth + 1)),
      ...items.map((item) => objectRow(item, editable)));
    return row;
  }

  function groupEditorLabels() {
    if (!groupEdit) return;
    groupTitle.textContent = t(groupTitles[groupEdit.action]);
    groupParent.parentElement!.querySelector('span')!.textContent = t(groupEdit.action === 'assign' ? '目标分组' : '所在分组');
    const root = groupParent.options[0];
    if (root) root.textContent = t(groupEdit.action === 'assign' ? '未分组' : '顶层');
  }

  function openGroupEdit(edit: GroupEdit) {
    if (!canOpen()) return;
    const snapshot = options.readObjects();
    if (!snapshot.editable) return;
    finishEdit();
    groupEdit = edit;
    groupEditorOpener = { action: edit.action, id: 'group' in edit ? edit.group.id : undefined };
    const needsName = edit.action === 'create' || edit.action === 'rename';
    groupName.parentElement!.hidden = !needsName;
    groupName.value = edit.action === 'rename' ? edit.group.name : '';
    groupName.removeAttribute('aria-invalid');
    groupParent.parentElement!.hidden = edit.action === 'rename';
    const byId = groupMap(snapshot);
    const candidates = snapshot.groups.filter(({ id }) => edit.action !== 'move' || canMoveDrawingGroup(snapshot.groups, edit.group.id, id));
    groupParent.replaceChildren(new Option('', ''), ...candidates.map(({ id }) => new Option(
      groupAncestors(id, byId).reverse().map(({ name }) => name).join(' / '), id,
    )));
    groupParent.value = edit.action === 'move' ? edit.group.parentId ?? '' : '';
    groupEditorLabels();
    groupStatus.textContent = '';
    groupForm.hidden = false;
    (needsName ? groupName : groupParent).focus({ preventScroll: true });
    if (needsName) groupName.select();
  }

  function finishGroupEdit(restoreFocus = false) {
    const opener = groupEditorOpener;
    groupEdit = groupEditorOpener = undefined;
    groupForm.hidden = true;
    if (!restoreFocus || !opener) return;
    const control = opener.id ? groupControl(opener.id, opener.action) ?? groupControl(opener.id, 'options')
      : opener.action === 'create' ? createGroup : assignGroup;
    (control && !control.disabled && !control.closest('[hidden]') ? control : search).focus({ preventScroll: true });
  }

  function revealGroup(id: string | undefined, snapshot: ChartDrawingObjectSnapshot) {
    const set = collapseSet();
    let changed = false;
    for (const group of groupAncestors(id, groupMap(snapshot))) changed = set.delete(group.id) || changed;
    if (changed && set === collapsedGroups) rememberGroupExpansion();
  }

  function render() {
    if (panel.hidden) return;
    const snapshot = options.readObjects();
    const query = searchText(search.value);
    if (snapshot.symbol !== selectionSymbol) {
      selectionSymbol = snapshot.symbol;
      rangeAnchor = groupMenu = undefined;
      collapsedSearchGroups.clear();
      finishGroupEdit();
      showBatchFeedback();
    }
    const signature = JSON.stringify([snapshot, query, getLocale(), [...collapseSet()], groupMenu]);
    if (signature === rendered) return;
    rendered = signature;
    if (editing) {
      const current = snapshot.symbol === editingSymbol && editableObject(snapshot, editing.id);
      if (current) { describeTarget(current); refreshCurrentPeriod(snapshot.interval); }
      else finishEdit(form.contains(document.activeElement));
    }

    const focused = document.activeElement as HTMLElement | null;
    const focusedRow = focused?.closest<HTMLElement>('[data-object-id]');
    const focusedId = focusedRow?.dataset.objectId;
    const focusedIndex = focusedRow ? [...list.querySelectorAll('[data-object-id]')].indexOf(focusedRow) : -1;
    const focusedGroup = focused?.closest<HTMLElement>('[data-object-group-id]')?.dataset.objectGroupId;
    const action = focused?.dataset.action;
    const groupAction = focused?.dataset.groupAction;
    const matches = visibleItems(snapshot);
    const { roots, ungrouped } = groupTree(snapshot.groups, matches);
    symbol.textContent = snapshot.symbol ?? '';
    symbol.hidden = !snapshot.symbol;
    readOnly.hidden = snapshot.editable;
    empty.hidden = matches.length > 0;
    empty.textContent = matches.length ? '' : label(query && snapshot.items.length ? 'noMatch' : 'empty');
    drawBatch(snapshot, matches);
    list.replaceChildren(...roots.filter((node) => node.members.length).map((node) => groupRow(node, snapshot.editable)),
      ...ungrouped.map((item) => objectRow(item, snapshot.editable)));
    if (focusedId && action) {
      const remaining = list.querySelectorAll<HTMLElement>('[data-object-id]');
      const fallback = remaining[Math.min(focusedIndex, remaining.length - 1)]?.dataset.objectId;
      const target = rowControl(focusedId, action) ?? rowControl(focusedId, 'select')
        ?? (focusedGroup ? groupControl(focusedGroup, 'collapse') : undefined)
        ?? (fallback ? rowControl(fallback, action) ?? rowControl(fallback, 'select') : undefined) ?? search;
      target.focus({ preventScroll: true });
    } else if (focusedGroup && groupAction) {
      (groupControl(focusedGroup, groupAction) ?? groupControl(focusedGroup, 'collapse') ?? search).focus({ preventScroll: true });
    }
  }

  function localize() {
    for (const node of panel.querySelectorAll<HTMLElement>('[data-copy]')) node.textContent = label(node.dataset.copy as CopyKey);
    for (const node of panel.querySelectorAll<HTMLElement>('[data-batch-copy]')) node.textContent = t(node.dataset.batchCopy!);
    batchTools.setAttribute('aria-label', t('画线批量操作'));
    batchHistory.setAttribute('aria-label', t('画线操作历史'));
    for (const button of batchButtons) button.setAttribute('aria-label', t(batchLabels[button.dataset.batchAction as ChartDrawingBatchAction]));
    paintBatchFeedback();
    groupEditorLabels();
    if (context.slot !== undefined) title.textContent = `${label('title')} · ${t('副图 {slot}', { slot: context.slot })}`;
    search.placeholder = label('search');
    name.placeholder = label('nameHint');
    paintTextStatus();
    paintPositionStatus();
    paintVisibilityStatus();
    if (editing) refreshCurrentPeriod(options.readObjects().interval);
    render();
  }

  function canOpen() { return !launcher.disabled && !document.querySelector('dialog[open]'); }

  function show(source: ChartObjectsOptions, nextContext: DrawingContext) {
    const switched = panel.hidden || options !== source;
    if (switched) {
      unsubscribe?.();
      finishEdit();
      finishGroupEdit();
      rendered = '';
      rangeAnchor = selectionSymbol = groupMenu = undefined;
      collapsedSearchGroups.clear();
      showBatchFeedback();
      options = source;
      context = nextContext;
      const active = document.activeElement;
      returnFocus = context.opener ?? (active instanceof HTMLElement && !panel.contains(active) && active !== document.body ? active : launcher);
      search.value = '';
      panel.hidden = false;
      unsubscribe = source.subscribeObjects(render);
    } else {
      context = { ...context, ...nextContext };
      if (nextContext.opener) returnFocus = nextContext.opener;
    }
    launcher.setAttribute('aria-expanded', String(options === primary));
    localize();
  }

  function open(source = primary, nextContext: DrawingContext = {}) {
    if (!canOpen()) return;
    show(source, nextContext);
    search.focus({ preventScroll: true });
  }

  function openProperties(id: string, source = primary, nextContext: DrawingContext = {}): boolean {
    if (!canOpen()) return false;
    const snapshot = source.readObjects();
    if (!editableObject(snapshot, id)) return false;
    show(source, nextContext);
    const fresh = source.readObjects();
    const item = editableObject(fresh, id);
    if (!item || fresh.symbol !== snapshot.symbol) return false;
    finishGroupEdit();
    if (!visibleItems(fresh).some((candidate) => candidate.id === id)) {
      search.value = '';
      collapsedSearchGroups.clear();
    }
    revealGroup(item.groupId, fresh);
    render();
    if (editing?.id === id) focusEdit();
    else edit(item, fresh.symbol, fresh.interval);
    return true;
  }

  function close() {
    if (panel.hidden) return;
    const restoreFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    unsubscribe?.();
    unsubscribe = undefined;
    finishEdit();
    finishGroupEdit();
    rendered = '';
    if (restoreFocus) (returnFocus?.isConnected ? returnFocus : launcher).focus({ preventScroll: true });
    returnFocus = undefined;
    context = {};
    options = primary;
  }

  launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', panel.id);
  launcher.addEventListener('click', () => panel.hidden || options !== primary ? open() : close());
  panel.querySelector('[data-copy="close"]')!.addEventListener('click', close);
  search.addEventListener('input', () => {
    rangeAnchor = groupMenu = undefined;
    collapsedSearchGroups.clear();
    finishGroupEdit();
    showBatchFeedback();
    render();
  });
  selectVisible.onchange = () => selectAllVisible(selectVisible.checked);
  clearSelection.onclick = () => {
    rangeAnchor = undefined;
    showBatchFeedback();
    options.selectObjects([]);
    render();
    (selectVisible.disabled ? search : selectVisible).focus({ preventScroll: true });
  };
  for (const button of batchButtons) button.onclick = () => applyBatch(button.dataset.batchAction as ChartDrawingBatchAction);
  for (const [action, control] of [['create', createGroup], ['assign', assignGroup]] as const) {
    control.onclick = () => {
      const ids = visibleItems(options.readObjects()).filter((item) => item.selected).map(({ id }) => id);
      if (ids.length) openGroupEdit({ action, ids });
    };
  }
  groupForm.querySelector<HTMLButtonElement>('[data-group-cancel]')!.onclick = () => finishGroupEdit(true);
  groupForm.addEventListener('input', () => {
    groupStatus.textContent = '';
    groupName.removeAttribute('aria-invalid');
  });
  groupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const edit = groupEdit;
    if (!edit || !canOpen()) return;
    const snapshot = options.readObjects();
    if (!snapshot.editable) { finishGroupEdit(true); return; }
    const title = drawingGroupName(groupName.value);
    if ((edit.action === 'create' || edit.action === 'rename') && !title) {
      groupStatus.textContent = t('请输入分组名称。');
      groupName.setAttribute('aria-invalid', 'true');
      groupName.focus();
      return;
    }
    const parent = groupParent.value || undefined;
    if (edit.action !== 'rename' && parent && !snapshot.groups.some(({ id }) => id === parent)) {
      groupParent.querySelector<HTMLOptionElement>('option:checked')?.remove();
      groupStatus.textContent = t('目标分组已更改，请重新选择。');
      groupParent.focus();
      return;
    }
    let id = parent;
    let message: string;
    let changed: boolean;
    switch (edit.action) {
      case 'create':
        id = options.createObjectGroup(title!, edit.ids, parent);
        changed = Boolean(id);
        message = '分组已创建。';
        break;
      case 'assign':
        changed = options.assignObjectGroup(edit.ids, parent);
        message = '画线已移动至所选位置。';
        break;
      case 'rename':
      case 'move': {
        id = edit.group.id;
        const current = snapshot.groups.find((group) => group.id === id);
        if (current && (edit.action === 'rename' ? current.name === title : current.parentId === parent)) {
          finishGroupEdit(true);
          return;
        }
        changed = edit.action === 'rename' ? options.renameObjectGroup(id, title!) : options.moveObjectGroup(id, parent);
        message = edit.action === 'rename' ? '分组已重命名。' : '分组已移动。';
        break;
      }
    }
    if (!changed) { groupStatus.textContent = t('当前无法更新这项分组。'); return; }
    finishGroupEdit();
    groupMenu = rangeAnchor = undefined;
    const updated = options.readObjects();
    if (edit.action !== 'rename') {
      if (searchText(search.value) && id && !visibleItems(updated).some((item) =>
        groupAncestors(item.groupId, groupMap(updated)).some((group) => group.id === id))) search.value = '';
      revealGroup(id, updated);
    }
    showBatchFeedback(message);
    render();
    (id && groupControl(id, 'collapse') || search).focus({ preventScroll: true });
  });
  undoButton.onclick = () => moveHistory('undo');
  redoButton.onclick = () => moveHistory('redo');
  form.addEventListener('input', updatePreview);
  form.addEventListener('change', updatePreview);
  textBody.addEventListener('input', () => {
    if (textError === 'textInvalid') { textError = undefined; paintTextStatus(); }
  });
  positionProperties.addEventListener('input', () => {
    if (positionError !== 'positionChanged') { positionError = undefined; paintPositionStatus(); }
  });
  visibility.addEventListener('input', () => {
    if (periodError !== 'periodChanged') setPeriodError();
    else paintVisibilityStatus();
  });
  allPeriods.addEventListener('click', () => writeVisibilityDraft());
  currentPeriod.addEventListener('click', () => {
    const snapshot = options.readObjects();
    if (!editing || snapshot.symbol !== editingSymbol || !editableObject(snapshot, editing.id)) return;
    const interval = parseDrawingPeriod(snapshot.interval);
    if (interval !== undefined) writeVisibilityDraft({ from: interval, through: interval });
  });
  form.querySelector('[data-copy="cancel"]')!.addEventListener('click', () => finishEdit(true));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!editing || !canOpen()) return;
    const id = editing.id;
    const snapshot = options.readObjects();
    const current = snapshot.symbol === editingSymbol ? editableObject(snapshot, id) : undefined;
    if (!current || current.kind !== editing.kind) {
      finishEdit(true);
      return;
    }
    const patch: ChartDrawingObjectPatch = {};
    const nextName = name.value.trim();
    const nextColor = useTheme.checked ? '' : color.value;
    if (nextName !== (editing.name ?? '')) patch.name = nextName;
    if (nextColor !== (editing.color ?? '')) patch.color = nextColor;
    if (editing.kind === 'text') {
      const nextText = normalizeChartText(textBody.value);
      if (nextText === undefined) { paintTextStatus('textInvalid'); textBody.focus(); return; }
      if (nextText !== editing.text && nextText !== current.text) {
        if (current.text !== editing.text) { paintTextStatus('textChanged'); return; }
        patch.text = nextText;
      }
    } else {
      const nextWidth = readWidth();
      const nextStyle = readStyle();
      if (nextWidth !== editing.lineWidth) patch.lineWidth = nextWidth ?? null;
      if (nextStyle !== editing.lineStyle) patch.lineStyle = nextStyle ?? null;
      if (caption.checked !== (editing.showCaption === true)) patch.showCaption = caption.checked;
    }
    if (editing.kind === 'long-position' || editing.kind === 'short-position') {
      const missing = positionInputs.find((input) => !Number.isFinite(input.valueAsNumber));
      if (missing) { paintPositionStatus('positionInvalidPrice'); missing.focus(); return; }
      const prices: PositionPrices = {
        entry: positionEntry.valueAsNumber,
        target: positionTarget.valueAsNumber,
        stop: positionStop.valueAsNumber,
      };
      if (!positionMetrics(editing.kind, prices)) {
        paintPositionStatus(editing.kind === 'long-position' ? 'positionInvalidLong' : 'positionInvalidShort');
        if (!positionProperties.contains(document.activeElement)) positionEntry.focus();
        return;
      }
      if (!samePositionPrices(prices, editing.position) && !samePositionPrices(prices, current.position)) {
        if (!samePositionPrices(current.position, editing.position)) { paintPositionStatus('positionChanged'); return; }
        patch.position = prices;
      }
    }
    const from = parseDrawingPeriod(periodFrom.value);
    const through = parseDrawingPeriod(periodThrough.value);
    const invalid = [[periodFrom, from], [periodThrough, through]] as const;
    const invalidBounds = invalid.flatMap(([field, limit]) => field.value.trim() && limit === undefined ? [field] : []);
    if (invalidBounds.length) { setPeriodError('badPeriod', invalidBounds); return; }
    if (from !== undefined && through !== undefined && from > through) {
      setPeriodError('badPeriodOrder', [periodFrom, periodThrough]);
      return;
    }
    const bands = bandControls.filter((input) => input.checked).map((input) => input.value as DrawingPeriodBand);
    if (!bands.length) { setPeriodError('emptyPeriodBands', [bandControls[0]]); return; }
    const proposedVisibility = { from, through, bands };
    if (!drawingVisibilityHasIntervals(proposedVisibility)) {
      setPeriodError('disjointPeriodRange', [from === undefined ? periodThrough : periodFrom]);
      return;
    }
    const nextVisibility = readDrawingVisibility(proposedVisibility);
    if (!sameDrawingVisibility(nextVisibility, editing.visibility) && !sameDrawingVisibility(nextVisibility, current.visibility)) {
      if (!sameDrawingVisibility(current.visibility, editing.visibility)) { setPeriodError('periodChanged'); return; }
      patch.visibility = nextVisibility ?? null;
    }
    finishEdit();
    if (Object.keys(patch).length) options.updateObject(id, patch);
    (rowControl(id, 'edit') ?? search).focus({ preventScroll: true });
  });
  panel.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (editing) finishEdit(true);
      else if (groupEdit) finishGroupEdit(true);
      else if (groupMenu) { groupMenu = undefined; render(); }
      else close();
      return;
    }
    if (event.altKey || (event.target instanceof Element && event.target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]'))) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === 'a' && !event.shiftKey) {
      event.preventDefault();
      selectAllVisible(true);
    } else if (command && (key === 'z' || key === 'y')) {
      event.preventDefault();
      if (!event.repeat) moveHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    } else if (!command && !event.shiftKey && event.key === 'Delete') {
      event.preventDefault();
      if (!event.repeat) applyBatch('remove');
    }
  });
  onLocaleChange(localize);
  localize();
  return { open, openProperties, close, activeSlot: () => panel.hidden ? undefined : context.slot };
}
