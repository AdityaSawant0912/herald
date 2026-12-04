# PRD 4 — Postgres store

Depends on: PRD 3 (merged; done once 0.4.0 is published). Decisions in force: Store contract incl. CRM methods and the `claim` `notificationId` filter (PRD 3), at-least-once with `FOR UPDATE SKIP LOCKED` claiming (Q1, PLAN "Store" row), zero runtime deps in core.

## Goal

A production Store: `@useherald/core/postgres`. Passes the shared contract suite against a real Postgres in CI, survives parallel workers, and works on serverless. After this PRD, SK CRM can run Herald against its own database.

## Scope

1. **`postgresStore(...)`** at `@useherald/core/postgres`, implementing all 13 `Store` methods.
2. **Schema and migration**: three tables, indexes, `store.migrate()`, and the raw SQL exported for apps that manage their own migrations.
3. **Contract suite in CI** against real Postgres (service container), plus one end-to-end `notify` + `processPending` test.
4. **Memory store alignment**: JSON round-trip for stored values so the memory store behaves like Postgres (D4).
5. **Docs**: Postgres store guide, updated stores concept, installation, and adapter-writing pages.

## Out of scope

Other databases (MySQL, SQLite: later, on request). Connection pooling or pool lifecycle (the app owns its pool). Schema versions beyond v1 (the migration table exists so v2 can be added). ORM integrations (Prisma/Drizzle get the exported SQL, not a plugin). Multi-tenancy (deferred in PLAN).

## Proposed design (review these)

### D1. Driver-agnostic: Herald takes a `query` function, never imports `pg`

```ts
import { Pool } from "pg";                       // or @neondatabase/serverless, or any pg-compatible client
import { postgresStore } from "@useherald/core/postgres";

const store = postgresStore({ db: new Pool({ connectionString }) });
```

```ts
interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}
```

- `pg.Pool`, `pg.Client`, Neon's serverless `Pool` and PGlite all fit this shape as-is.
- **No dependency or peer dependency at all.** `pg` is a dev dependency for tests only. The hard constraint "core never imports infra clients" holds even for the adapter entry.
- Every Store method is **one SQL statement** (CTEs where needed), so no transactions, no checked-out clients, and it works over pooled and HTTP-style connections.
- The app owns the pool: `close()` is not implemented. Herald never opens connections.
- Alternative: import `pg` in the entry with `pg` as an optional peer, like vantage. Simpler call site (`postgresStore({ connectionString })`), but it ties users to `pg` and its pool, which is awkward on serverless.

### D2. Schema

Options: `postgresStore({ db, schema?: string })`. Default schema `public`. Tables are `herald_notifications`, `herald_deliveries`, `herald_inbox`, `herald_schema_version`. The schema name is checked against `^[a-z_][a-z0-9_]*$` (it is interpolated into SQL), otherwise `invalid_config`.

- **IDs**: `bigint generated always as identity`, returned as strings (ids are opaque to Herald). Smaller and faster than UUIDs, and naturally ordered for keyset ties.
- `payload`, `address`, inbox `data`: `jsonb`. `status`: `text` with a `CHECK` on the 7 statuses. Timestamps: `timestamptz`.
- `idempotency_key` unique. `subject` nullable and indexed.
- Indexes, each tied to a query:
  - claim, due rows: partial `(next_attempt_at nulls first, created_at, id) WHERE status IN ('pending','retry')`
  - claim, expired leases: partial `(lease_until) WHERE status = 'sending'`
  - listDeliveries and purge: `(created_at desc, id desc)`, plus `(recipient_id, created_at desc, id desc)`
  - `notification_id` (getNotification, cancel, the claim filter)
  - inbox: `(recipient_id, created_at desc, id desc)` and partial `(recipient_id) WHERE read_at IS NULL` for the badge count
- `created_at` comes from the database clock (`now()`). `claim` and `recordResult` use the app's `now` and `nextAttemptAt`, as the contract already says. Due checks never compare the two clocks.

### D3. Migration: explicit, never automatic

- `await store.migrate()` creates or upgrades the schema. It runs as **one multi-statement query**, which Postgres runs in a single implicit transaction, guarded by `pg_advisory_xact_lock`. Parallel cold starts are therefore safe.
- `herald_schema_version` records the version (v1). Future versions append steps.
- `postgresSchemaSql({ schema })` is exported for apps that use Prisma, Drizzle or plain migration files. They paste the SQL into their own migration and never call `migrate()`.
- No auto-migrate on first use: DDL on a serverless cold start is surprising, and many teams don't grant DDL to the app role.

### D4. Memory store: JSON round-trip

Postgres returns `payload`, `address` and `data` through `jsonb`, so a `Date` comes back as a string. The memory store currently uses `structuredClone`, which keeps the `Date`. A template that works in tests could then break in production.

Switch the memory store to `JSON.parse(JSON.stringify(...))` for those three values, so both stores behave the same, and add a contract case for it. This is a small behavior change to the memory store, noted in the changeset.

### D5. Tests and CI

- `test/postgres.test.ts` runs `runStoreContract` against `postgresStore`. Each test gets a **fresh random schema**: `create()` makes it and migrates, `cleanup()` drops it. Real isolation, no leftover rows.
- Connection: `HERALD_TEST_POSTGRES_URL`. With it unset, the file is skipped locally so `pnpm test` works without Docker. **In CI a missing URL fails the run** (checked when `CI=true`), so the suite can never skip silently.
- CI: a `postgres` service container in the `ci` job, image `postgres:14` (the oldest version we support). A `docker-compose.yml` is provided for running the same thing locally.
- Extra cases beyond the contract: parallel `claim` from **separate pool connections** (true concurrency, not just interleaved awaits), the concurrent duplicate-`idempotencyKey` race (D6), keyset pages across identical `created_at` values, and one end-to-end `notify` → `processPending` run with a fake channel.
- Mutation check: drop `SKIP LOCKED`, drop the `status = 'sending'` guard in `recordResult`, and truncate the cursor timestamp to milliseconds. Each must fail a test.

### D6. Tricky statements (implementation notes, not up for review)

- **enqueue**: `WITH n AS (INSERT ... ON CONFLICT (idempotency_key) DO NOTHING RETURNING id), d AS (INSERT INTO deliveries SELECT ... FROM n, jsonb_to_recordset($deliveries)) SELECT id, true FROM n`. With no row (a duplicate key), a second query selects the existing id. Postgres needs the second statement: under concurrent inserts the conflicting row is not visible in the first statement's snapshot.
- **claim**: `UPDATE d SET status='sending', attempts=attempts+1, lease_until=$now+$lease FROM (SELECT id ... ORDER BY ... LIMIT $n FOR UPDATE SKIP LOCKED) c WHERE d.id = c.id RETURNING d.*`, joined to the notification in the same statement.
- **Cursor**: encodes the exact `created_at`. Postgres has microsecond precision, so a millisecond cursor would skip or repeat rows at page boundaries.
- **purge**: one CTE that deletes the terminal deliveries, then the notifications left with none, and returns the delivery count.

## Deliverables

```
src/postgres/index.ts         postgresStore, postgresSchemaSql, Queryable
src/postgres/sql.ts           schema v1 + statements
src/memory.ts                 JSON round-trip (D4)
src/testing/index.ts          + JSON round-trip contract case
test/postgres.test.ts         contract suite + Postgres-only cases + e2e
docker-compose.yml            local postgres:14
.github/workflows/ci.yml      postgres service, HERALD_TEST_POSTGRES_URL
tsup.config.ts, package.json  ./postgres entry; pg + @types/pg as devDependencies
apps/src/content/docs/docs/
  stores/postgres.md          setup (pg, Neon), migrate vs exported SQL, schema option, indexes, retention with purge, serverless notes
  concepts/stores.md, getting-started/installation.md, stores/writing-an-adapter.md (Postgres as the reference), stores/memory.md (JSON round-trip)
.changeset/*.md               minor
```

## Tasks

1. Owner confirms D1 to D5.
2. Memory store JSON round-trip + contract case.
3. Schema SQL v1 + `migrate()` + `postgresSchemaSql`.
4. The 13 methods.
5. `postgres.test.ts`, docker-compose, CI service, `CI=true` guard.
6. Postgres-only cases + e2e + mutation check.
7. Entry, exports, build check: `dist/postgres.js` imports nothing outside core; no `pg` import anywhere in `src/`.
8. Docs pages.
9. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- The contract suite passes against Postgres 14 in CI, and fails on each mutation in D5.
- Parallel claims from separate connections never overlap. A concurrent duplicate key yields one notification.
- `notify` → `processPending` works end to end on Postgres.
- `package.json` still has no `dependencies` and gains no peer; `src/` never imports `pg`.
- Docs published; `docs-build` green; released and deployed.

## Review questions

1. **D1**: driver-agnostic `{ query }` instead of importing `pg`? (Alternative: `pg` as an optional peer, connection-string call site.)
2. **D2**: `bigint` identity ids returned as strings; a `schema` option (default `public`) rather than a table-name prefix?
3. **D3**: explicit `migrate()` plus exported SQL, no auto-migrate on first use?
4. **D4**: change the memory store to round-trip `payload`/`address`/`data` through JSON so it matches Postgres?
5. **D5**: Postgres tests skip locally without `HERALD_TEST_POSTGRES_URL` but are required in CI; CI on `postgres:14` only (oldest supported), or also the latest (17)?

## Risks

- **Snapshot visibility on duplicate keys** (D6): the obvious single-statement upsert returns nothing under a race. A dedicated concurrent test covers it.
- **Cursor precision**: microsecond timestamps against a millisecond JS `Date`. The cursor carries the database's text form, not `Date.getTime()`.
- **Clock skew** between app and database: `created_at` (DB clock) is only used for listing and purge, never for due checks, so skew moves retention boundaries by seconds at most. Documented.
- **Drivers that don't parse `jsonb` or `timestamptz`** (unusual configs): the adapter normalizes (`typeof x === "string"` → parse) so a raw-text driver still works. One test with type parsers disabled.
