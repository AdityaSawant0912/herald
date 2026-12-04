---
title: Writing a store adapter
description: Implement Store for your database and prove it with the contract suite.
sidebar:
  order: 3
---

An adapter implements the [`Store`](/docs/api/store/) interface. Herald ships a **contract suite** that checks every method's behavior, so you don't have to guess.

## Run the suite

```ts
// my-store.test.ts
import { runStoreContract } from "@useherald/core/testing";
import { myStore } from "./my-store";

runStoreContract({
  name: "my-store",
  create: async () => {
    const store = await myStore(/* fresh, empty database */);
    return { store, cleanup: async () => { /* drop or truncate */ } };
  },
});
```

`create` is called before every test and must return an empty store. The suite uses [vitest](https://vitest.dev), which is an optional peer dependency needed only for this import.

## What the suite pins down

- **enqueue** is atomic and idempotent on the key; `subject` is not part of the key.
- **claim** leases due rows to exactly one caller, even under parallel calls. A row whose lease expired becomes claimable again, which is what recovers from a crashed worker. It increments `attempts`. `nextAttemptAt` of `null` means due immediately. The optional `notificationId` restricts the claim to one notification (inline send); add it as an extra `WHERE` condition.
- **recordResult** applies only to a row still `sending`. Otherwise it does nothing, so a late result can't revive a cancelled row. A `retry` with `refundAttempt: true` also decrements `attempts` (never below 0).
- **listDeliveries** is newest first, keyset-paginated on `(createdAt, id)` with no duplicates or gaps, and every filter works alone and combined.
- **retryDelivery**, **cancel** and **purge** touch only the statuses the contract allows.
- The **inbox** methods are scoped by recipient.

The suite asserts behavior, never id formats: ids are opaque.

## Hints for SQL stores

The [Postgres store](/docs/stores/postgres/) ([`src/postgres.ts`](https://github.com/AdityaSawant0912/herald/blob/main/src/postgres.ts)) is the reference SQL implementation. The parts that are easy to get wrong:

- `claim`: two locked subqueries, one for due `pending`/`retry` rows and one for expired leases, each `ORDER BY ... LIMIT n FOR UPDATE SKIP LOCKED`, feeding one `UPDATE ... RETURNING`. `FOR UPDATE` isn't allowed with `UNION`, and an `OR` across the two cases defeats partial indexes.
- `enqueue`: `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING`. When it inserts nothing, read the existing id in a **second** statement: under a concurrent insert the conflicting row isn't visible in the first statement's snapshot.
- `recordResult`: `WHERE id = $1 AND status = 'sending'`.
- `purge` in one statement: every part of a data-modifying CTE sees the same snapshot, so exclude the deliveries you just deleted explicitly when looking for empty notifications.
- Pagination: `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC`. Store timestamps at the precision your cursor carries (millisecond for a JS `Date`), or pages will skip or repeat rows.
