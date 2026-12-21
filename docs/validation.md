# Validation coverage

## lint (offline)

`node tools/workflow.mjs lint <spec.json>` needs no server. Errors:

- the spec version, a name, unique card keys, a known `display`, exactly one of `sql` or `dataset_query`, one SQL statement;
- every `{{name}}` in the SQL has a template tag; a field filter has a field and is written bare; a field filter is not on an aliased table; a required tag without a default has a dashboard filter;
- layout on the 24-column grid: integers, `col + w ≤ 24`, no overlaps, a known tab;
- filters name a known parameter and a known template tag; only text and heading cards take filters among the non-query cards;
- parameter types are Metabase's own.

Warnings: a query card without a description, an unused template tag, a parameter mapped to no card, and a tab where no card reaches past column 12 (a layout drawn on 12 columns).

## check (connected)

`node tools/workflow.mjs check --cases <cases.json>` resolves database and field names through the metadata API, then runs **every query card for every case** through `POST /api/dataset`, with the dashboard filter values the case sets (a parameter's `default` when the case doesn't set it). It records status, row count and time per card and case; **row values are never printed or stored**. A failed query prints Metabase's one-line error, which names SQL objects, so the query can be fixed.

It fails when a query fails, a database or field name doesn't resolve, the visualization settings name a column the query doesn't return, or a `smartscalar` has no date column. It warns when a query takes over 10 s, a number card returns more than one row, a pie has more than 5 slices, or a card returns 0 rows in every case.

### Cases

```json
{ "cases": [
  { "name": "default period", "values": {} },
  { "name": "closed month", "values": { "date": "2026-03-01~2026-03-31" } },
  { "name": "narrow filter", "values": { "date": "past30days", "category": ["Gizmo"] } },
  { "name": "empty period", "values": { "date": "2020-01-01~2020-01-31" } }
] }
```

Values use Metabase's filter syntax: dates as `past30days`, `thisyear`, `2026-03` or `from~to`; string and category filters as a list. Cover the default, a closed past period, a narrow filter and a period with no data: many bugs show only with a filter or on an empty result. When the dashboard has filters, `stage` refuses a check that ran fewer than two cases. With `--offline`, queries stay pending and `stage` refuses.

## What the checks can't prove

- That a metric is defined correctly, or that totals match a known figure. Compare one or two numbers with a trusted source when a calculation changes.
- How the dashboard looks: clipped titles, crowded charts, colours, empty states. Look at the preview (`tools/screenshot.mjs` or a browser) and say so separately.
- Click behaviour, linked filters and filter value lists.
- Permissions of the people who will view it.

## Evidence

`check` records its results against the candidate hash and the Metabase it ran on. A changed spec needs `prepare` and `check` again. After `stage`, a changed preview or live dashboard needs a new review. Record the commands and results in `work/HANDOFF.md`, keeping lint, query checks and visual inspection apart.
