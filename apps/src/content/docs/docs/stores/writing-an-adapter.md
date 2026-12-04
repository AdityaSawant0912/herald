---
title: Writing a store adapter
description: Implement Store for your database and prove it with the contract suite.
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
- **recordResult** applies only to a row still `sending`. Otherwise it does nothing, so a late result can't revive a cancelled row.
- **listDeliveries** is newest first, keyset-paginated on `(createdAt, id)` with no duplicates or gaps, and every filter works alone and combined.
- **retryDelivery**, **cancel** and **purge** touch only the statuses the contract allows.
- The **inbox** methods are scoped by recipient.

The suite asserts behavior, never id formats: ids are opaque.

## Hints for SQL stores

- `claim`: a single `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT n) RETURNING *` gives you the lease and the no-overlap guarantee in one statement.
- `recordResult`: `WHERE id = $1 AND status = 'sending'`.
- Pagination: `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC`.
- Index `(status, next_attempt_at)`, `subject`, and `(recipient_id, created_at)`.
