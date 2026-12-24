<div align="center">

# Metabase Dashboard Workflow

**Build and change Metabase dashboards from a prompt with any AI agent, safely: the model writes a short dashboard spec, every query runs for several filter cases, a `[PREVIEW]` dashboard is staged, and nothing reaches the live dashboard until a person approves it.**

[![Metabase](https://img.shields.io/badge/Metabase-66%2B-509EE3?logo=metabase&logoColor=white)](https://www.metabase.com/docs/latest/api)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B%2C%20no%20dependencies-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-official%20Metabase%20server-6E56CF)](docs/mcp-and-cli.md)
[![AGENTS.md](https://img.shields.io/badge/AGENTS.md-Claude%20%C2%B7%20Codex%20%C2%B7%20Gemini%20%C2%B7%20Cursor%20%C2%B7%20Copilot-6E56CF)](docs/working-with-ai.md)
[![Tests](https://img.shields.io/badge/tests-25%20passing-2EA44F)](tests/workflow.test.mjs)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**English** · [فارسی](README.fa.md)

<img src="assets/preview.png" alt="A Metabase dashboard staged as a [PREVIEW] by the workflow on Metabase's Sample Database: four KPIs, revenue by month against a target, revenue by category, orders by customer source, top vendors, a product table and a definitions card" width="900">

</div>

---

## Why this workflow?

Metabase now has an official MCP server and CLI, so an AI model can create questions and dashboards directly. That is fast, and it is also how a dashboard the whole team uses gets broken: a query that fails with a filter, a chart that renders blank because a setting names the wrong column, a colleague's edit overwritten. This repo adds the missing steps between "the model wrote it" and "it's live":

```
request ─► schema ─► spec ─► lint ─► prepare ─► check ──────────────► stage [PREVIEW] ─► human review ─► promote --approved
                             (offline)          (every query ×         (own copies of     (live unchanged? shared card?
                                                 every filter case)     every card)         backup first)
```

## Features

| | Feature | Description |
|---|---|---|
| 📝 | **Dashboard spec** | One short JSON file: filters, tabs and cards with SQL, chart type, settings and grid position. Easy for a model to write and for a person to review ([docs/spec.md](docs/spec.md)) |
| 🧹 | **Offline lint** | 24-column grid, overlaps, unknown chart types, `{{tags}}` without a definition, field filters behind an operator or on an aliased table, filters mapped to nothing |
| 🧪 | **Query checks** | Runs every card for every case (default, closed period, narrow filter, empty period) and reports row counts and timings, never values. Fails when a setting names a column the query doesn't return |
| 👀 | **Preview dashboard** | `[PREVIEW]` with its own copies of every card, so the live dashboard and its questions are untouched until approval |
| 🔒 | **Guards** | Promote refuses when the live dashboard or the preview changed, and when a changed card is shared with other dashboards. Backup first; Metabase's revision history as a second net |
| 🔌 | **Official MCP and CLI** | Tested setup for Metabase's own MCP server with read-only permissions, plus the `mb` CLI for exploration ([docs/mcp-and-cli.md](docs/mcp-and-cli.md)) |
| 🤖 | **Any AI tool** | One `AGENTS.md` for Claude Code, Codex, Gemini CLI, Cursor and Copilot, a skill, and single-file bundles for chat apps |
| 📸 | **Screenshots** | Headless Chrome capture of a preview, for the model or the reviewer to look at |

## Quick start: try it offline

```bash
cd metabase-dashboard-workflow     # after cloning
node tools/workflow.mjs lint examples/orders.spec.json
node tools/workflow.mjs prepare examples/orders.spec.json "Orders overview"
node tools/workflow.mjs check --offline
node --test tests/*.test.mjs       # 25 tests against an in-memory Metabase
```

The only requirement is **Node.js 22+**; there are no packages to install.

## Connected: from a prompt to a preview

```bash
cp .env.example .env                                      # MB_URL, MB_API_KEY
node tools/workflow.mjs databases
node tools/workflow.mjs schema "Sample Database" ORDERS,PRODUCTS
# the model writes work/orders.spec.json (or: export <id> and edit a copy)
node tools/workflow.mjs lint work/orders.spec.json
node tools/workflow.mjs prepare work/orders.spec.json "Orders overview"
node tools/workflow.mjs check --cases examples/cases.example.json
node tools/workflow.mjs stage                             # prints the preview URL and the diff
node tools/workflow.mjs promote --approved                # after a person approved that preview; or: discard
```

Try it on the **Sample Database** that ships with every Metabase: `examples/orders.spec.json` is a small dashboard to start from. The picture above is the metabase-design-kit demo, checked (9 cards × 4 cases) and staged by this workflow. Permissions and recovery: [docs/connected-workflow.md](docs/connected-workflow.md).

A prompt for Claude Code or Codex in this folder:

```text
Build a Metabase dashboard for the sales team in the "Sample Database": orders, revenue and average
order value as KPIs, revenue by month and orders by category, with order date and category filters.
Check it with four cases and stage a preview. Stop there and send me the link.
```

## Tools

| File | Purpose |
|---|---|
| [`tools/workflow.mjs`](tools/workflow.mjs) | `databases`, `schema`, `export`, `lint`, `prepare`, `check`, `stage`, `status`, `promote --approved`, `discard`, with a lock file |
| [`tools/common.mjs`](tools/common.mjs) | API client, spec compiler, lint, diff |
| [`tools/live.mjs`](tools/live.mjs) | Live dashboard → spec, database and field name resolution, schema description |
| [`tools/screenshot.mjs`](tools/screenshot.mjs) | Headless Chrome screenshot of a dashboard |
| [`tools/build_ai_bundle.mjs`](tools/build_ai_bundle.mjs) | Packs the instructions into `ai/context-lite.md` and `ai/context-full.md` |

## Use with AI tools

| Tool | Reads |
|---|---|
| Claude Code | `CLAUDE.md` → `AGENTS.md`, skill in `.claude/skills/`, `.claude/settings.json` (denies MCP write tools) |
| OpenAI Codex | `AGENTS.md`, skill in `.agents/skills/` |
| Gemini CLI | `GEMINI.md` → `AGENTS.md` |
| Cursor | `.cursor/rules/` → `AGENTS.md` |
| GitHub Copilot | `.github/copilot-instructions.md` → `AGENTS.md` |
| ChatGPT, Claude.ai, API and local models | `ai/context-lite.md` or `ai/context-full.md` |

## FAQ

### How is this different from Metabase's MCP server or Metabot?

They let a model read and write Metabase directly. This repo is the path for **writes**: a reviewed preview, query checks for several filter values, and guards against overwriting someone's work. Connect the MCP server with read-only permissions (the consent page lets you untick the write ones) and let every write go through `tools/workflow.mjs`.

### Does it work on the open-source edition?

Yes. Everything here uses the open-source API: cards, dashboards, tabs, filters, dashboard questions and API keys. Tested on Metabase 66.1.

### Native SQL or the query builder?

Specs are written in SQL with template tags, because a model writes SQL reliably and a person can review it. A card can also carry a raw `dataset_query` (structured MBQL) when you copy one from an existing question.

### What happens when someone edits the dashboard while my change is staged?

`promote` compares the live dashboard with the version you exported. If anything changed, it stops: export again, reapply the edit, check and stage again. Metabase has no locking on saves, so the guard can't catch a save in the last seconds before the write; promote when nobody is editing.

### What about colours and layout standards?

The sibling **metabase-design-kit** repo has colour tokens checked for light and dark mode, card recipes, a 24-column layout builder and a design lint, and its builder writes specs for this workflow.

## Repository structure

```
metabase-dashboard-workflow/
├── AGENTS.md                        # instructions for every AI tool (single source of truth)
├── CLAUDE.md  GEMINI.md             # pointers to AGENTS.md
├── .claude/  .agents/               # skills; .claude/settings.json denies MCP write tools
├── .cursor/rules/  .github/         # Cursor and Copilot pointers
├── ai/                              # generated single-file context for chat apps
├── docs/                            # spec, Metabase facts, validation, connected workflow, MCP and CLI, AI tools
├── templates/                       # request and handoff templates
├── examples/                        # a spec and cases on the Sample Database
├── tests/                           # offline tests with an in-memory Metabase
└── tools/                           # workflow CLI, live export, screenshot, bundle builder
```

## Contributing

Ideas, bug reports and improvements are welcome. Run `node --test tests/*.test.mjs` before sending a change.

## Install the agent skill

```bash
npx skills add MostafaTabiefar/metabase-dashboard-workflow
```

This adds the skill to Claude Code, Codex, Cursor, Gemini CLI or another agent through the open [skills CLI](https://skills.sh). The skill uses this repository's tools and docs, so also clone the repository (`git clone https://github.com/MostafaTabiefar/metabase-dashboard-workflow`) and open your agent in that folder.

## License

Released under the [MIT License](LICENSE).
