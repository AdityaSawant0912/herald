# PRD 5 — Status

State: **done**
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5
- [x] 2. `SendContext` fields + engine + doc comment fix
- [x] 3. `inboxAdd` key: Store type, contract case, memory, Postgres v2 + upgrade test
- [x] 4. `inapp.ts` + main export
- [x] 5. `herald.inbox` methods
- [x] 6. `runChannelContract` + in-app channel passes it
- [x] 7. End-to-end test incl. retry-after-write = one item
- [x] 8. Mutation check
- [x] 9. Docs pages
- [x] 10. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1 to D5 approved with defaults 2026-12-04.
- `notificationId` and `deliveryId` are required fields of `SendContext` (the engine always fills them). Code that builds a `SendContext` by hand (tests) must add them.
- `herald.inbox` methods are direct Store pass-throughs; `not_implemented` is no longer thrown anywhere. The error code stays in the type (removing it would be a breaking type change) and is documented as reserved.
- `inAppChannel` validates the address (non-empty string) and throws `HeraldError("invalid_targets")`, which its `classifyError` marks permanent: a bad address goes `dead` at once instead of burning retries.
- Postgres schema v2 keeps one idempotent script: v1 DDL unchanged, then `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` + `CREATE UNIQUE INDEX IF NOT EXISTS`, and records version 2. Fresh databases get only version 2; upgraded ones show 1 and 2.
- Upgrade test simulates v1 by dropping the v2 column and index from a migrated schema, inserting a row, and migrating again.
- Review fixes (caveman review on #21): inbox `key` lookups are scoped to the recipient, and a key already used by another recipient is an error (never returns someone else's item); in-app `classifyError` treats only `invalid_targets` as permanent; `herald.inbox` throws `invalid_targets` for a missing/empty `recipientId`; changeset notes the required `SendContext` fields; docs example validates `ids`; contract failure labels use JSON. Each fix mutation-checked. Same-store check between `inAppChannel(store)` and `createHerald` stays docs-only.
- Mutation check: removing key dedupe in the memory store (3 failures), ignoring the key in Postgres (3), the in-app channel not passing the key (3), a `classifyError` that throws on `undefined` (2), and the engine passing a wrong `notificationId` (1) are all caught.

## Blockers

None.

## Log

- 2026-12-04: Done. PR #21 merged; released as `0.6.0` together with PRD 6 (Version Packages #22); docs deployed by Vercel from `main`.
- 2026-12-04: Implementation done locally: 151 tests (PGlite + memory), typecheck, lint, build, docs-build green.
- 2026-12-04: PLAN.md drafted and approved. Implementation started.
