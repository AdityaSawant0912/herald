# Herald — Project Status

Last updated: 2026-12-04

## Current

PRD 7 done: `@useherald/core@0.7.0` published. PRD 8 (crm-integration-and-docs) next. PRDs 5 and 6 done: `@useherald/core@0.6.0` published. PRD 4 done: `@useherald/core@0.5.0` published. PRD 3 done: `@useherald/core@0.4.0` published. PRD 2 done: `@useherald/core@0.3.0` published. PRD 1 done: `@useherald/core@0.1.0` published. PRD 0 done: `@useherald/core@0.0.1` published.

## PRDs

| PRD | Slug | State |
|---|---|---|
| 0 | repo-setup | done |
| 1 | core-contracts | done |
| 2 | enqueue-and-memory-store | done |
| 3 | processing-engine | done |
| 4 | postgres-store | done |
| 5 | in-app-channel | done |
| 6 | slack-channel | done |
| 7 | email-channel | done |
| 8 | crm-integration-and-docs | in progress |

States: `not started` → `planned` (PLAN.md reviewed) → `in progress` → `done`.

## Open questions

Q6 resolved (npmjs.com, `@useherald/core`; needs npm org `@useherald`; trusted publishing, no token). Q5 default applied (single package). Q2 defaulted to later (2026-12-04); Q4 unresolved; Q1 at-least-once and Q3 plain TS decided; Q7 answered (Vercel). See `PLAN.md`. Defaults apply until answered.

## Log

- 2026-12-01: New rule: docs ship in the same PR and release as the code. Recorded in PLAN, CLAUDE.md, PR template.
- 2026-12-01: Problem statement doc finalized. `docs/PLAN.md`, `docs/STATUS.md`, PRD 0 plan written.
- 2026-12-01: Decided docs site = Astro Starlight in `apps/` (optimus layout). Added to PRD 0 scope; content authored per PRD; finished in PRD 8.
- 2026-12-01: PRD 0 started. Root package, CI/release, docs site + landing built locally; all checks pass.
- 2026-12-01: Publish target corrected: npmjs.com as `@useherald/core`. GitHub Packages change reverted.
- 2026-12-01: Release auth switched to npm trusted publishing (OIDC). `release.yml` has `id-token: write`, no NPM_TOKEN.
- 2026-12-01: Q7 answered: docs host = Vercel, deploy from `main` only (`apps/vercel.json` ignoreCommand). Duplicate `apps` Vercel project deleted.
- 2026-12-01: PRD 0 done. `@useherald/core@0.0.1` live on npm with provenance. Docs deploy from main via Vercel.
- 2026-12-01: PRD 1 PLAN.md drafted. `RELEASE_TOKEN` PAT workflow merged (PR #5); owner must create the secret.
- 2026-12-01: Owner approved D1–D3; Q1 at-least-once, Q3 plain TS decided. PRD 1 implementation started.
- 2026-12-01: PRD 1 done, 0.1.0 published. `RELEASE_TOKEN` secret still not set.
- 2026-12-01: Store amendment (CRM needs) implemented as 0.2.0: listDeliveries, retryDelivery, cancel, purge, inbox count/mark-all, `subject`.
- 2026-12-01: `RELEASE_TOKEN` rotated and set. PRD 2 PLAN.md drafted.
- 2026-12-01: PRD 2 design approved (defaults). Implementation started.
- 2026-12-01: PRD 2 done, 0.3.0 published. `RELEASE_TOKEN` confirmed working.
- 2026-12-04: PRD 3 PLAN.md drafted. Q2 (digests) defaulted to later.
- 2026-12-04: PRD 3 plan approved (defaults). Implementation started.
- 2026-12-04: PR #16 merged (PRD 3); Version Packages PR pending. PRD 4 PLAN.md drafted and approved (defaults).
- 2026-12-04: 0.4.0 staged on npm (awaiting owner approval; a re-publish attempt hit 409). PRD 4 implementation started at owner request.
- 2026-12-04: 0.4.0 live (owner approved the staged publish). PRD 3 done.
- 2026-12-04: PRD 4 done, 0.5.0 published. PRD 5 PLAN.md drafted.
- 2026-12-04: PRD 5 design approved (defaults). Implementation started.
- 2026-12-04: PR #21 merged (PRD 5); Version Packages PR #22 pending (0.6.0). PRD 6 PLAN.md drafted.
- 2026-12-04: PRD 6 approved (defaults, Q4 later). Owner asked to start implementation before the PRD 5 release; exception to the PRD order rule recorded here.
- 2026-12-04: PR #23 (PRD 6) and Version Packages #22 merged; release workflow published 0.6.0 (PRDs 5 + 6) but npm still shows 0.5.0 (staged, awaiting owner approval). PRD 7 PLAN.md drafted.
- 2026-12-04: PRD 7 approved (defaults). Owner asked to implement it while 0.6.0 (PRDs 5 + 6) awaits npm approval; exception to the PRD order rule recorded here.
- 2026-12-04: 0.6.0 live on npm (owner approved). PRDs 5 and 6 done. PRD 7 implemented; code review fixes applied.
- 2026-12-04: PR #24 merged (PRD 7); Version Packages #25 pending (0.7.0). Docs polish at owner request (part of PRD 8 scope, ahead of its plan): Guides section (Slack setup, email setup, Next.js + Vercel deploy with production checklist), sidebar order, docs home.
- 2026-12-04: 0.7.0 live, docs polish (#26) deployed. PRD 7 done. Slack guide manifest fixed: `users:read.email` needs `users:read` (owner report).
- 2026-12-04: PR #27 merged (manifest fix, PRD 7 done, PRD 6 live smoke test passed). PRD 8 PLAN.md drafted.
- 2026-12-04: PRD 8 D1, D2 approved and implemented: postgres.js support (jsonb double-encoding fix, patch), contract suite on postgres.js, existing-app guide, Supabase notes.
- 2026-12-04: PR #28 merged (PRD 8 D1, D2). Owner approved D3 to D5 as proposed. API walk-through done; `not_implemented` removed (0.8.0). 1.0 waits on CRM staging (D5); docs domain (Q7) open.
- 2026-12-04: Q7 answered: docs domain herald.adityasawant.dev. CRM PRD 033 (notifications) drafted in the CRM repo.
