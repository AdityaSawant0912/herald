import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Channel, SendContext } from "../channel.js";
import type { NewDelivery, Store } from "../store.js";
import type { DeliveryStatus } from "../types.js";

export interface StoreContractOptions {
  /** Shown in the suite title. */
  name: string;
  /** Fresh, empty store for every test. */
  create: () => Promise<{ store: Store; cleanup?: () => Promise<void> }>;
}

let keySeq = 0;

interface Spec {
  event?: string;
  subject?: string | null;
  key?: string;
  deliveries?: Array<Partial<NewDelivery> & { channel: string }>;
}

/** Enqueue helper: returns the notification id and its delivery ids. */
async function enqueue(store: Store, spec: Spec = {}) {
  const deliveries: NewDelivery[] = (spec.deliveries ?? [{ channel: "slack" }]).map((d, i) => ({
    address: `addr-${i}`,
    recipientId: `u${i}`,
    status: "pending",
    ...d,
  }));
  const res = await store.enqueue({
    event: spec.event ?? "lead.created",
    payload: { n: 1 },
    priority: "normal",
    idempotencyKey: spec.key ?? `k${++keySeq}`,
    subject: spec.subject ?? null,
    deliveries,
  });
  const got = await store.getNotification(res.id);
  return { id: res.id, deliveryIds: (got?.deliveries ?? []).map((d) => d.id), res };
}

const status = async (store: Store, nid: string, did: string) =>
  (await store.getNotification(nid))?.deliveries.find((d) => d.id === did)?.status;

const sorted = (ids: string[]) => [...ids].sort();

/**
 * The Store contract. Every adapter must pass it. Run it from your own test
 * file: `runStoreContract({ name: "postgres", create })`. Asserts behavior, not
 * id formats: ids are opaque.
 */
export function runStoreContract({ name, create }: StoreContractOptions): void {
  describe(`Store contract: ${name}`, () => {
    let store: Store;
    let cleanup: (() => Promise<void>) | undefined;

    beforeEach(async () => {
      ({ store, cleanup } = await create());
    });
    afterEach(async () => {
      await cleanup?.();
    });

    describe("enqueue", () => {
      it("saves the notification and one delivery per row", async () => {
        const { id, deliveryIds } = await enqueue(store, {
          subject: "lead:1",
          deliveries: [{ channel: "slack" }, { channel: "email" }],
        });
        const got = await store.getNotification(id);
        expect(got?.notification).toMatchObject({
          id,
          event: "lead.created",
          subject: "lead:1",
          priority: "normal",
          payload: { n: 1 },
        });
        expect(got?.deliveries).toHaveLength(2);
        expect(deliveryIds).toHaveLength(2);
        expect(got?.deliveries.every((d) => d.status === "pending" && d.attempts === 0)).toBe(true);
      });

      it("is idempotent on the key: same id, created=false, no new rows", async () => {
        const a = await enqueue(store, { key: "same" });
        const b = await enqueue(store, { key: "same", deliveries: [{ channel: "email" }] });
        expect(a.res.created).toBe(true);
        expect(b.res.created).toBe(false);
        expect(b.id).toBe(a.id);
        expect((await store.getNotification(a.id))?.deliveries).toHaveLength(1);
      });

      it("subject is not part of the idempotency key", async () => {
        const a = await enqueue(store, { key: "k-subj", subject: "lead:1" });
        const b = await enqueue(store, { key: "k-subj", subject: "lead:2" });
        expect(b.id).toBe(a.id);
        const c = await enqueue(store, { key: "other", subject: "lead:1" });
        expect(c.id).not.toBe(a.id);
      });

      it("accepts a notification with no deliveries", async () => {
        const { id } = await enqueue(store, { deliveries: [] });
        expect((await store.getNotification(id))?.deliveries).toEqual([]);
      });

      it("stores skipped deliveries as skipped and never claims them", async () => {
        const { deliveryIds } = await enqueue(store, {
          deliveries: [{ channel: "email", address: null, status: "skipped" }],
        });
        expect(deliveryIds).toHaveLength(1);
        expect(await store.claim({ limit: 10, now: new Date(), leaseMs: 1000 })).toEqual([]);
      });

      it("stores payload and address as JSON: Dates become strings, undefined becomes null", async () => {
        const at = new Date("2026-01-02T03:04:05.678Z");
        const { id } = await store.enqueue({
          event: "e",
          payload: { at, list: [1, "two"], nested: { ok: true } },
          priority: "normal",
          idempotencyKey: `json-${++keySeq}`,
          subject: null,
          deliveries: [{ channel: "slack", address: { at, ch: "C1" }, recipientId: "u1", status: "pending" }],
        });
        const got = (await store.getNotification(id))!;
        expect(got.notification.payload).toEqual({ at: at.toISOString(), list: [1, "two"], nested: { ok: true } });
        expect(got.deliveries[0]!.address).toEqual({ at: at.toISOString(), ch: "C1" });

        const v = await store.enqueue({
          event: "e",
          payload: undefined,
          priority: "normal",
          idempotencyKey: `json-${++keySeq}`,
          subject: null,
          deliveries: [],
        });
        expect((await store.getNotification(v.id))!.notification.payload).toBeNull();

        const s = await store.enqueue({
          event: "e",
          payload: "just a string",
          priority: "normal",
          idempotencyKey: `json-${++keySeq}`,
          subject: null,
          deliveries: [],
        });
        expect((await store.getNotification(s.id))!.notification.payload).toBe("just a string");

        const item = await store.inboxAdd({ recipientId: "u1", notificationId: id, title: "t", body: "b", data: { at } });
        expect(item.data).toEqual({ at: at.toISOString() });
        expect((await store.inboxList({ recipientId: "u1" })).items[0]!.data).toEqual({ at: at.toISOString() });
      });

      it("getNotification returns null for an unknown id", async () => {
        expect(await store.getNotification("does-not-exist")).toBeNull();
      });
    });

    describe("claim", () => {
      it("leases due deliveries: status sending, attempts+1, lease set, notification attached", async () => {
        const { id, deliveryIds } = await enqueue(store);
        const now = new Date();
        const claimed = await store.claim({ limit: 10, now, leaseMs: 5000 });
        expect(claimed).toHaveLength(1);
        const c = claimed[0]!;
        expect(c.id).toBe(deliveryIds[0]);
        expect(c.status).toBe("sending");
        expect(c.attempts).toBe(1);
        expect(c.leaseUntil?.getTime()).toBe(now.getTime() + 5000);
        expect(c.notification).toMatchObject({ id, event: "lead.created", payload: { n: 1 } });
      });

      it("respects limit", async () => {
        await enqueue(store, { deliveries: [{ channel: "a" }, { channel: "b" }, { channel: "c" }] });
        expect(await store.claim({ limit: 2, now: new Date(), leaseMs: 1000 })).toHaveLength(2);
        expect(await store.claim({ limit: 2, now: new Date(), leaseMs: 1000 })).toHaveLength(1);
      });

      it("never hands the same delivery to two concurrent callers", async () => {
        await enqueue(store, {
          deliveries: Array.from({ length: 10 }, (_, i) => ({ channel: `c${i}` })),
        });
        const now = new Date();
        const results = await Promise.all(
          Array.from({ length: 5 }, () => store.claim({ limit: 10, now, leaseMs: 5000 })),
        );
        const ids = results.flat().map((d) => d.id);
        expect(ids).toHaveLength(10);
        expect(new Set(ids).size).toBe(10);
      });

      it("does not re-claim a leased row until the lease expires, then reclaims it (crash recovery)", async () => {
        const { deliveryIds } = await enqueue(store);
        const t0 = new Date();
        await store.claim({ limit: 10, now: t0, leaseMs: 1000 });
        expect(await store.claim({ limit: 10, now: new Date(t0.getTime() + 500), leaseMs: 1000 })).toEqual([]);
        const again = await store.claim({ limit: 10, now: new Date(t0.getTime() + 1500), leaseMs: 1000 });
        expect(again.map((d) => d.id)).toEqual(deliveryIds);
        expect(again[0]!.attempts).toBe(2);
      });

      it("claims a retry row only once nextAttemptAt has passed", async () => {
        const { id, deliveryIds } = await enqueue(store);
        const t0 = new Date();
        await store.claim({ limit: 10, now: t0, leaseMs: 1000 });
        const due = new Date(t0.getTime() + 60_000);
        await store.recordResult(deliveryIds[0]!, { status: "retry", nextAttemptAt: due, error: "boom" });
        expect(await status(store, id, deliveryIds[0]!)).toBe("retry");
        expect(await store.claim({ limit: 10, now: new Date(t0.getTime() + 30_000), leaseMs: 1000 })).toEqual([]);
        const claimed = await store.claim({ limit: 10, now: new Date(due.getTime() + 1), leaseMs: 1000 });
        expect(claimed).toHaveLength(1);
        expect(claimed[0]!.attempts).toBe(2);
      });

      it("notificationId restricts the claim to that notification's due deliveries", async () => {
        const a = await enqueue(store, { deliveries: [{ channel: "a" }, { channel: "b" }] });
        const b = await enqueue(store);
        const now = new Date();
        const claimed = await store.claim({ limit: 10, now, leaseMs: 1000, notificationId: a.id });
        expect(sorted(claimed.map((d) => d.id))).toEqual(sorted(a.deliveryIds));
        expect(await store.claim({ limit: 10, now, leaseMs: 1000, notificationId: a.id })).toEqual([]);
        expect(await store.claim({ limit: 10, now, leaseMs: 1000, notificationId: "unknown" })).toEqual([]);
        const rest = await store.claim({ limit: 10, now, leaseMs: 1000 });
        expect(rest.map((d) => d.id)).toEqual(b.deliveryIds);
      });

      it("never claims sent, dead or cancelled rows", async () => {
        await enqueue(store, { subject: "gone" });
        expect(await store.cancel({ subject: "gone" })).toBe(1);
        await enqueue(store, { deliveries: [{ channel: "b" }, { channel: "c" }] });
        const claimed = await store.claim({ limit: 10, now: new Date(), leaseMs: 1000 });
        expect(claimed).toHaveLength(2);
        await store.recordResult(claimed[0]!.id, { status: "sent" });
        await store.recordResult(claimed[1]!.id, { status: "dead", error: "x" });
        const far = new Date(Date.now() + 10_000_000);
        expect(await store.claim({ limit: 10, now: far, leaseMs: 1000 })).toEqual([]);
      });
    });

    describe("recordResult", () => {
      it("sent: status sent, lease cleared, attempts unchanged", async () => {
        const { id, deliveryIds } = await enqueue(store);
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        await store.recordResult(deliveryIds[0]!, { status: "sent", providerId: "p1" });
        const d = (await store.getNotification(id))!.deliveries[0]!;
        expect(d).toMatchObject({ status: "sent", attempts: 1, leaseUntil: null, lastError: null });
      });

      it("retry: stores error and nextAttemptAt, clears lease", async () => {
        const { id, deliveryIds } = await enqueue(store);
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        const at = new Date(Date.now() + 60_000);
        await store.recordResult(deliveryIds[0]!, { status: "retry", nextAttemptAt: at, error: "429" });
        const d = (await store.getNotification(id))!.deliveries[0]!;
        expect(d.status).toBe("retry");
        expect(d.lastError).toBe("429");
        expect(d.nextAttemptAt?.getTime()).toBe(at.getTime());
        expect(d.leaseUntil).toBeNull();
        expect(d.attempts).toBe(1);
      });

      it("retry with refundAttempt: gives back the claimed attempt", async () => {
        const { id, deliveryIds } = await enqueue(store);
        const at = new Date(Date.now() + 60_000);
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        await store.recordResult(deliveryIds[0]!, { status: "retry", nextAttemptAt: at, error: "429", refundAttempt: true });
        const d = (await store.getNotification(id))!.deliveries[0]!;
        expect(d).toMatchObject({ status: "retry", attempts: 0, lastError: "429", leaseUntil: null });
        expect(d.nextAttemptAt?.getTime()).toBe(at.getTime());
        // A late refund for a row no longer `sending` changes nothing.
        await store.recordResult(deliveryIds[0]!, { status: "retry", nextAttemptAt: at, error: "x", refundAttempt: true });
        expect((await store.getNotification(id))!.deliveries[0]!).toMatchObject({ attempts: 0, lastError: "429" });
      });

      it("dead: status dead with the error", async () => {
        const { id, deliveryIds } = await enqueue(store);
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        await store.recordResult(deliveryIds[0]!, { status: "dead", error: "bad address" });
        const d = (await store.getNotification(id))!.deliveries[0]!;
        expect(d).toMatchObject({ status: "dead", lastError: "bad address", leaseUntil: null });
      });

      it("is a no-op unless the row is still sending (a late result cannot un-cancel)", async () => {
        const { id, deliveryIds } = await enqueue(store, { subject: "late" });
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        // worker holds the lease; nothing cancels a sending row
        expect(await store.cancel({ subject: "late" })).toBe(0);

        const other = await enqueue(store, { subject: "cancel-me" });
        expect(await store.cancel({ subject: "cancel-me" })).toBe(1);
        await store.recordResult(other.deliveryIds[0]!, { status: "sent" });
        expect(await status(store, other.id, other.deliveryIds[0]!)).toBe("cancelled");

        // never-claimed pending row is also untouched
        const pending = await enqueue(store);
        await store.recordResult(pending.deliveryIds[0]!, { status: "dead", error: "x" });
        expect(await status(store, pending.id, pending.deliveryIds[0]!)).toBe("pending");
        expect(await status(store, id, deliveryIds[0]!)).toBe("sending");
      });
    });

    describe("listDeliveries", () => {
      it("filters by recipient, event, channel, status and subject", async () => {
        const a = await enqueue(store, {
          event: "lead.created",
          subject: "lead:1",
          deliveries: [
            { channel: "slack", recipientId: "alice" },
            { channel: "email", recipientId: "bob" },
          ],
        });
        const b = await enqueue(store, {
          event: "deal.won",
          subject: "deal:9",
          deliveries: [{ channel: "slack", recipientId: "alice" }],
        });
        const ids = async (q: Parameters<Store["listDeliveries"]>[0]) =>
          sorted((await store.listDeliveries(q)).items.map((d) => d.id));

        expect(await ids({})).toEqual(sorted([...a.deliveryIds, ...b.deliveryIds]));
        expect(await ids({ recipientId: "alice" })).toHaveLength(2);
        expect(await ids({ event: "deal.won" })).toEqual(sorted(b.deliveryIds));
        expect(await ids({ channel: "email" })).toHaveLength(1);
        expect(await ids({ subject: "lead:1" })).toEqual(sorted(a.deliveryIds));
        expect(await ids({ status: "pending" })).toHaveLength(3);
        expect(await ids({ status: "sent" })).toEqual([]);
        expect(await ids({ recipientId: "alice", channel: "slack", subject: "deal:9" })).toEqual(
          sorted(b.deliveryIds),
        );
      });

      it("items carry the event and subject", async () => {
        await enqueue(store, { event: "deal.won", subject: "deal:9" });
        const [item] = (await store.listDeliveries({})).items;
        expect(item).toMatchObject({ event: "deal.won", subject: "deal:9" });
      });

      it("filters by createdAt window (since inclusive, until exclusive)", async () => {
        await enqueue(store);
        const future = new Date(Date.now() + 3_600_000);
        const past = new Date(0);
        expect((await store.listDeliveries({ since: past })).items).toHaveLength(1);
        expect((await store.listDeliveries({ since: future })).items).toHaveLength(0);
        expect((await store.listDeliveries({ until: future })).items).toHaveLength(1);
        expect((await store.listDeliveries({ until: past })).items).toHaveLength(0);
      });

      it("paginates newest first with no duplicates or gaps", async () => {
        const all: string[] = [];
        for (let i = 0; i < 7; i++) all.push(...(await enqueue(store, { subject: "p" })).deliveryIds);

        const seen: Array<{ createdAt: Date; id: string }> = [];
        let cursor: string | undefined;
        let pages = 0;
        do {
          const p = await store.listDeliveries({ subject: "p", limit: 3, cursor });
          expect(p.items.length).toBeLessThanOrEqual(3);
          seen.push(...p.items);
          cursor = p.nextCursor ?? undefined;
          pages += 1;
        } while (cursor && pages < 10);

        expect(pages).toBe(3);
        expect(sorted(seen.map((d) => d.id))).toEqual(sorted(all));
        expect(new Set(seen.map((d) => d.id)).size).toBe(7);
        for (let i = 1; i < seen.length; i++) {
          const prev = seen[i - 1]!;
          const cur = seen[i]!;
          const t = prev.createdAt.getTime() - cur.createdAt.getTime();
          expect(t > 0 || (t === 0 && prev.id > cur.id)).toBe(true);
        }
      });

      it("returns nextCursor null when everything fits", async () => {
        await enqueue(store);
        expect((await store.listDeliveries({ limit: 10 })).nextCursor).toBeNull();
      });
    });

    describe("retryDelivery", () => {
      it("revives a dead delivery as pending with attempts reset, due now", async () => {
        const { id, deliveryIds } = await enqueue(store);
        await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        await store.recordResult(deliveryIds[0]!, { status: "dead", error: "x" });
        expect(await store.retryDelivery(deliveryIds[0]!)).toBe(true);
        const d = (await store.getNotification(id))!.deliveries[0]!;
        expect(d).toMatchObject({ status: "pending", attempts: 0, leaseUntil: null });
        const claimed = await store.claim({ limit: 1, now: new Date(), leaseMs: 1000 });
        expect(claimed[0]!.attempts).toBe(1);
      });

      it("returns false for non-dead or unknown deliveries", async () => {
        const { deliveryIds } = await enqueue(store);
        expect(await store.retryDelivery(deliveryIds[0]!)).toBe(false);
        expect(await store.retryDelivery("nope")).toBe(false);
      });
    });

    describe("cancel", () => {
      it("cancels pending and retry rows of that subject only; leaves sending and sent; returns the count", async () => {
        const target = await enqueue(store, {
          subject: "lead:42",
          deliveries: [{ channel: "a" }, { channel: "b" }, { channel: "c" }],
        });
        const other = await enqueue(store, { subject: "lead:43" });
        const claimed = await store.claim({ limit: 10, now: new Date(), leaseMs: 60_000 });
        const mine = claimed.filter((c) => target.deliveryIds.includes(c.id));
        expect(mine).toHaveLength(3);
        await store.recordResult(mine[0]!.id, { status: "sent" });
        await store.recordResult(mine[1]!.id, {
          status: "retry",
          nextAttemptAt: new Date(Date.now() + 60_000),
          error: "e",
        });
        // mine[2] stays sending (already out the door)
        const late = await enqueue(store, { subject: "lead:42" }); // still pending

        expect(await store.cancel({ subject: "lead:42" })).toBe(2);

        const rows = (await store.getNotification(target.id))!.deliveries;
        const by = (st: DeliveryStatus) => rows.filter((d) => d.status === st).length;
        expect([by("sent"), by("cancelled"), by("sending")]).toEqual([1, 1, 1]);
        expect(await status(store, late.id, late.deliveryIds[0]!)).toBe("cancelled");
        expect(await status(store, other.id, other.deliveryIds[0]!)).toBe("sending");
        expect(await store.cancel({ subject: "lead:42" })).toBe(0);
        expect(await store.cancel({ subject: "unknown" })).toBe(0);
      });
    });

    describe("purge", () => {
      const future = () => new Date(Date.now() + 3_600_000);

      const finish = (did: string, result: "sent" | "dead") =>
        store.recordResult(did, result === "sent" ? { status: "sent" } : { status: "dead", error: "x" });

      it("deletes only terminal deliveries older than the cutoff and returns the count", async () => {
        const done = await enqueue(store, { deliveries: [{ channel: "a" }, { channel: "b" }] });
        const live = await enqueue(store, { deliveries: [{ channel: "c" }] });
        const claimed = await store.claim({ limit: 2, now: new Date(), leaseMs: 60_000 });
        const doneIds = claimed.filter((c) => done.deliveryIds.includes(c.id)).map((c) => c.id);
        for (const id of doneIds) await finish(id, "sent");

        expect(await store.purge({ olderThan: new Date(0) })).toBe(0);
        const n = await store.purge({ olderThan: future() });
        expect(n).toBe(doneIds.length);
        expect(await store.getNotification(live.id)).not.toBeNull();
        expect((await store.getNotification(live.id))!.deliveries).toHaveLength(1);
      });

      it("keeps a notification with no deliveries until it is older than the cutoff", async () => {
        const { id } = await enqueue(store, { deliveries: [] });
        await store.purge({ olderThan: new Date(Date.now() - 3_600_000) });
        expect(await store.getNotification(id)).not.toBeNull();
        await store.purge({ olderThan: future() });
        expect(await store.getNotification(id)).toBeNull();
      });

      it("never deletes pending, retry or sending rows", async () => {
        const a = await enqueue(store, { deliveries: [{ channel: "a" }, { channel: "b" }, { channel: "c" }] });
        const claimed = await store.claim({ limit: 2, now: new Date(), leaseMs: 60_000 });
        await store.recordResult(claimed[0]!.id, {
          status: "retry",
          nextAttemptAt: new Date(Date.now() + 60_000),
          error: "e",
        });
        // claimed[1] sending, third pending
        expect(await store.purge({ olderThan: future() })).toBe(0);
        expect((await store.getNotification(a.id))!.deliveries).toHaveLength(3);
      });

      it("narrows by statuses", async () => {
        const a = await enqueue(store, { deliveries: [{ channel: "a" }, { channel: "b" }] });
        const claimed = await store.claim({ limit: 2, now: new Date(), leaseMs: 60_000 });
        await finish(claimed[0]!.id, "sent");
        await finish(claimed[1]!.id, "dead");
        expect(await store.purge({ olderThan: future(), statuses: ["dead"] })).toBe(1);
        const left = (await store.getNotification(a.id))!.deliveries;
        expect(left).toHaveLength(1);
        expect(left[0]!.status).toBe("sent");
      });

      it("removes notifications left with no deliveries, keeps the rest", async () => {
        const gone = await enqueue(store);
        const kept = await enqueue(store);
        const claimed = await store.claim({ limit: 10, now: new Date(), leaseMs: 60_000 });
        const goneDelivery = claimed.find((c) => c.id === gone.deliveryIds[0])!;
        await finish(goneDelivery.id, "sent"); // kept stays sending: not terminal
        await store.purge({ olderThan: future() });
        expect(await store.getNotification(gone.id)).toBeNull();
        expect(await store.getNotification(kept.id)).not.toBeNull();
      });

      it("does not touch the inbox", async () => {
        await store.inboxAdd({ recipientId: "u1", notificationId: "n", title: "t", body: "b" });
        await store.purge({ olderThan: future() });
        expect((await store.inboxList({ recipientId: "u1" })).items).toHaveLength(1);
      });
    });

    describe("inbox", () => {
      it("inboxAdd with a key is idempotent: same item back, nothing new", async () => {
        const base = { recipientId: "u1", notificationId: "n1", title: "t", body: "b" };
        const a = await store.inboxAdd({ ...base, key: "delivery-1" });
        const b = await store.inboxAdd({ ...base, title: "different", key: "delivery-1" });
        expect(b.id).toBe(a.id);
        expect(b.title).toBe("t");
        await store.inboxAdd({ ...base, key: "delivery-2" });
        await store.inboxAdd(base); // no key: never deduplicated
        await store.inboxAdd(base);
        expect(await store.inboxUnreadCount("u1")).toBe(4);
      });

      it("inboxAdd rejects a key already used by another recipient, never returning their item", async () => {
        const base = { notificationId: "n1", title: "private to u1", body: "b" };
        await store.inboxAdd({ ...base, recipientId: "u1", key: "shared" });
        await expect(store.inboxAdd({ ...base, recipientId: "u2", key: "shared" })).rejects.toThrow();
        expect(await store.inboxUnreadCount("u2")).toBe(0);
      });

      const add = (recipientId: string, title = "t") =>
        store.inboxAdd({ recipientId, notificationId: "n1", title, body: "b" });

      it("adds unread items and lists newest first with a cursor", async () => {
        for (let i = 0; i < 5; i++) await add("u1", `t${i}`);
        await add("u2");
        const p1 = await store.inboxList({ recipientId: "u1", limit: 2 });
        expect(p1.items).toHaveLength(2);
        expect(p1.nextCursor).not.toBeNull();
        expect(p1.items.every((i) => i.readAt === null && i.recipientId === "u1")).toBe(true);
        const seen = [...p1.items];
        let cursor = p1.nextCursor ?? undefined;
        let guard = 0;
        while (cursor && guard++ < 10) {
          const p = await store.inboxList({ recipientId: "u1", limit: 2, cursor });
          seen.push(...p.items);
          cursor = p.nextCursor ?? undefined;
        }
        expect(new Set(seen.map((i) => i.id)).size).toBe(5);
      });

      it("unreadOnly and unread count follow markRead", async () => {
        const a = await add("u1");
        await add("u1");
        expect(await store.inboxUnreadCount("u1")).toBe(2);
        await store.inboxMarkRead("u1", [a.id]);
        expect(await store.inboxUnreadCount("u1")).toBe(1);
        expect((await store.inboxList({ recipientId: "u1", unreadOnly: true })).items).toHaveLength(1);
        const read = (await store.inboxList({ recipientId: "u1" })).items.find((i) => i.id === a.id);
        expect(read?.readAt).not.toBeNull();
      });

      it("markRead ignores ids that belong to another recipient", async () => {
        const mine = await add("u1");
        const theirs = await add("u2");
        await store.inboxMarkRead("u1", [mine.id, theirs.id]);
        expect(await store.inboxUnreadCount("u1")).toBe(0);
        expect(await store.inboxUnreadCount("u2")).toBe(1);
      });

      it("markAllRead returns the number updated and is scoped to the recipient", async () => {
        await add("u1");
        await add("u1");
        await add("u2");
        expect(await store.inboxMarkAllRead("u1")).toBe(2);
        expect(await store.inboxMarkAllRead("u1")).toBe(0);
        expect(await store.inboxUnreadCount("u2")).toBe(1);
      });
    });
  });
}

export interface ChannelContractOptions<M, A> {
  /** Shown in the suite title. */
  name: string;
  /** Fresh channel (and whatever backs it) for every test. */
  create: () => Promise<{
    channel: Channel<M, A>;
    /** A valid message for this channel. */
    message: M;
    /** A valid address. */
    address: A;
    /** How many times the message has actually landed. Enables the delivery checks. */
    delivered?: () => Promise<number>;
    /** The channel deduplicates on `ctx.idempotencyKey` (checked only with `delivered`). */
    dedupes?: boolean;
    cleanup?: () => Promise<void>;
  }>;
}

let ctxSeq = 0;
const sendContext = (key = `contract-${++ctxSeq}`): SendContext => ({
  idempotencyKey: key,
  attempt: 1,
  notificationId: "contract-notification",
  deliveryId: `contract-delivery-${ctxSeq}`,
  signal: AbortSignal.timeout(10_000),
});

/** Inputs `classifyError` must survive: whatever a provider or the network can throw. */
const ODD_ERRORS: unknown[] = [
  undefined,
  null,
  "a string",
  42,
  new Error("plain"),
  new TypeError("fetch failed"),
  Object.assign(new Error("aborted"), { name: "AbortError" }),
  { status: 500 },
  { status: 429, headers: { "retry-after": "2" } },
  { status: 429, headers: { "retry-after": "not a number" } },
  { code: "ECONNRESET" },
  { response: { status: 503 } },
];

/**
 * The Channel contract: what Herald's engine relies on from every channel.
 * Run it from your adapter's test file. Provider-specific behavior (how a 429
 * is parsed, say) belongs in the adapter's own tests.
 */
export function runChannelContract<M, A>({ name, create }: ChannelContractOptions<M, A>): void {
  describe(`Channel contract: ${name}`, () => {
    let h: Awaited<ReturnType<ChannelContractOptions<M, A>["create"]>>;

    beforeEach(async () => {
      h = await create();
    });
    afterEach(async () => {
      await h.cleanup?.();
    });

    it("has a non-empty name", () => {
      expect(typeof h.channel.name).toBe("string");
      expect(h.channel.name.length).toBeGreaterThan(0);
    });

    it("send resolves with a SendResult object", async () => {
      const res = await h.channel.send(h.message, h.address, sendContext());
      expect(res).toBeTypeOf("object");
      expect(res).not.toBeNull();
      if (res.providerId !== undefined) expect(res.providerId).toBeTypeOf("string");
    });

    it("classifyError never throws and always returns a valid ErrorClass", () => {
      for (const err of ODD_ERRORS) {
        const cls = h.channel.classifyError(err);
        const label = JSON.stringify(err) ?? String(err);
        expect(cls.retryable, `retryable for ${label}`).toBeTypeOf("boolean");
        if (cls.retryAfterMs !== undefined) {
          expect(Number.isFinite(cls.retryAfterMs), `retryAfterMs for ${label}`).toBe(true);
          expect(cls.retryAfterMs).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it("one send lands once", async (t) => {
      if (!h.delivered) return t.skip();
      const before = await h.delivered();
      await h.channel.send(h.message, h.address, sendContext());
      expect(await h.delivered()).toBe(before + 1);
    });

    it("a repeated idempotencyKey does not land twice (channels that dedupe)", async (t) => {
      if (!h.delivered || !h.dedupes) return t.skip();
      const before = await h.delivered();
      const key = `contract-dup-${++ctxSeq}`;
      await h.channel.send(h.message, h.address, sendContext(key));
      await h.channel.send(h.message, h.address, sendContext(key));
      expect(await h.delivered()).toBe(before + 1);
    });
  });
}
