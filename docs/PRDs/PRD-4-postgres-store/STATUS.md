# PRD 4 — Status

State: **done**
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5
- [x] 2. Memory store JSON round-trip + contract case
- [x] 3. Schema SQL v1, `migrate()`, `postgresSchemaSql`
- [x] 4. The 13 Store methods
- [x] 5. `postgres.test.ts`, docker-compose, CI service, `CI=true` guard
- [x] 6. Postgres-only cases, e2e, mutation check (real Postgres: all pass in CI; `SKIP LOCKED` mutation not run, see decisions)
- [x] 7. Entry, exports, build check (no `pg` import in `src/`)
- [x] 8. Docs pages
- [x] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1 to D5 approved with defaults 2026-12-04: driver-agnostic `{ query }`, bigint ids + `schema` option, explicit `migrate()` + exported SQL, memory store JSON round-trip, CI on `postgres:15` only (14 reached end of life 2026-11-12; changed after review).
- Started while 0.4.0 (PRD 3) sits **staged** on npm awaiting owner approval; owner asked to proceed. PRD 3 is marked done once 0.4.0 is live.
- `Queryable` needs only `{ rows }`, not `rowCount`: PGlite reports `affectedRows` instead, so counts come from `WITH u AS (... RETURNING 1) SELECT count(*)`.
- Timestamps are `timestamptz(3)` (millisecond), matching JS `Date`. Cursors and leases round-trip exactly; this replaces the planned "cursor carries the DB's microsecond text" and its mutation check.
- No normalization for drivers that return `jsonb`/`timestamptz` as raw text (plan risk item dropped): `pg`, Neon `Pool` and PGlite all parse them, and a "parse if string" heuristic would corrupt payloads that are JSON strings.
- Parameters are passed as ISO strings and JSON text with explicit casts (`::timestamptz`, `::jsonb`), never JS arrays or Dates, so every driver serializes them the same.
- Non-numeric ids (e.g. `"nope"` in the contract suite) short-circuit to the empty result instead of a `bigint` cast error.
- Deliveries are expanded with `jsonb_array_elements ... WITH ORDINALITY` (Postgres rejects `WITH ORDINALITY` on `jsonb_to_recordset` with a column list).
- One file `src/postgres.ts` instead of the planned `src/postgres/{index,sql}.ts`.
- **PGlite runs the full contract suite in every `pnpm test`** (dev dependency only), so the SQL is checked without Docker. Real Postgres via `pg` runs it again plus the parallelism cases; `HERALD_TEST_POSTGRES_URL` is required when `CI` is set.
- New contract case: a notification with no deliveries survives purge until it is older than the cutoff (the PRD 2 rule had no test; found by the purge-age mutation).
- Build: `splitting: true` in tsup. Without it each entry bundled its own copy of `HeraldError`, so `instanceof HeraldError` failed for errors thrown from `/postgres`.
- Review fixes (caveman review on #19): no `CREATE SCHEMA` for `public` (Postgres checks CREATE-on-database before IF NOT EXISTS, so least-privilege roles failed); ids capped at 18 digits so a huge id is "not found", not a `bigint` cast error; purge uses an anti-join instead of `NOT IN` (scales to huge first purges); schema identifiers are quoted (reserved words like `user` work); memory store omits inbox `data: null` like Postgres; docs cover permissions and purge cadence. Each fix mutation-checked.
- Mutation check on PGlite: removing the `recordResult` sending guard, the purge deleted-ids exclusion, the purge notification age check, the expired-lease reclaim, or breaking the `created` flag each fail tests. `SKIP LOCKED` removal can only show up on real Postgres with parallel connections (CI).

## Blockers

None. PRD 3 done (0.4.0 live). None.

## Log

- 2026-12-04: DONE. PR #19 merged, Version Packages #20 merged, `@useherald/core@0.5.0` live on npm.

- 2026-12-04: PLAN.md drafted and approved.
- 2026-12-04: Caveman review folded in: purge CTE snapshot fix, `DO` block migration (extended-protocol drivers), Postgres 15 minimum, claim as two `SKIP LOCKED` CTEs, `undefined` to `null` in JSON round-trip, `recipientId` omitted when `NULL`, FK without cascade, namespaced advisory lock key, lease computed in JS, Neon `Pool` only.
- 2026-12-04: PR #19: CI green on `postgres:15`, 175 tests, 0 skipped (real-Postgres contract, parallel claims, duplicate-key race, parallel migrate).
- 2026-12-04: Implementation done locally; 132 tests pass (PGlite), typecheck, lint, build, docs-build green.
