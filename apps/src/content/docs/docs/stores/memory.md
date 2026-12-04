---
title: In-memory store
description: A complete Store for tests and local development.
sidebar:
  order: 2
---

```ts
import { memoryStore } from "@useherald/core/memory";

const store = memoryStore();
```

A complete [`Store`](/docs/api/store/) that keeps everything in the process. It is the reference implementation of the contract, and it passes the same [contract suite](/docs/stores/writing-an-adapter/) as every other adapter.

- **Not durable.** Everything is lost when the process exits.
- **Single process.** Two processes never share it, so it can't demonstrate multi-worker behavior in production.
- Values are cloned on the way in and out, so changing an object you passed or received never changes the store.
- Payloads, addresses and inbox `data` go through JSON, exactly as with the [Postgres store](/docs/stores/postgres/): a `Date` comes back as an ISO string and `undefined` as `null`. A template that works in tests works in production.

Use it in unit tests for code that calls `notify()`, in local development, and as a model when writing your own adapter.

## Options

```ts
memoryStore({ now: () => new Date() }) // clock override, for tests
```
