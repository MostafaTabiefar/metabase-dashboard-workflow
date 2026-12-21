// An in-memory Metabase that answers the API calls the workflow makes. Synthetic data only.
export class FakeMetabase {
  constructor() {
    this.base = 'http://metabase.test'; this.site = 'site-1'; this.version = 'v0.66.1';
    this.dashboards = new Map(); this.cards = new Map(); this.nextId = { dashboard: 1, card: 100, dashcard: 1000, tab: 50 };
    this.log = [];
    this.columns = { orders: 'type/Integer', revenue: 'type/Float', category: 'type/Text', month: 'type/Date' };
    this.failSql = /BROKEN/;
  }
  now() { return new Date(Date.now() + this.log.length).toISOString(); }
  url(kind, id) { return `${this.base}/${kind}/${id}`; }
  async identity() { return { base: this.base, site: this.site, version: this.version }; }
  async dashboard(id) { return this.api('GET', `/api/dashboard/${id}`); }
  async run(dq, parameters = []) {
    this.log.push(['RUN', dq.stages?.[0]?.native, parameters]);
    const sql = dq.stages?.[0]?.native || '';
    if (this.failSql.test(sql)) return { status: 'failed', rows: 0, ms: 3, cols: [], error: 'no such column: BROKEN' };
    const names = [...sql.matchAll(/\bAS\s+(\w+)/gi)].map(m => m[1]);
    return { status: 'completed', rows: names.length > 1 ? 4 : 1, ms: 5, cols: names.map(n => ({ name: n, base_type: this.columns[n] || 'type/Float' })) };
  }
  hydrate(d) {
    return structuredClone({ ...d, dashcards: d.dashcards.map(dc => ({ ...dc, card: dc.card_id ? this.cards.get(dc.card_id) : null })) });
  }
  async api(method, path, body) {
    this.log.push([method, path]);
    const m = path.match(/^\/api\/(\w+)(?:\/(\d+))?/);
    const [, kind, idText] = m; const id = idText ? Number(idText) : null;
    if (path === '/api/session/properties') return { 'site-uuid': this.site, version: { tag: this.version } };
    if (path === '/api/database') return { data: [{ id: 1, name: 'Shop', engine: 'postgres' }] };
    if (/^\/api\/database\/1\/metadata/.test(path)) return { tables: [
      { id: 1, schema: 'public', name: 'orders', fields: [{ id: 11, name: 'created_at', base_type: 'type/DateTime' }, { id: 12, name: 'total', base_type: 'type/Float' }] },
      { id: 2, schema: 'public', name: 'products', fields: [{ id: 21, name: 'category', base_type: 'type/Text' }] }] };
    if (kind === 'dashboard') {
      if (method === 'POST') {
        const d = { id: this.nextId.dashboard++, name: body.name, description: body.description ?? null, collection_id: body.collection_id ?? null,
          width: 'fixed', auto_apply_filters: true, parameters: body.parameters || [], tabs: [], dashcards: [], archived: false, updated_at: this.now() };
        this.dashboards.set(d.id, d); return this.hydrate(d);
      }
      const d = this.dashboards.get(id);
      if (!d) throw new Error(`Metabase ${method} ${path}: HTTP 404.`);
      if (method === 'GET') return this.hydrate(d);
      if (method === 'DELETE') {
        for (const [cid, c] of this.cards) if (c.dashboard_id === id) this.cards.delete(cid);
        this.dashboards.delete(id); return {};
      }
      if (method === 'PUT') {
        for (const k of ['name', 'description', 'collection_id', 'width', 'auto_apply_filters', 'parameters', 'archived']) if (body[k] !== undefined) d[k] = body[k];
        if (body.collection_id !== undefined) for (const c of this.cards.values()) if (c.dashboard_id === id) c.collection_id = body.collection_id;
        const tabMap = new Map();
        if (body.tabs) d.tabs = body.tabs.map((t, i) => { const tid = t.id > 0 ? t.id : this.nextId.tab++; tabMap.set(t.id, tid); return { id: tid, name: t.name, position: t.position ?? i }; });
        if (body.dashcards) {
          if (d.tabs.length && !body.tabs) for (const dc of body.dashcards) if (dc.dashboard_tab_id && !d.tabs.some(t => t.id === dc.dashboard_tab_id)) throw new Error('The tab of a dashboard card must belong to its dashboard.');
          const kept = new Set(body.dashcards.map(dc => dc.card_id));
          for (const dc of d.dashcards) if (dc.card_id && !kept.has(dc.card_id)) { const c = this.cards.get(dc.card_id); if (c?.dashboard_id === id) c.archived = true; }
          d.dashcards = body.dashcards.map(dc => ({ ...structuredClone(dc), id: dc.id > 0 ? dc.id : this.nextId.dashcard++,
            dashboard_tab_id: dc.dashboard_tab_id == null ? null : (tabMap.get(dc.dashboard_tab_id) ?? dc.dashboard_tab_id) }));
          for (const dc of d.dashcards) {
            for (const pm of dc.parameter_mappings || []) if (pm.card_id !== undefined && pm.card_id !== dc.card_id) throw new Error('mapping card_id mismatch');
            if (dc.card_id) { const c = this.cards.get(dc.card_id); if (!c) throw new Error(`Metabase PUT: HTTP 400. unknown card ${dc.card_id}`); }
          }
          for (const c of this.cards.values()) c.dashboard_count = [...this.dashboards.values()].filter(x => x.dashcards.some(dc => dc.card_id === c.id)).length;
        }
        d.updated_at = this.now();
        return this.hydrate(d);
      }
    }
    if (kind === 'card') {
      if (method === 'POST') {
        const c = { id: this.nextId.card++, ...structuredClone(body), archived: false, dashboard_count: 0, dashboard_id: body.dashboard_id ?? null };
        // Metabase reads template tags back as a list with "field-id".
        const st = c.dataset_query?.stages?.[0];
        if (st?.['template-tags']) st['template-tags'] = Object.values(st['template-tags']).map(t => {
          const { dimension, ...rest } = t; return dimension ? { ...rest, 'field-id': dimension[2] } : rest; });
        this.cards.set(c.id, c); return structuredClone(c);
      }
      const c = this.cards.get(id);
      if (!c) throw new Error(`Metabase ${method} ${path}: HTTP 404.`);
      if (method === 'GET') return structuredClone(c);
      if (method === 'PUT') { Object.assign(c, structuredClone(body)); return structuredClone(c); }
    }
    throw new Error(`fake: unsupported ${method} ${path}`);
  }
  // Test helper: a collection question shared by another dashboard.
  share(cardId) {
    const other = { id: this.nextId.dashboard++, name: 'Other', collection_id: null, width: 'fixed', auto_apply_filters: true, parameters: [], tabs: [], archived: false,
      dashcards: [{ id: this.nextId.dashcard++, card_id: cardId, dashboard_tab_id: null, col: 0, row: 0, size_x: 6, size_y: 3, parameter_mappings: [], visualization_settings: {}, series: [] }] };
    this.dashboards.set(other.id, other);
    const c = this.cards.get(cardId); c.dashboard_id = null; c.dashboard_count = 2;
  }
}
