---
title: Channel
description: The interface every channel adapter implements.
---

```ts
interface Channel<TMessage = unknown, TAddress = unknown> {
  readonly name: string;
  send(message: TMessage, to: TAddress, ctx: SendContext): Promise<SendResult>;
  classifyError(err: unknown): ErrorClass;
}

interface SendContext { idempotencyKey: string; attempt: number; signal?: AbortSignal }
interface SendResult  { providerId?: string }
interface ErrorClass  { retryable: boolean; retryAfterMs?: number }
```

`ctx.signal` aborts after `sendTimeoutMs`. `ctx.attempt` is 1-based. `ctx.idempotencyKey` is stable across a delivery's retries.

See [Channels](/docs/concepts/channels/) and [Retries and errors](/docs/concepts/retries/) for how errors are classified.
