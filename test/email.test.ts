import { describe, expect, it } from "vitest";
import { createHerald, defineEvent, HeraldError } from "../src/index.js";
import type { Email, EmailTransport } from "../src/email.js";
import { defaultEmailClassify, emailChannel } from "../src/email.js";
import { memoryStore } from "../src/memory.js";
import { runChannelContract } from "../src/testing/index.js";

const FROM = "Acme <notifications@acme.test>";
const message = { subject: "Lead assigned", text: "Ada is yours." };
const ctx = { idempotencyKey: "k1", attempt: 1, notificationId: "n1", deliveryId: "d1" };

/** Records every mail; with `dedupe`, a repeated idempotency key is accepted but not sent again. */
function fakeTransport(dedupe = false) {
  const sent: { mail: Email; ctx: Parameters<EmailTransport>[1] }[] = [];
  const keys = new Set<string>();
  const transport: EmailTransport = async (mail, c) => {
    if (dedupe && keys.has(c.idempotencyKey)) return { id: "dup" };
    keys.add(c.idempotencyKey);
    sent.push({ mail, ctx: c });
    return { id: `m${sent.length}` };
  };
  return { transport, sent };
}

const failing = (err: unknown): EmailTransport => async () => {
  throw err;
};
const withStatus = (status: number, extra: object = {}) =>
  Object.assign(new Error(`provider said ${status}`), { status }, extra);

runChannelContract({
  name: "email (fake transport)",
  create: async () => {
    const t = fakeTransport();
    return { channel: emailChannel({ from: FROM, transport: t.transport }), message, address: "ada@example.com", delivered: async () => t.sent.length };
  },
});

runChannelContract({
  name: "email (fake transport honoring the idempotency key)",
  create: async () => {
    const t = fakeTransport(true);
    return {
      channel: emailChannel({ from: FROM, transport: t.transport }),
      message,
      address: "ada@example.com",
      delivered: async () => t.sent.length,
      dedupes: true,
    };
  },
});

describe("emailChannel", () => {
  it("passes from, to, the message and ctx to the transport; returns the id", async () => {
    const t = fakeTransport();
    const signal = AbortSignal.timeout(5000);
    const res = await emailChannel({ from: FROM, transport: t.transport }).send(
      { subject: "Hi", text: "plain", html: "<p>html</p>", replyTo: "owner@acme.test" },
      "ada@example.com",
      { ...ctx, signal },
    );
    expect(res).toEqual({ providerId: "m1" });
    expect(t.sent[0]).toEqual({
      mail: { from: FROM, to: "ada@example.com", subject: "Hi", text: "plain", html: "<p>html</p>", replyTo: "owner@acme.test" },
      ctx: { idempotencyKey: "k1", signal },
    });
  });

  it("omits optional fields that were not given; a transport returning nothing is fine", async () => {
    let got: Email | undefined;
    const ch = emailChannel({ from: FROM, transport: async (mail) => void (got = mail) });
    expect(await ch.send(message, "ada@example.com", ctx)).toEqual({});
    expect(got).toEqual({ from: FROM, to: "ada@example.com", ...message });
  });

  it.each([
    ["missing", ""],
    ["no @", "ada"],
    ["CR/LF", "ada@example.com\r\nBcc: x@evil.test"],
  ])("rejects a from address (%s) at construction", (_, from) => {
    expect(() => emailChannel({ from, transport: fakeTransport().transport })).toThrow(HeraldError);
  });

  it("rejects a non-function transport at construction", () => {
    expect(() => emailChannel({ from: FROM, transport: undefined as unknown as EmailTransport })).toThrow(HeraldError);
  });

  it.each([
    ["to", { message, to: "not-an-address" }],
    ["to with CR/LF", { message, to: "ada@example.com\nBcc: x@evil.test" }],
    ["non-string to", { message, to: 42 as unknown as string }],
    ["replyTo with CR/LF", { message: { ...message, replyTo: "a@b.test\r\nX: y" }, to: "ada@example.com" }],
    ["subject with CR/LF", { message: { ...message, subject: "Hi\r\nBcc: x@evil.test" }, to: "ada@example.com" }],
    ["to list (comma)", { message, to: "ada@example.com, victim@evil.test" }],
    ["to list (semicolon)", { message, to: "ada@example.com;victim@evil.test" }],
    ["to: named, then a second address", { message, to: "Ada <ada@example.com>, victim@evil.test" }],
    ["to: unquoted comma in the name", { message, to: "Doe, Jane <jane@example.com>" }],
    ["to: bare @", { message, to: "@" }],
    ["to: empty domain", { message, to: "undefined@" }],
    ["to: empty brackets", { message, to: "Ada <>" }],
    ["replyTo list", { message: { ...message, replyTo: "a@b.test, c@d.test" }, to: "ada@example.com" }],
    ["missing text", { message: { subject: "Hi", html: "<p>x</p>" } as unknown as typeof message, to: "ada@example.com" }],
    ["non-string html", { message: { ...message, html: 42 as unknown as string }, to: "ada@example.com" }],
  ])("rejects a bad %s before the transport, permanently", async (_, { message: m, to }) => {
    const t = fakeTransport();
    const ch = emailChannel({ from: FROM, transport: t.transport, classifyError: () => ({ retryable: true }) });
    const err = await ch.send(m, to, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HeraldError);
    expect(t.sent).toHaveLength(0);
    expect(ch.classifyError(err)).toEqual({ retryable: false }); // even with a custom classifier
  });

  it.each(["ada@example.com", "Ada <ada@example.com>", '"Doe, Jane" <jane@example.com>', "<ada@example.com>", " ada@example.com "])(
    "accepts the single address %j",
    async (to) => {
      const t = fakeTransport();
      await emailChannel({ from: FROM, transport: t.transport }).send(message, to, ctx);
      expect(t.sent[0]!.mail.to).toBe(to);
    },
  );

  it.each(["@", "undefined@", "a@x.test, b@y.test"])("rejects from %j at construction", (from) => {
    expect(() => emailChannel({ from, transport: fakeTransport().transport })).toThrow(HeraldError);
  });

  describe("default classification", () => {
    it.each([
      ["429 → rate-limited", withStatus(429), { retryable: true, rateLimited: true }],
      ["429 with retryAfterMs", withStatus(429, { retryAfterMs: 2000 }), { retryable: true, rateLimited: true, retryAfterMs: 2000 }],
      ["429 with junk retryAfterMs", withStatus(429, { retryAfterMs: -5 }), { retryable: true, rateLimited: true }],
      ["400", withStatus(400), { retryable: false }],
      ["422", withStatus(422), { retryable: false }],
      ["499", withStatus(499), { retryable: false }],
      ["408 (timeout)", withStatus(408), { retryable: true }],
      ["409 (idempotent request in flight)", withStatus(409), { retryable: true }],
      ["425 (too early)", withStatus(425), { retryable: true }],
      ["500", withStatus(500), { retryable: true }],
      ["503", withStatus(503), { retryable: true }],
      ["plain Error", new Error("socket hang up"), { retryable: true }],
      ["string status", { status: "400" }, { retryable: true }],
      ["undefined", undefined, { retryable: true }],
    ])("%s", (_, err, expected) => {
      expect(defaultEmailClassify(err)).toEqual(expected);
    });
  });

  it("a custom classifyError replaces the default", async () => {
    // e.g. nodemailer: SMTP 5xx replies are permanent, 4xx are transient.
    const smtp = (err: unknown) => {
      const code = (err as { responseCode?: number } | null)?.responseCode;
      return { retryable: !(typeof code === "number" && code >= 500) };
    };
    const ch = emailChannel({ from: FROM, transport: failing(new Error("x")), classifyError: smtp });
    expect(ch.classifyError(Object.assign(new Error("550 no such user"), { responseCode: 550 }))).toEqual({ retryable: false });
    expect(ch.classifyError(withStatus(422))).toEqual({ retryable: true }); // default no longer applies
  });
});

describe("email end to end", () => {
  function setup(transport: EmailTransport) {
    let t = Date.parse("2026-12-04T00:00:00Z");
    const store = memoryStore();
    const herald = createHerald({
      store,
      channels: { email: emailChannel({ from: FROM, transport }) },
      events: {
        "lead.assigned": defineEvent<{ name: string }>()({
          channels: ["email"],
          templates: { email: (p) => ({ subject: "Lead assigned", text: `${p.name} is yours.` }) },
        }),
      },
      retry: { maxAttempts: 2, baseMs: 1000, maxMs: 1000 },
      now: () => new Date(t),
    });
    return { herald, store, advance: (ms: number) => void (t += ms) };
  }
  const to = { to: [{ channel: "email" as const, address: "ada@example.com" }] };

  it("processPending sends; providerId and the idempotency key come through", async () => {
    const t = fakeTransport();
    const { herald, store } = setup(t.transport);
    const id = await herald.notify("lead.assigned", { name: "Ada" }, to);
    expect(await herald.processPending()).toMatchObject({ sent: 1 });
    expect(t.sent[0]!.mail).toMatchObject({ to: "ada@example.com", subject: "Lead assigned", text: "Ada is yours." });
    expect(t.sent[0]!.ctx.idempotencyKey).toMatch(/.+/);
    expect((await store.getNotification(id))!.deliveries[0]).toMatchObject({ status: "sent" });
  });

  it("inline send delivers at once", async () => {
    const t = fakeTransport();
    const { herald } = setup(t.transport);
    await herald.notify("lead.assigned", { name: "Ada" }, { ...to, inline: true });
    expect(t.sent).toHaveLength(1);
  });

  it("a 4xx from the provider goes dead on the first try", async () => {
    const { herald, store } = setup(failing(withStatus(422)));
    const id = await herald.notify("lead.assigned", { name: "Ada" }, to);
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    expect((await store.getNotification(id))!.deliveries[0]!.lastError).toContain("422");
  });

  it("429s are retried without using up attempts", async () => {
    let calls = 0;
    const t = fakeTransport();
    const { herald, store, advance } = setup(async (mail, c) => {
      if (++calls <= 3) throw withStatus(429, { retryAfterMs: 500 });
      return t.transport(mail, c);
    });
    const id = await herald.notify("lead.assigned", { name: "Ada" }, to);
    for (let i = 0; i < 3; i++) {
      expect(await herald.processPending()).toMatchObject({ retried: 1 });
      advance(500);
    }
    expect(await herald.processPending()).toMatchObject({ sent: 1 });
    expect((await store.getNotification(id))!.deliveries[0]).toMatchObject({ status: "sent", attempts: 1 });
  });
});
