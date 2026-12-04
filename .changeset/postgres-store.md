---
"@useherald/core": minor
---

New `@useherald/core/postgres` entry: `postgresStore({ db, schema? })`, a production `Store` for Postgres 15+. Driver-agnostic: pass any client with a pg-style `query(text, values)` (`pg` Pool/Client, Neon serverless `Pool`, PGlite); no new dependency. `FOR UPDATE SKIP LOCKED` claiming, one SQL statement per method, explicit `store.migrate()` (advisory-locked, safe in parallel) or `postgresSchemaSql()` for your own migrations.

The in-memory store now round-trips payloads, addresses and inbox `data` through JSON, like Postgres `jsonb`: a `Date` comes back as an ISO string and `undefined` as `null`.

Entry points now share code chunks, so `instanceof HeraldError` holds for errors thrown from any entry point.
