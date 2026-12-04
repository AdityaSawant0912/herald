---
title: Writing a channel adapter
description: Implement Channel for any provider and prove it with the contract suite.
sidebar:
  order: 5
---

A channel is any object implementing [`Channel`](/docs/api/channel/):

```ts
import type { Channel } from "@useherald/core";

type SmsMessage = { text: string };

export function smsChannel(client: SmsClient): Channel<SmsMessage, string> {
  return {
    name: "sms",
    async send(message, phone, ctx) {
      const res = await client.send(
        { to: phone, body: message.text },
        { idempotencyKey: ctx.idempotencyKey, signal: ctx.signal },
      );
      return { providerId: res.id };
    },
    classifyError(err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 429) return { retryable: true, retryAfterMs: 60_000, rateLimited: true };
      if (status !== undefined && status >= 400 && status < 500) return { retryable: false };
      return { retryable: true }; // network errors, 5xx, anything unknown
    },
  };
}
```

## The rules

- **`send` throws on failure.** Herald calls `classifyError` with whatever was thrown.
- **`classifyError` must never throw**, for any input: `undefined`, a string, a network error, a provider error object. When unsure, return `{ retryable: true }`. `retryAfterMs`, when present, must be a finite number of 0 or more. Set `rateLimited: true` only for real rate limits: those retries don't count toward `maxAttempts`.
- **Use `ctx.idempotencyKey`**, stable across a delivery's retries, with providers that deduplicate. It is what keeps at-least-once delivery from sending duplicates.
- **Pass `ctx.signal`** to `fetch` or your SDK. It aborts after `sendTimeoutMs`; Herald stops waiting then either way.
- `ctx.notificationId` and `ctx.deliveryId` identify what is being sent, for logs or provider metadata. `ctx.attempt` is 1-based.

See [Retries and errors](/docs/concepts/retries/) for what Herald does with each classification.

## Run the contract suite

```ts
// sms.test.ts
import { runChannelContract } from "@useherald/core/testing";

runChannelContract({
  name: "sms",
  create: async () => {
    const client = fakeSmsClient();
    return {
      channel: smsChannel(client),
      message: { text: "hello" },
      address: "+15550100",
      delivered: async () => client.sent.length, // optional: enables the delivery checks
      dedupes: true,                             // optional: the channel dedupes on idempotencyKey
    };
  },
});
```

The suite checks what Herald's engine relies on:

- `name` is a non-empty string.
- `send` resolves with a `SendResult` object.
- `classifyError` never throws and returns a valid `{ retryable, retryAfterMs? }` for a dozen odd inputs.
- With `delivered`: one send lands once. With `dedupes: true` as well: a repeated `idempotencyKey` doesn't land twice.

Provider-specific behavior, like parsing a particular `Retry-After` header, belongs in your adapter's own tests. The suite uses [vitest](https://vitest.dev), an optional peer dependency needed only for this import.
