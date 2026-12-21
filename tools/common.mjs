// Shared helpers: files, hashing, configuration, the Metabase API client, and the spec model.
// Node.js 22+, no packages.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC_VERSION = 'metabase-dashboard-spec/v1';
export const GRID_COLUMNS = 24;
export const DISPLAYS = new Set(['table', 'bar', 'line', 'area', 'row', 'pie', 'scalar', 'smartscalar', 'combo', 'pivot',
  'funnel', 'map', 'scatter', 'waterfall', 'progress', 'gauge', 'object', 'sankey', 'boxplot']);
export const VIRTUAL = ['heading', 'text', 'link', 'iframe'];
export const PARAMETER_TYPES = new Set(['number', 'text', 'date', 'boolean', 'category', 'id', 'temporal-unit',
  'date/single', 'date/range', 'date/relative', 'date/month-year', 'date/quarter-year', 'date/all-options',
  'location/city', 'location/state', 'location/zip_code', 'location/country',
  'string/=', 'string/!=', 'string/contains', 'string/does-not-contain', 'string/starts-with', 'string/ends-with',
  'number/=', 'number/!=', 'number/between', 'number/>=', 'number/<=', 'boolean/=']);
// Default dashcard sizes Metabase itself uses (w x h on the 24-column grid).
export const DEFAULT_SIZE = { scalar: [6, 3], smartscalar: [6, 3], gauge: [6, 4], progress: [6, 3], pie: [12, 8],
  table: [12, 9], pivot: [12, 9], object: [12, 9], waterfall: [14, 6], sankey: [16, 10], heading: [24, 1], text: [12, 3],
  link: [8, 1], iframe: [12, 6] };

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, path);
}
const canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, canonical(v[k])])) : v;
export const hash = (value) => createHash('sha256').update(JSON.stringify(canonical(value)) ?? 'undefined').digest('hex');
export const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'p';
export const titleCase = (s) => String(s).replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export function config(root = ROOT) {
  const env = { ...process.env };
  const path = resolve(root, '.env');
  if (existsSync(path)) for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

// ---------------------------------------------------------------------------------------------------------------
// Metabase API client. Auth: an API key (X-API-Key, recommended) or, for local tests, a session token.
export class Client {
  constructor(env = config()) {
    this.base = (env.MB_URL || '').replace(/\/+$/, '');
    this.key = env.MB_API_KEY || '';
    this.session = env.MB_SESSION_TOKEN || '';
    this.timeout = +(env.MB_TIMEOUT_MS || 300000);
  }
  async api(method, path, body) {
    if (!this.base || !(this.key || this.session)) throw new Error('Set MB_URL and MB_API_KEY in local .env or the environment.');
    const url = new URL(this.base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('MB_URL must be an HTTP(S) base URL without credentials, query or fragment.');
    }
    const res = await fetch(this.base + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(this.timeout),
      headers: { 'Content-Type': 'application/json',
        ...(this.key ? { 'X-API-Key': this.key } : { 'X-Metabase-Session': this.session }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await res.text();
    if (!res.ok) {
      // Metabase validation errors name fields, not data; anything else stays local.
      let detail = '';
      try { const j = JSON.parse(raw); if (j && typeof j === 'object' && j.errors) detail = ' ' + JSON.stringify(j.errors).slice(0, 400); } catch {}
      throw new Error(`Metabase ${method} ${path.split('?')[0]}: HTTP ${res.status}.${detail}`);
    }
    try { return raw ? JSON.parse(raw) : {}; } catch { return raw; }
  }
  // Run an ad hoc query. Returns { status, rows, ms, cols, error } and never the row values.
  async run(datasetQuery, parameters = []) {
    const started = Date.now();
    const res = await fetch(this.base + '/api/dataset', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeout),
      headers: { 'Content-Type': 'application/json', ...(this.key ? { 'X-API-Key': this.key } : { 'X-Metabase-Session': this.session }) },
      body: JSON.stringify({ ...datasetQuery, parameters }),
    });
    let j = {}; try { j = await res.json(); } catch {}
    const ms = Date.now() - started;
    if (j.status === 'completed') return { status: 'completed', rows: j.row_count ?? j.data?.rows?.length ?? 0, ms: j.running_time ?? ms,
      cols: (j.data?.cols || []).map(c => ({ name: c.name, base_type: c.base_type })), truncated: !!j.data?.rows_truncated };
    // A query error names SQL objects; it is shown so the query can be fixed, cut to one line.
    const error = String(j.error || j.message || `HTTP ${res.status}`).split('\n')[0].slice(0, 300);
    return { status: 'failed', rows: 0, ms, cols: [], error, error_type: j.error_type || null };
  }
  dashboard(id) { return this.api('GET', `/api/dashboard/${int(id, 'dashboard id')}`); }
  card(id) { return this.api('GET', `/api/card/${int(id, 'card id')}`); }
  async identity() {
    const p = await this.api('GET', '/api/session/properties');
    const site = p['site-uuid-for-version-info-fetching'] || p['site-uuid'] || p['analytics-uuid'] || null;
    const version = p.version?.tag || null;
    if (!version) throw new Error('Metabase identity could not be read from /api/session/properties.');
    return { base: this.base, site, version };
  }
  url(kind, id) { return `${this.base}/${kind}/${id}`; }
}
export const int = (v, what = 'id') => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`Expected a positive integer ${what}, got ${JSON.stringify(v)}.`);
  return n;
};

// ---------------------------------------------------------------------------------------------------------------
// The spec: a small, readable description of one dashboard that a person or an AI model writes.
// See docs/spec.md. compile() turns it into Metabase API payloads; lint() checks it without a server.

export function loadSpec(value) {
  const s = value?.spec === SPEC_VERSION ? value : value?.candidate?.spec || null;
  if (!s) throw new Error(`Expected a dashboard spec with "spec": "${SPEC_VERSION}".`);
  return s;
}
export const isVirtual = (c) => VIRTUAL.some(k => c[k] !== undefined);
export const virtualKind = (c) => VIRTUAL.find(k => c[k] !== undefined);
export const tabKey = (spec, c) => c.layout?.tab ?? spec.tabs?.[0]?.key ?? null;

const TAG_RE = /\{\{\s*([^}#\s][^}]*?)\s*\}\}/g;
// Variables used in SQL: {{name}}; snippets ({{snippet: x}}) and card refs ({{#12}}) are separate tag kinds.
export function sqlTags(sql) {
  const names = new Set();
  for (const m of String(sql).matchAll(TAG_RE)) if (!/^snippet:/i.test(m[1])) names.add(m[1]);
  return [...names];
}

// Normalise a template-tag map/list into Metabase's keyed form; resolve friendly field references.
export function templateTags(card, resolveField) {
  const raw = card.template_tags || {};
  const list = Array.isArray(raw) ? raw : Object.entries(raw).map(([name, t]) => ({ name, ...t }));
  const out = {};
  for (const t of list) {
    const name = t.name;
    const tag = { id: t.id || name, name, 'display-name': t['display-name'] || titleCase(name), type: t.type || 'text' };
    for (const [k, v] of Object.entries(t)) if (!['field', 'field_id', 'id', 'name', 'display-name', 'type'].includes(k)) tag[k] = v;
    if (tag.type === 'dimension' || tag.type === 'temporal-unit') {
      if (t.field_id !== undefined || t['field-id'] !== undefined) tag.dimension = ['field', {}, int(t.field_id ?? t['field-id'], 'field id')];
      else if (t.field !== undefined) {
        const id = resolveField?.(card, t.field);
        tag.dimension = ['field', {}, id ?? `UNRESOLVED:${t.field}`];
      }
      delete tag['field-id'];
      if (tag.type === 'dimension' && !tag['widget-type']) tag['widget-type'] = 'category';
    }
    out[name] = tag;
  }
  return out;
}

export function datasetQuery(card, spec, resolveDb, resolveField) {
  if (card.dataset_query) return structuredClone(card.dataset_query);
  const database = resolveDb ? resolveDb(card.database ?? spec.database) : (card.database ?? spec.database);
  const stage = { 'lib/type': 'mbql.stage/native', native: card.sql };
  const tags = templateTags(card, resolveField);
  if (Object.keys(tags).length) stage['template-tags'] = tags;
  return { 'lib/type': 'mbql/query', database, stages: [stage] };
}

export function nativeTags(card) {
  const dq = card.dataset_query;
  if (!dq) return null;
  const stage = dq.stages?.[0];
  const raw = stage?.['template-tags'] ?? dq.native?.['template-tags'];
  if (!raw) return {};
  return Array.isArray(raw) ? Object.fromEntries(raw.map(t => [t.name, t])) : raw;
}

// A dashboard filter's target on one card. Friendly: the template-tag name. Raw: a Metabase target array.
export function mappingTarget(card, value, tags) {
  if (Array.isArray(value)) return value;
  if (isVirtual(card)) return ['text-tag', value];
  const tag = tags?.[value];
  const kind = tag && ['dimension', 'temporal-unit'].includes(tag.type) ? 'dimension' : 'variable';
  return [kind, ['template-tag', value]];
}

export function cardPayload(card, spec, resolveDb, resolveField) {
  return {
    name: card.name, description: card.description ?? null, display: card.display,
    dataset_query: datasetQuery(card, spec, resolveDb, resolveField),
    visualization_settings: card.visualization_settings || {},
    ...(card.parameters ? { parameters: card.parameters } : {}),
  };
}

export function virtualSettings(card) {
  const kind = virtualKind(card);
  const vs = { ...(card.dashcard_settings || {}), virtual_card: { display: kind, archived: false, dataset_query: {}, visualization_settings: {} } };
  if (kind === 'heading' || kind === 'text') vs.text = card[kind];
  if (kind === 'link') vs.link = typeof card.link === 'string' ? { url: card.link } : card.link;
  if (kind === 'iframe') vs.iframe = card.iframe;
  return vs;
}

export function parameters(spec) {
  return (spec.parameters || []).map(p => ({ slug: slugify(p.name || p.id), ...p, id: p.id, name: p.name || titleCase(p.id), type: p.type || 'text' }));
}

// Dashcards for PUT /api/dashboard/:id. ids: { cards: key->card id, dashcards: key->dashcard id, tabs: key->tab id }.
export function dashcards(spec, ids, resolveDb, resolveField) {
  let next = -1;
  return spec.cards.map(c => {
    const L = c.layout || {};
    const tab = tabKey(spec, c);
    const cardId = isVirtual(c) ? null : ids.cards[c.key];
    const tags = isVirtual(c) ? null : (c.dataset_query ? nativeTags(c) : templateTags(c, resolveField));
    return {
      id: ids.dashcards?.[c.key] ?? next--,
      card_id: cardId,
      dashboard_tab_id: tab === null ? null : ids.tabs[tab],
      col: L.col, row: L.row, size_x: L.w, size_y: L.h,
      parameter_mappings: Object.entries(c.filters || {}).map(([pid, target]) => ({
        parameter_id: pid, ...(cardId ? { card_id: cardId } : {}), target: mappingTarget(c, target, tags) })),
      visualization_settings: isVirtual(c) ? virtualSettings(c) : (c.dashcard_settings || {}),
      series: (c.series || []).map(id => ({ id })),
    };
  });
}

export function tabs(spec, ids) {
  return (spec.tabs || []).map((t, i) => ({ id: ids.tabs[t.key], name: t.name, position: i }));
}

// ---------------------------------------------------------------------------------------------------------------
// Visualization bindings: the output column names a card's settings refer to. check compares them with the
// columns the query actually returns; a missing name renders as a blank or a "which columns?" card.
export function bindings(vs = {}) {
  const names = new Set();
  const add = (v) => { if (typeof v === 'string' && v) names.add(v); else if (Array.isArray(v)) v.forEach(add); };
  for (const k of ['graph.dimensions', 'graph.metrics', 'graph.tooltip_columns', 'scalar.field', 'pie.dimension', 'pie.metric',
    'funnel.dimension', 'funnel.metric', 'progress.value', 'map.dimension', 'map.metric', 'map.latitude_column',
    'map.longitude_column', 'map.metric_column', 'sankey.source', 'sankey.target', 'sankey.value', 'scatter.bubble',
    'table.pivot_column', 'table.cell_column']) add(vs[k]);
  if (typeof vs['progress.goal'] === 'string') add(vs['progress.goal']);
  for (const c of vs['table.columns'] || []) if (c?.enabled !== false) add(c?.name);
  for (const c of vs['scalar.comparisons'] || []) if (c?.type === 'anotherColumn') add(c.column);
  for (const rule of vs['table.column_formatting'] || []) add(rule.columns);
  for (const key of Object.keys(vs.column_settings || {})) {
    try { const k = JSON.parse(key); if (k[0] === 'name') add(k[1]); } catch {}
  }
  const split = vs['pivot_table.column_split'];
  if (split) for (const part of ['rows', 'columns', 'values']) add(split[part]);
  // series_settings keys are metric names only when the chart has no breakout dimension.
  if ((vs['graph.dimensions'] || []).length <= 1) add(Object.keys(vs.series_settings || {}));
  return [...names];
}

const NOT_ALIAS = new Set(['where', 'join', 'on', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'group', 'order', 'limit',
  'union', 'having', 'window', 'natural', 'using', 'qualify', 'lateral', 'with', 'offset', 'fetch', 'and', 'or']);
// The alias a SQL text gives a table in FROM/JOIN, if any ("FROM orders o", "JOIN public.orders AS o").
export function aliasOf(sql, table) {
  if (!table) return null;
  const t = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(?:from|join)\\s+(?:[\\w"\`\\[\\]]+\\.)?["\`\\[]?${t}["\`\\]]?\\s+(?:as\\s+)?["\`\\[]?(\\w+)`, 'gi');
  for (const m of String(sql).matchAll(re)) if (!NOT_ALIAS.has(m[1].toLowerCase())) return m[1];
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Offline checks of a spec. Returns { errors: [], warnings: [] }. No server needed.
export function lint(spec) {
  const E = [], W = [];
  if (spec.spec !== SPEC_VERSION) E.push(`"spec" must be "${SPEC_VERSION}".`);
  if (!spec.name || typeof spec.name !== 'string') E.push('The dashboard needs a "name".');
  if (spec.width && !['fixed', 'full'].includes(spec.width)) E.push('"width" is "fixed" or "full".');
  if (!Array.isArray(spec.cards) || !spec.cards.length) { E.push('"cards" must be a non-empty list.'); return { errors: E, warnings: W }; }
  const tabKeys = new Set();
  for (const t of spec.tabs || []) {
    if (!t.key || !t.name) E.push('Every tab needs a "key" and a "name".');
    if (tabKeys.has(t.key)) E.push(`Duplicate tab key "${t.key}".`);
    tabKeys.add(t.key);
  }
  const params = new Map();
  for (const p of parameters(spec)) {
    if (!p.id) E.push('Every parameter needs an "id".');
    if (params.has(p.id)) E.push(`Duplicate parameter id "${p.id}".`);
    if (!PARAMETER_TYPES.has(p.type)) E.push(`Parameter "${p.id}": unknown type "${p.type}".`);
    params.set(p.id, p);
  }
  const keys = new Set(), used = new Map(), cells = new Map(), rightEdge = new Map();
  for (const c of spec.cards) {
    const where = `card "${c.key ?? c.name ?? '?'}"`;
    if (!c.key || typeof c.key !== 'string') E.push(`${where}: every card needs a unique string "key".`);
    if (keys.has(c.key)) E.push(`${where}: duplicate key.`);
    keys.add(c.key);
    const kinds = VIRTUAL.filter(k => c[k] !== undefined);
    if (kinds.length > 1) E.push(`${where}: only one of ${VIRTUAL.join(', ')}.`);
    if (!kinds.length) {
      if (!c.name) E.push(`${where}: a query card needs a "name" (its title).`);
      if (!c.description) W.push(`${where}: no "description". Say what the number means and how it is computed.`);
      if (!DISPLAYS.has(c.display)) E.push(`${where}: "display" must be one of ${[...DISPLAYS].join(', ')} (got ${JSON.stringify(c.display)}).`);
      if (!!c.sql === !!c.dataset_query) E.push(`${where}: give exactly one of "sql" or "dataset_query".`);
      if (c.sql) {
        if (/;\s*\S/.test(c.sql.replace(/'[^']*'/g, ''))) E.push(`${where}: one SQL statement only.`);
        if (spec.database === undefined && c.database === undefined) E.push(`${where}: no database (set "database" on the dashboard or the card).`);
        const tags = templateTags(c);
        for (const n of sqlTags(c.sql)) if (!tags[n]) E.push(`${where}: {{${n}}} has no entry in "template_tags".`);
        for (const n of Object.keys(tags)) if (!sqlTags(c.sql).includes(n)) W.push(`${where}: template tag "${n}" is not used in the SQL.`);
        for (const [n, t] of Object.entries(tags)) {
          if (t.type === 'dimension') {
            if (!t.dimension) E.push(`${where}: field filter "${n}" needs "field" ("TABLE.COLUMN") or "field_id".`);
            const bad = new RegExp(`(=|<|>|\\bin|\\blike)\\s*\\{\\{\\s*${n}\\s*\\}\\}`, 'i');
            if (bad.test(c.sql)) E.push(`${where}: field filter {{${n}}} must be written bare (WHERE {{${n}}}), not after an operator.`);
            const ref = (Array.isArray(c.template_tags) ? c.template_tags.find(x => x.name === n) : c.template_tags?.[n])?.field;
            const alias = ref && aliasOf(c.sql, String(ref).split('.').at(-2));
            if (alias) E.push(`${where}: field filter {{${n}}} is on ${String(ref).split('.').at(-2)}, which the SQL aliases as "${alias}". Metabase writes the filter with the table's real name, so the query fails: don't alias that table.`);
          }
        }
      }
    } else if (c.name || c.display) W.push(`${where}: "name" and "display" are ignored on a ${kinds[0]} card.`);
    // Layout on the 24-column grid.
    const L = c.layout;
    if (!L) { E.push(`${where}: no "layout" {col,row,w,h}.`); continue; }
    for (const k of ['col', 'row', 'w', 'h']) if (!Number.isInteger(L[k])) E.push(`${where}: layout.${k} must be an integer.`);
    if (L.col < 0 || L.row < 0 || L.w < 1 || L.h < 1) E.push(`${where}: layout values out of range.`);
    if (L.col + L.w > GRID_COLUMNS) E.push(`${where}: col + w = ${L.col + L.w} > ${GRID_COLUMNS}. The grid has 24 columns.`);
    const tab = tabKey(spec, c);
    if (spec.tabs?.length && !tabKeys.has(tab)) E.push(`${where}: unknown tab "${tab}".`);
    const grid = cells.get(tab) || new Map(); cells.set(tab, grid);
    rightEdge.set(tab, Math.max(rightEdge.get(tab) || 0, L.col + L.w));
    for (let r = L.row; r < L.row + L.h; r++) for (let x = L.col; x < L.col + L.w; x++) {
      const other = grid.get(`${r}:${x}`);
      if (other && other !== c.key) { E.push(`${where}: overlaps card "${other}".`); r = Infinity; break; }
      grid.set(`${r}:${x}`, c.key);
    }
    // Filters.
    for (const [pid, target] of Object.entries(c.filters || {})) {
      if (!params.has(pid)) E.push(`${where}: filter "${pid}" is not in "parameters".`);
      if (c.sql && typeof target === 'string' && !templateTags(c)[target]) E.push(`${where}: filter "${pid}" points at unknown template tag "${target}".`);
      if (c.dataset_query && typeof target === 'string' && !kinds.length && !nativeTags(c)?.[target]) E.push(`${where}: filter "${pid}" points at unknown template tag "${target}"; give a raw target array for a structured (MBQL) query.`);
      if (kinds.length && !['text', 'heading'].includes(kinds[0])) E.push(`${where}: only text and heading cards take filters.`);
      const set = used.get(pid) || new Set(); set.add(tab); used.set(pid, set);
    }
    for (const [n, t] of Object.entries(c.sql ? templateTags(c) : {})) {
      const mapped = Object.values(c.filters || {}).includes(n);
      if (t.required && t.default === undefined && !mapped) E.push(`${where}: required tag "${n}" has no default and no dashboard filter.`);
    }
  }
  for (const [tab, edge] of rightEdge) if (edge <= 12) W.push(`${tab ? `Tab "${tab}"` : 'The dashboard'}: no card reaches past column 12. The grid has 24 columns, so this layout fills only the left half.`);
  for (const [pid] of params) if (!used.has(pid)) W.push(`Parameter "${pid}" is not mapped to any card, so it filters nothing.`);
  return { errors: E, warnings: W };
}

// ---------------------------------------------------------------------------------------------------------------
// Readable diff between two specs, by card key.
export function summary(old, next) {
  const lines = [];
  if (!old) {
    lines.push(`+ new dashboard "${next.name}" with ${next.cards.length} cards`);
    for (const c of next.cards) lines.push(`+ ${c.key}: ${c.name || virtualKind(c)}`);
    return lines;
  }
  const a = new Map(old.cards.map(c => [c.key, c])), b = new Map(next.cards.map(c => [c.key, c]));
  for (const [k, c] of a) if (!b.has(k)) lines.push(`- ${k}: ${c.name || virtualKind(c)}`);
  for (const [k, c] of b) {
    if (!a.has(k)) { lines.push(`+ ${k}: ${c.name || virtualKind(c)}`); continue; }
    const before = a.get(k);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(c)])].filter(x => hash(before[x]) !== hash(c[x]));
    if (changed.length) lines.push(`~ ${k}: ${c.name || virtualKind(c)} [${changed.join(', ')}]`);
  }
  for (const key of [...new Set([...Object.keys(old), ...Object.keys(next)])]) {
    if (!['cards', 'source'].includes(key) && hash(old[key]) !== hash(next[key])) lines.push(`~ dashboard.${key}`);
  }
  return lines.length ? lines : ['(no changes)'];
}
