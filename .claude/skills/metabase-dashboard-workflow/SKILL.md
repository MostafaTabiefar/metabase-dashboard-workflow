---
name: metabase-dashboard-workflow
description: Build a Metabase dashboard from a request, or change an existing one, safely. Read the schema, write a dashboard spec (cards with SQL, filters, tabs, 24-column layout), lint it, run every query for several filter cases, stage a separate [PREVIEW] dashboard, and promote only after the user approves. Use for any request to create, change, rearrange or fix a Metabase dashboard, question or filter.
---

# Metabase dashboard workflow

The repository root is three folders above this skill (it holds `AGENTS.md` and `tools/workflow.mjs`). Run every command from that root and follow [AGENTS.md](../../../AGENTS.md): it is the single source of truth for every AI tool. This skill is the short task checklist. It needs the whole repository, so don't copy this folder on its own.

## Never

- Never write to Metabase except through `tools/workflow.mjs`: no ad hoc API calls, no `mb` create/update/archive, no MCP write tools.
- Never print, log or commit `MB_API_KEY`, and never ask for it in a chat. Never share files from `work/` or `backups/`.

## Steps

1. **Choose the task** (new dashboard, change, files only, continuation) as described in AGENTS.md. If essentials are missing, use [templates/REQUEST.md](../../../templates/REQUEST.md) and ask for them together.
2. **Read the data.** `node tools/workflow.mjs databases`, then `schema <db> <tables>` and read `work/schema-<id>.md`. To change a dashboard: `export <id>`, copy `work/base.spec.json` and edit the copy.
3. **Write the spec.** Read [docs/spec.md](../../../docs/spec.md) and, before writing SQL with filters or chart settings, [docs/metabase-facts.md](../../../docs/metabase-facts.md). Name every card for what it measures and define it in `description`.
4. **Lint and prepare.** `lint <spec>` must report 0 errors. `prepare <spec> "note"` prints the diff. Nothing has reached Metabase yet.
5. **Check.** Write cases (default, closed past period, narrow filter, empty period; [docs/validation.md](../../../docs/validation.md)) and run `check --cases <cases.json>`. Fix every failure.
6. **Stage** when the task authorizes a preview. Read [docs/connected-workflow.md](../../../docs/connected-workflow.md) first. Look at the preview (`node tools/screenshot.mjs <id> work/shot.png`). Share the URL, the hash, the diff and every pending check, then **wait**.
7. **Promote or discard.** Once the user approves this preview, run `promote --approved`; if they reject it, `discard`. If a guard trips, export again, reapply the edit and check again; never force.
8. **Hand off.** Keep `work/HANDOFF.md` (from [templates/HANDOFF.md](../../../templates/HANDOFF.md)) up to date when the work continues later.
