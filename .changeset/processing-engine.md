---
"@useherald/core": minor
---

`processPending()` delivers queued notifications: claims due work in chunks of `concurrency`, renders templates, sends through channels, retries with exponential backoff and jitter (honoring `retryAfterMs`), dead-letters permanent failures and exhausted retries, and fires `onSent` / `onFailed` / `onDead`. New `notify(..., { inline: true })` sends a notification's deliveries before resolving. New config `sendTimeoutMs` (aborts `ctx.signal`) and `leaseMs`. `Store.claim` accepts an optional `notificationId` filter (adapter authors: implement it; the contract suite checks it).
