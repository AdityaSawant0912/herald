# PRD 3 — Status

State: **done**
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D7
- [x] 2. Store `claim` `notificationId` filter (type, memory store, contract suite)
- [x] 3. `process.ts`: loop, deliver, backoff
- [x] 4. Wire `processPending`, config validation, `inline`
- [x] 5. `process.test.ts`
- [x] 6. Mutation sanity check
- [x] 7. Docs pages
- [x] 8. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- Q2 (digests/batching) defaulted to later; not in this PRD.
- All D1 to D7 approved with defaults 2026-12-04.
- Per-delivery idempotency key passed to channels is `${notification.idempotencyKey}:${delivery.id}`.
- Inline send uses `batchSize: Infinity` with the default budget, scoped by `notificationId`. A store failure during inline send is logged and swallowed: the work is already queued.
- A delivery whose `recordResult` fails counts only as `claimed` in the summary; its lease expires and a later run retries it.
- `onFailed` / `onDead` receive the raw thrown error when there is one, otherwise the recorded error string (unknown event/channel).
- Mutation check: removing the backoff cap, the `leaseMs > sendTimeoutMs` check, the memory-store `notificationId` filter, and the `maxAttempts` check each fail tests (1, 1, 2, 1). Restored.
- Review fixes (caveman review on PR #16): send timeout enforced with `Promise.race` even when an adapter ignores `ctx.signal`; nonsense `retryAfterMs` ignored; claims judged against the call's start time (lease extended by elapsed time) plus a 1 ms retry floor, so one call never re-sends its own retries; logger failures inside hook handling can't throw out of `processPending`; `retry` policy validated at startup; inline send budget = `sendTimeoutMs`. Each fix mutation-checked.
- Verified: zero runtime deps, no `node:` imports in `src/`, `inbox.*` still `not_implemented`, docs build includes the three new pages.

## Blockers

None.

## Log

- 2026-12-04: DONE. PR #16 merged, Version Packages #17 merged, `@useherald/core@0.4.0` live on npm. The first publish was only *staged* (npm required owner approval); a re-run then hit `409 Cannot publish over previously staged version`. Owner approved it on npmjs.com.

- 2026-12-04: PLAN.md drafted and approved. Implementation done locally: 89 tests, typecheck, lint, build, docs-build green.
