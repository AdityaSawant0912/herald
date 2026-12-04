import { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { createHerald, defineEvent, HeraldError, inAppChannel } from "../src/index.js";
import type { Store } from "../src/index.js";
import { memoryStore } from "../src/memory.js";
import { postgresStore } from "../src/postgres.js";
import { runChannelContract } from "../src/testing/index.js";

const message = { title: "Lead assigned", body: "Ada", data: { leadId: "42" } };

runChannelContract({
  name: "inapp (memory store)",
  create: async () => {
    const store = memoryStore();
    return {
      channel: inAppChannel(store),
      message,
      address: "u1",
      delivered: () => store.inboxUnreadCount("u1"),
      dedupes: true,
    };
  },
});

const lite = new PGlite();
afterAll(() => lite.close());
let seq = 0;
runChannelContract({
  name: "inapp (postgres store, pglite)",
  create: async () => {
    const schema = `herald_inapp_${++seq}`;
    const store = postgresStore({ db: lite, schema });
    await store.migrate!();
    return {
      channel: inAppChannel(store),
      message,
      address: "u1",
      delivered: () => store.inboxUnreadCount("u1"),
      dedupes: true,
      cleanup: async () => void (await lite.query(`DROP SCHEMA ${schema} CASCADE`)),
    };
  },
});

function setup(store: Store, now: () => Date = () => new Date()) {
  return createHerald({
    store,
    channels: { inapp: inAppChannel(store) },
    events: {
      "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
        channels: ["inapp"],
        templates: { inapp: (p) => ({ title: "Lead assigned", body: p.name, data: { leadId: p.leadId } }) },
      }),
    },
    now,
  });
}

describe("in-app end to end", () => {
  it("notify → processPending → herald.inbox list, count, markRead, markAllRead", async () => {
    const store = memoryStore();
    const herald = setup(store);
    const id = await herald.notify("lead.assigned", { leadId: "42", name: "Ada" }, { to: [{ id: "u1" }, { id: "u2" }] });
    expect(await herald.processPending()).toMatchObject({ sent: 2 });

    const page = await herald.inbox.list({ recipientId: "u1" });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      recipientId: "u1",
      notificationId: id,
      title: "Lead assigned",
      body: "Ada",
      data: { leadId: "42" },
      readAt: null,
    });
    expect(await herald.inbox.unreadCount("u1")).toBe(1);

    await herald.inbox.markRead("u2", [page.items[0]!.id]); // someone else's id: ignored
    expect(await herald.inbox.unreadCount("u1")).toBe(1);
    await herald.inbox.markRead("u1", [page.items[0]!.id]);
    expect(await herald.inbox.unreadCount("u1")).toBe(0);
    expect(await herald.inbox.markAllRead("u2")).toBe(1);
  });

  it("inline send lands in the inbox before notify resolves", async () => {
    const store = memoryStore();
    const herald = setup(store);
    await herald.notify("lead.assigned", { leadId: "1", name: "A" }, { to: [{ id: "u1" }], inline: true });
    expect(await herald.inbox.unreadCount("u1")).toBe(1);
  });

  it("a delivery retried after its inbox write succeeded shows exactly one item", async () => {
    let t = Date.parse("2026-01-01T00:00:00Z");
    const now = () => new Date(t);
    const inner = memoryStore({ now });
    let failRecord = true;
    // The inbox write lands, then recording the result fails: the row stays leased.
    const store: Store = {
      ...inner,
      recordResult: async (id, r) => {
        if (failRecord) {
          failRecord = false;
          throw new Error("db blip");
        }
        return inner.recordResult(id, r);
      },
    };
    const herald = setup(store, now);
    await herald.notify("lead.assigned", { leadId: "1", name: "A" }, { to: [{ id: "u1" }] });
    expect(await herald.processPending()).toMatchObject({ claimed: 1, sent: 0 });
    expect(await herald.inbox.unreadCount("u1")).toBe(1);

    t += 61_000; // lease expired: the next run re-sends the same delivery
    expect(await herald.processPending()).toMatchObject({ claimed: 1, sent: 1 });
    expect(await herald.inbox.unreadCount("u1")).toBe(1);
  });

  it("herald.inbox rejects a missing recipientId instead of reading an empty inbox", async () => {
    const herald = setup(memoryStore());
    const noSession = undefined as unknown as string;
    await expect(herald.inbox.list({ recipientId: noSession })).rejects.toMatchObject({ code: "invalid_targets" });
    await expect(herald.inbox.unreadCount("")).rejects.toMatchObject({ code: "invalid_targets" });
    await expect(herald.inbox.markAllRead(noSession)).rejects.toMatchObject({ code: "invalid_targets" });
    await expect(herald.inbox.markRead(noSession, [])).rejects.toMatchObject({ code: "invalid_targets" });
  });

  it("only a bad address is permanent; other HeraldErrors (store trouble) are retried", () => {
    const ch = inAppChannel(memoryStore());
    expect(ch.classifyError(new HeraldError("invalid_targets", "x")).retryable).toBe(false);
    expect(ch.classifyError(new HeraldError("invalid_config", "x")).retryable).toBe(true);
    expect(ch.classifyError(new Error("db down")).retryable).toBe(true);
  });

  it("an address that isn't a recipient id goes dead without retrying", async () => {
    const store = memoryStore();
    const herald = setup(store);
    const id = await herald.notify("lead.assigned", { leadId: "1", name: "A" }, {
      to: [{ channel: "inapp", address: { not: "a string" } }],
    });
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    expect((await store.getNotification(id))!.deliveries[0]!.lastError).toMatch(/recipient id/);
  });
});
