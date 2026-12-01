# @useherald/core

## 0.2.0

### Minor Changes

- 3a64ae1: Store contract for the CRM: `listDeliveries`, `retryDelivery`, `cancel({ subject })`, `purge`, `inboxUnreadCount`, `inboxMarkAllRead`. Notifications gain an optional `subject`; deliveries gain a `cancelled` status. Breaking for any `Store` written against 0.1.0: all new methods are required.

## 0.1.0

### Minor Changes

- 677a217: Public contracts: `createHerald`, `defineEvent`, `Channel`, `Store`, `HeraldError` and config validation. `notify()`, `processPending()` and `inbox` throw `not_implemented` until the next releases.

## 0.0.1

### Patch Changes

- bf205bb: Initial scaffold: build, CI, release via npm trusted publishing, docs site.
