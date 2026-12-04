---
title: Delivery model
description: What Herald guarantees, and what it cannot.
sidebar:
  order: 6
---

Herald is **at-least-once**.

1. `notify()` saves the work to your store and returns its id. Nothing is sent inline unless you ask for it (`inline: true`).
2. A worker calls `processPending()` and **leases** due deliveries for a limited time.
3. Each delivery is sent, then its result is recorded.
4. If a worker dies mid-send, its lease expires and another worker picks the delivery up. **Nothing is lost.**

## The honest edge

If a process dies after the provider accepted a message but before Herald recorded the result, the retry sends it again. A duplicate in that narrow window is possible.

Herald narrows it with an **idempotency key per delivery**, stable across retries and handed to the channel. Providers that deduplicate on it (many email APIs do) close the window entirely. Others may deliver twice, rarely.

The alternative, at-most-once, would mark deliveries "sending" and never retry on uncertainty. That trades rare duplicates for rare silent losses. For notifications, Herald chooses duplicates.

## Serverless

No in-memory state is relied on between calls. All pending work is recoverable from the store, so the same code runs on a long-lived server and in a function triggered by cron or a queue.
