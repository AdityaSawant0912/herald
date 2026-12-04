import { describe, expect, it, vi } from "vitest";
import { createHerald, defaultRetry, defineEvent, HeraldError } from "../src/index.js";
import type { Channel, DeliveryInfo, Hooks, SendContext, Store } from "../src/index.js";
import { memoryStore } from "../src/memory.js";
import { backoffMs } from "../src/process.js";

type Msg = { text: string };

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs?: number,
  ) {
    super(`http ${status}`);
  }
}

/** Records sends; behavior per call comes from `script` (default: succeed). */
function fakeChannel(script: (msg: Msg, ctx: SendContext) => Promise<void> | void = () => {}) {
  const sent: Array<{ msg: Msg; to: unknown; ctx: SendContext }> = [];
  const channel: Channel<Msg, string> = {
    name: "fake",
    async send(msg, to, ctx) {
      sent.push({ msg, to, ctx });
      await script(msg, ctx);
      return { providerId: `p${sent.length}` };
    },
    classifyError: (err) =>
      err instanceof HttpError
        ? { retryable: err.status === 429 || err.status >= 500, retryAfterMs: err.retryAfterMs }
        : { retryable: true },
  };
  return { channel, sent };
}

function setup(
  opts: {
    script?: Parameters<typeof fakeChannel>[0];
    template?: (p: { name: string }) => Msg;
    hooks?: Hooks;
    store?: Store;
    sendTimeoutMs?: number;
    leaseMs?: number;
    maxAttempts?: number;
  } = {},
) {
  let t = new Date("2026-01-01T00:00:00Z").getTime();
  const clock = {
    now: () => new Date(t),
    advance: (ms: number) => {
      t += ms;
    },
  };
  const store = opts.store ?? memoryStore({ now: clock.now });
  const { channel, sent } = fakeChannel(opts.script);
  const herald = createHerald({
    store,
    channels: { slack: channel, email: channel },
    events: {
      "lead.created": defineEvent<{ name: string }>()({
        channels: ["slack", "email"],
        templates: {
          slack: opts.template ?? ((p) => ({ text: `lead ${p.name}` })),
          email: (p) => ({ text: `mail ${p.name}` }),
        },
      }),
    },
    now: clock.now,
    retry: { jitter: false, ...(opts.maxAttempts && { maxAttempts: opts.maxAttempts }) },
    ...(opts.hooks && { hooks: opts.hooks }),
    ...(opts.sendTimeoutMs && { sendTimeoutMs: opts.sendTimeoutMs }),
    ...(opts.leaseMs && { leaseMs: opts.leaseMs }),
  });
  const notify = (ids: string[] = ["u1"], extra: { inline?: boolean; idempotencyKey?: string; channels?: Array<"slack" | "email"> } = {}) =>
    herald.notify("lead.created", { name: "Ada" }, { to: ids.map((id) => ({ id })), channels: ["slack"], ...extra });
  const deliveries = async (id: string) => (await store.getNotification(id))!.deliveries;
  return { herald, store, sent, clock, notify, deliveries };
}

describe("processPending", () => {
  it("renders, sends with a stable idempotency key, records sent, fires onSent", async () => {
    const onSent = vi.fn<(i: DeliveryInfo) => void>();
    const { herald, sent, notify, deliveries } = setup({ hooks: { onSent } });
    const id = await notify();

    expect(await herald.processPending()).toEqual({ claimed: 1, sent: 1, retried: 0, dead: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.msg).toEqual({ text: "lead Ada" });
    expect(sent[0]!.to).toBe("u1");
    expect(sent[0]!.ctx.attempt).toBe(1);
    const [d] = await deliveries(id);
    expect(sent[0]!.ctx.idempotencyKey).toMatch(new RegExp(`:${d!.id}$`));
    expect(d).toMatchObject({ status: "sent", attempts: 1, lastError: null });
    expect(onSent).toHaveBeenCalledWith(
      expect.objectContaining({ notificationId: id, deliveryId: d!.id, channel: "slack", recipientId: "u1", attempt: 1 }),
    );
    expect(await herald.processPending()).toEqual({ claimed: 0, sent: 0, retried: 0, dead: 0 });
  });

  it("retryable failure → retry at exponential backoff; idempotency key stable across attempts", async () => {
    let fail = true;
    const onFailed = vi.fn();
    const { herald, sent, notify, deliveries, clock } = setup({
      script: () => {
        if (fail) throw new HttpError(503);
      },
      hooks: { onFailed },
    });
    const id = await notify();
    const t0 = clock.now().getTime();

    expect(await herald.processPending()).toMatchObject({ retried: 1 });
    let [d] = await deliveries(id);
    expect(d).toMatchObject({ status: "retry", lastError: "http 503" });
    expect(d!.nextAttemptAt!.getTime()).toBe(t0 + defaultRetry.baseMs);
    expect(onFailed).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, nextAttemptAt: d!.nextAttemptAt }));

    // not due yet
    expect(await herald.processPending()).toMatchObject({ claimed: 0 });
    clock.advance(defaultRetry.baseMs);
    expect(await herald.processPending()).toMatchObject({ retried: 1 });
    [d] = await deliveries(id);
    expect(d!.nextAttemptAt!.getTime()).toBe(clock.now().getTime() + defaultRetry.baseMs * 2);

    fail = false;
    clock.advance(defaultRetry.baseMs * 2);
    expect(await herald.processPending()).toMatchObject({ sent: 1 });
    expect(new Set(sent.map((s) => s.ctx.idempotencyKey)).size).toBe(1);
    expect(sent.map((s) => s.ctx.attempt)).toEqual([1, 2, 3]);
  });

  it("dead after maxAttempts, fires onDead (not onFailed) on the last one", async () => {
    const onDead = vi.fn();
    const onFailed = vi.fn();
    const { herald, notify, deliveries, clock } = setup({
      script: () => {
        throw new HttpError(500);
      },
      maxAttempts: 2,
      hooks: { onDead, onFailed },
    });
    const id = await notify();
    await herald.processPending();
    clock.advance(defaultRetry.maxMs);
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    expect((await deliveries(id))[0]).toMatchObject({ status: "dead", attempts: 2, lastError: "http 500" });
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onDead).toHaveBeenCalledWith(expect.objectContaining({ attempt: 2, error: expect.any(HttpError) }));
  });

  it("permanent failure → dead immediately", async () => {
    const { herald, notify, deliveries } = setup({
      script: () => {
        throw new HttpError(400);
      },
    });
    const id = await notify();
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    expect((await deliveries(id))[0]).toMatchObject({ status: "dead", attempts: 1 });
  });

  it("Retry-After is used exactly, overriding backoff", async () => {
    const { herald, notify, deliveries, clock } = setup({
      script: () => {
        throw new HttpError(429, 7_777_777);
      },
    });
    const id = await notify();
    await herald.processPending();
    expect((await deliveries(id))[0]!.nextAttemptAt!.getTime()).toBe(clock.now().getTime() + 7_777_777);
  });

  it("classifyError throwing is treated as retryable", async () => {
    const { store, notify, deliveries, clock } = setup();
    const bad: Channel<Msg, string> = {
      name: "bad",
      send: async () => {
        throw new Error("nope");
      },
      classifyError: () => {
        throw new Error("classifier bug");
      },
    };
    const h = createHerald({
      store,
      channels: { slack: bad },
      events: { "lead.created": defineEvent<{ name: string }>()({ channels: ["slack"], templates: { slack: () => ({ text: "x" }) } }) },
      now: clock.now,
    });
    const id = await notify();
    expect(await h.processPending()).toMatchObject({ retried: 1 });
    expect((await deliveries(id))[0]).toMatchObject({ status: "retry", lastError: "nope" });
  });

  it("template throwing → dead, nothing sent", async () => {
    const { herald, sent, notify, deliveries } = setup({
      template: () => {
        throw new Error("bad template");
      },
    });
    const id = await notify();
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    expect(sent).toHaveLength(0);
    expect((await deliveries(id))[0]!.lastError).toBe("template failed: bad template");
  });

  it("stored row for an event or channel no longer configured → dead", async () => {
    const { store, notify, deliveries, clock } = setup();
    const id = await notify(["u1"], { channels: ["slack", "email"] });
    const { channel } = fakeChannel();
    const after = createHerald({
      store,
      channels: { slack: channel },
      events: { other: defineEvent<object>()({ channels: ["slack"], templates: { slack: () => ({ text: "" }) } }) },
      now: clock.now,
    });
    expect(await after.processPending()).toMatchObject({ dead: 2 });
    for (const d of await deliveries(id)) expect(d.lastError).toBe('unknown event "lead.created"');
  });

  it("send exceeding sendTimeoutMs aborts ctx.signal and is retried regardless of classification", async () => {
    let seen: AbortSignal | undefined;
    const { herald, notify, deliveries } = setup({
      sendTimeoutMs: 20,
      script: (_m, ctx) =>
        new Promise<void>((_, reject) => {
          seen = ctx.signal;
          ctx.signal!.addEventListener("abort", () => reject(new HttpError(400)));
        }),
    });
    const id = await notify();
    expect(await herald.processPending()).toMatchObject({ retried: 1 });
    expect(seen?.aborted).toBe(true);
    expect((await deliveries(id))[0]!.lastError).toMatch(/^send timed out after 20ms/);
  });

  it("enforces sendTimeoutMs even when the adapter ignores ctx.signal", async () => {
    const { herald, notify, deliveries } = setup({
      sendTimeoutMs: 20,
      script: () => new Promise<void>(() => {}), // hangs forever
    });
    const id = await notify();
    expect(await herald.processPending()).toMatchObject({ retried: 1 });
    expect((await deliveries(id))[0]!.lastError).toMatch(/^send timed out after 20ms/);
  });

  it("Retry-After: 0 is not re-sent within the same call, even as time passes", async () => {
    const box: { clock?: { now: () => Date; advance: (ms: number) => void } } = {};
    const { herald, sent, notify, deliveries, clock } = setup({
      script: () => {
        throw new HttpError(429, 0);
      },
      hooks: { onFailed: () => box.clock!.advance(10) }, // time moves past nextAttemptAt mid-call
    });
    box.clock = clock;
    const id = await notify();
    const t0 = clock.now().getTime();
    expect(await herald.processPending()).toEqual({ claimed: 1, sent: 0, retried: 1, dead: 0 });
    expect(sent).toHaveLength(1);
    expect((await deliveries(id))[0]!.nextAttemptAt!.getTime()).toBe(t0 + 1);
  });

  it("ignores a nonsense retryAfterMs and falls back to backoff", async () => {
    const { herald, notify, deliveries, clock } = setup({
      script: () => {
        throw new HttpError(429, Number.NaN);
      },
    });
    const id = await notify();
    await herald.processPending();
    expect((await deliveries(id))[0]!.nextAttemptAt!.getTime()).toBe(clock.now().getTime() + defaultRetry.baseMs);
  });

  it("a throwing hook plus a throwing logger still never throws", async () => {
    const boom = () => {
      throw new Error("logger bug");
    };
    const { store, notify, clock } = setup();
    const { channel } = fakeChannel();
    const h = createHerald({
      store,
      channels: { slack: channel },
      events: { "lead.created": defineEvent<{ name: string }>()({ channels: ["slack"], templates: { slack: () => ({ text: "x" }) } }) },
      hooks: { onSent: boom },
      logger: { debug: () => {}, info: boom, warn: boom, error: boom },
      now: clock.now,
    });
    await notify();
    expect(await h.processPending()).toMatchObject({ sent: 1 });
  });

  it("a throwing hook never changes delivery state or the summary", async () => {
    const { herald, notify, deliveries } = setup({
      hooks: {
        onSent: () => {
          throw new Error("hook bug");
        },
      },
    });
    const id = await notify();
    expect(await herald.processPending()).toMatchObject({ sent: 1 });
    expect((await deliveries(id))[0]!.status).toBe("sent");
  });

  it("respects batchSize and concurrency", async () => {
    let inFlight = 0;
    let peak = 0;
    const { herald, sent, notify } = setup({
      script: async () => {
        peak = Math.max(peak, ++inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
      },
    });
    await notify(Array.from({ length: 25 }, (_, i) => `u${i}`));
    expect(await herald.processPending({ batchSize: 7, concurrency: 3 })).toMatchObject({ claimed: 7, sent: 7 });
    expect(peak).toBe(3);
    expect(await herald.processPending({ batchSize: 100, concurrency: 5 })).toMatchObject({ claimed: 18 });
    expect(sent).toHaveLength(25);
  });

  it("stops claiming once budgetMs has passed; every claimed row is still sent", async () => {
    const box: { clock?: { advance: (ms: number) => void } } = {};
    const s = setup({ script: () => box.clock!.advance(600) });
    box.clock = s.clock;
    await s.notify(Array.from({ length: 10 }, (_, i) => `u${i}`));
    // chunk 1 (2 rows) advances the clock 1200ms > 1000ms budget: no second claim
    expect(await s.herald.processPending({ budgetMs: 1000, concurrency: 2 })).toEqual({
      claimed: 2,
      sent: 2,
      retried: 0,
      dead: 0,
    });
  });

  it("parallel processPending calls never send a delivery twice", async () => {
    const { herald, sent, notify } = setup({ script: () => new Promise((r) => setTimeout(r, 1)) });
    await notify(Array.from({ length: 30 }, (_, i) => `u${i}`));
    await Promise.all(Array.from({ length: 4 }, () => herald.processPending({ concurrency: 4 })));
    expect(sent).toHaveLength(30);
    expect(new Set(sent.map((s) => s.to)).size).toBe(30);
  });

  it("recordResult failing is logged and does not stop the loop", async () => {
    const inner = memoryStore();
    let failOnce = true;
    const store: Store = {
      ...inner,
      recordResult: async (id, r) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("db down");
        }
        return inner.recordResult(id, r);
      },
    };
    const { herald, notify } = setup({ store });
    await notify(["a", "b", "c"]);
    expect(await herald.processPending()).toEqual({ claimed: 3, sent: 2, retried: 0, dead: 0 });
  });
});

describe("inline send", () => {
  it("sends only this notification's deliveries before notify resolves", async () => {
    const { sent, notify, deliveries } = setup();
    const other = await notify(["x"]);
    const id = await notify(["u1", "u2"], { inline: true });
    expect(sent.map((s) => s.to).sort()).toEqual(["u1", "u2"]);
    expect((await deliveries(id)).every((d) => d.status === "sent")).toBe(true);
    expect((await deliveries(other))[0]!.status).toBe("pending");
  });

  it("never throws for channel failures; the failure becomes a retry", async () => {
    const { notify, deliveries } = setup({
      script: () => {
        throw new HttpError(503);
      },
    });
    const id = await notify(["u1"], { inline: true });
    expect((await deliveries(id))[0]!.status).toBe("retry");
  });

  it("swallows a store failure during the inline send; work stays queued", async () => {
    const inner = memoryStore();
    const store: Store = {
      ...inner,
      claim: async () => {
        throw new Error("db down");
      },
    };
    const { notify, deliveries } = setup({ store });
    const id = await notify(["u1"], { inline: true });
    expect((await deliveries(id))[0]!.status).toBe("pending");
  });

  it("a duplicate idempotency key sends nothing", async () => {
    const { sent, notify } = setup();
    await notify(["u1"], { idempotencyKey: "k" });
    await notify(["u1"], { idempotencyKey: "k", inline: true });
    expect(sent).toHaveLength(0);
  });
});

describe("config", () => {
  it("rejects an invalid retry policy", () => {
    const make = (retry: object) => () =>
      createHerald({
        store: memoryStore(),
        channels: { slack: fakeChannel().channel },
        events: { e: defineEvent<object>()({ channels: ["slack"], templates: { slack: () => ({ text: "" }) } }) },
        retry,
      });
    expect(make({ maxAttempts: 0 })).toThrow(/maxAttempts/);
    expect(make({ baseMs: Number.NaN })).toThrow(/baseMs/);
    expect(make({ baseMs: 10, maxMs: 5 })).toThrow(/maxMs/);
    expect(make({ maxAttempts: 3, baseMs: 0 })).not.toThrow();
  });

  it("rejects leaseMs <= sendTimeoutMs", () => {
    expect(() => setup({ sendTimeoutMs: 30_000, leaseMs: 30_000 })).toThrow(HeraldError);
    expect(() => setup({ sendTimeoutMs: 30_000, leaseMs: 30_000 })).toThrow(/must exceed sendTimeoutMs/);
  });
});

describe("backoffMs", () => {
  const policy = { ...defaultRetry, jitter: false };
  it("doubles from baseMs and caps at maxMs", () => {
    expect([1, 2, 3, 4].map((a) => backoffMs(a, policy))).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(backoffMs(20, policy)).toBe(defaultRetry.maxMs);
  });
  it("equal jitter stays within [delay/2, delay]", () => {
    const j = { ...defaultRetry, jitter: true };
    expect(backoffMs(2, j, () => 0)).toBe(30_000);
    expect(backoffMs(2, j, () => 1)).toBe(60_000);
  });
});
