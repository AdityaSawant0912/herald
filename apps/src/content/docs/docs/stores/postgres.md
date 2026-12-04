---
title: Postgres store
description: Run Herald on your own Postgres database.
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

- **`await store.migrate()`**: creates the schema and tables if they're missing. Safe to run on every deploy, and safe when several instances run it at once (it takes an advisory lock). It needs permission to create tables.
- **Your own migrations**: `postgresSchemaSql({ schema })` returns the same DDL as plain, idempotent SQL. Paste it into a Prisma, Drizzle or SQL migration file and never call `migrate()`.

```ts
import { postgresSchemaSql } from "@useherald/core/postgres";
console.log(postgresSchemaSql()); // copy into a migration
```

Herald never migrates on its own. Run it deliberately, not on a serverless cold start.

## Tables

| Table | Holds |
|---|---|
| `herald_notifications` | one row per `notify()`: event, payload (`jsonb`), priority, idempotency key (unique), subject |
| `herald_deliveries` | one row per recipient and channel: status, attempts, next attempt, lease, last error |
| `herald_inbox` | in-app inbox items |
| `herald_schema_version` | applied schema version |

Ids are `bigint` and appear as strings in Herald's API. Timestamps have millisecond precision, matching JavaScript `Date`.

Payloads and addresses are stored as `jsonb`: a `Date` in a payload comes back as an ISO string. Templates receive the stored payload, so keep payloads JSON-serializable.

## How claiming works

`claim` uses `FOR UPDATE SKIP LOCKED`, so any number of workers can run `processPending()` at once without sending a delivery twice. Due rows and rows whose lease expired are found through two partial indexes, so claiming stays fast however many old rows you keep.

## Retention

Delivered, dead, skipped and cancelled rows stay until you purge them:

```ts
// daily
await store.purge({ olderThan: new Date(Date.now() - 30 * 24 * 3600_000) });
```

`purge` never touches pending, retrying or in-flight deliveries, or the inbox.

## Clocks

Row creation times come from the database clock. Due times and leases come from your app's clock (`createHerald({ now })`). Due checks never compare the two, so a few seconds of skew only shift retention and listing boundaries.
