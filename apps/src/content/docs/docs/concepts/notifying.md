---
title: Sending a notification
description: What notify() does with targets, preferences, addresses and idempotency.
sidebar:
  order: 2
---

`notify(event, payload, targets)` validates the call, works out exactly which deliveries should exist, saves them durably, and returns the notification id. It does not send anything unless you pass `inline: true`. Sending happens when [`processPending()`](/docs/concepts/processing/) runs.

```ts
const id = await herald.notify(
  "lead.created",
  { leadId: "42", name: "Ada" },
  {
    to: [{ id: "user_1" }, { id: "user_2" }],
    channels: ["slack", "inapp"], // optional subset of the event's allowed channels
    subject: "lead:42",           // optional tag, see below
    idempotencyKey: "lead-42-created", // optional
  },
);
```

## Steps

1. **Validate.** The event must exist, `to` must not be empty, and every channel you ask for must be one the event allows.
2. **Preferences.** If you configured `resolvePreferences`, Herald calls it **once** with all recipients. Each recipient's channels are narrowed to what the resolver returns. Preferences only narrow, never add. A recipient the resolver doesn't mention is unrestricted. Events with `priority: "critical"` skip the resolver entirely.
3. **Addresses.** For every remaining recipient and channel, Herald calls `resolveAddress(recipient, channel)`. Returning `null` records that delivery as `skipped` (no address), not failed. If you configured no `resolveAddress`, the address is the recipient's `id`, which suits in-app notifications. Other channels need a resolver.
4. **Idempotency key.** Your `idempotencyKey`, or a generated one.
5. **Save.** The notification and all its delivery rows are written in one atomic `store.enqueue` call.

## Raw targets

To send to a destination that isn't a recipient, such as a Slack channel, pass a raw target instead of a recipient:

```ts
{ to: [{ channel: "slack", address: "C0123SALES" }], channels: ["slack"] }
```

Raw targets skip preferences and address resolution. Their channel must be one of the channels the call is sending on, otherwise you get a `channel_not_allowed` error.

## Channels removed by preferences

A channel a recipient opted out of creates no delivery row. The notification itself is still saved, even if every channel was removed, so the idempotency key and the record of the call exist.

## Idempotency

Pass the same `idempotencyKey` twice and the second call returns the same id and queues nothing new. When you omit the key, Herald generates a random one, so a blind retry of your own call is **not** deduplicated. Pass a key derived from your event (`lead-42-created`) whenever the caller itself may retry.

## Subjects

`subject` is an opaque tag for what the notification is about, such as `"lead:42"`. It isn't part of the idempotency key. You can later call `store.cancel({ subject })` to stop everything still pending for it, or `store.listDeliveries({ subject })` to see everything sent about it.

## Failure behavior

If `resolvePreferences` or `resolveAddress` throws, `notify()` throws that error and queues nothing. Herald fails closed: it will not notify someone just because the preference lookup was down. Channel delivery failures are different. They happen later, are recorded per delivery, and never reach the caller of `notify()`.
