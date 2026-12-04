# PRD 4 — Status

State: **planned** (D1 to D5 approved; implementation waits for PRD 3 `done`)
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5
- [ ] 2. Memory store JSON round-trip + contract case
- [ ] 3. Schema SQL v1, `migrate()`, `postgresSchemaSql`
- [ ] 4. The 13 Store methods
- [ ] 5. `postgres.test.ts`, docker-compose, CI service, `CI=true` guard
- [ ] 6. Postgres-only cases, e2e, mutation check
- [ ] 7. Entry, exports, build check (no `pg` import in `src/`)
- [ ] 8. Docs pages
- [ ] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1 to D5 approved with defaults 2026-12-04: driver-agnostic `{ query }`, bigint ids + `schema` option, explicit `migrate()` + exported SQL, memory store JSON round-trip, CI on `postgres:15` only (14 reached end of life 2026-11-12; changed after review).

## Blockers

Do not start implementation until PRD 3 is marked `done` (0.4.0 published).

## Log

- 2026-12-04: PLAN.md drafted and approved.
- 2026-12-04: Caveman review folded in: purge CTE snapshot fix, `DO` block migration (extended-protocol drivers), Postgres 15 minimum, claim as two `SKIP LOCKED` CTEs, `undefined` to `null` in JSON round-trip, `recipientId` omitted when `NULL`, FK without cascade, namespaced advisory lock key, lease computed in JS, Neon `Pool` only.
