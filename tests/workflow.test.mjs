import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workflow } from '../tools/workflow.mjs';
import { lint, hash, SPEC_VERSION, dashcards, templateTags, bindings, sqlTags } from '../tools/common.mjs';
import { fromLive } from '../tools/live.mjs';
import { FakeMetabase } from './fake-metabase.mjs';

const card = (key, extra = {}) => ({
  key, name: key, description: `${key} in the period.`, display: 'scalar',
  sql: `SELECT COUNT(*) AS orders FROM orders WHERE {{date}}`,
  template_tags: { date: { type: 'dimension', field: 'orders.created_at', 'widget-type': 'date/all-options' } },
  filters: { date: 'date' }, visualization_settings: { 'scalar.field': 'orders' }, ...extra });
const spec = (over = {}) => ({
  spec: SPEC_VERSION, name: 'Sales', database: 'Shop', collection_id: 7, width: 'full',
  parameters: [{ id: 'date', name: 'Date', type: 'date/all-options', default: 'past30days' }],
  cards: [
    { key: 'title', heading: 'Sales', layout: { col: 0, row: 0, w: 24, h: 1 } },
    card('orders', { layout: { col: 0, row: 1, w: 12, h: 3 } }),
    card('by_category', { display: 'row', sql: 'SELECT category AS category, COUNT(*) AS orders FROM orders JOIN products ON products.id = orders.product_id WHERE {{date}} GROUP BY 1',
      visualization_settings: { 'graph.dimensions': ['category'], 'graph.metrics': ['orders'] }, layout: { col: 12, row: 1, w: 12, h: 6 } }),
  ], ...over });
const cases = [{ name: 'open', values: {} }, { name: 'closed', values: { date: '2026-03-01~2026-03-31' } }];

function setup(s = spec()) {
  const root = mkdtempSync(join(tmpdir(), 'mbw-'));
  const fake = new FakeMetabase();
  const logs = [];
  const wf = new Workflow({ root, client: fake, log: (x) => logs.push(String(x)), env: {} });
  const file = (name, value) => { const p = join(root, name); writeFileSync(p, JSON.stringify(value)); return p; };
  return { root, fake, wf, logs, file, specPath: file('spec.json', s), casesPath: file('cases.json', { cases }) };
}

test('lint accepts a good spec', () => {
  const r = lint(spec());
  assert.deepEqual(r.errors, []);
});

test('lint catches grid, filter and SQL tag mistakes', () => {
  const s = spec();
  s.cards[1].layout = { col: 20, row: 1, w: 6, h: 3 };                       // past column 24
  s.cards[2].sql = 'SELECT category AS category FROM orders WHERE created_at = {{date}} AND {{other}}';
  s.cards.push({ key: 'x', name: 'x', display: 'bargraph', sql: 'SELECT 1 AS x', layout: { col: 0, row: 20, w: 4, h: 2 }, filters: { nope: 'x' } });
  const msg = lint(s).errors.join('\n');
  assert.match(msg, /col \+ w = 26 > 24/);
  assert.match(msg, /must be written bare/);
  assert.match(msg, /\{\{other\}\} has no entry/);
  assert.match(msg, /"display" must be one of/);
  assert.match(msg, /filter "nope" is not in "parameters"/);
});

test('lint catches overlaps, a 12-column layout and an unmapped filter', () => {
  const s = spec({ parameters: [...spec().parameters, { id: 'region', name: 'Region', type: 'string/=' }] });
  s.cards[1].layout = { col: 0, row: 1, w: 6, h: 3 };
  s.cards[2].layout = { col: 4, row: 2, w: 6, h: 3 };
  s.cards[0].layout = { col: 0, row: 0, w: 12, h: 1 };
  const r = lint(s);
  assert.match(r.errors.join('\n'), /overlaps card "orders"/);
  assert.match(r.warnings.join('\n'), /no card reaches past column 12/);
  assert.match(r.warnings.join('\n'), /"region" is not mapped/);
});

test('lint refuses a field filter on an aliased table', () => {
  const s = spec();
  s.cards[1].sql = 'SELECT COUNT(*) AS orders FROM orders o WHERE {{date}}';
  assert.match(lint(s).errors.join('\n'), /aliases as "o"/);
  s.cards[1].sql = 'SELECT COUNT(*) AS orders FROM public.orders AS x WHERE {{date}}';
  assert.match(lint(s).errors.join('\n'), /aliases as "x"/);
  s.cards[1].sql = 'SELECT COUNT(*) AS orders FROM orders\nWHERE {{date}}';
  assert.deepEqual(lint(s).errors, []);
});

test('sql tags skip snippets and card references', () => {
  assert.deepEqual(sqlTags('SELECT * FROM {{#12-x}} WHERE {{a}} AND {{ snippet: Active }} [[AND b = {{b}}]]'), ['a', 'b']);
});

test('bindings list the output columns that settings name', () => {
  assert.deepEqual(bindings({ 'graph.dimensions': ['month'], 'graph.metrics': ['revenue'], column_settings: { '["name","revenue"]': {} },
    series_settings: { revenue: { color: '#000' } } }).sort(), ['month', 'revenue']);
  assert.deepEqual(bindings({ 'graph.dimensions': ['month', 'channel'], series_settings: { Web: {} } }), ['month', 'channel']);
});

test('new dashboard: prepare, check, stage a preview, promote by moving it', async () => {
  const { wf, fake, specPath, casesPath } = setup();
  wf.prepare(specPath, 'first');
  const v = await wf.check(casesPath);
  assert.equal(v.queries, 'passed');
  assert.equal(v.cases, 2);
  const c = await wf.stage();
  const pv = fake.dashboards.get(c.preview.dashboard_id);
  assert.match(pv.name, /^\[PREVIEW\] Sales \(/);
  assert.equal(pv.dashcards.length, 3);
  const mapped = pv.dashcards.find(d => d.card_id && d.size_x === 12 && d.row === 1);
  assert.deepEqual(mapped.parameter_mappings[0].target, ['dimension', ['template-tag', 'date']]);
  assert.equal(fake.cards.get(mapped.card_id).dashboard_id, pv.id, 'preview cards are dashboard questions of the preview');
  assert.deepEqual(fake.cards.get(mapped.card_id).dataset_query.stages[0]['template-tags'][0]['field-id'], 11);
  const done = await wf.promote(true);
  assert.equal(done.closed, 'promoted');
  assert.equal(fake.dashboards.get(pv.id).name, 'Sales');
  assert.equal(fake.dashboards.get(pv.id).collection_id, 7);
  assert.equal(fake.cards.get(mapped.card_id).collection_id, 7);
});

test('check fails when settings name a column the query does not return', async () => {
  const s = spec(); s.cards[2].visualization_settings['graph.metrics'] = ['order_count'];
  const { wf, specPath, casesPath } = setup(s);
  wf.prepare(specPath);
  await assert.rejects(wf.check(casesPath), /Validation failed/);
  assert.equal(wf.load().validation.queries, 'failed');
  await assert.rejects(wf.stage(), /Run check/);
});

test('check reports a SQL error and blocks staging', async () => {
  const s = spec(); s.cards[1].sql = 'SELECT BROKEN AS orders FROM orders WHERE {{date}}';
  const { wf, specPath, casesPath, logs } = setup(s);
  wf.prepare(specPath);
  await assert.rejects(wf.check(casesPath), /Validation failed/);
  assert.ok(logs.some(l => /no such column: BROKEN/.test(l)));
});

test('a dashboard with filters needs at least two cases before staging', async () => {
  const { wf, specPath } = setup();
  wf.prepare(specPath);
  await wf.check();
  await assert.rejects(wf.stage(), /at least two cases/);
});

test('offline check leaves queries pending and staging refuses', async () => {
  const { wf, specPath, casesPath } = setup();
  wf.prepare(specPath);
  const v = await wf.check(casesPath, true);
  assert.equal(v.queries, 'pending');
  await assert.rejects(wf.stage(), /Run check/);
});

test('unresolved field names fail the check', async () => {
  const s = spec(); s.cards[1].template_tags.date.field = 'orders.nope';
  const { wf, specPath, casesPath } = setup(s);
  wf.prepare(specPath);
  await assert.rejects(wf.check(casesPath), /Validation failed/);
});

test('promote needs --approved and discard deletes only the preview', async () => {
  const { wf, fake, specPath, casesPath } = setup();
  wf.prepare(specPath); await wf.check(casesPath); const c = await wf.stage();
  await assert.rejects(wf.promote(false), /approval/);
  await wf.discard();
  assert.equal(fake.dashboards.has(c.preview.dashboard_id), false);
  assert.equal([...fake.cards.values()].length, 0, 'preview questions go with the preview');
  assert.throws(() => wf.prepare(join(c.preview.dashboard_id + 'x')), /ENOENT|no such file/);
});

test('a changed preview blocks promotion', async () => {
  const { wf, fake, specPath, casesPath } = setup();
  wf.prepare(specPath); await wf.check(casesPath); const c = await wf.stage();
  fake.dashboards.get(c.preview.dashboard_id).name = 'someone renamed it';
  await assert.rejects(wf.promote(true), /preview was changed/);
});

async function liveDashboard(t) {
  const env = setup();
  env.wf.prepare(env.specPath); await env.wf.check(env.casesPath); const c = await env.wf.stage(); await env.wf.promote(true);
  return { ...env, liveId: c.preview.dashboard_id };
}

test('edit an existing dashboard: export, edit, stage, promote in place with a backup', async () => {
  const { wf, fake, file, root, liveId, casesPath } = await liveDashboard();
  await wf.export(liveId);
  const { readJson } = await import('../tools/common.mjs');
  const edited = readJson(join(root, 'work/base.spec.json'));
  const orders = edited.cards.find(c => c.name === 'orders');
  orders.name = 'Orders placed';
  edited.cards.push(card('aov', { layout: { col: 0, row: 7, w: 6, h: 3 } }));
  const before = [...fake.cards.keys()];
  wf.prepare(file('edited.json', edited), 'rename + aov');
  await wf.check(casesPath);
  const c = await wf.stage();
  assert.equal(fake.cards.get(orders.card_id).name, 'orders', 'staging never touches live cards');
  await wf.promote(true);
  const live = fake.dashboards.get(liveId);
  assert.equal(fake.cards.get(orders.card_id).name, 'Orders placed', 'changed card updated in place');
  assert.equal(live.dashcards.length, 4);
  assert.ok(live.dashcards.some(d => d.id === orders.dashcard_id), 'existing dashcard id kept');
  assert.equal(fake.dashboards.has(c.preview.dashboard_id), false, 'preview removed after promotion');
  assert.equal(readdirSync(join(root, 'backups')).length, 1);
  assert.equal([...fake.cards.keys()].filter(id => !before.includes(id) && fake.cards.get(id).dashboard_id === liveId).length, 1, 'one new dashboard question');
});

test('a live change after export blocks staging and promotion', async () => {
  const { wf, fake, file, root, liveId, casesPath } = await liveDashboard();
  await wf.export(liveId);
  const { readJson } = await import('../tools/common.mjs');
  const edited = readJson(join(root, 'work/base.spec.json'));
  edited.cards[1].name = 'Changed';
  wf.prepare(file('edited.json', edited)); await wf.check(casesPath); await wf.stage();
  fake.dashboards.get(liveId).description = 'a colleague edited this';
  await assert.rejects(wf.promote(true), /live dashboard changed since export/);
});

test('changing a card shared with another dashboard needs explicit consent', async () => {
  const { wf, fake, file, root, liveId, casesPath } = await liveDashboard();
  const sharedId = fake.dashboards.get(liveId).dashcards.find(d => d.card_id).card_id;
  fake.share(sharedId);
  await wf.export(liveId);
  const { readJson } = await import('../tools/common.mjs');
  const edited = readJson(join(root, 'work/base.spec.json'));
  const target = edited.cards.find(c => c.card_id === sharedId);
  target.description = 'new wording';
  wf.prepare(file('edited.json', edited)); await wf.check(casesPath); await wf.stage();
  await assert.rejects(wf.promote(true), /used on 2 dashboards/);
  assert.equal(fake.cards.get(sharedId).description, 'orders in the period.', 'nothing written');
});

test('tabs: new tabs get negative ids and cards land on them', async () => {
  const s = spec({ tabs: [{ key: 'one', name: 'One' }, { key: 'two', name: 'Two' }] });
  s.cards[2].layout.tab = 'two';
  const { wf, fake, file, casesPath } = setup(s);
  wf.prepare(file('s.json', s)); await wf.check(casesPath); const c = await wf.stage();
  const pv = fake.dashboards.get(c.preview.dashboard_id);
  assert.deepEqual(pv.tabs.map(t => t.name), ['One', 'Two']);
  const onTwo = pv.dashcards.filter(d => d.dashboard_tab_id === pv.tabs[1].id);
  assert.equal(onTwo.length, 1);
});

test('export is stable: two exports of the same dashboard hash the same, and filters stay friendly', async () => {
  const { wf, fake, liveId } = await liveDashboard();
  const a = fromLive(await fake.dashboard(liveId)).spec, b = fromLive(await fake.dashboard(liveId)).spec;
  assert.equal(hash(a), hash(b));
  const orders = a.cards.find(c => c.name === 'orders');
  assert.deepEqual(orders.filters, { date: 'date' });
  assert.equal(orders.template_tags.date.field_id, 11);
  assert.deepEqual(lint(a).errors, []);
});

test('dashcards: text cards map filters to text tags, virtual cards have no card id', () => {
  const s = spec();
  s.cards.push({ key: 'note', text: 'Period: {{date}}', filters: { date: 'date' }, layout: { col: 0, row: 9, w: 24, h: 2 } });
  const dcs = dashcards(s, { cards: { orders: 101, by_category: 102 }, dashcards: {}, tabs: {} }, x => 1, () => 11);
  const note = dcs.at(-1);
  assert.equal(note.card_id, null);
  assert.deepEqual(note.parameter_mappings[0].target, ['text-tag', 'date']);
  assert.equal(note.visualization_settings.virtual_card.display, 'text');
  assert.ok(dcs.every(d => d.id < 0));
});

test('template tags resolve friendly field names and keep raw ids', () => {
  const tags = templateTags({ template_tags: { a: { type: 'dimension', field: 'orders.created_at' }, b: { type: 'number', default: '5' }, c: { type: 'dimension', field_id: 21 } } }, () => 11);
  assert.deepEqual(tags.a.dimension, ['field', {}, 11]);
  assert.equal(tags.a['widget-type'], 'category');
  assert.equal(tags.b.default, '5');
  assert.deepEqual(tags.c.dimension, ['field', {}, 21]);
});
