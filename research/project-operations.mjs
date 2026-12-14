import { projectTools, hostTools } from './project-contract.mjs';
import { projectStore, projectKey, fail } from './project-store.mjs';

function validateScope(p) {
  const symbols = new Set(p.members.map((m) => m.symbol));
  if (
    symbols.size !== p.members.length ||
    p.factors.some(
      (f) => new Set(f.symbols).size !== f.symbols.length || f.symbols.some((symbol) => !symbols.has(symbol)),
    )
  )
    fail('invalid_project_scope');
}

function revise(p, entry, { factor, remove_asset, ...scope }) {
  if (remove_asset) {
    const i =
      p.assets?.findIndex(
        (a) => a.kind === remove_asset.kind && a.id === remove_asset.id && a.revision === remove_asset.revision,
      ) ?? -1;
    if (i < 0) fail('reference_unavailable');
    entry.removed_asset = p.assets.splice(i, 1)[0];
    return { removed_asset: remove_asset };
  }
  if (!factor) {
    const symbols = new Set(scope.members.map((m) => m.symbol));
    if (p.factors.some((f) => f.symbols.some((s) => !symbols.has(s)))) fail('factor_scope_conflict');
    Object.assign(p, scope);
    validateScope(p);
    return {};
  }
  const previous = p.factors.find((f) => f.id === factor.id);
  if (factor.id && !previous) fail('reference_unavailable');
  const next = { ...factor, id: previous?.id ?? projectKey('factor'), revision: (previous?.revision ?? 0) + 1 };
  if (previous) p.factors[p.factors.indexOf(previous)] = next;
  else p.factors.push(next);
  if (p.factors.length > 100) fail('project_limit');
  validateScope(p);
  Object.assign(entry, {
    section: 'factors',
    factor: next,
    target_key: 'factor:' + next.id + ':' + next.revision,
  });
  return { factor_id: next.id, factor_revision: next.revision };
}

// A project pins a version, never a mutable draft head. References to results
// carry the exact inputs used by the experiment or run.
function inputsFor(target, role, resolved) {
  if (target.kind === 'material') return [];
  const refs = [];
  const draft = target.kind === 'draft' ? target.id : resolved.draft_id;
  const revision =
    target.kind === 'draft'
      ? target.revision
      : target.kind === 'experiment'
        ? resolved.revision
        : resolved.draft_revision;
  const snapshot = target.kind === 'snapshot' ? target.id : resolved.snapshot_id;
  if (draft && revision)
    refs.push({
      kind: 'draft',
      id: draft,
      revision,
      role,
      name: resolved.draft_name ?? resolved.name,
      hash: resolved.source_hash,
    });
  if (snapshot)
    refs.push({
      kind: 'snapshot',
      id: snapshot,
      role,
      symbol: resolved.symbol,
      period: resolved.period,
      hash: resolved.data_hash,
    });
  return refs;
}
function changeProject(method, args, resolved) {
  return (p, entry, lookup, find) => {
    const { project_id, expected_revision, request_id, factor, ...rest } = args;
    if (factor) {
      if (!find('factor:' + factor.id + ':' + factor.revision)) fail('reference_unavailable');
      entry.factor = factor;
    }
    switch (method) {
      case 'create_research_project':
        return revise(p, entry, rest);
      case 'revise_research_project':
        return revise(p, entry, args.change);
      case 'set_project_archived':
        p.status = args.archived ? 'archived' : 'active';
        return { status: p.status };
      case 'link_project_evidence': {
        const { target, role } = rest;
        if (target.kind === 'material' && lookup(target.id).section !== 'materials') fail('reference_unavailable');
        Object.assign(entry, {
          section: 'links',
          target,
          role,
          target_key: target.kind + ':' + target.id,
          relation: 'reference',
          assets: inputsFor(target, role, resolved),
          symbol: resolved?.symbol,
          label: resolved?.name,
        });
        return { link_id: entry.id, relation: 'reference' };
      }
      case 'append_project_note': {
        if (rest.previous_id && lookup(rest.previous_id).section !== 'notes') fail('reference_unavailable');
        const evidence = rest.evidence.map(lookup);
        if (
          ['rejected', 'supported'].includes(rest.verdict) &&
          !evidence.some((e) => e.target?.kind === 'run' || (e.section === 'studies' && e.result))
        )
          fail('missing_run_evidence');
        Object.assign(entry, { section: 'notes', ...rest });
        return { note_id: entry.id };
      }
      case 'collect_project_article': {
        const { kind, article_id, content_hash, symbol } = rest;
        const base = ['longbridge', kind, symbol, article_id].join(':');
        const previous = find(base);
        const duplicate = find(base + ':' + content_hash);
        if (duplicate) fail('duplicate_material');
        Object.assign(entry, {
          section: 'materials',
          ...rest,
          source: 'longbridge',
          usage: 'reference',
          target_key: base,
          version: (previous?.version ?? 0) + 1,
          previous_id: previous?.id,
        });
        return { material_id: entry.id };
      }
      default:
        fail('unsupported_project_method');
    }
  };
}

export function createProjectOperations({ directory, actor = 'host', resolve }) {
  const store = projectStore(directory);
  async function dispatch(method, input) {
    const schema = projectTools[method]?.inputSchema ?? (actor === 'host' && hostTools[method]);
    if (!schema) fail('forbidden');
    const parsed = schema.safeParse(input);
    if (!parsed.success) fail('invalid_project_input');
    const args = parsed.data;
    if (method === 'list_research_projects') return store.list(args);
    if (method === 'get_research_project') {
      const page = store.read(args);
      for (const item of page.items) {
        if (item.section !== 'links') continue;
        try {
          if (item.target.kind === 'material') store.entry(args.project_id, item.target.id);
          else {
            const current = await resolve(item.target);
            if (current.counts) item.counts = current.counts;
          }
          item.available = true;
        } catch {
          item.available = false;
        }
      }
      return page;
    }
    if (method === 'set_project_permission') return store.permit(args);
    if (actor === 'agent') {
      const permissions = store.permissions();
      if (!(args.project_id ? permissions.write_projects.includes(args.project_id) : permissions.create))
        fail('forbidden');
    }
    let resolved;
    if (method === 'link_project_evidence' && args.target.kind !== 'material') {
      const receipt = store.receipt(method, args, actor);
      if (receipt) return receipt;
      try {
        resolved = await resolve(args.target);
      } catch {
        fail('reference_unavailable');
      }
    }
    return store.commit(method, args, actor, changeProject(method, args, resolved));
  }
  const names = [...Object.keys(projectTools), ...(actor === 'host' ? Object.keys(hostTools) : [])];
  return {
    project_permissions: () => store.permissions(),
    ...Object.fromEntries(names.map((name) => [name, (args) => dispatch(name, args)])),
  };
}
