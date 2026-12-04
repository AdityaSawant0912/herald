---
title: createHerald
description: Build a Herald instance from a store, channels and events.
sidebar:
  order: 1
---

```ts
function createHerald<Ch, Ev>(config: HeraldConfig<Ch, Ev>): Herald<Ev>
```

## Config

| Option | Type | Notes |
|---|---|---|
| `store` | [`Store`](/docs/api/store/) | Required. |
| `channels` | `Record<string, Channel>` | Required. Keys are the channel names events refer to. |
| `events` | `Record<string, EventDef>` | Required, at least one. Built with [`defineEvent`](/docs/api/define-event/). Checked against `channels`. |
| `resolvePreferences` | `(recipients, event) => Map<recipientId, channel[]>` | Optional. Narrows channels. Called once per `notify()`. |
| `resolveAddress` | `(recipient, channel) => address or null` | Optional. `null` skips that delivery. |
| `hooks` | `{ onSent, onFailed, onDead }` | Optional. Hook errors never affect delivery. |
| `logger` | `{ debug, info, warn, error }` | Optional. Silent by default. |
| `retry` | `{ maxAttempts, baseMs, maxMs, jitter }` | Optional. Defaults: 5, 30 000, 3 600 000, `true`. Exported as `defaultRetry`. See [Retries](/docs/concepts/retries/). |
| `sendTimeoutMs` | `number` | Optional. Per-send timeout; aborts `ctx.signal`. Default 15 000. |
| `leaseMs` | `number` | Optional. How long a claimed delivery stays leased. Must exceed `sendTimeoutMs`. Default 60 000. |
| `now` | `() => Date` | Optional clock for tests. |

## Validation

`createHerald` throws a [`HeraldError`](/docs/api/errors/) immediately for:

- no events, or a missing store method (`invalid_config`)
- a channel without `send` and `classifyError` (`invalid_config`)
- an event allowing an unregistered channel, or a template for a channel it doesn't allow (`invalid_config`)
- an allowed channel with no template (`missing_template`)
- `leaseMs` not greater than `sendTimeoutMs` (`invalid_config`)
- `retry.maxAttempts` below 1, or `retry.baseMs` / `retry.maxMs` not finite, negative, or `maxMs < baseMs` (`invalid_config`)

## Instance

- [`notify(event, payload, targets): Promise<string>`](/docs/api/notify/): queues and resolves with the notification id. Channel failures never reach the caller.
- [`processPending(opts?): Promise<ProcessSummary>`](/docs/api/process-pending/): claims and delivers due work. You schedule it.
- [`inbox`](/docs/api/inbox/): `list`, `markRead`, `unreadCount`, `markAllRead` for the in-app inbox.


