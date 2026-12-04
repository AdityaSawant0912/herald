# @useherald/core

## 0.8.0

### Minor Changes

- 7d32064: Pre-1.0 API cleanup: `not_implemented` is removed from `HeraldErrorCode`. Nothing has thrown it since 0.6.0; code that switches over every error code drops that case. No other export changes ahead of the 1.0 freeze.

## 0.7.1

### Patch Changes

- 35f3089: Postgres store: works with postgres.js. jsonb parameters are now bound as `$n::text::jsonb`, so drivers that infer parameter types (postgres.js) no longer JSON-encode payloads, addresses and inbox data a second time. The Store contract suite now runs on postgres.js in CI. Docs: postgres.js shim and Supabase notes on the Postgres store page, and a new guide, "Add Herald to an existing app" (Drizzle, BullMQ worker, Docker).

## 0.7.0

### Minor Changes

- 2f60aa5: Email channel.

  - New `@useherald/core/email` entry: `emailChannel({ from, transport, classifyError? })`. The transport is one async function you write around any provider, SMTP library or local catcher; it receives `{ from, to, subject, text, html?, replyTo? }` plus the delivery's `idempotencyKey` and abort `signal`, and may return `{ id }` (becomes `providerId`). No provider code shipped, no dependencies. Exports `EmailMessage`, `Email`, `EmailTransport`, `EmailChannelOptions`, `defaultEmailClassify`.
  - Default classification reads `status` on the thrown error: 429 is a rate limit (attempt not consumed, `retryAfterMs` honored), other 4xx go `dead` at once except 408, 409 and 425 (retried), everything else retries. `classifyError` replaces it.
  - Address, `from` and `replyTo` must be exactly one address (no lists, display names with commas quoted), no field may contain CR/LF, and `text` must be a string. Checked before the transport runs; failures are permanent.

## 0.6.0

### Minor Changes

- c5deaf2: In-app channel: `inAppChannel(store)` delivers to an inbox in your own store, and `herald.inbox` now works: `list`, `markRead`, plus new `unreadCount` and `markAllRead`. Inbox items are exactly-once: `Store.inboxAdd` accepts an optional `key`, and the channel passes the delivery's idempotency key, so a retried delivery never shows twice.

  **Postgres schema v2**: adds `herald_inbox.idempotency_key` with a unique index. Run `store.migrate()` after upgrading, or add the current `postgresSchemaSql()` output as a new migration if you manage migrations yourself. Until then, in-app deliveries fail with `column "idempotency_key" does not exist`.

  `SendContext` gains required `notificationId` and `deliveryId` (code that builds a `SendContext` by hand, e.g. adapter tests, must add them). `herald.inbox` methods throw `invalid_targets` for a missing or empty `recipientId`. New `runChannelContract` in `@useherald/core/testing`: the contract every channel adapter must pass.

- b753080: Slack channel and rate-limit-aware retries.

  - New `@useherald/core/slack` entry: `slackChannel({ token })` posts via `chat.postMessage` over the platform `fetch` (no Slack SDK). Message `{ text, blocks?, threadTs? }`; address is a Slack conversation id (`C…` channel or `U…` user DM). Exports `SlackMessage` and `SlackError`.
  - Slack errors are classified: 429 honors `Retry-After`; transient codes and 5xx retry; every other Slack error (bad token, missing scope, bot not in channel, …) goes `dead` at once with the code in `lastError`.
  - `ErrorClass.rateLimited`: a rate-limited retry no longer counts toward `maxAttempts`, so a burst of 429s delays deliveries instead of dead-lettering them.
  - Store contract: `DeliveryResult` `retry` gains `refundAttempt?: boolean`; `recordResult` must then decrement `attempts` (never below 0). Memory and Postgres stores do. Custom Store adapters must implement it to pass the contract suite. No schema change.
  - Engine: a rate-limited retry with no `retryAfterMs` waits one minute; any `retryAfterMs` is capped at one day.

## 0.5.0

### Minor Changes

- 3d4d523: New `@useherald/core/postgres` entry: `postgresStore({ db, schema? })`, a production `Store` for Postgres 15+. Driver-agnostic: pass any client with a pg-style `query(text, values)` (`pg` Pool/Client, Neon serverless `Pool`, PGlite); no new dependency. `FOR UPDATE SKIP LOCKED` claiming, one SQL statement per method, explicit `store.migrate()` (advisory-locked, safe in parallel) or `postgresSchemaSql()` for your own migrations.

  The in-memory store now round-trips payloads, addresses and inbox `data` through JSON, like Postgres `jsonb`: a `Date` comes back as an ISO string and `undefined` as `null`.

  Entry points now share code chunks, so `instanceof HeraldError` holds for errors thrown from any entry point.

## 0.4.0

### Minor Changes

- b86e160: `processPending()` delivers queued notifications: claims due work in chunks of `concurrency`, renders templates, sends through channels, retries with exponential backoff and jitter (honoring `retryAfterMs`), dead-letters permanent failures and exhausted retries, and fires `onSent` / `onFailed` / `onDead`. New `notify(..., { inline: true })` sends a notification's deliveries before resolving. New config `sendTimeoutMs` (aborts `ctx.signal`) and `leaseMs`. `Store.claim` accepts an optional `notificationId` filter (adapter authors: implement it; the contract suite checks it).

## 0.3.0

### Minor Changes

- 8b1f564: `notify()` now queues durably (preferences, address resolution, idempotency, subject). Adds `@useherald/core/memory` (in-memory Store) and `@useherald/core/testing` (`runStoreContract`, the shared Store contract suite; vitest is an optional peer). `claim` now increments `attempts`. New error code `invalid_targets`.

## 0.2.0

### Minor Changes

- 3a64ae1: Store contract for the CRM: `listDeliveries`, `retryDelivery`, `cancel({ subject })`, `purge`, `inboxUnreadCount`, `inboxMarkAllRead`. Notifications gain an optional `subject`; deliveries gain a `cancelled` status. Breaking for any `Store` written against 0.1.0: all new methods are required.

## 0.1.0

### Minor Changes

- 677a217: Public contracts: `createHerald`, `defineEvent`, `Channel`, `Store`, `HeraldError` and config validation. `notify()`, `processPending()` and `inbox` throw `not_implemented` until the next releases.

## 0.0.1

### Patch Changes

- bf205bb: Initial scaffold: build, CI, release via npm trusted publishing, docs site.
