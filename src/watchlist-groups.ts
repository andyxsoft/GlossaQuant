import './watchlist-groups.css';
import { workspaceStorage,compareWatchlists } from './workspace-storage';
import { watchlistsKey } from './symbols';
import {
  mergeSymbols, readWatchlists, saveWatchlists, type WatchlistGroup, type WatchlistItem, type WatchlistSort, type Watchlists,
} from './symbols';
import { onLocaleChange, t } from './i18n';

type GroupAction = 'create' | 'rename' | 'duplicate' | 'delete';
type SectionAction = 'create' | 'rename' | 'delete';
export type WatchlistTool = 'import' | 'export' | 'columns' | 'alerts';

const actionNames: Record<GroupAction, string> = {
  create: '新建列表', rename: '重命名', duplicate: '复制列表', delete: '删除列表',
};
const sectionActions: Record<SectionAction, string> = { create: '新建分组', rename: '重命名分组', delete: '删除分组' };

function comparableName(name: string): string {
  return name.normalize('NFKC').toLowerCase();
}

export function watchlistGroupName({ id, name }: Pick<WatchlistGroup, 'id' | 'name'>) {
  return id === 'default' && name === '我的自选' ? t('我的自选') : name;
}

export function createWatchlistGroups(
  header: HTMLElement,
  onListChange: (message: string) => void,
  openTool: (tool: WatchlistTool, opener: HTMLElement, sectionId?: string) => void,
  onMembershipChange?: (lists: Watchlists) => void,
) {
  let state = readWatchlists();
  let saved = workspaceStorage.getItem(watchlistsKey);
  const active = () => state.groups.find((group) => group.id === state.activeId)!;

  const chooser = document.createElement('select');
  chooser.className = 'watchlist-group-select';
  chooser.setAttribute('aria-label', '切换自选列表');
  const manage = document.createElement('button');
  manage.type = 'button';
  manage.className = 'button subtle watchlist-group-manage';
  manage.setAttribute('aria-label', '管理自选列表');
  manage.setAttribute('aria-haspopup', 'dialog');
  manage.title = '管理自选列表';
  manage.textContent = '⋯';
  header.firstElementChild?.classList.add('sr-only');
  header.prepend(chooser, manage);

  const dialog = document.querySelector<HTMLDialogElement>('#watchlist-group-dialog')!;

  const select = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const title = select('h2');
  const description = select('.watchlist-group-description');
  description.dataset.i18nIgnore = '';
  const menu = select('.watchlist-group-menu');
  const sectionMenu = select('.watchlist-section-menu');
  const manualOrder = select<HTMLButtonElement>('[data-manual-order]');
  const form = select<HTMLFormElement>('form');
  const field = select('.watchlist-group-field');
  const fieldName = select('.watchlist-group-field span');
  const input = select<HTMLInputElement>('#watchlist-group-name');
  const error = select('.watchlist-group-error');
  const back = select<HTMLButtonElement>('[data-group-back]');
  const submit = select<HTMLButtonElement>('[type="submit"]');
  const close = select<HTMLButtonElement>('.symbol-close');
  let action: GroupAction | 'undo' = 'create';
  let beforeDelete: typeof state | undefined;
  let sectionAction: SectionAction | undefined;
  let sectionId: string | undefined;
  let dialogOpener: HTMLElement = manage;
  let pendingTool: { tool: WatchlistTool; sectionId?: string } | undefined;

  function renderChooser() {
    chooser.replaceChildren(...state.groups.map((group) => new Option(watchlistGroupName(group), group.id)));
    chooser.value = state.activeId;
  }

  function saveState() {
    saveWatchlists(state);
    saved=workspaceStorage.getItem(watchlistsKey);
    onMembershipChange?.(state);
  }

  function changeLists(message: string) {
    saveState();
    renderChooser();
    onListChange(message);
  }

  function showMenu() {
    sectionAction = sectionId = undefined;
    title.textContent = '管理自选列表';
    description.textContent = `${watchlistGroupName(active())} · ${t('{count} 个标的', { count: active().items.length })}`;
    menu.hidden = false;
    sectionMenu.hidden = true;
    form.hidden = true;
    manualOrder.hidden = !active().sort;
  }

  function showSectionMenu() {
    const section = active().sections?.find((item) => item.id === sectionId);
    if (!section) return;
    sectionAction = undefined;
    title.textContent = '管理分组';
    description.textContent = section.name;
    menu.hidden = true;
    sectionMenu.hidden = false;
    form.hidden = true;
  }

  function availableName(base: string) {
    const names = new Set(state.groups.map((group) => comparableName(group.name)));
    let name = base.slice(0, 40);
    let index = 2;
    while (names.has(comparableName(name))) {
      const suffix = ` ${index++}`;
      name = base.slice(0, 40 - suffix.length) + suffix;
    }
    return name;
  }

  function nextId() {
    return crypto.randomUUID();
  }

  function showAction(next: GroupAction, opener: HTMLButtonElement) {
    sectionAction = undefined;
    action = next;
    title.textContent = actionNames[next];
    menu.hidden = true;
    sectionMenu.hidden = true;
    form.hidden = false;
    back.textContent = '返回';
    error.hidden = true;
    field.hidden = next === 'delete';
    fieldName.textContent = '列表名称';
    description.textContent = next === 'delete'
      ? t('删除「{name}」及其中的 {count} 个自选标的？', { name: watchlistGroupName(active()), count: active().items.length }) : '';
    submit.textContent = next === 'delete' ? '确认删除' : next === 'rename' ? '保存名称' : next === 'duplicate' ? '创建副本' : '创建';
    submit.classList.toggle('watchlist-group-danger', next === 'delete');
    input.value = next === 'rename' ? active().name
      : next === 'duplicate' ? availableName(`${active().name.slice(0, 36)} 副本`) : '';
    back.onclick = () => { showMenu(); opener.focus(); };
    if (next === 'delete') back.focus();
    else { input.focus(); input.select(); }
  }

  function showSectionAction(next: SectionAction, opener: HTMLButtonElement) {
    const section = active().sections?.find((item) => item.id === sectionId);
    if (next !== 'create' && !section) return;
    sectionAction = next;
    title.textContent = sectionActions[next];
    description.textContent = next === 'delete' ? t('删除「{name}」后，其中的标的会移到未分组。', { name: section!.name }) : '';
    menu.hidden = true;
    sectionMenu.hidden = true;
    form.hidden = false;
    field.hidden = next === 'delete';
    fieldName.textContent = '分组名称';
    error.hidden = true;
    input.value = next === 'rename' ? section!.name : '';
    back.textContent = '返回';
    back.onclick = () => { if (sectionId) showSectionMenu(); else showMenu(); opener.focus(); };
    submit.textContent = next === 'delete' ? '确认删除' : next === 'rename' ? '保存名称' : '创建';
    submit.classList.toggle('watchlist-group-danger', next === 'delete');
    if (next === 'delete') back.focus();
    else { input.focus(); input.select(); }
  }

  function submitSection(next: SectionAction) {
    const current = active();
    const sections = current.sections ?? [];
    const section = sections.find((item) => item.id === sectionId);
    const name = input.value.trim();
    if (next === 'delete' && section) {
      const moved = current.items.filter((item) => item.sectionId === section.id);
      const items = [...current.items.filter((item) => item.sectionId !== section.id),
        ...moved.map((item) => ({ ...item, sectionId: undefined }))];
      updateActive({ sections: sections.filter((item) => item.id !== section.id), items });
      onListChange(t('已删除分组「{name}」', { name: section.name }));
    } else if (next !== 'delete') {
      const duplicate = sections.some((item) => (next !== 'rename' || item.id !== sectionId)
        && comparableName(item.name) === comparableName(name));
      if (!name || duplicate) {
        error.textContent = name ? '已有同名分组，请换一个名称。' : '请输入分组名称。';
        error.hidden = false;
        input.focus();
        return;
      }
      if (next === 'create') {
        updateActive({ sections: [...sections, { id: crypto.randomUUID(), name, collapsed: false }] });
        onListChange(t('已创建分组「{name}」', { name }));
      } else if (section) {
        updateActive({ sections: sections.map((item) => item.id === section.id ? { ...item, name } : item) });
        onListChange(t('已重命名分组为「{name}」', { name }));
      }
    }
    dialog.close();
  }

  chooser.addEventListener('change', () => {
    const activeId = chooser.value;
    if (!state.groups.some((group) => group.id === activeId)) return;
    state = { ...state, activeId };
    changeLists(t('已切换到「{name}」', { name: watchlistGroupName(active()) }));
  });

  manage.addEventListener('click', () => {
    if (document.querySelector('dialog[open]')) return;
    dialogOpener = manage;
    showMenu();
    dialog.showModal();
    menu.querySelector('button')?.focus();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    beforeDelete = undefined;
    const sectionManage = sectionId ? header.closest('.watchlist')
      ?.querySelector<HTMLButtonElement>(`.watchlist-section-header[data-watchlist-section="${CSS.escape(sectionId)}"] .watchlist-section-manage`) : undefined;
    const opener = dialogOpener.isConnected ? dialogOpener : sectionManage ?? manage;
    opener.focus();
    if (pendingTool) {
      const { tool, sectionId: targetSectionId } = pendingTool;
      pendingTool = undefined;
      openTool(tool, opener, targetSectionId);
    }
  });
  for (const button of menu.querySelectorAll<HTMLButtonElement>('[data-group-action]')) {
    button.addEventListener('click', () => showAction(button.dataset.groupAction as GroupAction, button));
  }
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-watchlist-tool]')) {
    if (button.dataset.watchlistTool === 'alerts') button.hidden = !onMembershipChange;
    button.addEventListener('click', () => {
      pendingTool = { tool: button.dataset.watchlistTool as WatchlistTool, sectionId };
      dialog.close();
    });
  }
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-section-action]')) {
    button.addEventListener('click', () => showSectionAction(button.dataset.sectionAction as SectionAction, button));
  }
  manualOrder.addEventListener('click', () => {
    updateActive({ sort: undefined });
    onListChange(t('已恢复手动排序'));
    dialog.close();
  });
  input.addEventListener('input', () => { error.hidden = true; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sectionAction) { submitSection(sectionAction); return; }
    const current = active();
    if (action === 'undo') {
      if (!beforeDelete) return;
      state = beforeDelete;
      changeLists(t('已恢复「{name}」', { name: watchlistGroupName(active()) }));
      dialog.close();
      return;
    }
    if (action === 'delete') {
      beforeDelete = state;
      const remaining = state.groups.filter((group) => group.id !== current.id);
      const priorIndex = state.groups.indexOf(current);
      const fallback = { id: nextId(), name: '我的自选', items: [] };
      const groups = remaining.length ? remaining : [fallback];
      state = { groups, activeId: groups[Math.min(priorIndex, groups.length - 1)].id };
      changeLists(t('已删除「{name}」', { name: watchlistGroupName(current) }));
      action = 'undo';
      title.textContent = '自选列表已删除';
      description.textContent = t('「{name}」已移除。', { name: watchlistGroupName(current) });
      back.textContent = '完成';
      back.onclick = () => dialog.close();
      submit.textContent = '撤销删除';
      submit.classList.remove('watchlist-group-danger');
      back.focus();
      return;
    }

    const name = input.value.trim();
    const duplicate = state.groups.some((group) => (action !== 'rename' || group.id !== current.id)
      && comparableName(group.name) === comparableName(name));
    if (!name || duplicate) {
      error.textContent = name ? '已有同名列表，请换一个名称。' : '请输入列表名称。';
      error.hidden = false;
      input.focus();
      return;
    }
    if (action === 'rename') {
      state = { ...state, groups: state.groups.map((group) => group.id === current.id ? { ...group, name } : group) };
      changeLists(`已重命名为「${name}」`);
    } else {
      const group: WatchlistGroup = action === 'duplicate'
        ? { ...current, id: nextId(), name, items: [...current.items], sections: current.sections?.map((section) => ({ ...section })) }
        : { id: nextId(), name, items: [] };
      state = { activeId: group.id, groups: [...state.groups, group] };
      changeLists(`已创建「${name}」`);
    }
    dialog.close();
  });

  function updateActive(changes: Partial<Pick<WatchlistGroup, 'items' | 'sort' | 'sections'>>) {
    state = {
      ...state,
      groups: state.groups.map((group) => group.id === state.activeId ? { ...group, ...changes } : group),
    };
    saveState();
  }

  renderChooser();
  onLocaleChange(renderChooser);
  onMembershipChange?.(state);
  return {
    active,
    lists: () => state.groups,
    agentState() {
      if (saved!==workspaceStorage.getItem(watchlistsKey)) {
        state=readWatchlists();
        saved=workspaceStorage.getItem(watchlistsKey);
        renderChooser();
        onListChange('已刷新自选');
      }
      return state;
    },
    async agentReplace(before:Watchlists, next:Watchlists) {
      if(state!==before || !await compareWatchlists(watchlistsKey,saved,JSON.stringify(next)) || state!==before) return false;
      state=next;
      saved=workspaceStorage.getItem(watchlistsKey);
      renderChooser();
      onMembershipChange?.(state);
      onListChange('已更新自选');
      return true;
    },
    knownItems: () => mergeSymbols(active().items, ...state.groups.map((group) => group.items)),
    setItems: (items: WatchlistItem[]) => updateActive({ items }),
    setContents: (items: WatchlistItem[], sections: NonNullable<WatchlistGroup['sections']>) => updateActive({ items, sections }),
    setSort: (sort: WatchlistSort | undefined) => updateActive({ sort }),
    setSectionCollapsed(id: string, collapsed: boolean) {
      updateActive({ sections: active().sections?.map((section) => section.id === id ? { ...section, collapsed } : section) });
    },
    manageSection(id: string, opener: HTMLButtonElement) {
      if (document.querySelector('dialog[open]') || !active().sections?.some((section) => section.id === id)) return;
      sectionId = id;
      dialogOpener = opener;
      showSectionMenu();
      dialog.showModal();
      sectionMenu.querySelector<HTMLButtonElement>('button:not([hidden])')?.focus();
    },
  };
}
