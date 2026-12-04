---
"@useherald/core": patch
---

Postgres store: works with postgres.js. jsonb parameters are now bound as `$n::text::jsonb`, so drivers that infer parameter types (postgres.js) no longer JSON-encode payloads, addresses and inbox data a second time. The Store contract suite now runs on postgres.js in CI. Docs: postgres.js shim and Supabase notes on the Postgres store page, and a new guide, "Add Herald to an existing app" (Drizzle, BullMQ worker, Docker).
