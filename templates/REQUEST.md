# Dashboard request

Required before writing a spec:

- Who will use it and which questions it must answer (three to five).
- The database, and the tables if known.
- Every metric with its definition: what is counted or summed, which rows are excluded, taxes, returns, currency.
- Filters: which, their defaults, and which cards each one controls.
- New dashboard (and its collection) or the id of the dashboard to change.

Useful when they matter:

- Comparisons: previous period, last year, a target (and where the target comes from).
- Time zone and the meaning of a "day"; whether today's partial data should show.
- Tabs, wall screen or laptop, light or dark viewers.
- Existing questions to reuse, or a dashboard to match in style.
- Authorization already given: preview only, or promote after review.
- The current `work/HANDOFF.md` when resuming.

Never include an API key. Configure `.env` locally.
