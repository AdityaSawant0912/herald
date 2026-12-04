import type { DeliveryStatus, Priority, TerminalStatus } from "./types.js";

export interface NewDelivery {
  channel: string;
  /** Resolved address, or the raw target's address. `null` when resolution skipped it. */
  address: unknown;
  recipientId?: string;
  status: "pending" | "skipped";
}

export interface NewNotification {
  event: string;
  payload: unknown;
  priority: Priority;
  idempotencyKey: string;
  /** Plain nullable indexed column, e.g. `"lead:42"`. Never part of the idempotency key. */
  subject: string | null;
  /** Final channels per recipient, after preferences. Retries never change them. */
  deliveries: readonly NewDelivery[];
}

export interface NotificationRecord {
  id: string;
  event: string;
  payload: unknown;
  priority: Priority;
  idempotencyKey: string;
  subject: string | null;
  createdAt: Date;
}

export interface DeliveryRecord {
  id: string;
  notificationId: string;
  channel: string;
  address: unknown;
  recipientId?: string;
  status: DeliveryStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  leaseUntil: Date | null;
  lastError: string | null;
  createdAt: Date;
}

/** A delivery leased to this worker, with the notification data needed to render it. */
export interface ClaimedDelivery extends DeliveryRecord {
  notification: NotificationRecord;
}

export type DeliveryResult =
  | { status: "sent"; providerId?: string }
  | {
      status: "retry";
      nextAttemptAt: Date;
      error: string;
      /** Rate-limited: give back the attempt `claim` counted (attempts - 1, never below 0). */
      refundAttempt?: boolean;
    }
  | { status: "dead"; error: string };

export interface DeliveryQuery {
  recipientId?: string;
  event?: string;
  channel?: string;
  status?: DeliveryStatus;
  subject?: string;
  /** Inclusive lower bound on delivery `createdAt`. */
  since?: Date;
  /** Exclusive upper bound on delivery `createdAt`. */
  until?: Date;
  limit?: number;
  /** Opaque. Pass the previous page's `nextCursor`. Keyset on (createdAt, id), newest first. */
  cursor?: string;
}

/** A delivery with the notification fields an admin page needs. */
export interface ListedDelivery extends DeliveryRecord {
  event: string;
  subject: string | null;
}

export interface DeliveryPage {
  items: ListedDelivery[];
  nextCursor: string | null;
}

export interface InboxItem {
  id: string;
  recipientId: string;
  notificationId: string;
  title: string;
  body: string;
  data?: unknown;
  createdAt: Date;
  readAt: Date | null;
}

export interface InboxQuery {
  recipientId: string;
  unreadOnly?: boolean;
  limit?: number;
  cursor?: string;
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
}

/**
 * Persistence contract. Herald never sees a driver type. A store never sees
 * templates, channels or preferences.
 */
export interface Store {
  /**
   * Atomically insert the notification and its delivery rows. Unique on
   * `idempotencyKey`: a repeat returns the existing id with `created: false`.
   */
  enqueue(n: NewNotification): Promise<{ id: string; created: boolean }>;

  /**
   * Lease up to `limit` deliveries that are due (`pending`/`retry` with
   * `nextAttemptAt <= now`) or whose lease expired. Sets `leaseUntil = now + leaseMs`
   * and status `sending`. Concurrent callers must never receive the same row
   * (Postgres: `FOR UPDATE SKIP LOCKED`). Lease expiry is what makes a killed
   * worker's rows reappear: delivery is at-least-once. `notificationId`, when
   * given, restricts the claim to that notification's deliveries (inline send).
   */
  claim(opts: {
    limit: number;
    now: Date;
    leaseMs: number;
    notificationId?: string;
  }): Promise<ClaimedDelivery[]>;

  /**
   * Record an attempt outcome: status, attempts, error; clears the lease.
   * Must only apply to a row that is still `sending` (`WHERE status = 'sending'`);
   * otherwise it is a silent no-op. This is what stops a late worker result from
   * un-cancelling a row.
   */
  recordResult(deliveryId: string, result: DeliveryResult): Promise<void>;

  /**
   * Admin and support visibility. Newest first, keyset-paginated on
   * (createdAt, id), never by offset. Filters combine with AND.
   */
  listDeliveries(q: DeliveryQuery): Promise<DeliveryPage>;

  /**
   * Re-queue a `dead` delivery: status `pending`, attempts reset to 0 (fresh
   * retry budget), due now. Returns false if the delivery was not `dead`.
   */
  retryDelivery(deliveryId: string): Promise<boolean>;

  /**
   * Cancel every `pending` or `retry` delivery of notifications with this
   * subject. `sending` rows are already out the door and are left alone, as are
   * terminal rows. Sets status `cancelled` (distinct from `skipped`).
   * Returns the number of deliveries cancelled.
   */
  cancel(q: { subject: string }): Promise<number>;

  /**
   * Retention. Deletes deliveries created before `olderThan` whose status is
   * terminal (default: all terminal statuses), then notifications left with no
   * deliveries. Never deletes `pending`, `retry` or `sending` rows. Does not
   * touch the inbox. Returns the number of deliveries deleted.
   */
  purge(opts: { olderThan: Date; statuses?: readonly TerminalStatus[] }): Promise<number>;

  getNotification(
    id: string,
  ): Promise<{ notification: NotificationRecord; deliveries: DeliveryRecord[] } | null>;

  /**
   * Add an inbox item. With `key`, idempotent: if an item with that key exists,
   * for the same recipient, return it and create nothing (the in-app channel
   * passes the delivery's idempotency key, so a retried delivery never shows
   * twice). A key already used by another recipient is an error: it must never
   * hand back someone else's item.
   */
  inboxAdd(item: Omit<InboxItem, "id" | "createdAt" | "readAt"> & { key?: string }): Promise<InboxItem>;
  inboxList(q: InboxQuery): Promise<InboxPage>;
  inboxMarkRead(recipientId: string, ids: readonly string[]): Promise<void>;
  /** Unread items for the bell badge. */
  inboxUnreadCount(recipientId: string): Promise<number>;
  /** Marks every unread item read. Returns the number of rows updated. */
  inboxMarkAllRead(recipientId: string): Promise<number>;

  /** Create or upgrade Herald's tables. Optional: apps may manage schema themselves. */
  migrate?(): Promise<void>;
  close?(): Promise<void>;
}
