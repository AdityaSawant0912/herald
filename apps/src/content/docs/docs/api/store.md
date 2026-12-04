---
title: Store
description: The persistence interface.
sidebar:
  order: 7
---

```ts
interface Store {
  // enqueue and processing
  enqueue(n: NewNotification): Promise<{ id: string; created: boolean }>;
  claim(opts: { limit: number; now: Date; leaseMs: number; notificationId?: string }): Promise<ClaimedDelivery[]>;
  recordResult(deliveryId: string, result: DeliveryResult): Promise<void>;

  // visibility and operations
  listDeliveries(q: DeliveryQuery): Promise<DeliveryPage>;
  retryDelivery(deliveryId: string): Promise<boolean>;
  cancel(q: { subject: string }): Promise<number>;
  purge(opts: { olderThan: Date; statuses?: readonly TerminalStatus[] }): Promise<number>;
  getNotification(id: string): Promise<{ notification: NotificationRecord; deliveries: DeliveryRecord[] } | null>;

  // in-app inbox
  inboxAdd(item: Omit<InboxItem, "id" | "createdAt" | "readAt"> & { key?: string }): Promise<InboxItem>;
  inboxList(q: InboxQuery): Promise<InboxPage>;
  inboxMarkRead(recipientId: string, ids: readonly string[]): Promise<void>;
  inboxUnreadCount(recipientId: string): Promise<number>;
  inboxMarkAllRead(recipientId: string): Promise<number>;

  // optional lifecycle
  migrate?(): Promise<void>;
  close?(): Promise<void>;
}

type DeliveryResult =
  | { status: "sent"; providerId?: string }
  | { status: "retry"; nextAttemptAt: Date; error: string; refundAttempt?: boolean }
  | { status: "dead"; error: string };
```

## Delivery status

`pending`, `sending`, `sent`, `retry`, `dead`, `skipped` (no address resolved), `cancelled` (stopped by you). The last four are never left on their own, except that `retryDelivery` revives `dead`.

## Method contracts

**`enqueue`** saves the notification and one delivery per recipient and channel atomically. It is unique on the idempotency key: a repeat returns the existing id with `created: false`. `subject` is a plain nullable column and is not part of the key.

**`claim`** leases due deliveries (`pending` or `retry` with a `nextAttemptAt` that is `null` or in the past) and rows whose lease expired. It sets status `sending` and the lease, and **increments `attempts`**, so `attempts` is the number of the attempt being made. It must never hand the same row to two callers. With `notificationId`, only that notification's deliveries are claimed (used by inline send). See the [delivery model](/docs/concepts/delivery-model/).

**`recordResult`** only applies to a row that is still `sending`. Otherwise it is a silent no-op, so a late worker result can never un-cancel a row. It records status, error and the next attempt time, and clears the lease. It leaves `attempts` alone, except for a `retry` with `refundAttempt: true` (a rate-limited send), which decrements it by one, never below 0.

**`listDeliveries`** returns newest first, keyset-paginated on `(createdAt, id)`. Pass `nextCursor` back as `cursor`. Filters: `recipientId`, `event`, `channel`, `status`, `subject`, `since`, `until`, `limit`. Items include the notification's `event` and `subject`.

**`retryDelivery`** re-queues a `dead` delivery as `pending`, due now, with attempts reset to 0 so it gets a fresh retry budget. It returns `false` if the delivery was not `dead`.

**`cancel({ subject })`** sets every `pending` or `retry` delivery of notifications with that subject to `cancelled` and returns how many it changed. A `sending` delivery is already out the door and is left alone.

**`purge`** deletes deliveries created before `olderThan` whose status is terminal (`sent`, `dead`, `skipped`, `cancelled`; narrow it with `statuses`), then notifications older than `olderThan` left with no deliveries. It never deletes `pending`, `retry` or `sending` rows and does not touch the inbox. It returns the number of deliveries deleted.

**`inboxAdd`** with a `key` is idempotent: if an item with that key exists, it returns that item and creates nothing. The in-app channel passes the delivery's idempotency key, so a retried delivery never shows twice. Items without a key are never deduplicated.

**`inboxUnreadCount`** feeds a badge. **`inboxMarkAllRead`** marks every unread item read and returns the number of rows it updated.
