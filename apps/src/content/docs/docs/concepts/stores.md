---
title: Stores
description: The persistence contract Herald needs from your database.
---

Herald owns no database. You give it a [`Store`](/docs/api/store/), and it keeps notifications, deliveries and the in-app inbox there. A store never sees templates, channels or preferences.

| Method | Purpose |
|---|---|
| `enqueue` | Atomically save a notification and one delivery per recipient and channel. Unique on the idempotency key: a repeat returns the existing id with `created: false`. |
| `claim` | Lease due deliveries to one worker. Concurrent workers never get the same row. |
| `recordResult` | Record `sent`, `retry` (with next attempt time) or `dead`. Clears the lease. |
| `getNotification` | Read a notification with its deliveries. |
| `inboxAdd`, `inboxList`, `inboxMarkRead` | The in-app inbox. |
| `migrate`, `close` | Optional lifecycle. |

Herald ships adapters per database type. v1 targets Postgres first, where `claim` uses `FOR UPDATE SKIP LOCKED`. Writing your own adapter means implementing this one interface.
