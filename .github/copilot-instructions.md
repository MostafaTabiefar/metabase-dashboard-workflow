# Copilot instructions

Before making any change, read `AGENTS.md` at the repository root and follow it. It is the single source of truth for every AI tool in this repository.

The essentials, in case you can only see this file:
- Never write to Metabase directly. Write a spec, lint, prepare, check, stage a `[PREVIEW]`, and promote only after the user approves: `node tools/workflow.mjs --help`.
- Test with `node --test tests/*.test.mjs` after changing tool code.
- Keep the API key in `.env`. Keep real dashboards and SQL in `work/` and `backups/`. Use the Sample Database or synthetic data in `examples/`.
