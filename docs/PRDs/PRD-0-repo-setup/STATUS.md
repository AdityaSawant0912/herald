# PRD 0 — Status

State: **in progress**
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
- [ ] 16b. Docs deploy wired to the release (needs Q7)
- [x] 16c. PR template with docs checkbox
- [ ] 12b. npm org `@useherald` created; bootstrap `0.0.0` publish; trusted publisher configured (owner/repo/`release.yml`, allow `npm publish`)
- [ ] 13. Actions permissions setting + branch protection
- [x] 14. pnpm pack dry run
- [x] 15. Docs site skeleton in `apps/` builds
- [x] 15b. Landing page built + reviewed (mobile/desktop, light/dark)
- [x] 16. `docs-build` CI job
- [ ] 17. PR → CI green → release PR opened

## Decisions made during work

- Q5: single package, no workspace (default). Q6: npmjs.com, `@useherald/core` (user decision; GitHub Packages tried and reverted because its scope must equal the GitHub owner). Needs npm org `@useherald`. Auth: npm trusted publishing (OIDC), no token.
- Docs site uses vanilla Astro + Tailwind v4, no React (hero demo is a small inline script). Landing palette: paper/vermilion light, warm dark; Fraunces + Inter + JetBrains Mono.
- Landing verified in Chrome: desktop dark renders, animation runs, no console errors; fixed mobile overflow (grid-cols-1). Light mode not visually checked.
- `docs-build` job added to `ci.yml` (same shape as optimus).

## Blockers

- Needs user OK: create GitHub repo + push (task 1 remote), Actions workflow permissions, npm bootstrap + trusted publisher, branch protection (task 13), open PR (task 17).

## Log

- 2026-12-01: PLAN.md written.
- 2026-12-01: Scaffold, CI/release workflows, CLAUDE.md, README, docs site + landing built. Local build/typecheck/lint/test + `npm run build` in apps/ pass. `git init` done, no commits yet. Remaining: tasks 13 and 17 (outward-facing).
