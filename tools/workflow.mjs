// Metabase dashboard workflow: spec -> lint -> prepare -> check -> stage [PREVIEW] -> human review -> promote --approved.
// Node.js 22+, no packages. Run `node tools/workflow.mjs --help`.
import { existsSync, mkdirSync, openSync, closeSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { ROOT, Client, config, readJson, writeJson, hash, int, lint, summary, loadSpec, isVirtual, virtualKind,
  cardPayload, dashcards, tabs, parameters, bindings, datasetQuery, templateTags, mappingTarget, nativeTags } from './common.mjs';
import { fromLive, liveContent, Resolver, describe, schemaMarkdown } from './live.mjs';

const SLOW_MS = 10000;

export class Workflow {
  constructor({ root = ROOT, client = new Client(), log = console.log, env = config(root) } = {}) {
    this.root = root; this.client = client; this.log = log; this.env = env;
    this.path = resolve(root, 'work/candidate.json');
  }
  load() { if (!existsSync(this.path)) throw new Error('No candidate. Run prepare first.'); return readJson(this.path); }
  save(c) { writeJson(this.path, c); }
  work(...p) { return resolve(this.root, 'work', ...p); }

  // ---- read-only ------------------------------------------------------------------------------------------------
  async databases() {
    const list = await this.client.api('GET', '/api/database');
    for (const d of list.data || list) this.log(`${d.id}\t${d.name}\t${d.engine}`);
  }
  async schema(db, tables) {
    const s = await describe(this.client, db, tables);
    const base = `schema-${s.database.id}`;
    writeJson(this.work(base + '.json'), s);
    writeFileSync(this.work(base + '.md'), schemaMarkdown(s), 'utf8');
    this.log(`Saved work/${base}.json and work/${base}.md (${s.tables.length} tables, metadata only).`);
  }
  async export(id, out) {
    const live = await this.client.dashboard(id);
    const { spec, cards } = fromLive(live);
    spec.source = { dashboard_id: live.id, identity: await this.client.identity(), exported_at: new Date().toISOString(), cards };
    writeJson(this.work('base.spec.json'), spec);
    writeJson(this.work('base.live.json'), live);
    if (out) writeJson(resolve(out), spec);
    this.log(`Saved work/base.spec.json${out ? ` and ${out}` : ''}. Copy it, edit the copy, then prepare.`);
    const sharedCards = Object.entries(cards).filter(([, v]) => !v.dashboard_question);
    if (sharedCards.length) this.log(`Note: ${sharedCards.length} card(s) are collection questions, not dashboard questions: ${sharedCards.map(([k, v]) => `${k} (used on ${v.dashboard_count ?? '?'} dashboards)`).join(', ')}. Changing one changes it everywhere it is used.`);
  }

  // ---- local ----------------------------------------------------------------------------------------------------
  lintFile(path) {
    const spec = loadSpec(readJson(path));
    const r = lint(spec);
    r.warnings.forEach(w => this.log('WARN  ' + w));
    r.errors.forEach(e => this.log('ERROR ' + e));
    this.log(`lint: ${r.errors.length} error(s), ${r.warnings.length} warning(s)`);
    return r;
  }
  prepare(specPath, note = '') {
    if (existsSync(this.path)) {
      const old = this.load();
      if (old.preview && !old.closed) throw new Error('An active preview exists; promote or discard it before preparing another candidate.');
    }
    const spec = loadSpec(readJson(specPath));
    const r = lint(spec);
    r.warnings.forEach(w => this.log('WARN  ' + w));
    if (r.errors.length) { r.errors.forEach(e => this.log('ERROR ' + e)); throw new Error('Fix the lint errors first.'); }
    let base = null;
    if (spec.source?.dashboard_id) {
      const basePath = this.work('base.spec.json');
      if (!existsSync(basePath)) throw new Error('This spec edits a live dashboard, but work/base.spec.json is missing. Run export first.');
      base = readJson(basePath);
      if (base.source?.dashboard_id !== spec.source.dashboard_id) throw new Error('work/base.spec.json is for another dashboard. Export this one again.');
      for (const c of spec.cards) if (c.card_id && !base.cards.some(b => b.card_id === c.card_id)) throw new Error(`Card "${c.key}" names card_id ${c.card_id}, which is not on the base dashboard. Remove card_id to add a new card.`);
    }
    const { source, ...content } = spec;
    const c = { spec, base, note, createdAt: new Date().toISOString(), candidateHash: hash(content),
      baseHash: base ? hash(stripSource(base)) : null, lint: { errors: 0, warnings: r.warnings.length } };
    this.save(c);
    this.log(`Prepared ${c.candidateHash.slice(0, 12)} (${base ? `edit of dashboard ${base.source.dashboard_id}` : 'new dashboard'}); local files only.`);
    summary(base && stripSource(base), content).forEach(line => this.log(line));
    return c;
  }

  // ---- checks ---------------------------------------------------------------------------------------------------
  async check(casesPath, offline = false) {
    const c = this.load();
    if (c.closed) throw new Error('Candidate is closed; prepare a new one.');
    if (c.preview) throw new Error('A preview exists for this candidate; discard it and prepare again to change it.');
    const spec = c.spec, checkedHash = hash(stripSource(spec));
    if (checkedHash !== c.candidateHash) throw new Error('work/candidate.json was edited after prepare. Prepare again from the spec file.');
    const r = lint(spec);
    if (r.errors.length) { r.errors.forEach(e => this.log('ERROR ' + e)); throw new Error('Lint failed.'); }
    const queryCards = spec.cards.filter(x => !isVirtual(x));
    const params = new Map(parameters(spec).map(p => [p.id, p]));
    if (offline || !queryCards.length) {
      c.validation = { hash: checkedHash, lint: 'passed', queries: queryCards.length ? 'pending' : 'not-applicable', at: new Date().toISOString() };
      this.save(c); this.log(`Validation: lint=passed; queries=${c.validation.queries}`); return c.validation;
    }
    const cases = casesPath ? readCases(casesPath, params) : [{ name: 'defaults', values: {} }];
    const identity = await this.client.identity();
    const R = await new Resolver(this.client).load(spec);
    const failures = [], warnings = [], results = [];
    for (const card of queryCards) {
      const dq = datasetQuery(card, spec, x => R.db(x), (cc, ref) => R.field(cc, ref, spec));
      if (R.unresolved.length) { failures.push(`${card.key}: cannot resolve ${[...new Set(R.unresolved)].join(', ')}`); R.unresolved = []; continue; }
      const tags = card.sql ? templateTags(card, (cc, ref) => R.field(cc, ref, spec)) : nativeTags(card);
      let cols = null;
      for (const cs of cases) {
        const ps = [];
        for (const [pid, target] of Object.entries(card.filters || {})) {
          const p = params.get(pid);
          const value = cs.values[pid] !== undefined ? cs.values[pid] : p.default;
          if (value === undefined || value === null) continue;
          ps.push({ id: pid, type: p.type, target: mappingTarget(card, target, tags), value });
        }
        const res = await this.client.run(dq, ps);
        results.push({ card: card.key, case: cs.name, status: res.status, rows: res.rows, ms: res.ms });
        const label = `${card.key} [${cs.name}]`;
        if (res.status !== 'completed') { failures.push(`${label}: ${res.error}`); continue; }
        cols ??= res.cols;
        if (res.ms > SLOW_MS) warnings.push(`${label}: ${(res.ms / 1000).toFixed(1)} s. A query this slow needs attention on a live dashboard.`);
        if (['scalar', 'gauge', 'progress'].includes(card.display) && res.rows > 1) warnings.push(`${label}: ${card.display} shows one row, but the query returned ${res.rows}.`);
        if (card.display === 'pie' && res.rows > 5) warnings.push(`${label}: a pie with ${res.rows} slices; use a sorted bar or row chart above 5.`);
        this.log(`${res.status === 'completed' ? 'ok  ' : 'FAIL'} ${label.padEnd(48)} ${String(res.rows).padStart(7)} rows ${String(res.ms).padStart(7)} ms`);
      }
      if (cols) {
        const names = new Set(cols.map(x => x.name));
        const missing = bindings(card.visualization_settings).filter(n => !names.has(n));
        if (missing.length) failures.push(`${card.key}: visualization settings name column(s) the query does not return: ${missing.join(', ')}. Returned: ${[...names].join(', ')}.`);
        if (card.display === 'smartscalar' && !cols.some(x => /Date|Time/.test(x.base_type))) failures.push(`${card.key}: a trend (smartscalar) needs a date or time column.`);
      }
      if (results.filter(x => x.card === card.key).every(x => x.rows === 0)) warnings.push(`${card.key}: 0 rows in every case. Check the filters and the cases.`);
    }
    if (hash(stripSource(this.load().spec)) !== checkedHash) throw new Error('Candidate changed during validation. Rerun check.');
    warnings.forEach(w => this.log('WARN  ' + w));
    failures.forEach(f => this.log('ERROR ' + f));
    c.validation = { hash: checkedHash, lint: 'passed', queries: failures.length ? 'failed' : 'passed', cases: cases.length,
      source: identity, results, at: new Date().toISOString() };
    this.save(c);
    this.log(`Validation: lint=passed; queries=${c.validation.queries} (${queryCards.length} cards x ${cases.length} case(s))`);
    if (failures.length) throw new Error('Validation failed. Fix the spec, prepare and check again.');
    if (params.size && cases.length < 2) this.log('Only one case ran. Staging needs at least two cases when the dashboard has filters (docs/validation.md).');
    return c.validation;
  }
  valid(c) {
    if (c.closed) throw new Error('Candidate is closed; prepare a new one.');
    const v = c.validation;
    if (hash(stripSource(c.spec)) !== c.candidateHash || v?.hash !== c.candidateHash || v?.lint !== 'passed'
      || !['passed', 'not-applicable'].includes(v?.queries)) throw new Error('Run check (not --offline) for this exact candidate first.');
    if (v.queries === 'passed' && (c.spec.parameters || []).length && v.cases < 2) throw new Error('The dashboard has filters: run check with --cases holding at least two cases.');
  }
  async binding(c) {
    const identity = await this.client.identity();
    if (c.validation?.source && (identity.base !== c.validation.source.base || identity.site !== c.validation.source.site)) throw new Error('Queries were checked on another Metabase. Check again on this one.');
    if (c.base?.source?.identity && identity.site !== c.base.source.identity.site) throw new Error('The base was exported from another Metabase. Export and prepare again.');
    let live = null;
    if (c.base) {
      live = await this.client.dashboard(c.base.source.dashboard_id);
      if (live.archived) throw new Error('The live dashboard is archived. Stop and ask the user.');
      if (hash(liveContent(live)) !== c.baseHash) throw new Error('The live dashboard changed since export. Export again, reapply the edit, prepare and check again.');
    }
    return { identity, live };
  }

  // ---- remote: preview ----------------------------------------------------------------------------------------
  async stage() {
    const c = this.load(); this.valid(c);
    if (c.preview) throw new Error('A preview already exists; see status.');
    const { identity, live } = await this.binding(c);
    const spec = c.spec;
    const suffix = randomBytes(3).toString('hex');
    const collection = this.env.MB_PREVIEW_COLLECTION_ID ? int(this.env.MB_PREVIEW_COLLECTION_ID, 'MB_PREVIEW_COLLECTION_ID')
      : (live ? live.collection_id : spec.collection_id) ?? null;
    const name = `[PREVIEW] ${spec.name} (${suffix})`;
    c.preview = { pending: true, name, collection_id: collection, source: identity }; this.save(c);
    const dash = await this.client.api('POST', '/api/dashboard', { name, collection_id: collection,
      description: 'Preview for review, made by metabase-dashboard-workflow. Do not edit: promote or discard it with the tool.' });
    c.preview.dashboard_id = dash.id; this.save(c);
    const ids = await this.write(spec, dash.id, collection, {});
    const stored = await this.client.dashboard(dash.id);
    const content = liveContent(stored);
    if (stored.dashcards.length !== spec.cards.length) throw new Error('The preview does not hold every card. Inspect it before recovering.');
    c.preview = { dashboard_id: dash.id, name, collection_id: collection, source: identity, card_ids: ids.cards,
      hash: hash(content), url: this.client.url('dashboard', dash.id) };
    this.save(c);
    summary(c.base && stripSource(c.base), stripSource(spec)).forEach(line => this.log(line));
    this.log(`Candidate: ${c.candidateHash.slice(0, 12)}\nPREVIEW: ${c.preview.url}\nReview this preview before authorizing promote --approved.`);
    return c;
  }
  // Create the cards (as dashboard questions of dashboardId) and save tabs, filters and dashcards.
  async write(spec, dashboardId, collectionId, { existing = {}, base = null, liveTabs = [] }) {
    const R = await new Resolver(this.client).load(spec);
    const rdb = x => R.db(x), rf = (cc, ref) => R.field(cc, ref, spec);
    const ids = { cards: {}, dashcards: {}, tabs: {} };
    for (const card of spec.cards.filter(x => !isVirtual(x))) {
      const payload = cardPayload(card, spec, rdb, rf);
      if (R.unresolved.length) throw new Error(`Cannot resolve ${[...new Set(R.unresolved)].join(', ')}.`);
      if (existing.update && card.card_id) {
        const before = base.cards.find(b => b.card_id === card.card_id);
        if (hash(cardPayload(before, base, rdb, rf)) !== hash(payload)) await this.client.api('PUT', `/api/card/${int(card.card_id)}`, payload);
        ids.cards[card.key] = card.card_id;
      } else {
        const made = await this.client.api('POST', '/api/card', { ...payload, type: 'question', collection_id: collectionId, dashboard_id: dashboardId });
        ids.cards[card.key] = made.id;
      }
      if (existing.update && card.dashcard_id) ids.dashcards[card.key] = card.dashcard_id;
    }
    if (existing.update) for (const card of spec.cards.filter(isVirtual)) if (card.dashcard_id) ids.dashcards[card.key] = card.dashcard_id;
    const liveTabIds = new Set(liveTabs.map(t => t.id));
    (spec.tabs || []).forEach((t, i) => { ids.tabs[t.key] = existing.update && liveTabIds.has(t.id) ? t.id : -(i + 1); });
    const body = { name: existing.update ? spec.name : undefined, description: existing.update ? (spec.description ?? null) : undefined,
      width: spec.width || 'fixed', auto_apply_filters: spec.auto_apply_filters !== false, parameters: parameters(spec),
      tabs: tabs(spec, ids), dashcards: dashcards(spec, ids, rdb, rf) };
    await this.client.api('PUT', `/api/dashboard/${int(dashboardId)}`, JSON.parse(JSON.stringify(body)));
    return ids;
  }
  async previewState(c) {
    if (!c.preview?.dashboard_id || !c.preview.hash) throw new Error('No verified preview. If staging failed, inspect the recorded preview dashboard before recovering.');
    const id = await this.client.identity();
    if (id.base !== c.preview.source.base || id.site !== c.preview.source.site) throw new Error('This is not the Metabase the preview was staged on.');
    const pv = await this.client.dashboard(c.preview.dashboard_id);
    if (hash(liveContent(pv)) !== c.preview.hash || pv.archived) throw new Error('The preview was changed or archived in Metabase. Review and reconcile it before continuing.');
    return pv;
  }

  // ---- remote: live -------------------------------------------------------------------------------------------
  async promote(approved = false) {
    if (!approved) throw new Error('Review the preview and get the user\'s approval, then run promote --approved.');
    const c = this.load(); this.valid(c);
    if (c.promotionPending) throw new Error('An earlier promotion did not finish. Inspect the live dashboard (and its revision history) before reconciling.');
    const pv = await this.previewState(c);
    const { live } = await this.binding(c);
    const spec = c.spec;
    if (!live) {
      // New dashboard: the reviewed preview itself becomes the dashboard (its dashboard questions move with it).
      c.promotionPending = { at: new Date().toISOString(), kind: 'move-preview' }; this.save(c);
      await this.client.api('PUT', `/api/dashboard/${pv.id}`, { name: spec.name, description: spec.description ?? null, collection_id: spec.collection_id ?? null });
      c.closed = 'promoted'; c.promotionPending = null; c.promoted = { dashboard_id: pv.id, url: this.client.url('dashboard', pv.id), at: new Date().toISOString() };
      this.save(c);
      this.log(`Promoted: ${c.promoted.url}`);
      return c;
    }
    // Existing dashboard: refuse before any write if a changed card is shared with other dashboards.
    const R = await new Resolver(this.client).load(spec);
    const rdb = x => R.db(x), rf = (cc, ref) => R.field(cc, ref, spec);
    for (const card of spec.cards.filter(x => !isVirtual(x) && x.card_id)) {
      const before = c.base.cards.find(b => b.card_id === card.card_id);
      const info = c.base.source.cards?.[before.key] || {};
      const changed = hash(cardPayload(before, c.base, rdb, rf)) !== hash(cardPayload(card, spec, rdb, rf));
      if (changed && !info.dashboard_question && (info.dashboard_count ?? 2) > 1 && card.update_shared_card !== true) {
        throw new Error(`Card "${card.key}" (card ${card.card_id}) is a collection question used on ${info.dashboard_count ?? 'several'} dashboards. Remove its card_id to give this dashboard its own copy, or set "update_shared_card": true after the user agrees to change it everywhere.`);
      }
    }
    const backup = resolve(this.root, 'backups', `dashboard-${live.id}-${Date.now()}.json`);
    writeJson(backup, live);
    c.promotionPending = { at: new Date().toISOString(), kind: 'update-live', backup }; this.save(c);
    await this.write(spec, live.id, live.collection_id, { existing: { update: true }, base: c.base, liveTabs: live.tabs || [] });
    c.closed = 'promoted'; c.promotionPending = null;
    c.promoted = { dashboard_id: live.id, url: this.client.url('dashboard', live.id), backup, at: new Date().toISOString() };
    this.save(c);
    this.log(`Saved the live dashboard: ${c.promoted.url}\nBackup: ${backup}. Metabase also keeps a revision you can revert to.`);
    // Cleanup is separate: its failure must never lead to a second live save.
    try { await this.previewState(c); await this.client.api('DELETE', `/api/dashboard/${c.preview.dashboard_id}`); c.previewDeleted = true; this.save(c); }
    catch (e) { this.log(`The live save succeeded; deleting the preview failed (${e.message}). Remove it by hand; do not promote again.`); }
    return c;
  }
  async discard() {
    const c = this.load();
    if (c.closed) throw new Error('Candidate is closed.');
    if (c.promotionPending) throw new Error('Resolve the unfinished promotion by inspecting live state before discarding.');
    if (c.preview?.dashboard_id) {
      if (c.preview.hash) await this.previewState(c);
      // A hard delete also removes the preview's dashboard questions. It never touches the live dashboard.
      await this.client.api('DELETE', `/api/dashboard/${int(c.preview.dashboard_id)}`);
    }
    c.closed = 'discarded'; this.save(c); this.log('Candidate discarded; the live dashboard is unchanged.');
  }
  status() {
    const c = this.load();
    this.log(JSON.stringify({ name: c.spec.name, editing: c.base?.source?.dashboard_id ?? 'new dashboard', hash: c.candidateHash.slice(0, 12),
      validation: c.validation ? { lint: c.validation.lint, queries: c.validation.queries, cases: c.validation.cases ?? null, at: c.validation.at } : null,
      preview: c.preview ? { url: c.preview.url ?? null, pending: !!c.preview.pending } : null,
      promotionPending: c.promotionPending || null, closed: c.closed || null, promoted: c.promoted || null }, null, 2));
    summary(c.base && stripSource(c.base), stripSource(c.spec)).forEach(line => this.log(line));
  }
}

export const stripSource = ({ source, ...rest }) => rest;
function readCases(path, params) {
  const raw = readJson(path);
  const list = Array.isArray(raw) ? raw : raw.cases;
  if (!Array.isArray(list) || !list.length) throw new Error('cases file: expected a non-empty list (or {"cases": [...]}).');
  return list.map((cs, i) => {
    if (!cs.name) throw new Error(`cases file: case ${i + 1} needs a "name".`);
    for (const k of Object.keys(cs.values || {})) if (!params.has(k)) throw new Error(`cases file: "${cs.name}" sets unknown parameter "${k}".`);
    return { name: cs.name, values: cs.values || {} };
  });
}

const HELP = `Run from the repository root; file arguments resolve from the current directory.
node tools/workflow.mjs databases                          # read-only: id, name, engine
node tools/workflow.mjs schema <db id|name> [TABLE,...]     # read-only: tables and columns -> work/schema-<id>.md
node tools/workflow.mjs export <dashboard-id> [out.json]   # read-only: live dashboard -> work/base.spec.json
node tools/workflow.mjs lint <spec.json>                   # offline structure, grid, filter and SQL-tag checks
node tools/workflow.mjs prepare <spec.json> [note]         # local candidate + diff
node tools/workflow.mjs check [--cases <cases.json>] [--offline]   # runs every query for every case
node tools/workflow.mjs stage                              # creates a separate [PREVIEW] dashboard
node tools/workflow.mjs status
node tools/workflow.mjs promote --approved                 # only after the user approved this preview
node tools/workflow.mjs discard                            # deletes the recorded preview
node --test tests/*.test.mjs                               # offline tests with a fake Metabase`;
export async function main(args = process.argv.slice(2), wf = new Workflow()) {
  const [cmd, ...rest] = args;
  if (!cmd || ['--help', 'help', '-h'].includes(cmd)) { console.log(HELP); return; }
  if (cmd === 'databases' && !rest.length) return wf.databases();
  if (cmd === 'schema' && [1, 2].includes(rest.length)) return wf.schema(...rest);
  if (cmd === 'export' && [1, 2].includes(rest.length)) return wf.export(rest[0], rest[1]);
  if (cmd === 'lint' && rest.length === 1) { const r = wf.lintFile(rest[0]); if (r.errors.length) process.exitCode = 1; return; }
  if (cmd === 'prepare' && [1, 2].includes(rest.length)) return wf.prepare(...rest);
  if (cmd === 'check') {
    let cases; let offline = false;
    while (rest.length) { const flag = rest.shift(); if (flag === '--offline') offline = true;
      else if (flag === '--cases' && rest.length) cases = rest.shift(); else throw new Error('Unknown or incomplete check argument: ' + flag); }
    return wf.check(cases, offline);
  }
  if (cmd === 'stage' && !rest.length) return wf.stage();
  if (cmd === 'status' && !rest.length) return wf.status();
  if (cmd === 'promote' && rest.length === 1 && rest[0] === '--approved') return wf.promote(true);
  if (cmd === 'discard' && !rest.length) return wf.discard();
  throw new Error('Unknown command or arguments.\n' + HELP);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let lock;
  const lockPath = resolve(ROOT, 'work/workflow.lock');
  try {
    if (['export', 'prepare', 'check', 'stage', 'promote', 'discard'].includes(process.argv[2])) {
      mkdirSync(resolve(ROOT, 'work'), { recursive: true });
      lock = openSync(lockPath, 'wx');
    }
    await main();
  } catch (e) {
    console.error(e.code === 'EEXIST' ? 'Another workflow command holds work/workflow.lock. Check that no command is still running before removing a stale lock.' : e.message);
    process.exitCode = 1;
  } finally { if (lock !== undefined) { closeSync(lock); unlinkSync(lockPath); } }
}
