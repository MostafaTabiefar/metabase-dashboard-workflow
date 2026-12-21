# The dashboard spec

A spec is one JSON file that describes one dashboard. A person or an AI model writes it; `tools/workflow.mjs` checks it and turns it into Metabase API calls. A complete example: [examples/orders.spec.json](../examples/orders.spec.json).

```jsonc
{
  "spec": "metabase-dashboard-spec/v1",
  "name": "Orders overview",                 // dashboard title
  "description": "What it is for",
  "database": "Sample Database",             // default database for SQL cards: id or exact name
  "collection_id": 12,                       // where promote puts a new dashboard; null = "Our analytics"
  "width": "full",                           // "fixed" (default) or "full"
  "auto_apply_filters": true,
  "tabs": [{ "key": "overview", "name": "Overview" }],          // optional
  "parameters": [ … ],                       // dashboard filters
  "cards": [ … ]                             // query cards and text, heading, link, iframe cards
}
```

## Parameters (dashboard filters)

```json
{ "id": "date", "name": "Order date", "type": "date/all-options", "default": "past30days" }
```

`id` is your own slug-like string, unique in the dashboard. `slug` defaults to the name. `type` is one of `date/all-options`, `date/range`, `date/single`, `date/relative`, `date/month-year`, `date/quarter-year`, `string/=`, `string/!=`, `string/contains`, `string/does-not-contain`, `string/starts-with`, `string/ends-with`, `number/=`, `number/!=`, `number/between`, `number/>=`, `number/<=`, `category`, `id`, `boolean/=`, `temporal-unit`, `location/city`, `location/state`, `location/zip_code`, `location/country`, or the bare `text`, `number`, `date`, `boolean`. Any other key Metabase knows (`required`, `values_source_type`, `values_source_config`, `filteringParameters`, …) passes through unchanged.

Default values use Metabase's filter syntax: `past30days`, `past12months~` (including this month), `thisyear`, `2026-03-01~2026-03-31`, `2026-03` and, for string filters, a list: `["Gizmo"]`.

## Query cards

```jsonc
{
  "key": "revenue",                          // required, unique, stable: the diff and the guards use it
  "name": "Revenue",                         // the card title: say what is measured
  "description": "Sum of order totals, tax included, in the selected period.",
  "display": "scalar",
  "sql": "SELECT SUM(ORDERS.TOTAL) AS revenue FROM ORDERS WHERE {{date}}",
  "template_tags": {
    "date": { "type": "dimension", "field": "ORDERS.CREATED_AT", "widget-type": "date/all-options" }
  },
  "visualization_settings": { "scalar.field": "revenue" },
  "dashcard_settings": { },                   // optional: settings for this dashboard only (click behaviour)
  "filters": { "date": "date" },             // dashboard parameter id -> template tag name
  "layout": { "tab": "overview", "col": 0, "row": 1, "w": 6, "h": 3 },
  "database": 1                              // optional, overrides the dashboard default
}
```

- **`display`**: `scalar` (one number), `smartscalar` (number with change vs the previous period; needs a date column), `progress`, `gauge`, `line`, `area`, `bar`, `row` (horizontal bars), `combo`, `pie`, `funnel`, `waterfall`, `scatter`, `table`, `pivot`, `map`, `sankey`, `object`, `boxplot`.
- **`sql`** is one statement. Instead of `sql`, a card can carry a raw Metabase `dataset_query` (structured MBQL or native). Then `filters` values must be raw targets (below).
- **`template_tags`**, one per `{{name}}` in the SQL:
  - field filter: `{ "type": "dimension", "field": "TABLE.COLUMN" }` (or `"SCHEMA.TABLE.COLUMN"`, or `"field_id": 13`), plus `widget-type` (default `category`). Write it **bare** in the SQL: `WHERE {{date}}`, `AND {{category}}`. With no value it becomes `1 = 1`.
  - raw variable: `{ "type": "text" | "number" | "date", "default": "…", "required": true }`. You write the operator: `WHERE total > {{min_total}}`. Wrap optional clauses: `[[AND total > {{min_total}}]]`.
  - `display-name` defaults to the name in title case; `id` defaults to the name.
- **`visualization_settings`** names the SQL's **output columns** (`AS revenue` → `"revenue"`), never field ids. The full key catalog is in [metabase-facts.md](metabase-facts.md).
- **`filters`** maps a dashboard parameter to this card. A tag name gives `["dimension", ["template-tag", name]]` for a field filter and `["variable", ["template-tag", name]]` for a raw variable. Any array is used as the raw target, for example `["dimension", ["field", 13, null]]` on a structured query.
- **`series`**: optional list of card ids drawn on the same chart (line, area and bar only).

## Text, heading, link and iframe cards

```json
{ "key": "title", "heading": "Sales", "layout": { "col": 0, "row": 0, "w": 24, "h": 1 } }
{ "key": "notes", "text": "**Revenue** includes tax. Period: {{date}}", "filters": { "date": "date" }, "layout": { "col": 0, "row": 12, "w": 24, "h": 2 } }
{ "key": "docs", "link": { "url": "https://example.com/metrics" }, "layout": { "col": 0, "row": 14, "w": 8, "h": 1 } }
{ "key": "map", "iframe": "https://www.youtube.com/embed/…", "layout": { "col": 0, "row": 15, "w": 12, "h": 6 } }
```

A text card is Markdown; `{{date}}` shows the value of a mapped filter. An iframe card shows only hosts on the admin's allowed list (setting `allowed-iframe-hosts`).

## The grid

The grid has **24 columns**; rows have no limit. `col + w ≤ 24`, cards must not overlap. Metabase's default sizes (w × h): number and trend 6 × 3, pie 12 × 8, table and pivot 12 × 9, waterfall 14 × 6, sankey 16 × 10, heading 24 × 1, text 12 × 3, other charts 12 × 6. Four KPIs across: `w: 6`; three: `w: 8`; two charts: `w: 12`.

## A spec exported from a live dashboard

`export` adds what the workflow needs to update the dashboard in place. Keep these when you edit:

- `source`: the dashboard id, the Metabase it came from, and which cards are shared with other dashboards.
- `card_id` and `dashcard_id` on each card, `id` on each tab. Remove a card's `card_id` to give this dashboard a new copy of it instead of changing the original.
- Exported keys come from card names (`orders_by_category`) and, for text cards, the kind and dashcard id (`text_43`).
