---
title: Postgres store
description: Run Herald on your own Postgres database.
sidebar:
  order: 1
---

```ts
import { Pool } from "pg";
import { postgresStore } from "@useherald/core/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const store = postgresStore({ db: pool });

await store.migrate(); // once, at deploy time
```

Herald doesn't depend on any Postgres driver. `db` is anything with a `pg`-style `query(text, values)` method that resolves to `{ rows }`:

| Client | Works |
|---|---|
| `pg` `Pool` or `Client` | yes |
| Neon serverless `Pool` (`@neondatabase/serverless`) | yes |
| PGlite | yes |
| Neon `neon()` HTTP function | no: it returns a plain array. Use Neon's `Pool`. |

You own the pool: Herald never opens or closes connections. Every store method is a single SQL statement, so it works over pooled and serverless connections without transactions.

Requires **Postgres 15 or newer**.

## Options

```ts
postgresStore({
  db,               // required
  schema: "herald", // optional, default "public". Plain identifier: a-z, 0-9, _
})
```

## Creating the tables

Pick one:

- **`await store.migrate()`**: creates the tables if they're missing (and the schema, for a custom `schema`). Safe to run on every deploy, and safe when several instances run it at once (it takes an advisory lock).
- **Your own migrations**: `postgresSchemaSql({ schema })` returns the same DDL as plain, idempotent SQL. Paste it into a Prisma, Drizzle or SQL migration file and never call `migrate()`.

```ts
import { postgresSchemaSql } from "@useherald/core/postgres";
console.log(postgresSchemaSql()); // copy into a migration
```

Herald never migrates on its own. Run it deliberately, not on a serverless cold start.

### Permissions

- The role running the DDL needs `CREATE` on the target schema. Since Postgres 15, ordinary roles can't create tables in `public` unless they own it, so on managed databases either run the migration as the owner or give Herald its own schema: `CREATE SCHEMA herald AUTHORIZATION app_role;` then `postgresStore({ db, schema: "herald" })`.
- For a custom schema that doesn't exist yet, `migrate()` creates it, which needs `CREATE` on the database. Create it yourself (as above) if the app role doesn't have that.
- At runtime the app role only needs `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the four tables.

### Upgrading

Each release that changes the schema bumps its version. Run `await store.migrate()` again after upgrading, or, if you manage migrations yourself, add a new migration with the current `postgresSchemaSql()` output: the script is idempotent, so re-running it only applies what's missing.

| Version | Release | Change |
|---|---|---|
| 1 | 0.5.0 | initial tables |
| 2 | 0.6.0 | `herald_inbox.idempotency_key` + unique index (exactly-once in-app items) |

A database still on v1 fails in-app deliveries with `column "idempotency_key" does not exist` until it is upgraded. The v2 column is added without a default, which is instant on any table size; building the unique index blocks writes to `herald_inbox` while it runs.

## Tables

| Table | Holds |
|---|---|
| `herald_notifications` | one row per `notify()`: event, payload (`jsonb`), priority, idempotency key (unique), subject |
| `herald_deliveries` | one row per recipient and channel: status, attempts, next attempt, lease, last error |
| `herald_inbox` | in-app inbox items |
| `herald_schema_version` | applied schema versions |

Ids are `bigint` and appear as strings in Herald's API. Timestamps have millisecond precision, matching JavaScript `Date`.

Payloads and addresses are stored as `jsonb`: a `Date` in a payload comes back as an ISO string. Templates receive the stored payload, so keep payloads JSON-serializable. `jsonb` also rejects the NUL character (`\u0000`) in strings.

## How claiming works

`claim` uses `FOR UPDATE SKIP LOCKED`, so any number of workers can run `processPending()` at once without sending a delivery twice. Due rows and rows whose lease expired are found through two partial indexes, so claiming stays fast however many old rows you keep.

## Retention

Delivered, dead, skipped and cancelled rows stay until you purge them:

```ts
// daily
await store.purge({ olderThan: new Date(Date.now() - 30 * 24 * 3600_000) });
```

`purge` never touches pending, retrying or in-flight deliveries, or the inbox. Each call is one statement, so purge often (daily) to keep each run small rather than letting a year of rows pile up.

## Clocks

Row creation times come from the database clock. Due times and leases come from your app's clock (`createHerald({ now })`). Due checks never compare the two, so a few seconds of skew only shift retention and listing boundaries.
