import { expect, expectTypeOf, it } from "vitest";
import { HeraldError, createHerald, defineEvent } from "../src/index.js";
import type { Store } from "../src/index.js";
import { fakeStore, inboxChannel, textChannel } from "./helpers.js";

const channels = { slack: textChannel, inapp: inboxChannel };

const leadCreated = defineEvent<{ leadId: string; name: string }>()({
  channels: ["slack", "inapp"],
  templates: {
    slack: (p) => ({ text: `New lead: ${p.name}` }),
    inapp: (p) => ({ title: "New lead", body: p.name }),
  },
});

const herald = createHerald({
  store: fakeStore,
  channels,
  events: { "lead.created": leadCreated },
});

it("types flow from events to notify()", async () => {
  // payload is checked
  expectTypeOf(herald.notify<"lead.created">).parameter(1).toEqualTypeOf<{
    leadId: string;
    name: string;
  }>();
  expectTypeOf(herald.notify).returns.resolves.toBeString();

  // channel subset is checked against the event's allowed channels
  const call = () =>
    herald.notify("lead.created", { leadId: "1", name: "Ada" }, { to: [{ id: "u1" }], channels: ["slack"] });
  expect(call).toBeTypeOf("function");

  // @ts-expect-error unknown event
  void (() => herald.notify("nope", {}, { to: [] }));
  // @ts-expect-error wrong payload shape
  void (() => herald.notify("lead.created", { leadId: 1 }, { to: [] }));
  // @ts-expect-error channel not allowed for this event
  void (() => herald.notify("lead.created", { leadId: "1", name: "A" }, { to: [], channels: ["email"] }));
});

it("template return type must match the channel's message type", () => {
  void (() =>
    createHerald({
      store: fakeStore,
      channels,
      events: {
        // @ts-expect-error inapp template returns { text } instead of { title, body }
        bad: defineEvent<{ a: string }>()({
          channels: ["inapp"],
          templates: { inapp: (p) => ({ text: p.a }) },
        }),
      },
    }));
});

it("event may only allow registered channels", () => {
  void (() =>
    createHerald({
      store: fakeStore,
      channels,
      events: {
        // @ts-expect-error "email" is not in the channel map
        bad: defineEvent<{ a: string }>()({
          channels: ["email"],
          templates: { email: () => ({ text: "x" }) },
        }),
      },
    }));
});

it("stubs throw not_implemented after cheap checks", async () => {
  await expect(
    herald.notify("lead.created", { leadId: "1", name: "A" }, { to: [{ id: "u" }] }),
  ).rejects.toMatchObject({ code: "not_implemented" });
  await expect(herald.processPending()).rejects.toBeInstanceOf(HeraldError);
  await expect(herald.inbox.list({ recipientId: "u" })).rejects.toMatchObject({
    code: "not_implemented",
  });
});

it("Store exposes the CRM methods with the agreed shapes", () => {
  expectTypeOf<Store["cancel"]>().parameter(0).toEqualTypeOf<{ subject: string }>();
  expectTypeOf<Store["cancel"]>().returns.resolves.toBeNumber();
  expectTypeOf<Store["inboxMarkAllRead"]>().returns.resolves.toBeNumber();
  expectTypeOf<Store["inboxUnreadCount"]>().returns.resolves.toBeNumber();
  expectTypeOf<Store["retryDelivery"]>().returns.resolves.toBeBoolean();
  expectTypeOf<Store["purge"]>().returns.resolves.toBeNumber();
  expectTypeOf<Store["listDeliveries"]>().returns.resolves.toHaveProperty("nextCursor");
  // purge can only target terminal statuses
  // @ts-expect-error "pending" rows must never be purged
  void ((s: Store) => s.purge({ olderThan: new Date(), statuses: ["pending"] }));
});
