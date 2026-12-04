# PRD 8 — Status

State: **in progress** (all decisions made; 1.0 waits on CRM staging per D5)
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5, D4 events, docs domain (Q7). D1 to D5 approved as proposed; Q7 = herald.adityasawant.dev (2026-12-04)
- [x] 2. postgres.js shim + contract suite in CI
- [x] 3. Integration guide, Postgres page update
- [x] 4. CRM PRD written in the CRM repo (`R:\SK-CRM\docs\prds-notifications`, untracked there; owner reviews and commits)
- [ ] 5. CRM implementation on staging
- [ ] 6. Herald fixes from CRM feedback
- [x] 7. API walk-through; remove `not_implemented`
- [ ] 8. README; site URL (site URL done; README rewrite open)
- [ ] 9. Code review; fix findings
- [ ] 10. Major changeset, PR, CI green, release 1.0.0, docs deployed

## Decisions made during work

- Docs polish (guides, sidebar, docs home) shipped ahead of this plan (#26, #27).
- D1: postgres.js surfaced one bug. A `$n::jsonb` parameter makes postgres.js infer jsonb and `JSON.stringify` the already-stringified value, so payloads, addresses and inbox data were stored as JSON string scalars (and `jsonb_array_elements` failed). Fix: bind as `$n::text::jsonb` (patch changeset). Shim stays one line; no new export.
- D1: contract suite runs on postgres.js with `prepare: true` and `prepare: false` (Supabase transaction pooler).
- D2: plan said `migrate()` needs a session connection. Wrong: it is one statement with `pg_advisory_xact_lock`, so any connection works. Guide says so.
- D3: removal ships as 0.8.0 (minor), not held for 1.0: CRM staging should run on the API that gets frozen.
- D2: Herald DDL verified through `sql.unsafe(ddl, [])` (what Drizzle's postgres-js migrator does), both prepare modes, idempotent rerun.

## D3 API walk-through (2026-12-04)

Every export of every entry point, read from the built `.d.ts`:

| Entry | Exports | Verdict |
|---|---|---|
| `.` | `createHerald`, `defaultRetry`, `defineEvent`, `inAppChannel`, `HeraldError`; types `Herald`, `HeraldConfig`, `EventDef`, `ChannelMap`, `MessageOf`, `PayloadOf`, `AllowedChannel`, `InAppMessage`, `HeraldErrorCode`, `Channel`, `SendContext`, `SendResult`, `ErrorClass`, Store and record types, `Targets` and config types | keep; `not_implemented` removed from `HeraldErrorCode` |
| `/memory` | `memoryStore`, `MemoryStoreOptions` | keep |
| `/postgres` | `postgresStore`, `postgresSchemaSql`, `Queryable`, `PostgresStoreOptions` | keep; stale "Schema v1" comment fixed, postgres.js shim added to `Queryable` docs |
| `/slack` | `slackChannel`, `SlackError`, `SlackMessage`, `SlackChannelOptions` | keep |
| `/email` | `emailChannel`, `defaultEmailClassify`, `Email`, `EmailMessage`, `EmailTransport`, `EmailChannelOptions` | keep |
| `/testing` | `runStoreContract`, `runChannelContract`, option types | keep |

Considered and kept:
- Admin operations (`cancel`, `purge`, `listDeliveries`, `retryDelivery`) live on `Store`, not `Herald`. Adding them to `Herald` later is additive, so no reason to decide now.
- `notify()` resolves to the id only, without a `created` flag for idempotent repeats. Nobody needs it yet; changing the return type later would be breaking, accepted.
- `DeliveryRecord.recipientId` is optional while `subject` is `string | null`. Inconsistent, but changing it breaks every third-party Store for no user gain.

Released as a minor on 0.x (0.8.0) so the CRM builds against the frozen surface on staging; the 1.0.0 major changeset waits for the D5 gate.

## Blockers

None.

## Log

- 2026-12-04: Q7 answered: docs at https://herald.adityasawant.dev (live). `site` and package `homepage` set. CRM PRD 033 drafted in the CRM repo; CRM worker is esbuild-bundled to CJS, verified Herald bundles and runs under those flags.
- 2026-12-04: Owner approved D3 to D5 as proposed. API walk-through recorded; `not_implemented` removed (minor changeset). D4 events go into the CRM PRD. 1.0.0 waits for the D5 gate.
- 2026-12-04: Owner approved D1, D2. postgres.js suite + jsonb fix, Postgres page (postgres.js, Supabase), guide `guides/existing-app.md`. 390 tests pass locally against Postgres 15; docs build passes.
- 2026-12-04: PLAN.md drafted after surveying SK CRM (postgres.js, BullMQ worker, Supabase, Mailtrap; no notification system yet).
