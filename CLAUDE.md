# CLAUDE.md

Instructions for Claude Code (and any agent) working in this repo.

## What this repo is

Herald (`@adityasawant0912/useherald`, published to GitHub Packages): storage-agnostic notification handler for Node/TypeScript. App calls `notify(event, payload, targets)`; Herald applies preferences, renders per channel, sends via channel adapters, retries, and records delivery state through a `Store` adapter.

## Before you start

1. Read `docs/PLAN.md` (decisions, roadmap) and `docs/STATUS.md` (current PRD).
2. Work only on the current PRD: `docs/PRDs/PRD-N-*/PLAN.md`. Update that PRD's `STATUS.md` as you go. Do not start PRD N+1 until PRD N is `done`.

## Hard constraints

- Core has **zero runtime dependencies** and never imports infra clients (`pg`, Slack SDK, mail libs). Those live in adapter entry points (subpaths `/postgres`, `/slack`, `/email`).
- Herald never stores users, recipients, preferences, or addresses. The app provides `resolvePreferences` / `resolveAddress`.
- No in-memory state relied on between calls (must work on serverless). Pending work is recoverable from the store.
- Every `Store` and `Channel` adapter must pass the shared contract suite.
- If a constraint looks wrong, say so and stop. Do not work around it.

## Commands

```
pnpm build | typecheck | lint | test
pnpm changeset        # required for any change to published code
cd apps && npm ci && npm run build   # docs site (separate npm project)
```

## Conventions

- Mark deliberate shortcuts with a `ponytail:` comment naming the ceiling and upgrade path.
- **Docs ship with the code, same PR, same release.** Public API or behavior changes include their pages under `apps/src/content/docs/docs/` (guide, concepts, API reference). No docs follow-ups. `docs-build` must pass. A PRD is not done until its docs are written and deployed.
- `docs/` = internal planning. `apps/` = public docs site (Astro Starlight).
- Done = acceptance criteria met, CI green, changeset added, docs included.
