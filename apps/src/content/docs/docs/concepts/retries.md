---
title: Retries and errors
description: Backoff, error classification, Retry-After, timeouts and dead deliveries.
sidebar:
  order: 5
---

Every delivery fails on its own: one channel failing never blocks the others.

## What happens when a send fails

| Failure | Result |
|---|---|
| `send` throws, `classifyError` says `retryable: true` | `retry` after backoff, or after `retryAfterMs` if given |
| `send` throws, `retryable: false` | `dead` immediately |
| `classifyError` itself throws | treated as retryable (logged as a warning) |
| `send` exceeds `sendTimeoutMs` (even if the adapter ignores `ctx.signal`) | `retry`, without asking `classifyError`: the provider may or may not have it |
| last attempt (`maxAttempts`) fails | `dead` (rate-limited attempts don't count, see below) |
| the template throws | `dead` immediately: the same payload fails every time |
| the stored event or channel is no longer configured | `dead` |

A `dead` delivery can be re-queued with [`store.retryDelivery(id)`](/docs/api/store/), for example after a fix is deployed. It gets a fresh retry budget.

## Backoff

The delay doubles from `baseMs`, capped at `maxMs`. With `jitter` (the default), each delay is randomized between half and all of that value, so failures that happen together don't retry together.

| Attempt that failed | Delay before the next (no jitter) |
|---|---|
| 1 | 30 s |
| 2 | 1 min |
| 3 | 2 min |
| 4 | 4 min |
| 5 | none: `dead` |

Defaults: `{ maxAttempts: 5, baseMs: 30_000, maxMs: 3_600_000, jitter: true }`. Change any of them with the `retry` option of [`createHerald`](/docs/api/create-herald/).

## Rate limits

When a channel returns `retryAfterMs` (for example from a `429` with `Retry-After`), the delivery waits exactly that long, up to one day. No jitter: the provider said when. A value that isn't a finite number of 0 or more is ignored and normal backoff applies.

When the channel also says `rateLimited: true` (the [Slack channel](/docs/channels/slack/) does for a 429), the attempt **does not count** toward `maxAttempts`: a burst of rate limits delays deliveries but never dead-letters them. `attempts` and `ctx.attempt` count real failures only. A rate limit without a `retryAfterMs` waits one minute. A channel that is rate-limited forever is retried forever, paced by its `Retry-After`, with the error visible in `lastError`.

Each delivery honors its own `Retry-After`; Herald does not pause the whole channel.

## Hooks

| Outcome | Hook |
|---|---|
| sent | `onSent(info)` |
| will retry | `onFailed({ ...info, error, nextAttemptAt })` |
| dead | `onDead({ ...info, error })` |

Hooks run after the result is recorded. A hook that throws is logged and changes nothing. Hooks are awaited, so keep them fast: a slow hook holds up its batch.

## Duplicates

Herald is [at-least-once](/docs/concepts/delivery-model/). `ctx.idempotencyKey` is the same on every attempt of a delivery; pass it to providers that deduplicate.
