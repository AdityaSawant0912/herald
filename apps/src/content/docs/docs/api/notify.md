---
title: notify
description: Queue a notification.
sidebar:
  order: 3
---

```ts
herald.notify(event, payload, targets): Promise<string>
```

Resolves with the notification id once it is durably queued. Sending happens in [`processPending()`](/docs/api/process-pending/), or right away with `inline: true`.

## Arguments

- `event`: a key of the `events` you passed to [`createHerald`](/docs/api/create-herald/). Unknown events don't compile, and throw `unknown_event` for untyped callers.
- `payload`: checked against the event's payload type.
- `targets`:

| Field | Type | Notes |
|---|---|---|
| `to` | `Array<{ id } or { channel, address }>` | Required, non-empty. Recipients, or raw destinations. |
| `channels` | subset of the event's allowed channels | Optional. Default: all allowed channels. |
| `priority` | `"normal" or "critical"` | Default `"normal"`. `critical` bypasses `resolvePreferences`. |
| `idempotencyKey` | `string` | Optional. Generated when omitted. |
| `subject` | `string` | Optional tag such as `"lead:42"`. Not part of the key. |
| `inline` | `boolean` | Optional. Send this notification's deliveries before resolving. Channel failures still don't throw; they become retries. A repeated idempotency key sends nothing. |

## Errors

| Code | When |
|---|---|
| `unknown_event` | The event isn't registered. |
| `invalid_targets` | `to` is empty. |
| `channel_not_allowed` | A requested channel, or a raw target's channel, isn't allowed or requested. |

Errors thrown by your `resolvePreferences` or `resolveAddress` pass through unchanged, and nothing is queued.

The payload is stored and templates render from the stored copy, so keep it JSON-serializable.

See [Sending a notification](/docs/concepts/notifying/) for how the steps fit together.
