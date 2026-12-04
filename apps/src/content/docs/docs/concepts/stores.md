---
title: Stores
description: The persistence contract Herald needs from your database.
sidebar:
  order: 7
---

Herald owns no database. You give it a [`Store`](/docs/api/store/), and it keeps notifications, deliveries and the in-app inbox there. A store never sees templates, channels or preferences.

| Group | Methods | Purpose |
|---|---|---|
| Enqueue | `enqueue` | Atomically save a notification and one delivery per recipient and channel. Unique on the idempotency key. |
| Processing | `claim`, `recordResult` | Lease due deliveries to one worker, then record `sent`, `retry` or `dead`. |
| Visibility | `listDeliveries`, `getNotification` | Admin pages and support: "what happened to this lead's alerts?" |
| Operations | `retryDelivery`, `cancel`, `purge` | Re-queue a dead delivery, stop pending ones, enforce retention. |
| Inbox | `inboxAdd`, `inboxList`, `inboxMarkRead`, `inboxUnreadCount`, `inboxMarkAllRead` | The in-app inbox, including the bell badge. |
| Lifecycle | `migrate`, `close` | Optional. |

## Subjects

A notification can carry a `subject`, an opaque tag such as `"lead:42"`. It's a plain indexed column, not part of the idempotency key. It does two jobs:

- `cancel({ subject: "lead:42" })` stops everything still pending for that lead, say when the lead is deleted before its Slack alert went out. You don't have to keep notification ids around.
- `listDeliveries({ subject: "lead:42" })` answers "everything we sent about lead 42".

Herald stays unaware of what a subject means.

## Cancelling safely

`cancel` only touches `pending` and `retry` deliveries. A `sending` delivery is already out the door. Cancelled rows get their own `cancelled` status, so you can tell "we stopped it" from "no address" (`skipped`). `recordResult` only applies to a row still `sending`, so a late result from a worker can't bring a cancelled row back.

Herald ships adapters per database type: the [Postgres store](/docs/stores/postgres/) for production and the [in-memory store](/docs/stores/memory/) for tests. Writing your own adapter means implementing this one interface and passing the [contract suite](/docs/stores/writing-an-adapter/).
