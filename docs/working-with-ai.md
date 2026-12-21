# Working with AI tools

Every AI tool reads the same instructions: [AGENTS.md](../AGENTS.md). The tool-specific files only point to it, so the rules can't drift apart. Open the repository root as the workspace (or upload the bundle, for chat apps) and describe the dashboard you want.

| Tool | What it reads | How to start |
|---|---|---|
| **Claude Code** | `CLAUDE.md` (imports AGENTS.md), the skill in `.claude/skills/metabase-dashboard-workflow/`, `.claude/settings.json` (denies MCP write tools) | Open the folder and ask, or type `/metabase-dashboard-workflow` |
| **OpenAI Codex** | `AGENTS.md` and the skill in `.agents/skills/metabase-dashboard-workflow/` | Open the folder and ask, or mention `$metabase-dashboard-workflow` |
| **Gemini CLI** | `GEMINI.md` (imports AGENTS.md) | Open the folder and ask |
| **Cursor** | `.cursor/rules/metabase-dashboard-workflow.mdc` (always applied) | Open the folder and ask in Agent mode |
| **GitHub Copilot** | `.github/copilot-instructions.md` and `AGENTS.md` | Ask in Copilot Chat or agent mode |
| **Chat apps** and API or local models | `ai/context-lite.md` or `ai/context-full.md` | Upload one file, see below |

To let the model also browse your Metabase (existing questions, glossary, metrics), connect the official MCP server: [mcp-and-cli.md](mcp-and-cli.md).

## Example requests

From a prompt to a preview:

```text
Follow AGENTS.md. Build a Metabase dashboard for the sales team in the "Warehouse" database:
orders, revenue and average order value as KPIs, revenue by month, and orders by category.
Filters: order date (default last 12 months) and category. Revenue = sum of total, tax included.
Look at the schema first, write the spec, check it with four cases and stage a preview.
Stop there and send me the preview link.
```

A change to an existing dashboard:

```text
Follow AGENTS.md. Export dashboard 42. Add a "Discount share" KPI next to revenue, and make
"Orders by category" a row chart sorted largest first. Keep everything else. Stage a preview.
```

Configure `.env` yourself first; never paste the API key into a chat. The agent must stop after `stage` and wait for your approval of the preview before it runs `promote --approved`.

## Chat apps without the repository

A chat app can't run the tools against your Metabase. Give it the instructions as one file:

| File | Contains | Use it when |
|---|---|---|
| `ai/context-lite.md` | AGENTS.md, the spec format, Metabase facts, validation, connected workflow, templates | Drafting or reviewing a spec |
| `ai/context-full.md` | Everything in lite plus the source of every tool and the example spec | The model should run the tools in its own sandbox, or explain them exactly |

Upload the file together with `work/schema-<id>.md` (tables and columns only; remove anything confidential first) and write:

```text
This file holds the instructions for my Metabase dashboard workflow. Follow its AGENTS.md section.
Use the attached schema. Write a dashboard spec for: [describe the dashboard]. Give me the complete
spec and a cases file, and list every check you could not run as pending.
```

Save the spec and run `lint`, `prepare`, `check` and `stage` yourself.

## Rebuilding the bundle

```bash
node tools/build_ai_bundle.mjs           # writes ai/context-lite.md and ai/context-full.md
node tools/build_ai_bundle.mjs --check   # exit 1 if they are out of date (the tests run this too)
```

## Continuing in a new session or another model

Keep `work/HANDOFF.md` (from [templates/HANDOFF.md](../templates/HANDOFF.md)) up to date. A new session reads it together with `node tools/workflow.mjs status`. Approval given in an earlier session covers only the preview it was given for.
