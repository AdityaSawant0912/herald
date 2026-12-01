import type { DeliveryStatus, Priority } from "./types.js";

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
  /** Final channels per recipient, after preferences. Retries never change them. */
  deliveries: readonly NewDelivery[];
}

export interface NotificationRecord {
  id: string;
  event: string;
  payload: unknown;
  priority: Priority;
  idempotencyKey: string;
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
}

/** A delivery leased to this worker, with the notification data needed to render it. */
export interface ClaimedDelivery extends DeliveryRecord {
  notification: NotificationRecord;
}

export type DeliveryResult =
  | { status: "sent"; providerId?: string }
  | { status: "retry"; nextAttemptAt: Date; error: string }
  | { status: "dead"; error: string };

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
   * worker's rows reappear: delivery is at-least-once.
   */
  claim(opts: { limit: number; now: Date; leaseMs: number }): Promise<ClaimedDelivery[]>;

  /** Record an attempt outcome: status, attempts, error; clears the lease. */
  recordResult(deliveryId: string, result: DeliveryResult): Promise<void>;

  getNotification(
    id: string,
  ): Promise<{ notification: NotificationRecord; deliveries: DeliveryRecord[] } | null>;

  inboxAdd(item: Omit<InboxItem, "id" | "createdAt" | "readAt">): Promise<InboxItem>;
  inboxList(q: InboxQuery): Promise<InboxPage>;
  inboxMarkRead(recipientId: string, ids: readonly string[]): Promise<void>;

  /** Create or upgrade Herald's tables. Optional: apps may manage schema themselves. */
  migrate?(): Promise<void>;
  close?(): Promise<void>;
}
