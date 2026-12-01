---
title: Store
description: The persistence interface.
---

```ts
interface Store {
  enqueue(n: NewNotification): Promise<{ id: string; created: boolean }>;
  claim(opts: { limit: number; now: Date; leaseMs: number }): Promise<ClaimedDelivery[]>;
  recordResult(deliveryId: string, result: DeliveryResult): Promise<void>;
  getNotification(id: string): Promise<{ notification: NotificationRecord; deliveries: DeliveryRecord[] } | null>;
  inboxAdd(item: Omit<InboxItem, "id" | "createdAt" | "readAt">): Promise<InboxItem>;
  inboxList(q: InboxQuery): Promise<InboxPage>;
  inboxMarkRead(recipientId: string, ids: readonly string[]): Promise<void>;
  migrate?(): Promise<void>;
  close?(): Promise<void>;
}

type DeliveryResult =
  | { status: "sent"; providerId?: string }
  | { status: "retry"; nextAttemptAt: Date; error: string }
  | { status: "dead"; error: string };
```

`claim` must hand each due delivery to at most one caller, and rows whose lease expired become claimable again. See [Stores](/docs/concepts/stores/) and the [delivery model](/docs/concepts/delivery-model/).

Delivery status values: `pending`, `sending`, `sent`, `retry`, `dead`, `skipped`.
