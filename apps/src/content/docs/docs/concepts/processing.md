---
title: Processing and scheduling
description: How processPending delivers queued work, and how to run it on a server, cron or serverless.
sidebar:
  order: 3
---

`notify()` only queues. Delivery happens in `processPending()`, which **you** schedule. Herald runs no timers of its own, so the same code works on a long-lived server and in a serverless function.

## What one call does

```ts
const summary = await herald.processPending({ batchSize: 50, budgetMs: 20_000, concurrency: 10 });
// { claimed, sent, retried, dead }
```

1. **Claim** up to `concurrency` due deliveries from the store. Claiming leases them to this call, so parallel workers never get the same row.
2. **Render** each one with its event's template for that channel, from the stored payload.
3. **Send** them in parallel through their channels.
4. **Record** the result (`sent`, `retry` or `dead`) and fire the matching hook.
5. Repeat until `batchSize` deliveries were claimed, nothing is due, or `budgetMs` has passed.

The budget is checked before each claim, never mid-send, so every claimed delivery is sent in the same call. A single send is cut off by `sendTimeoutMs` (default 15 s): Herald aborts `ctx.signal` and stops waiting, even if the adapter ignores the signal.

Due work is judged against the moment the call started, so a delivery that fails during a call is never retried by that same call.

`processPending()` never throws because a channel failed. Failures become retries or dead deliveries. See [Retries and errors](/docs/concepts/retries/).

## Running it

### Long-running server

```ts
setInterval(() => {
  herald.processPending().catch((err) => console.error(err));
}, 5_000);
```

Overlapping calls are safe: each one claims different rows.

### Cron or a queue trigger

Call `processPending()` from the handler. Keep `budgetMs` below the function's timeout, leaving room for the last chunk's sends (`sendTimeoutMs`).

```ts
export async function GET() {
  const summary = await herald.processPending({ budgetMs: 20_000 });
  return Response.json(summary);
}
```

### Serverless with rare cron (inline send)

Some hosts only run cron rarely (Vercel Hobby: once a day). Send at the moment you notify instead:

```ts
await herald.notify("lead.assigned", payload, { to: [{ id: ownerId }], inline: true });
```

`inline: true` sends **only this notification's** deliveries before `notify()` resolves. It gets a time budget of one `sendTimeoutMs`: deliveries it doesn't reach in that time stay queued for `processPending()`. It still never throws for channel failures: a failed send becomes a `retry` row. Keep a cron `processPending()` as the sweeper for those retries.

Inline send makes `notify()` as slow as the provider. Use it where the request can wait.

## Leases

A claimed delivery is leased for `leaseMs` (default 60 s). If the worker dies, the lease expires and a later call picks the delivery up. `leaseMs` must be longer than `sendTimeoutMs`, or a slow send could be claimed and sent twice; `createHerald` rejects that config.

## Payloads are stored

Templates render from the payload as the store returned it, not the object you passed to `notify()`. Keep payloads JSON-serializable: a `Date` comes back as a string from a SQL store.
