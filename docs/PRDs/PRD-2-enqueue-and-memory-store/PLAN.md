# PRD 2 — Enqueue and the in-memory Store

Depends on: PRD 1 (done, `@useherald/core@0.2.0`). Decisions in force: at-least-once (Q1), plain TS templates (Q3), Store contract incl. CRM methods (PRD 1 Amendment A).

## Goal

Make `notify()` real, end to end up to "durably queued", and give every Store adapter a single yardstick: an in-memory Store plus a shared contract test suite covering all 13 `Store` methods. After this PRD an app can queue notifications and an adapter author can prove an adapter correct. Nothing is sent yet (PRD 3).

## Scope

1. **`notify()`**: validate, resolve preferences and addresses, generate idempotency key, build the delivery set, call `store.enqueue`, return the notification id.
2. **In-memory Store** (`@useherald/core/memory`): complete, correct, single-process. For tests, local dev and as the reference implementation.
3. **Store contract suite** (`@useherald/core/testing`): `runStoreContract(...)`, run against the in-memory Store now and the Postgres adapter in PRD 4. Also usable by third-party adapter authors.
4. **Docs**: how `notify` works, writing a Store adapter, the memory store.

## Out of scope

`processPending`, rendering, sending, retries, rate limits, hooks firing (PRD 3). Inline send. Postgres (PRD 4). The in-app channel and inbox *behavior in the engine* (PRD 5; the in-memory Store implements the inbox methods because the contract requires them).

## Proposed design (review these)

### D1. `notify()` algorithm

1. Event must be registered (`unknown_event`). Effective channels = `targets.channels ?? event.channels`; any outside the event's allowed set is `channel_not_allowed`. `targets.to` must be non-empty (`invalid_config`-style error: `invalid_targets`, new code).
2. Split `to` into recipients (`{ id }`) and raw targets (`{ channel, address }`). A raw target's channel must be in the effective channel set, otherwise `channel_not_allowed`.
3. **Preferences**: if `resolvePreferences` is set, `priority !== "critical"` and there are recipients, call it **once** with all recipients. Per recipient: channels = effective ∩ returned list. Preferences only narrow; extra channels returned are ignored. A recipient absent from the returned map is unrestricted. `critical` skips the call entirely.
4. **Addresses**: for each (recipient, channel) pair left, `resolveAddress(recipient, channel)`. `null` → delivery created as `skipped`. With **no `resolveAddress` configured, the address is the recipient's `id`** (works for in-app; other channels need a resolver). Raw targets skip resolution.
5. **Idempotency key**: `targets.idempotencyKey` or `crypto.randomUUID()` (global, no `node:` import). A generated key means an app-level retry of the same `notify()` call is not deduplicated; pass a key if you need that. Documented.
6. `store.enqueue({ event, payload, priority, idempotencyKey, subject, deliveries })` → return `id` (also when `created: false`).
7. Suppressed channels (preferences) create **no** delivery rows. The notification row is still saved, even with zero deliveries, so the idempotency key and the audit trail exist.
8. Failures in either resolver propagate to the caller; nothing is queued (fail closed).

### D2. Attempts semantics (clarifies the Store contract)

`claim` **increments** `attempts` when leasing a row, so `attempts` is the number of the attempt being made and becomes `ctx.attempt`. `recordResult` never changes `attempts`. `retryDelivery` resets it to 0. This replaces the looser wording in PRD 1 ("recordResult updates attempts"); the docs get corrected here.

### D3. In-memory Store

- Plain `Map`s, no timers. Correct under concurrent `await`s (JS is single-threaded, so `claim` atomicity is by construction, and the suite still proves it).
- Implements all 13 methods with the exact contract semantics (lease expiry reclaim, `recordResult` no-op unless `sending`, keyset pagination on `(createdAt, id)`, purge rules).
- Options: `memoryStore({ now?: () => Date })`. Values are cloned on the way in and out so callers can't mutate store state.
- Documented as non-durable and single-process.

### D4. Contract suite

```ts
import { runStoreContract } from "@useherald/core/testing";

runStoreContract({
  name: "memory",
  create: async () => ({ store: memoryStore(), cleanup: async () => {} }),
});
```

- Imports `vitest` (`describe`/`it`/`expect`), declared as an **optional peer dependency** of the package; only the `/testing` entry needs it. Core stays at zero runtime dependencies.
- Fresh store per test via `create()`.
- Asserts invariants, not id formats: ids are opaque; ordering is checked as "non-increasing by (createdAt, id), no duplicates or gaps across pages".
- Covers, at minimum:
  - **enqueue**: creates notification + deliveries atomically; same key → `created:false` and same id; subject stored but not part of the key; empty delivery set allowed.
  - **claim**: only due `pending`/`retry`; sets lease and `sending`; increments attempts; respects `limit`; **parallel claims never overlap**; expired lease is reclaimed; `retry` not claimed before `nextAttemptAt`; cancelled/dead/sent never claimed.
  - **recordResult**: sent/retry/dead transitions; clears lease; stores error and `nextAttemptAt`; **no-op on non-`sending` rows** (cancel race).
  - **getNotification**: returns notification + deliveries; `null` for unknown id.
  - **listDeliveries**: each filter alone and combined; keyset pagination; subject filter; `since`/`until`.
  - **retryDelivery**: `dead` → `pending`, attempts 0, due now, returns `true`; otherwise `false`.
  - **cancel**: only `pending`/`retry`; leaves `sending` and terminal rows; returns count; other subjects untouched.
  - **purge**: terminal only; `olderThan` boundary; `statuses` narrowing; removes orphaned notifications; never touches pending/retry/sending or the inbox.
  - **inbox**: add/list newest first with cursor, `unreadOnly`, `inboxUnreadCount`, `inboxMarkRead` (ids of another recipient ignored), `inboxMarkAllRead` count and scoping.

### D5. Package shape

- `package.json` `exports` gains `./memory` and `./testing`; tsup gets the two entries.
- `vitest` added as `peerDependencies` + `peerDependenciesMeta.optional`.
- `Targets.subject`, error code `invalid_targets` added.

## Deliverables

```
src/notify.ts               notify implementation (pure function over config + store)
src/herald.ts               wires notify; processPending/inbox.* still not_implemented
src/memory.ts               memoryStore
src/testing/index.ts        runStoreContract
src/errors.ts               + invalid_targets
test/notify.test.ts         notify behavior with a recording fake store
test/memory.test.ts         runs the contract suite against memoryStore
tsup.config.ts, package.json   new entries + optional peer
apps/src/content/docs/docs/
  concepts/notifying.md     targets, preferences, addresses, idempotency, subject
  api/notify.md
  stores/memory.md
  stores/writing-an-adapter.md   contract + how to run the suite
  api/errors.md (updated), api/store.md (attempts wording), getting-started/quick-start.md (notify now queues)
.changeset/*.md             minor
```

## Tasks

1. Owner confirms D1 to D4 (review questions below).
2. Add `invalid_targets`; correct the attempts wording in docs.
3. `notify.ts` + wire into `createHerald`; `notify.test.ts` with a recording fake store (every D1 rule: critical bypass, narrowing only, absent-from-map unrestricted, null address → skipped, no resolver → id as address, raw targets, key generation, subject, resolver failure queues nothing, batched single resolver call).
4. `memory.ts`.
5. `testing/index.ts` suite; `memory.test.ts` runs it.
6. Mutation sanity check: deliberately break two memory-store behaviors (lease expiry, cancel guard) and confirm the suite fails. Remove the breakage.
7. Entries + exports + optional peer; `pnpm build` produces `memory` and `testing` bundles; verify `dist` imports.
8. Docs pages above.
9. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- `notify()` returns an id and leaves the store with exactly the expected notification and delivery rows for every D1 rule.
- The contract suite passes on the in-memory Store and demonstrably fails on a deliberately broken one (task 6).
- Core still has zero runtime `dependencies`; `vitest` appears only as an optional peer and only the `/testing` entry imports it; no `node:` imports in `src/`.
- `processPending` and `inbox.*` still throw `not_implemented`.
- Docs pages published; `docs-build` green; released and deployed.

## Review questions

1. **D4**: contract suite as `@useherald/core/testing`, importing `vitest` as an optional peer. OK? (Alternative: framework-agnostic cases the caller wires into any runner: more code for adapter authors, no vitest coupling.)
2. **D1.4**: no `resolveAddress` means address = recipient id. OK?
3. **D1.7**: channels removed by preferences create no delivery rows (the notification row is still saved). Or should they be recorded as `skipped` so admins can see "suppressed by preference"? That would need a skip reason field on deliveries.
4. **D2**: `claim` increments `attempts`. OK?
5. **D1.2**: a raw target whose channel isn't in the effective channel set is an error, not silently dropped. OK?
6. **D1.8**: resolver errors fail the whole `notify()`; nothing queued. OK? (Alternative: treat a failing preferences resolver as "no restrictions", which risks notifying someone who opted out.)

## Risks

- The contract suite is where subtle Store semantics get pinned. Anything it misses becomes a Postgres bug in PRD 4. Mutation check (task 6) is the guard.
- `crypto.randomUUID()` is a global in Node 22 and edge runtimes. Typing comes from `@types/node`; core must not import `node:crypto`.
- Keyset pagination is easy to get subtly wrong when `createdAt` ties; the suite asserts no dupes/gaps, not a particular id order.
