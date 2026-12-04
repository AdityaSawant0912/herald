---
title: Channel
description: The interface every channel adapter implements.
sidebar:
  order: 6
---

```ts
interface Channel<TMessage = unknown, TAddress = unknown> {
  readonly name: string;
  send(message: TMessage, to: TAddress, ctx: SendContext): Promise<SendResult>;
  classifyError(err: unknown): ErrorClass;
}

interface SendContext {
  idempotencyKey: string;  // stable across this delivery's retries
  attempt: number;         // 1-based
  notificationId: string;
  deliveryId: string;
  signal?: AbortSignal;    // aborts after sendTimeoutMs
}
interface SendResult  { providerId?: string }
interface ErrorClass  {
  retryable: boolean;
  retryAfterMs?: number;   // e.g. from Retry-After; overrides backoff
  rateLimited?: boolean;   // this retry does not count toward maxAttempts
}
```

See [Writing a channel adapter](/docs/channels/writing-a-channel/) for the rules and the contract suite. See [Channels](/docs/concepts/channels/) and [Retries and errors](/docs/concepts/retries/) for how errors are classified.
