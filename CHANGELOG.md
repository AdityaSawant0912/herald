# @useherald/core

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
