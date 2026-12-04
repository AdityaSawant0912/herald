---
"@useherald/core": minor
---

In-app channel: `inAppChannel(store)` delivers to an inbox in your own store, and `herald.inbox` now works: `list`, `markRead`, plus new `unreadCount` and `markAllRead`. Inbox items are exactly-once: `Store.inboxAdd` accepts an optional `key`, and the channel passes the delivery's idempotency key, so a retried delivery never shows twice.

**Postgres schema v2**: adds `herald_inbox.idempotency_key` with a unique index. Run `store.migrate()` after upgrading, or add the current `postgresSchemaSql()` output as a new migration if you manage migrations yourself. Until then, in-app deliveries fail with `column "idempotency_key" does not exist`.

`SendContext` gains required `notificationId` and `deliveryId` (code that builds a `SendContext` by hand, e.g. adapter tests, must add them). `herald.inbox` methods throw `invalid_targets` for a missing or empty `recipientId`. New `runChannelContract` in `@useherald/core/testing`: the contract every channel adapter must pass.
