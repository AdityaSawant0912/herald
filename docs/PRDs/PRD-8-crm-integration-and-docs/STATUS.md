# PRD 8 — Status

State: **in progress** (D1, D2 approved; D3 to D5 and Q7 awaiting review)
Last updated: 2026-12-04

## Checklist

- [ ] 1. Owner confirms D1 to D5, D4 events, docs domain (Q7). D1, D2 approved 2026-12-04
- [x] 2. postgres.js shim + contract suite in CI
- [x] 3. Integration guide, Postgres page update
- [ ] 4. CRM PRD written in the CRM repo
- [ ] 5. CRM implementation on staging
- [ ] 6. Herald fixes from CRM feedback
- [ ] 7. API walk-through; remove `not_implemented`
- [ ] 8. README; site URL
- [ ] 9. Code review; fix findings
- [ ] 10. Major changeset, PR, CI green, release 1.0.0, docs deployed

## Decisions made during work

- Docs polish (guides, sidebar, docs home) shipped ahead of this plan (#26, #27).
- D1: postgres.js surfaced one bug. A `$n::jsonb` parameter makes postgres.js infer jsonb and `JSON.stringify` the already-stringified value, so payloads, addresses and inbox data were stored as JSON string scalars (and `jsonb_array_elements` failed). Fix: bind as `$n::text::jsonb` (patch changeset). Shim stays one line; no new export.
- D1: contract suite runs on postgres.js with `prepare: true` and `prepare: false` (Supabase transaction pooler).
- D2: plan said `migrate()` needs a session connection. Wrong: it is one statement with `pg_advisory_xact_lock`, so any connection works. Guide says so.
- D2: Herald DDL verified through `sql.unsafe(ddl, [])` (what Drizzle's postgres-js migrator does), both prepare modes, idempotent rerun.

## Blockers

None.

## Log

- 2026-12-04: Owner approved D1, D2. postgres.js suite + jsonb fix, Postgres page (postgres.js, Supabase), guide `guides/existing-app.md`. 390 tests pass locally against Postgres 15; docs build passes.
- 2026-12-04: PLAN.md drafted after surveying SK CRM (postgres.js, BullMQ worker, Supabase, Mailtrap; no notification system yet).
