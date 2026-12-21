# Metabase facts that matter when you generate dashboards

Tested on Metabase 66.1 (open source). Items marked **(tested)** were checked against a running instance while this repository was built.

## Native SQL with filters

- A query is stored as `{"lib/type": "mbql/query", "database": <id>, "stages": [{"lib/type": "mbql.stage/native", "native": "<sql>", "template-tags": {…}}]}`. Metabase reads `template-tags` back as a **list** with `field-id` instead of `dimension` **(tested)**; the workflow accepts both forms.
- A field filter is written bare: `WHERE {{date}}`. Metabase expands it to the right SQL (`IN`, `BETWEEN`, …). With no value it becomes `1 = 1`, so the query returns everything.
- A field filter is written with the table's **real name** (`ORDERS.CREATED_AT`). If the SQL aliases that table (`FROM ORDERS O`), the query fails with "no such column: ORDERS.CREATED_AT" **(tested)**. `lint` refuses this.
- A field filter binds only to a physical column, not to an expression or a CTE column. Use a raw variable for those.
- Optional clauses: `[[AND total > {{min_total}}]]`, keyword inside the brackets. Several optional clauses need a real `WHERE` first: `WHERE 1 = 1 [[AND …]] [[AND …]]`.
- One statement only, no DDL. The database connection should be read-only: `check` executes the SQL.
- Dashboard filter → card: `["dimension", ["template-tag", "<tag>"]]` for a field filter, `["variable", ["template-tag", "<tag>"]]` for a raw variable, `["dimension", ["field", <field-id>, null]]` for a structured query column, `["text-tag", "<name>"]` for a text card.

## Dashboards

- The grid has 24 columns. Metabase stores whatever geometry it gets, overlaps included.
- `PUT /api/dashboard/:id` replaces the whole `dashcards`, `tabs` and `parameters` lists: anything left out is deleted, a negative id creates a new item **(tested)**.
- When the dashboard has tabs, a save that sends `dashcards` without `tabs` fails with "The tab of a dashboard card must belong to its dashboard" **(tested)**.
- A card created with `dashboard_id` is a **dashboard question**: it lives inside the dashboard, moves with it, is archived automatically when removed from it, and is deleted with the dashboard **(tested)**. The workflow creates every new card this way.
- A **collection question** can be on several dashboards (`dashboard_count`, `GET /api/card/:id/dashboards`). Changing it changes every dashboard that uses it.
- Metabase keeps a revision for every dashboard save (`GET /api/revision?entity=dashboard&id=<id>`), and an admin can revert one in the UI.
- There is no optimistic locking: the API accepts a save based on an old read. The workflow therefore reads live content again right before it writes and compares it with the base; a save by someone else in the seconds between that read and the write is not detected.
- A filter widget shows on a tab only if it is mapped to a card on that tab.

## Visualization settings

Settings name **output column names** (the SQL aliases), never field ids. Nothing validates them: an unknown key is ignored and a wrong column name renders a blank card. `check` compares every name with the columns the query returns.

| Display | Key settings |
|---|---|
| `scalar` | `scalar.field`; number format in `column_settings` |
| `smartscalar` | `scalar.field`, `scalar.comparisons` (up to 3 of `{id, type: previousPeriod \| previousValue \| periodsAgo (value) \| staticNumber (value, label) \| anotherColumn (column, label)}`), `scalar.compact_primary_number`, `scalar.switch_positive_negative`; needs a column whose **type** is date or timestamp, or it shows "Group only by a time field". Saved `result_metadata` doesn't change that. SQLite (the Sample Database) returns computed dates (`date(x, 'start of month')`, `MIN(x)`, `CAST`) as text; select the raw column (`SELECT ORDERS.CREATED_AT AS month … GROUP BY date(ORDERS.CREATED_AT, 'start of month')`). Warehouses return a date from `date_trunc` |
| `progress` | `progress.value`, `progress.goal` (number or column name), `progress.color` |
| `gauge` | `gauge.segments: [{min, max, color, label}]` |
| `line` `area` `bar` `combo` | `graph.dimensions` (x, then an optional breakout), `graph.metrics`, `stackable.stack_type` (`stacked`, `normalized`), `graph.show_goal`, `graph.goal_value`, `graph.goal_label`, `graph.show_values`, `graph.label_value_formatting` (`compact`), `graph.x_axis.title_text`, `graph.y_axis.title_text`, `graph.y_axis.auto_split`, `graph.tooltip_columns`, `series_settings` |
| `row` | as bar; categories are `graph.dimensions` |
| `pie` | `pie.dimension`, `pie.metric`, `pie.show_total`, `pie.percent_visibility` (`legend`, `inside`, `both`, `off`), `pie.slice_threshold` |
| `funnel` | `funnel.dimension`, `funnel.metric`, `funnel.type` |
| `waterfall` | `waterfall.increase_color`, `waterfall.decrease_color`, `waterfall.total_color`, `waterfall.show_total` |
| `table` | `table.columns: [{name, enabled}]`, `table.column_formatting` (conditional formatting rules), `table.pivot` |
| `pivot` | `pivot_table.column_split: {rows, columns, values}`; structured queries only |
| `sankey` | `sankey.source`, `sankey.target`, `sankey.value` |

**`series_settings`** is keyed by the series name (the metric's column name, or the breakout value): `{ "revenue": { "color": "#2F6FDE", "display": "line", "line.style": "dashed", "line.size": "M", "line.marker_enabled": false, "axis": "left", "title": "Revenue", "show_series_values": true } }`.

**`column_settings`** is keyed by a JSON string: `"[\"name\",\"revenue\"]"`. Keys: `column_title`, `number_style` (`decimal`, `currency`, `percent`, `scientific`), `currency`, `currency_style`, `decimals`, `scale`, `prefix`, `suffix`, `number_separators`, `show_mini_bar`, `date_style`, `time_enabled`, `view_as`, `link_url`, `link_text`, `text_align`. A card read back may key a column as `["ref", ["field", <id>, …]]`; edit it under the key it already has.

**Conditional formatting** (`table.column_formatting`): `{ "columns": ["margin"], "type": "single", "operator": "<", "value": 0, "color": "#D64545", "highlight_row": false }` or `{ "columns": ["rating"], "type": "range", "colors": ["#FFFFFF", "#2F6FDE"], "min_type": null, "max_type": null }`.

**Click behaviour** lives in a dashcard's settings (`dashcard_settings` in the spec): `{"click_behavior": {"type": "crossfilter", "parameterMapping": {…}}}` or `{"type": "link", "linkType": "url", "linkTemplate": "https://…/{{ORDER_ID}}"}`. Native SQL cards can't drill through; cross-filter and links work.

## Things the open-source edition doesn't have

Custom visualizations, instance-wide chart colours, fonts and "Appearance" settings, and per-group MCP tool controls are Pro/Enterprise features. On the open-source edition, colours and formats are set card by card, which is what the sibling design kit automates. Dark mode is a per-user setting, not a dashboard setting.
