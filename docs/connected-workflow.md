# Connected workflow

Run commands from the repository root. `.env`, `work/` and `backups/` resolve from the root; file arguments resolve from your current directory.

## Configure

Copy `.env.example` to `.env` and set `MB_URL` (the base URL, with a subpath if Metabase has one) and `MB_API_KEY`. Never attach `.env` or the key to a chat.

**API key.** An admin creates it under *Admin → Settings → Authentication → API keys* and picks the group whose permissions it gets. Give it a group that can:

- view the databases the dashboards use (with native query rights, for SQL cards);
- curate the collections where previews and dashboards live.

Use a read-only database user for the connection: `check` executes every query.

Optional settings:

| Variable | Use |
|---|---|
| `MB_PREVIEW_COLLECTION_ID` | Put previews in this collection instead of the dashboard's own |
| `MB_TIMEOUT_MS` | Request timeout, default 300000 |
| `MB_SCREENSHOT_EMAIL`, `MB_SCREENSHOT_PASSWORD` | A viewer account for `tools/screenshot.mjs` (a browser can't use an API key) |

## Steps

```sh
node tools/workflow.mjs databases
node tools/workflow.mjs schema "Warehouse" orders,products      # -> work/schema-<id>.md
# write work/sales.spec.json, or: export <id> and edit a copy of work/base.spec.json
node tools/workflow.mjs lint work/sales.spec.json
node tools/workflow.mjs prepare work/sales.spec.json "Sales overview, first version"
node tools/workflow.mjs check --cases work/cases.json
node tools/workflow.mjs stage
```

`stage` creates `[PREVIEW] <name> (<suffix>)` with its own copies of every card (dashboard questions of the preview), so the live dashboard and its cards are untouched. Share the URL, the candidate hash, the diff and what was not checked, then wait.

```sh
node tools/workflow.mjs promote --approved     # after the user approved this preview
node tools/workflow.mjs discard                # if the user rejected it
```

- **New dashboard:** `promote` renames the reviewed preview and moves it to `collection_id` (its cards move with it). Nothing else is written.
- **Existing dashboard:** `promote` checks that the live dashboard and the preview are unchanged, refuses when a changed card is a collection question used on other dashboards, saves a backup to `backups/`, updates changed cards in place, creates new cards as dashboard questions, saves tabs, filters and layout, and then deletes the preview.

## Recovery

- **Live changed** after export: `discard`, `export` again, reapply the edit, `prepare`, `check`, `stage`. Never edit the recorded base to get past the guard.
- **Preview changed** (someone edited it in Metabase): look at what changed, then discard and stage again. A changed preview needs a new review.
- **Stage failed** half way: `work/candidate.json` records `preview.pending` and, once created, `preview.dashboard_id`. Look at that dashboard in Metabase, delete it if it is incomplete, remove the `preview` entry from the candidate and stage again.
- **Promotion interrupted:** `promotionPending` blocks a second promotion and discard. Look at the live dashboard and its revision history first. The backup in `backups/` and Metabase's revision history both hold the version before the save. Clear the flag only after you know what happened.
- **Rollback:** revert the revision in Metabase (*dashboard → … → Edit history*), or prepare a new candidate from the backup's content and go through the workflow.

State-changing commands hold `work/workflow.lock`. If a process crashed, check that nothing is still running before you delete a stale lock.

## Limits

- Metabase has no version precondition on saves. The guard compares the live content right before writing, but a save that lands between that read and the write is not detected. Promote when nobody is editing the dashboard.
- Settings outside the spec (embedding, caching, subscriptions, public links, verification) are neither read nor changed.
- Card changes that `promote` writes to a shared collection question affect every dashboard and alert that uses it; that's why it needs `"update_shared_card": true`.
