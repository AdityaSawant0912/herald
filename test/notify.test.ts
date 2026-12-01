import { describe, expect, it, vi } from "vitest";
import { memoryStoreForTests } from "./notify-helpers.js";

const lead = { leadId: "1", name: "Ada" };

describe("notify()", () => {
  it("queues one pending delivery per recipient and channel and returns the id", async () => {
    const { herald, store } = memoryStoreForTests();
    const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }, { id: "u2" }] });
    const got = await store.getNotification(id);
    expect(got?.notification).toMatchObject({ event: "lead.created", priority: "normal", subject: null });
    expect(got?.notification.payload).toEqual(lead);
    expect(got?.deliveries).toHaveLength(4); // 2 recipients x (slack, inapp)
    expect(got?.deliveries.every((d) => d.status === "pending")).toBe(true);
  });

  it("uses the recipient id as the address when no resolveAddress is configured", async () => {
    const { herald, store } = memoryStoreForTests();
    const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }] });
    const addresses = (await store.getNotification(id))!.deliveries.map((d) => d.address);
    expect(addresses).toEqual(["u1", "u1"]);
  });

  it("narrows to a requested channel subset", async () => {
    const { herald, store } = memoryStoreForTests();
    const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }], channels: ["slack"] });
    expect((await store.getNotification(id))!.deliveries.map((d) => d.channel)).toEqual(["slack"]);
  });

  it("calls resolveAddress per pair; null creates a skipped delivery", async () => {
    const resolveAddress = vi.fn((_r: { id: string }, ch: string) => (ch === "slack" ? "#sales" : null));
    const { herald, store } = memoryStoreForTests({ resolveAddress });
    const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }] });
    const rows = (await store.getNotification(id))!.deliveries;
    expect(rows.find((d) => d.channel === "slack")).toMatchObject({ status: "pending", address: "#sales" });
    expect(rows.find((d) => d.channel === "inapp")).toMatchObject({ status: "skipped", address: null });
    expect(resolveAddress).toHaveBeenCalledTimes(2);
  });

  it("raw targets bypass address resolution", async () => {
    const resolveAddress = vi.fn(() => "x");
    const { herald, store } = memoryStoreForTests({ resolveAddress });
    const id = await herald.notify("lead.created", lead, {
      to: [{ channel: "slack", address: "#alerts" }],
      channels: ["slack"],
    });
    const rows = (await store.getNotification(id))!.deliveries;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "slack", address: "#alerts", status: "pending" });
    expect(rows[0]!.recipientId).toBeUndefined();
    expect(resolveAddress).not.toHaveBeenCalled();
  });

  it("rejects a raw target whose channel is not in the effective channels", async () => {
    const { herald } = memoryStoreForTests();
    await expect(
      herald.notify("lead.created", lead, {
        to: [{ channel: "inapp", address: "x" }],
        channels: ["slack"],
      }),
    ).rejects.toMatchObject({ code: "channel_not_allowed" });
  });

  describe("preferences", () => {
    it("calls the resolver once with all recipients (batched) and only narrows", async () => {
      const resolvePreferences = vi.fn(
        async () =>
          new Map<string, string[]>([
            ["u1", ["slack"]],
            ["u2", ["slack", "inapp", "email"]], // "email" is not allowed for the event: ignored
          ]),
      );
      const { herald, store } = memoryStoreForTests({ resolvePreferences });
      const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }, { id: "u2" }] });
      expect(resolvePreferences).toHaveBeenCalledTimes(1);
      expect(resolvePreferences.mock.calls[0]).toEqual([[{ id: "u1" }, { id: "u2" }], "lead.created"]);
      const pairs = (await store.getNotification(id))!.deliveries
        .map((d) => `${d.recipientId}:${d.channel}`)
        .sort();
      expect(pairs).toEqual(["u1:slack", "u2:inapp", "u2:slack"]);
    });

    it("treats a recipient absent from the returned map as unrestricted", async () => {
      const { herald, store } = memoryStoreForTests({
        resolvePreferences: async () => new Map([["u1", ["slack"]]]),
      });
      const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }, { id: "u2" }] });
      const rows = (await store.getNotification(id))!.deliveries;
      expect(rows.filter((d) => d.recipientId === "u2")).toHaveLength(2);
    });

    it("critical priority skips the resolver entirely", async () => {
      const resolvePreferences = vi.fn(async () => new Map([["u1", [] as string[]]]));
      const { herald, store } = memoryStoreForTests({ resolvePreferences });
      const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }], priority: "critical" });
      expect(resolvePreferences).not.toHaveBeenCalled();
      const got = await store.getNotification(id);
      expect(got!.deliveries).toHaveLength(2);
      expect(got!.notification.priority).toBe("critical");
    });

    it("saves the notification even when preferences remove every channel", async () => {
      const { herald, store } = memoryStoreForTests({
        resolvePreferences: async () => new Map([["u1", [] as string[]]]),
      });
      const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }] });
      const got = await store.getNotification(id);
      expect(got?.notification.id).toBe(id);
      expect(got?.deliveries).toEqual([]);
    });
  });

  describe("idempotency and subject", () => {
    it("the same explicit key returns the same id and queues nothing new", async () => {
      const { herald, store } = memoryStoreForTests();
      const targets = { to: [{ id: "u1" }], idempotencyKey: "evt-1" };
      const a = await herald.notify("lead.created", lead, targets);
      const b = await herald.notify("lead.created", lead, targets);
      expect(b).toBe(a);
      expect((await store.getNotification(a))!.deliveries).toHaveLength(2);
    });

    it("generates distinct keys when none is given", async () => {
      const { herald } = memoryStoreForTests();
      const a = await herald.notify("lead.created", lead, { to: [{ id: "u1" }] });
      const b = await herald.notify("lead.created", lead, { to: [{ id: "u1" }] });
      expect(b).not.toBe(a);
    });

    it("stores the subject, and cancel({ subject }) stops its pending deliveries", async () => {
      const { herald, store } = memoryStoreForTests();
      const id = await herald.notify("lead.created", lead, { to: [{ id: "u1" }], subject: "lead:42" });
      expect((await store.getNotification(id))!.notification.subject).toBe("lead:42");
      expect(await store.cancel({ subject: "lead:42" })).toBe(2);
    });
  });

  describe("validation and failure", () => {
    it("requires at least one target", async () => {
      const { herald } = memoryStoreForTests();
      await expect(herald.notify("lead.created", lead, { to: [] })).rejects.toMatchObject({
        code: "invalid_targets",
      });
    });

    it("a failing preferences resolver fails notify and queues nothing", async () => {
      const { herald, store } = memoryStoreForTests({
        resolvePreferences: async () => {
          throw new Error("prefs down");
        },
      });
      await expect(herald.notify("lead.created", lead, { to: [{ id: "u1" }] })).rejects.toThrow("prefs down");
      expect((await store.listDeliveries({})).items).toEqual([]);
    });

    it("a failing address resolver fails notify and queues nothing", async () => {
      const { herald, store } = memoryStoreForTests({
        resolveAddress: async () => {
          throw new Error("directory down");
        },
      });
      await expect(herald.notify("lead.created", lead, { to: [{ id: "u1" }] })).rejects.toThrow(
        "directory down",
      );
      expect((await store.listDeliveries({})).items).toEqual([]);
    });
  });
});
