---
title: notify
description: Queue a notification.
---

```ts
herald.notify(event, payload, targets): Promise<string>
```

Resolves with the notification id once it is durably queued. Nothing is sent yet.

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

## Errors

| Code | When |
|---|---|
| `unknown_event` | The event isn't registered. |
| `invalid_targets` | `to` is empty. |
| `channel_not_allowed` | A requested channel, or a raw target's channel, isn't allowed or requested. |

Errors thrown by your `resolvePreferences` or `resolveAddress` pass through unchanged, and nothing is queued.

See [Sending a notification](/docs/concepts/notifying/) for how the steps fit together.
