import type { ChartContextGroup, ChartPlotPoint } from './chart-context-menu';
import { readDrawingVisibility, sameDrawingVisibility, type DrawingVisibility } from './chart-drawing-visibility';
import type { ChartDrawingBatchAction, ChartDrawingObject, ChartDrawingObjectSnapshot, createChartTools } from './chart-tools';
import { t } from './i18n';

type DrawingTools = ReturnType<typeof createChartTools>;

const batchMenuItems: readonly [ChartDrawingBatchAction, string][] = [
  ['duplicate', '复制所选画线'],
  ['hide', '隐藏所选画线'],
  ['show', '显示所选画线'],
  ['lock', '锁定所选画线'],
  ['unlock', '解锁所选画线'],
  ['remove', '删除所选画线'],
];

export function createChartDrawingMenu(readTools: () => DrawingTools | undefined,
  openProperties: (tools: DrawingTools, id: string) => boolean, enabled = () => true) {
  const activeTools = () => enabled() ? readTools() : undefined;

  function edit(tools: DrawingTools, drawing: ChartDrawingObject) {
    if (drawing.locked) return false;
    tools.selectObject(drawing.id, { locate: false });
    return openProperties(tools, drawing.id);
  }

  function batchActions(tools: DrawingTools, snapshot: ChartDrawingObjectSnapshot, ids: readonly string[]): ChartContextGroup {
    const selected = new Set(ids);
    return {
      label: t('已选择 {count} 个画线对象', { count: ids.length }),
      actions: batchMenuItems.map(([action, label]) => ({
        label: t(label), disabled: !tools.canApplyObjectBatch(action, ids),
        run: () => {
          if (activeTools() !== tools || tools.isInteracting()) return;
          const current = tools.readObjects();
          if (!current.editable || current.symbol !== snapshot.symbol || current.interval !== snapshot.interval) return;
          const selection = current.items.filter((item) => item.selected);
          if (selection.length === ids.length && selection.every((item) => selected.has(item.id))) {
            tools.applyObjectBatch(action, ids);
          }
        },
      })),
    };
  }

  return {
    objectActions(point?: ChartPlotPoint): ChartContextGroup | undefined {
      const tools = activeTools();
      const drawing = tools?.contextDrawing(point);
      if (!tools || !drawing) return;
      const { id, locked } = drawing;
      const snapshot = tools.readObjects();
      const { editable, interval } = snapshot;
      const selectedIds = snapshot.items.filter((item) => item.selected).map((item) => item.id);
      if (selectedIds.length > 1 && selectedIds.includes(id)) return batchActions(tools, snapshot, selectedIds);
      const canEdit = editable && !locked;
      tools.selectObject(id, { locate: false });

      // A second chart can change the shared drawing while this menu is open.
      const onCurrent = (run: (current: ChartDrawingObject) => void) => () => {
        if (activeTools() !== tools || tools.isInteracting()) return;
        const { items, editable: writable } = tools.readObjects();
        const current = items.find((item) => item.id === id && !item.hidden && !item.outsidePeriod);
        if (writable && current) run(current);
      };

      const visibilityPresets: [string, DrawingVisibility | null][] = typeof interval === 'number' && Number.isSafeInteger(interval) && interval > 0
        ? [['仅当前周期', { from: interval, through: interval }], ['当前周期及更短', { through: interval }],
          ['当前周期及更长', { from: interval }], ['所有周期可见', null]]
        : [['所有周期可见', null]];

      return {
        label: drawing.name || drawing.label,
        actions: [
          { label: t('属性'), disabled: !canEdit, run: onCurrent((current) => { edit(tools, current); }) },
          { label: t('复制画线'), disabled: !tools.canDuplicateObject(id), run: onCurrent(() => tools.duplicateObject(id)) },
          { label: t('隐藏此画线'), disabled: !canEdit, run: onCurrent(() => tools.updateObject(id, { hidden: true })) },
          { label: t(locked ? '解锁此画线' : '锁定此画线'), disabled: !editable,
            run: onCurrent(() => tools.updateObject(id, { locked: !locked })) },
          ...visibilityPresets.map(([label, rule]) => {
            const normalized = readDrawingVisibility(rule);
            return {
              label: t(label), disabled: !canEdit || sameDrawingVisibility(normalized, drawing.visibility),
              run: onCurrent(() => {
                if (tools.readObjects().interval === interval) tools.updateObject(id, { visibility: normalized ?? null });
              }),
            };
          }),
          { label: t('删除此画线'), disabled: !canEdit, run: onCurrent(() => tools.removeObject(id)) },
        ],
      };
    },
    onPlotDoubleClick(point: ChartPlotPoint) {
      const tools = activeTools();
      const drawing = tools?.contextDrawing(point);
      return Boolean(tools && drawing && tools.readObjects().editable && edit(tools, drawing));
    },
  };
}
