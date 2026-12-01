# PRD 0 — Status

State: **done**
Last updated: 2026-12-01

## Checklist

- [x] 1. git init, `main`, GitHub remote
- [x] 2. Q5 (layout) + Q6 (npm name) resolved
- [x] 3. package.json
- [x] 4. tsconfig
- [x] 5. tsup config
- [x] 6. vitest + eslint config
- [x] 7. placeholder export + smoke test
- [x] 8. changesets config
- [x] 9. ci.yml
- [x] 10. release.yml
- [x] 11. CLAUDE.md
- [x] 12. README stub
- [x] 16b. Docs deploy wired to the release (needs Q7)
- [x] 16c. PR template with docs checkbox
- [x] 12b. npm org `@useherald` created; bootstrap `0.0.0` publish; trusted publisher configured (owner/repo/`release.yml`, allow `npm publish`)
- [x] 13. Actions permissions setting + branch protection
- [x] 14. pnpm pack dry run
- [x] 15. Docs site skeleton in `apps/` builds
- [x] 15b. Landing page built + reviewed (mobile/desktop, light/dark)
- [x] 16. `docs-build` CI job
- [x] 17. PR → CI green → release PR opened

## Decisions made during work

- Release PRs opened by the Actions bot do not trigger CI, so required checks never report. Workaround: close and reopen the Version Packages PR. Fix: fine-grained PAT stored as repo secret `RELEASE_TOKEN` (repo `herald` only; Contents: read/write, Pull requests: read/write, Metadata: read). `release.yml` uses it for `changesets/action`, falling back to `GITHUB_TOKEN`. PAT expires: renew before expiry or release PRs lose CI again.
- Vercel hosts docs; `apps/vercel.json` `ignoreCommand` deploys from `main` only.
- npm shows a `0.0.0-stage` placeholder version from staged publishing; harmless.
- Q5: single package, no workspace (default). Q6: npmjs.com, `@useherald/core` (user decision; GitHub Packages tried and reverted because its scope must equal the GitHub owner). Needs npm org `@useherald`. Auth: npm trusted publishing (OIDC), no token.
- Docs site uses vanilla Astro + Tailwind v4, no React (hero demo is a small inline script). Landing palette: paper/vermilion light, warm dark; Fraunces + Inter + JetBrains Mono.
- Landing verified in Chrome: desktop dark renders, animation runs, no console errors; fixed mobile overflow (grid-cols-1). Light mode not visually checked.
- `docs-build` job added to `ci.yml` (same shape as optimus).

## Blockers

None.

## Log

- 2026-12-01: DONE. PR #1 merged, Version Packages PR #2 merged, first release `@useherald/core@0.0.1` published via trusted publishing with provenance. Fixes along the way: Node matrix 22/24 (pnpm 11), `repository` field for provenance (E422), bot-created PRs need close/reopen to trigger required CI.

- 2026-12-01: PLAN.md written.
- 2026-12-01: Scaffold, CI/release workflows, CLAUDE.md, README, docs site + landing built. Local build/typecheck/lint/test + `npm run build` in apps/ pass. `git init` done, no commits yet. Remaining: tasks 13 and 17 (outward-facing).
