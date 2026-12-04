# PRD 3 — Processing engine

Depends on: PRD 2 (done, `@useherald/core@0.3.0`). Decisions in force: at-least-once with lease-based claim (Q1), plain TS templates (Q3), `claim` increments `attempts` (PRD 2 D2). Q2 (digests) defaulted to **later**: not in this PRD.

## Goal

Make Herald actually deliver. `processPending()` claims due deliveries, renders them, sends them through their channel, classifies failures, retries with backoff, dead-letters what can't be sent, and fires hooks. `notify(..., { inline: true })` sends one notification's deliveries immediately for hosts without a frequent scheduler. After this PRD an app with the memory store and a hand-written channel gets real deliveries; PRDs 4 to 7 only add adapters.

## Scope

1. **`processPending(opts)`**: claim, render, send, record, hooks, within a batch size and a time budget.
2. **Retry policy**: exponential backoff with jitter, `Retry-After` override, `maxAttempts` then `dead`.
3. **Error handling**: adapter `classifyError`, render failures, unknown event/channel on a stored row, per-send timeout.
4. **Hooks and logging**: `onSent` / `onFailed` / `onDead`, isolated from delivery state.
5. **Inline send**: `Targets.inline`, backed by a `notificationId` filter on `Store.claim`.
6. **Docs**: processing and scheduling guide (server, cron, serverless), retries and errors, `processPending` API, inline send.

## Out of scope

Digests/batching (Q2, later). Per-channel rate-limit pause across a batch (see D4). In-app channel and `inbox.*` (PRD 5, still `not_implemented`). Real channel adapters (PRDs 5 to 7). Postgres (PRD 4). `sendAt` scheduling (deferred in PLAN).

## Proposed design (review these)

### D1. `processPending` loop

```
deadline = now + budgetMs
loop while processed < batchSize and now < deadline:
  rows = store.claim({ limit: min(concurrency, batchSize - processed), now, leaseMs })
  if rows empty: break
  await all rows in parallel: deliver(row)
return { claimed, sent, retried, dead }
```

- **Claim in chunks of `concurrency`, not the whole batch up front.** Every claimed row starts sending immediately, so the budget never strands claimed-but-unsent rows waiting for lease expiry, and no `Store.release` method is needed.
- Within a chunk, rows send in parallel. Default `concurrency: 10`.
- Budget is checked before each claim. In-flight sends are not cut by the budget; they are cut by the per-send timeout (D3).
- Multiple `processPending` calls in parallel (several workers, overlapping cron runs) are safe: `claim` guarantees no overlap.

New `ProcessOptions`: `batchSize` (50), `budgetMs` (20 000), `concurrency` (10). New `HeraldConfig`: `sendTimeoutMs` (15 000), `leaseMs` (60 000). Startup check: `leaseMs > sendTimeoutMs`, else `invalid_config` (a lease that ends mid-send lets another worker double-send).

### D2. `deliver(row)`

1. Look up `events[row.notification.event]` and `channels[row.channel]`. Missing (removed by a deploy while rows were queued) → `dead`, error `unknown event "x"` / `unknown channel "x"`. Admin can `retryDelivery` after redeploying.
2. Render: `message = template(payload)`. Template throws → `dead` (same payload + same code fails again; retrying wastes the budget). Error message stored.
3. Send: `channel.send(message, row.address, { idempotencyKey, attempt: row.attempts, signal })`. `idempotencyKey` = `${notification.idempotencyKey}:${row.id}`: stable per delivery across retries, distinct per delivery.
4. Success → `recordResult(sent, providerId)`, `onSent`.
5. Failure → `cls = channel.classifyError(err)`. If `classifyError` itself throws, treat as retryable and log a warning.
   - `retryable: false` or `attempts >= maxAttempts` → `dead`, `onDead`.
   - else `retry` at `nextAttemptAt` (D4), `onFailed`.
6. `lastError` = `err.message` (or `String(err)`), truncated to 1 000 chars.
7. `recordResult` failing (DB down) is logged and the row is left to lease expiry → retried later. The loop continues.

### D3. Timeout and `ctx.signal`

`ctx.signal` aborts after `sendTimeoutMs` per send (`AbortSignal.timeout`). If the send throws after the signal aborted, the engine treats it as **retryable** without asking the adapter (the provider may or may not have accepted it; at-least-once + idempotency key covers that). The docs currently say the signal aborts "when the processing time budget runs out"; this changes to "after `sendTimeoutMs`" because chunked claiming (D1) makes the budget a soft cut-off, not an abort.

### D4. Backoff

- `delay = min(maxMs, baseMs * 2^(attempt-1))`, with **equal jitter** when `jitter: true`: `delay/2 + random(0, delay/2)`. Never near zero, still spreads a herd.
- Defaults (already published): 5 attempts, 30 s base, 1 h cap → retries at about 30 s, 1 m, 2 m, 4 m, then dead.
- `retryAfterMs` from `classifyError` replaces the computed delay, used exactly (no jitter, no cap: the provider said when).
- A 429 still counts as an attempt (`claim` already incremented it). `ponytail:` ceiling: a long rate-limit storm can dead-letter rows; upgrade path is a "don't count this attempt" result in the Store contract, added if PRD 6 shows it.
- Per-channel pause (after a 429, stop sending the rest of the batch to that channel) is **not** done: each row honors its own `Retry-After` when it gets one. Revisit in PRD 6 with real Slack behavior.

### D5. Hooks and logger

- Fired after `recordResult` succeeds, awaited, wrapped in try/catch. A throwing hook is logged at `error` and never changes delivery state or the summary.
- `onFailed` for `retry` only; `onDead` for `dead` only (not both). `skipped` and `cancelled` rows fire nothing (never claimed).
- Logger: `debug` per claim chunk, `warn` per retry, `error` per dead and per hook/store failure. No logger configured = silent.

### D6. Inline send

```ts
await herald.notify("lead.assigned", payload, { to, inline: true });
```

- After `enqueue`, if `inline` and `created: true`, run the D2 pipeline on **only this notification's deliveries**: `store.claim({ limit, now, leaseMs, notificationId })`.
- **Store contract change**: `claim` gets optional `notificationId` filter. Memory store + contract suite updated. Small, but every adapter (Postgres in PRD 4) must implement it.
- `notify` still never throws for channel failures. It resolves after the inline attempt; failures become `retry` rows that `processPending` picks up later.
- Duplicate key (`created: false`) does not send again.
- Why it matters: Vercel Hobby cron runs once a day, so the SK CRM on Vercel needs inline send for timely delivery, with a cron `processPending` as the retry sweeper.

### D7. Payload round-trip

Templates render from the **stored** payload, not the in-memory object passed to `notify`. Payloads must be JSON-serializable; `Date` becomes a string through Postgres. Documented on `notify` and `defineEvent`; no runtime check (would cost a full serialize on every notify).

## Deliverables

```
src/process.ts              processPending + deliver + backoff
src/herald.ts               wires processPending, inline, new config + startup check
src/notify.ts               inline hook-up after enqueue
src/types.ts                ProcessOptions.concurrency, Targets.inline
src/store.ts                claim({ notificationId? })
src/memory.ts               notificationId filter
src/testing/index.ts        contract cases for the filter
test/process.test.ts        engine behavior with memoryStore + fake channels + fake clock
apps/src/content/docs/docs/
  concepts/processing.md    loop, budget, concurrency, scheduling recipes (setInterval, cron, Vercel cron + inline)
  concepts/retries.md       backoff table, classifyError, Retry-After, dead + retryDelivery
  api/process-pending.md
  api/create-herald.md, api/notify.md (inline, payload serialization), api/channel.md + concepts/channels.md (signal wording, error classes), api/store.md + stores/writing-an-adapter.md (claim filter), concepts/delivery-model.md, getting-started/quick-start.md (deliveries now happen)
.changeset/*.md             minor
```

## Tasks

1. Owner confirms D1 to D7 (review questions below).
2. Store contract: `claim` `notificationId` filter in type, memory store, contract suite.
3. `process.ts`: loop, deliver, backoff (pure, seeded random for tests).
4. Wire `processPending` and config validation into `createHerald`; `inline` in `notify`.
5. `process.test.ts`: success; retryable → retry with expected `nextAttemptAt`; permanent → dead; max attempts → dead; `Retry-After` honored exactly; `classifyError` throws → retry; template throws → dead; unknown event/channel → dead; timeout → retry; hook throws → state unchanged; budget stops new claims; batchSize respected; concurrency respected; two parallel `processPending` never double-send; inline sends only its own notification; inline on duplicate key sends nothing; `recordResult` failure does not stop the loop.
6. Mutation check: break backoff cap, the `leaseMs > sendTimeoutMs` check and the inline filter; confirm tests fail; restore.
7. Docs pages above; quick-start shows a full send with a tiny console channel.
8. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- With `memoryStore` and a fake channel, `notify` + `processPending` delivers, retries, and dead-letters exactly per D2 and D4; every case in task 5 passes.
- `notify(..., { inline: true })` delivers in the same call and never throws for channel failures.
- Contract suite covers the `notificationId` filter; memory store passes; broken filter fails it.
- `inbox.*` still `not_implemented`. Core still zero runtime deps, no `node:` imports.
- Docs published; `docs-build` green; released and deployed.

## Review questions

1. **D1**: claim in chunks of `concurrency` (default 10) rather than the whole batch? Alternative: claim all 50 up front, rows left unsent at budget end wait for lease expiry (up to 60 s late and an extra attempt burned).
2. **D2.2**: template throwing = `dead` immediately, not retried?
3. **D3**: `ctx.signal` = per-send timeout (15 s), not the batch budget? Docs wording changes.
4. **D4**: equal jitter; `Retry-After` used exactly and uncapped; 429s count as attempts; no per-channel pause in v1?
5. **D6**: inline send as `Targets.inline` with a new optional `notificationId` filter on `Store.claim`? (Contract change every adapter must implement.) Alternative: inline just calls `processPending()` right after enqueue, no contract change, but it may send other due work and spend the request's time on it.
6. **D7**: document "payload must be JSON-serializable" without a runtime check?

## Risks

- Timeout semantics: a send aborted on our side may still land at the provider. Covered by at-least-once + per-delivery idempotency key; documented on the channels page.
- `leaseMs` too short for slow providers → double sends. Startup check prevents the obvious misconfig; docs explain the relationship.
- Inline send makes `notify` latency = provider latency. Documented: use it only where the request can afford it.
- Fake clock vs real `AbortSignal.timeout`: tests use short real timeouts for D3 only; everything else runs on the injected `now`.
