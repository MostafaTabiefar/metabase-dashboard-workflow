# Connect an AI model: the MCP server and the `mb` CLI

Metabase ships two official ways for an agent to reach it. Use them to **read**: find tables, look at existing questions and dashboards, try a query. Let every **write** go through `tools/workflow.mjs`, which adds the preview, the checks and the approval step that neither of them has.

| | Metabase MCP server | `mb` CLI |
|---|---|---|
| What | Built into Metabase at `/api/metabase-mcp` | npm package `@metabase/cli`, command `mb` |
| Auth | OAuth sign-in in a browser, with the user's own permissions | API key or browser sign-in, stored per profile |
| Needs | Metabase 60+ (rebuilt in 64); on by default on every plan | Metabase 58+, Node.js 20.6+ |
| Good for | Chat-style exploration from any MCP client | Scripts and terminal agents; ships its own agent skills (`mb skills list`) |

## The MCP server

### Add it to Claude Code

```bash
claude mcp add --transport http metabase https://metabase.example.com/api/metabase-mcp
```

Then run `/mcp` in Claude Code, pick **metabase** and **Authenticate**. A browser opens Metabase's consent page.

**On the consent page, untick the three permissions this workflow doesn't need** (tested on Metabase 66):

| Permission | Scope | Keep? |
|---|---|---|
| See your Metabase content and data structure | `agent:content:read` | always granted |
| Run queries against your connected databases and see the results | `agent:query:run` | always granted |
| Create, edit and trash Metabase content | `agent:content:write` | **untick** |
| Write and run its own raw SQL on your connected databases | `agent:sql:run` | **untick** (or keep, on a read-only database user) |
| Set up scheduled delivery of your data to email addresses and Slack channels | `agent:delivery:write` | **untick** |

With only the first two, Metabase refuses every write tool itself: `Insufficient scope to call tool: "dashboard_write". Requires "agent:content:write"`. The tools still appear in the list; the server refuses them when they are called.

This repository's `.claude/settings.json` also denies the write tools of a server named `metabase`, so Claude Code won't call them even with a broader token. If you name the server differently, change the names there (`mcp__<server>__dashboard_write`, …).

A local Metabase in Docker needs `MB_SITE_URL=http://localhost:3000`, otherwise the sign-in fails.

### Other MCP clients

Any client that speaks streamable HTTP with OAuth can connect to the same URL: Codex, Cursor, VS Code, Claude Desktop. Untick the same permissions on the consent page. `.mcp.json.example` is the project-scoped form for Claude Code.

### The tools

Read (all you need here): `search`, `browse_data`, `browse_collection`, `get_content`, `get_parameter_values`, `glossary`, `learn` (Metabase's own how-to topics), `execute_query` (structured queries), `run_saved_question`.
Need a write scope: `execute_sql`, `dashboard_write`, `question_write`, `collection_write`, `document_write`, `duplicate_content`, `metric_write`, `measure_write`, `segment_write`, `bookmark_content`, `alert_write`, `subscription_write`.

Results come back with the real data the signed-in user can see. On Pro and Enterprise, admins can also limit tools per group (*Admin → AI → Usage controls*).

## The `mb` CLI

```bash
npm install -g @metabase/cli
mb auth login --url https://metabase.example.com --profile work   # browser sign-in, or choose "With an API key"
mb auth status --profile work
```

Read-only commands that help when writing a spec:

```bash
mb database get <db-id> --include tables --profile work        # tables of a database
mb table fields <table-id> --profile work                       # columns, types, ids
mb search "revenue" --profile work                              # existing questions and dashboards
mb card get <id> --full --json --profile work                   # copy visualization settings from a UI-built card
mb dashboard get <id> --full --json --profile work
mb query --dry-run --file q.json --profile work                 # compile a structured query without running it
mb skills get visualization --full --format text                # Metabase's own settings reference
```

Don't use `mb card create/update`, `mb dashboard create/update/update-dashcard` or `archive` on content people use: they write straight to live. `tools/workflow.mjs` covers those steps with a preview and an approval.

## Which to use

- **Claude Code or Codex in this repository:** `tools/workflow.mjs databases` and `schema` give the model what it needs to write SQL, without any extra setup. Add the MCP server when the model should also look at existing questions, glossary terms or metrics.
- **A chat app** (Claude.ai, ChatGPT) connected to the MCP server: it can explore and draft a spec, but it can't run this workflow. Save the spec and run the commands yourself.
