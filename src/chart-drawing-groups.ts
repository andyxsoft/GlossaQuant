export interface ChartDrawingGroup {
  id: string;
  name: string;
  parentId?: string;
}

export const maxDrawingGroups = 100;

export function drawingGroupName(value: unknown) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value)) return;
  return Array.from(value.trim()).slice(0, 80).join('') || undefined;
}

function groupId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/u.test(value);
}

export function readDrawingGroups(value: unknown): ChartDrawingGroup[] {
  const groups = new Map<string, ChartDrawingGroup>();
  if (Array.isArray(value)) for (const item of value) {
    if (groups.size >= maxDrawingGroups) break;
    if (!item || typeof item !== 'object' || !groupId(item.id) || groups.has(item.id)) continue;
    const name = drawingGroupName(item.name);
    if (name) groups.set(item.id, { id: item.id, name, parentId: groupId(item.parentId) ? item.parentId : undefined });
  }
  // Keep existing membership and break only the parent link that closes a cycle.
  for (const group of groups.values()) {
    const visited = new Set([group.id]);
    let child = group;
    while (child.parentId !== undefined) {
      const parent = groups.get(child.parentId);
      if (!parent || visited.has(parent.id)) {
        child.parentId = undefined;
        break;
      }
      visited.add(parent.id);
      child = parent;
    }
  }
  return [...groups.values()];
}

export function pruneDrawingGroups(groups: ChartDrawingGroup[], items: readonly { groupId?: string }[]) {
  if (!groups.length) return groups;
  const byId = new Map(groups.map((group) => [group.id, group]));
  const used = new Set<string>();
  for (const item of items) {
    let id = item.groupId;
    while (id !== undefined && !used.has(id)) {
      const group = byId.get(id);
      if (!group) break;
      used.add(id);
      id = group.parentId;
    }
  }
  return used.size === groups.length ? groups : groups.filter(({ id }) => used.has(id));
}

export function canMoveDrawingGroup(groups: readonly ChartDrawingGroup[], id: string, parentId?: string) {
  if (parentId === undefined) return true;
  const byId = new Map(groups.map((group) => [group.id, group]));
  const visited = new Set([id]);
  let next: string | undefined = parentId;
  while (next !== undefined) {
    const parent = byId.get(next);
    if (!parent || visited.has(next)) return false;
    visited.add(next);
    next = parent.parentId;
  }
  return true;
}
