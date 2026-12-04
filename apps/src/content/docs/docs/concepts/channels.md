---
title: Channels
description: What a channel adapter does and how errors are classified.
sidebar:
  order: 4
---

A **channel** delivers one kind of message: Slack, email, in-app. It implements the [`Channel`](/docs/api/channel/) interface:

```ts
interface Channel<TMessage, TAddress> {
  name: string;
  send(message: TMessage, to: TAddress, ctx: SendContext): Promise<SendResult>;
  classifyError(err: unknown): { retryable: boolean; retryAfterMs?: number; rateLimited?: boolean };
}
```

## `send` throws, `classifyError` decides

If `send` throws, Herald calls `classifyError` on the error:

- `retryable: true` schedules a retry with backoff. A `retryAfterMs` (say, from a Slack 429 `Retry-After`) overrides the backoff. `rateLimited: true` keeps the retry from counting toward `maxAttempts`.
- `retryable: false` marks the delivery `dead` immediately.

Full table in [Retries and errors](/docs/concepts/retries/).

Adapters own this because only they know what their provider's errors mean. The method is required, so no adapter can forget it.

## Messages and templates

`TMessage` is what the channel's templates must return. TypeScript checks every template against the channel it targets.

## The send context

`ctx.idempotencyKey` is stable across retries of the same delivery. Pass it to providers that deduplicate. `ctx.attempt` is 1-based. `ctx.notificationId` and `ctx.deliveryId` identify what is being sent. `ctx.signal` aborts after `sendTimeoutMs` (default 15 s); pass it to `fetch` or your SDK. A send that times out is retried, so the idempotency key matters there too.

## Failing independently

Each channel of a notification is its own delivery with its own status and retry clock. One failing never blocks the others.
