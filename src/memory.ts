import type {
  ClaimedDelivery,
  DeliveryPage,
  DeliveryQuery,
  DeliveryRecord,
  DeliveryResult,
  InboxItem,
  InboxPage,
  InboxQuery,
  ListedDelivery,
  NewNotification,
  NotificationRecord,
  Store,
} from "./store.js";
import type { TerminalStatus } from "./types.js";

export interface MemoryStoreOptions {
  /** Clock override for tests. */
  now?: () => Date;
}

const TERMINAL: readonly TerminalStatus[] = ["sent", "dead", "skipped", "cancelled"];
const DEFAULT_PAGE = 50;

const pad = (n: number) => String(n).padStart(12, "0");

/** Newest first: (createdAt desc, id desc). */
const newestFirst = (a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) =>
  b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const encodeCursor = (x: { createdAt: Date; id: string }) => btoa(`${x.createdAt.getTime()}|${x.id}`);

/** True when `x` sorts strictly after the cursor position in newest-first order. */
function afterCursor(x: { createdAt: Date; id: string }, cursor: string): boolean {
  const [ms, id] = atob(cursor).split("|") as [string, string];
  const t = x.createdAt.getTime();
  const c = Number(ms);
  return t < c || (t === c && x.id < id);
}

function page<T extends { createdAt: Date; id: string }>(
  rows: T[],
  limit: number | undefined,
  cursor: string | undefined,
): { items: T[]; nextCursor: string | null } {
  const size = limit ?? DEFAULT_PAGE;
  const sorted = rows.sort(newestFirst).filter((r) => !cursor || afterCursor(r, cursor));
  const items = sorted.slice(0, size);
  const last = items[items.length - 1];
  return { items, nextCursor: sorted.length > size && last ? encodeCursor(last) : null };
}

/**
 * Complete in-process Store. Reference implementation of the Store contract,
 * for tests and local development. Not durable and not shared across processes.
 * `claim` is atomic because JS is single-threaded; the contract suite still proves it.
 */
export function memoryStore(options: MemoryStoreOptions = {}): Store {
  const clock = options.now ?? (() => new Date());
  let seq = 0;
  const nextId = (p: string) => `${p}_${pad(++seq)}`;

  const notifications = new Map<string, NotificationRecord>();
  const byKey = new Map<string, string>();
  const deliveries = new Map<string, DeliveryRecord>();
  const inbox = new Map<string, InboxItem>();
  const inboxByKey = new Map<string, string>();

  const out = <T>(v: T): T => structuredClone(v);
  // Stored values go through JSON, as with a SQL store's jsonb: a Date comes back as a string,
  // undefined as null. Keeps tests honest about what production returns.
  const json = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

  const claimedView = (d: DeliveryRecord): ClaimedDelivery => {
    const notification = notifications.get(d.notificationId) as NotificationRecord;
    return out({ ...d, notification });
  };

  return {
    async enqueue(n: NewNotification) {
      const existing = byKey.get(n.idempotencyKey);
      if (existing) return { id: existing, created: false };

      const createdAt = clock();
      const id = nextId("n");
      notifications.set(id, {
        id,
        event: n.event,
        payload: json(n.payload),
        priority: n.priority,
        idempotencyKey: n.idempotencyKey,
        subject: n.subject,
        createdAt,
      });
      byKey.set(n.idempotencyKey, id);

      for (const d of n.deliveries) {
        const did = nextId("d");
        deliveries.set(did, {
          id: did,
          notificationId: id,
          channel: d.channel,
          address: json(d.address),
          ...(d.recipientId !== undefined && { recipientId: d.recipientId }),
          status: d.status,
          attempts: 0,
          nextAttemptAt: null, // null = due immediately
          leaseUntil: null,
          lastError: null,
          createdAt,
        });
      }
      return { id, created: true };
    },

    async claim({ limit, now, leaseMs, notificationId }) {
      const due = [...deliveries.values()]
        .filter((d) => {
          if (notificationId !== undefined && d.notificationId !== notificationId) return false;
          if (d.status === "pending" || d.status === "retry")
            return d.nextAttemptAt === null || d.nextAttemptAt <= now;
          return d.status === "sending" && d.leaseUntil !== null && d.leaseUntil <= now;
        })
        .sort(
          (a, b) =>
            (a.nextAttemptAt?.getTime() ?? 0) - (b.nextAttemptAt?.getTime() ?? 0) ||
            a.createdAt.getTime() - b.createdAt.getTime() ||
            (a.id < b.id ? -1 : 1),
        )
        .slice(0, limit);

      return due.map((d) => {
        d.status = "sending";
        d.attempts += 1; // attempts = the number of the attempt being made
        d.leaseUntil = new Date(now.getTime() + leaseMs);
        return claimedView(d);
      });
    },

    async recordResult(deliveryId: string, result: DeliveryResult) {
      const d = deliveries.get(deliveryId);
      if (!d || d.status !== "sending") return; // e.g. cancelled while in flight
      d.leaseUntil = null;
      if (result.status === "sent") {
        d.status = "sent";
        d.nextAttemptAt = null;
        d.lastError = null;
      } else if (result.status === "retry") {
        d.status = "retry";
        d.nextAttemptAt = new Date(result.nextAttemptAt);
        d.lastError = result.error;
        if (result.refundAttempt) d.attempts = Math.max(0, d.attempts - 1);
      } else {
        d.status = "dead";
        d.nextAttemptAt = null;
        d.lastError = result.error;
      }
    },

    async getNotification(id: string) {
      const notification = notifications.get(id);
      if (!notification) return null;
      return out({
        notification,
        deliveries: [...deliveries.values()].filter((d) => d.notificationId === id),
      });
    },

    async listDeliveries(q: DeliveryQuery): Promise<DeliveryPage> {
      const rows: ListedDelivery[] = [];
      for (const d of deliveries.values()) {
        const n = notifications.get(d.notificationId) as NotificationRecord;
        if (q.recipientId !== undefined && d.recipientId !== q.recipientId) continue;
        if (q.event !== undefined && n.event !== q.event) continue;
        if (q.channel !== undefined && d.channel !== q.channel) continue;
        if (q.status !== undefined && d.status !== q.status) continue;
        if (q.subject !== undefined && n.subject !== q.subject) continue;
        if (q.since && d.createdAt < q.since) continue;
        if (q.until && d.createdAt >= q.until) continue;
        rows.push({ ...d, event: n.event, subject: n.subject });
      }
      return out(page(rows, q.limit, q.cursor));
    },

    async retryDelivery(deliveryId: string) {
      const d = deliveries.get(deliveryId);
      if (!d || d.status !== "dead") return false;
      d.status = "pending";
      d.attempts = 0;
      d.nextAttemptAt = null;
      d.leaseUntil = null;
      return true;
    },

    async cancel({ subject }) {
      const ids = new Set(
        [...notifications.values()].filter((n) => n.subject === subject).map((n) => n.id),
      );
      let count = 0;
      for (const d of deliveries.values()) {
        if (!ids.has(d.notificationId)) continue;
        if (d.status !== "pending" && d.status !== "retry") continue;
        d.status = "cancelled";
        d.nextAttemptAt = null;
        d.leaseUntil = null;
        count += 1;
      }
      return count;
    },

    async purge({ olderThan, statuses }) {
      const allowed: readonly string[] = statuses ?? TERMINAL;
      let count = 0;
      for (const [id, d] of deliveries) {
        if (d.createdAt < olderThan && TERMINAL.includes(d.status as TerminalStatus) && allowed.includes(d.status)) {
          deliveries.delete(id);
          count += 1;
        }
      }
      const withDeliveries = new Set([...deliveries.values()].map((d) => d.notificationId));
      for (const [id, n] of notifications) {
        if (n.createdAt < olderThan && !withDeliveries.has(id)) {
          notifications.delete(id);
          byKey.delete(n.idempotencyKey);
        }
      }
      return count;
    },

    async inboxAdd(item) {
      const { data, key, ...rest } = item;
      const existing = key !== undefined ? inbox.get(inboxByKey.get(key) ?? "") : undefined;
      if (existing) {
        if (existing.recipientId !== item.recipientId)
          throw new Error(`inboxAdd: key "${key}" is already used by another recipient`);
        return out(existing);
      }
      const created: InboxItem = {
        ...out(rest),
        ...(data !== undefined && data !== null && { data: json(data) }), // like a NULL jsonb column
        id: nextId("i"),
        createdAt: clock(),
        readAt: null,
      };
      inbox.set(created.id, created);
      if (key !== undefined) inboxByKey.set(key, created.id);
      return out(created);
    },

    async inboxList(q: InboxQuery): Promise<InboxPage> {
      const rows = [...inbox.values()].filter(
        (i) => i.recipientId === q.recipientId && (!q.unreadOnly || i.readAt === null),
      );
      return out(page(rows, q.limit, q.cursor));
    },

    async inboxMarkRead(recipientId, ids) {
      const now = clock();
      for (const id of ids) {
        const i = inbox.get(id);
        if (i && i.recipientId === recipientId && i.readAt === null) i.readAt = now;
      }
    },

    async inboxUnreadCount(recipientId) {
      return [...inbox.values()].filter((i) => i.recipientId === recipientId && i.readAt === null)
        .length;
    },

    async inboxMarkAllRead(recipientId) {
      const now = clock();
      let count = 0;
      for (const i of inbox.values()) {
        if (i.recipientId === recipientId && i.readAt === null) {
          i.readAt = now;
          count += 1;
        }
      }
      return count;
    },
  };
}
