---
title: processPending
description: Claim and deliver due notifications.
sidebar:
  order: 4
---

```ts
herald.processPending(opts?: ProcessOptions): Promise<ProcessSummary>
```

## Options

| Option | Default | Notes |
|---|---|---|
| `batchSize` | `50` | Most deliveries claimed in this call. |
| `budgetMs` | `20_000` | No new claims after this many ms. Sends already started finish (bounded by `sendTimeoutMs`). |
| `concurrency` | `10` | Deliveries claimed and sent in parallel at a time. |

## Result

```ts
interface ProcessSummary {
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
}
```

A delivery whose result could not be recorded (the store failed) counts as `claimed` only. Its lease expires and a later call retries it.

## Behavior

- Never throws for channel failures. A failing store call to `claim` does throw.
- Safe to call in parallel, from many processes.
- Related `createHerald` options: `sendTimeoutMs` (15 000), `leaseMs` (60 000, must exceed `sendTimeoutMs`), `retry`, `hooks`, `logger`.

See [Processing and scheduling](/docs/concepts/processing/) and [Retries and errors](/docs/concepts/retries/).
