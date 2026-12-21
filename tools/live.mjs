// Live Metabase <-> spec: export a dashboard to a spec, resolve database and field names, describe a schema.
import { SPEC_VERSION, slugify, nativeTags, VIRTUAL, int } from './common.mjs';

const VOLATILE_TAG_KEYS = new Set(['id', 'name']);

// Turn GET /api/dashboard/:id into a spec. Deterministic, so two exports of the same content hash the same.
export function fromLive(d) {
  const tabKeys = new Map(), usedTab = new Set();
  for (const t of [...(d.tabs || [])].sort((a, b) => a.position - b.position)) {
    let key = slugify(t.name); while (usedTab.has(key)) key += '_';
    usedTab.add(key); tabKeys.set(t.id, key);
  }
  const usedKey = new Set();
  const uniqueKey = (base) => { let k = slugify(base).slice(0, 40); let n = 2; const b = k; while (usedKey.has(k)) k = `${b}_${n++}`; usedKey.add(k); return k; };
  const order = [...d.dashcards].sort((a, b) => ((d.tabs || []).findIndex(t => t.id === a.dashboard_tab_id) - (d.tabs || []).findIndex(t => t.id === b.dashboard_tab_id)) || a.row - b.row || a.col - b.col || a.id - b.id);
  const shared = {};
  const cards = order.map(dc => {
    const layout = { ...(dc.dashboard_tab_id != null ? { tab: tabKeys.get(dc.dashboard_tab_id) } : {}), col: dc.col, row: dc.row, w: dc.size_x, h: dc.size_y };
    const vs = { ...(dc.visualization_settings || {}) };
    const vkind = vs.virtual_card?.display;
    if (vkind) {
      const c = { key: uniqueKey(vkind + '_' + dc.id), dashcard_id: dc.id };
      const known = VIRTUAL.includes(vkind) ? vkind : null;
      if (known === 'heading' || known === 'text') c[known] = vs.text ?? '';
      else if (known === 'link') c.link = vs.link;
      else if (known === 'iframe') c.iframe = vs.iframe;
      else c.unsupported_virtual = vkind;
      for (const k of ['virtual_card', 'text', 'link', 'iframe']) delete vs[k];
      if (Object.keys(vs).length) c.dashcard_settings = vs;
      const filters = Object.fromEntries((dc.parameter_mappings || []).map(m => [m.parameter_id, m.target?.[0] === 'text-tag' ? m.target[1] : m.target]));
      if (Object.keys(filters).length) c.filters = filters;
      c.layout = layout;
      return c;
    }
    const card = dc.card || {};
    const c = { key: uniqueKey(card.name || 'card_' + dc.card_id), card_id: dc.card_id, dashcard_id: dc.id, name: card.name,
      ...(card.description ? { description: card.description } : {}), display: card.display };
    const dq = card.dataset_query || {};
    const stages = dq.stages || [];
    if (stages.length === 1 && stages[0]['lib/type'] === 'mbql.stage/native' && Object.keys(stages[0]).every(k => ['lib/type', 'native', 'template-tags'].includes(k))) {
      c.database = dq.database;
      c.sql = stages[0].native;
      const tags = nativeTags({ dataset_query: dq });
      if (Object.keys(tags).length) c.template_tags = Object.fromEntries(Object.entries(tags).map(([n, t]) => {
        const o = {};
        if (t.id && t.id !== n) o.id = t.id;
        for (const [k, v] of Object.entries(t)) if (!VOLATILE_TAG_KEYS.has(k)) {
          if (k === 'field-id') o.field_id = v;
          else if (k === 'dimension' && Array.isArray(v) && v[0] === 'field' && Number.isInteger(v[2])) o.field_id = v[2];
          else o[k] = v;
        }
        return [n, o];
      }));
    } else c.dataset_query = dq;
    c.visualization_settings = card.visualization_settings || {};
    if (Object.keys(vs).length) c.dashcard_settings = vs;
    const filters = Object.fromEntries((dc.parameter_mappings || []).map(m => {
      const t = m.target;
      const friendly = c.sql && Array.isArray(t) && ['dimension', 'variable'].includes(t[0]) && t[1]?.[0] === 'template-tag' && t.length === 2;
      return [m.parameter_id, friendly ? t[1][1] : t];
    }));
    if (Object.keys(filters).length) c.filters = filters;
    if (dc.series?.length) c.series = dc.series.map(s => s.id);
    c.layout = layout;
    shared[c.key] = { card_id: dc.card_id, dashboard_question: card.dashboard_id === d.id, dashboard_count: card.dashboard_count ?? null };
    return c;
  });
  // One database for every SQL card: state it once on the dashboard, so a new card inherits it.
  const dbs = new Set(cards.filter(c => c.sql).map(c => c.database));
  const database = dbs.size === 1 ? [...dbs][0] : undefined;
  if (database !== undefined) for (const c of cards) if (c.sql) delete c.database;
  const spec = {
    spec: SPEC_VERSION, name: d.name, ...(d.description ? { description: d.description } : {}),
    ...(database !== undefined ? { database } : {}),
    collection_id: d.collection_id ?? null, width: d.width || 'fixed', auto_apply_filters: d.auto_apply_filters !== false,
    ...(d.tabs?.length ? { tabs: [...d.tabs].sort((a, b) => a.position - b.position).map(t => ({ key: tabKeys.get(t.id), id: t.id, name: t.name })) } : {}),
    parameters: d.parameters || [], cards,
  };
  return { spec, cards: shared };
}

// Content of a live dashboard that the guards compare: the spec without ids that never change content.
export const liveContent = (d) => fromLive(d).spec;

// Database and field resolution against live metadata, cached per run.
export class Resolver {
  constructor(client) { this.client = client; this.dbs = null; this.meta = new Map(); this.unresolved = []; }
  async load(spec) {
    const list = await this.client.api('GET', '/api/database');
    this.dbs = (list.data || list).map(d => ({ id: d.id, name: d.name, engine: d.engine }));
    const ids = new Set();
    for (const c of spec.cards) if (c.sql || c.dataset_query) { const id = this.db(c.dataset_query?.database ?? c.database ?? spec.database); if (id) ids.add(id); }
    for (const id of ids) this.meta.set(id, await this.client.api('GET', `/api/database/${id}/metadata?include_hidden=true`));
    return this;
  }
  db(ref) {
    if (ref === undefined || ref === null) return null;
    if (Number.isInteger(ref)) return ref;
    const hit = this.dbs?.filter(d => d.name === ref) || [];
    if (hit.length !== 1) { this.unresolved.push(`database "${ref}"${hit.length > 1 ? ' (name is not unique)' : ''}`); return null; }
    return hit[0].id;
  }
  // "TABLE.COLUMN" or "SCHEMA.TABLE.COLUMN", case-insensitive.
  field(card, ref, spec) {
    const dbId = this.db(card.database ?? spec?.database);
    const meta = this.meta.get(dbId);
    const parts = String(ref).split('.');
    if (!meta || parts.length < 2 || parts.length > 3) { this.unresolved.push(`field "${ref}"`); return null; }
    const [schema, table, column] = parts.length === 3 ? parts : [null, ...parts];
    const eq = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
    const tables = meta.tables.filter(t => eq(t.name, table) && (schema === null || eq(t.schema, schema)));
    const fields = tables.flatMap(t => t.fields.filter(f => eq(f.name, column)));
    if (fields.length !== 1) { this.unresolved.push(`field "${ref}"${fields.length > 1 ? ' (ambiguous: add the schema)' : ''}`); return null; }
    return fields[0].id;
  }
}

// Compact, metadata-only description of a database for writing SQL: tables, columns, types, keys. No row values.
export async function describe(client, dbRef, filter) {
  const list = await client.api('GET', '/api/database');
  const dbs = list.data || list;
  const db = dbs.find(d => d.id === Number(dbRef) || d.name === dbRef);
  if (!db) throw new Error(`Database ${JSON.stringify(dbRef)} not found. Databases: ${dbs.map(d => `${d.id} ${d.name}`).join('; ')}`);
  const meta = await client.api('GET', `/api/database/${int(db.id, 'database id')}/metadata?include_hidden=true`);
  const byId = new Map(meta.tables.flatMap(t => t.fields.map(f => [f.id, `${t.schema ? t.schema + '.' : ''}${t.name}.${f.name}`])));
  const want = filter ? new Set(filter.split(',').map(s => s.trim().toLowerCase())) : null;
  const tables = meta.tables.filter(t => !want || want.has(t.name.toLowerCase()) || want.has(`${t.schema}.${t.name}`.toLowerCase()))
    .map(t => ({ id: t.id, schema: t.schema || null, name: t.name, ...(t.description ? { description: t.description } : {}),
      visibility: t.visibility_type || null,
      columns: t.fields.filter(f => f.visibility_type !== 'retired').map(f => ({ id: f.id, name: f.name, type: f.base_type?.replace('type/', ''),
        ...(f.semantic_type ? { semantic: f.semantic_type.replace('type/', '') } : {}),
        ...(f.fk_target_field_id ? { fk: byId.get(f.fk_target_field_id) } : {}),
        ...(f.description ? { description: f.description } : {}) })) }));
  return { database: { id: db.id, name: db.name, engine: db.engine }, tables };
}

export function schemaMarkdown(s) {
  const lines = [`# ${s.database.name} (id ${s.database.id}, ${s.database.engine})`, ''];
  for (const t of s.tables) {
    lines.push(`## ${t.schema ? t.schema + '.' : ''}${t.name}${t.description ? ' — ' + t.description : ''}`);
    for (const c of t.columns) lines.push(`- ${c.name} ${c.type}${c.semantic ? ' ' + c.semantic : ''}${c.fk ? ' → ' + c.fk : ''}${c.description ? ' — ' + c.description : ''}`);
    lines.push('');
  }
  return lines.join('\n');
}
