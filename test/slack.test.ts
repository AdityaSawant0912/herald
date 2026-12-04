import { describe, expect, it } from "vitest";
import { createHerald, defineEvent, HeraldError } from "../src/index.js";
import { memoryStore } from "../src/memory.js";
import { SlackError, slackChannel } from "../src/slack.js";
import { runChannelContract } from "../src/testing/index.js";

type Reply = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> };
const OK: Reply = { body: { ok: true, channel: "C1", ts: "1700000000.000100" } };

/** A fake Slack API: answers from `replies` in order (the last one repeats) and records every request. */
function fakeSlack(...replies: Reply[]) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(init.body as string) });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)] ?? OK;
    return new Response(r.raw ?? JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const ctx = { idempotencyKey: "k", attempt: 1, notificationId: "n1", deliveryId: "d1" };

runChannelContract({
  name: "slack (fake API)",
  create: async () => {
    const slack = fakeSlack(OK);
    return {
      channel: slackChannel({ token: "xoxb-test", fetch: slack.fetch }),
      message: { text: "Lead assigned: Ada" },
      address: "C1",
      delivered: async () => slack.calls.length,
    };
  },
});

describe("slackChannel", () => {
  it("rejects a missing token at construction", () => {
    expect(() => slackChannel({ token: "" })).toThrow(HeraldError);
  });

  it("posts JSON to chat.postMessage with the bearer token and the send signal", async () => {
    const slack = fakeSlack(OK);
    const signal = AbortSignal.timeout(5000);
    const res = await slackChannel({ token: "xoxb-1", fetch: slack.fetch }).send(
      { text: "hi", blocks: [{ type: "divider" }], threadTs: "1.2" },
      "U1",
      { ...ctx, signal },
    );
    expect(res).toEqual({ providerId: "C1:1700000000.000100" });
    const [call] = slack.calls;
    expect(call!.url).toBe("https://slack.com/api/chat.postMessage");
    expect(call!.init.method).toBe("POST");
    expect(call!.init.headers).toMatchObject({
      authorization: "Bearer xoxb-1",
      "content-type": "application/json; charset=utf-8",
    });
    expect(call!.init.signal).toBe(signal);
    expect(call!.body).toEqual({ channel: "U1", text: "hi", blocks: [{ type: "divider" }], thread_ts: "1.2" });
  });

  it("omits optional fields that were not given", async () => {
    const slack = fakeSlack(OK);
    await slackChannel({ token: "t", fetch: slack.fetch }).send({ text: "hi" }, "C1", ctx);
    expect(slack.calls[0]!.body).toEqual({ channel: "C1", text: "hi" });
  });

  it("rejects an empty address as permanent", async () => {
    const ch = slackChannel({ token: "t", fetch: fakeSlack(OK).fetch });
    const err = await ch.send({ text: "hi" }, "", ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HeraldError);
    expect(ch.classifyError(err)).toEqual({ retryable: false });
  });

  async function failWith(reply: Reply) {
    const ch = slackChannel({ token: "t", fetch: fakeSlack(reply).fetch });
    const err = await ch.send({ text: "hi" }, "C1", ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SlackError);
    return { err: err as SlackError, cls: ch.classifyError(err) };
  }

  it("429: retryable, rate-limited, Retry-After seconds → ms", async () => {
    const { err, cls } = await failWith({
      status: 429,
      body: { ok: false, error: "ratelimited" },
      headers: { "retry-after": "3" },
    });
    expect(err.code).toBe("ratelimited");
    expect(cls).toEqual({ retryable: true, retryAfterMs: 3000, rateLimited: true });
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["junk", "soon"],
    ["negative", "-1"],
  ])("429 with %s Retry-After falls back to backoff", async (_, header) => {
    const { cls } = await failWith({ status: 429, raw: "", headers: header === undefined ? {} : { "retry-after": header } });
    expect(cls).toEqual({ retryable: true, rateLimited: true });
  });

  it("Retry-After 0 is honored", async () => {
    const { cls } = await failWith({ status: 429, raw: "", headers: { "retry-after": "0" } });
    expect(cls).toEqual({ retryable: true, retryAfterMs: 0, rateLimited: true });
  });

  it.each(["internal_error", "fatal_error", "service_unavailable", "request_timeout", "team_added_to_org"])(
    "ok:false %s is retryable",
    async (code) => {
      const { err, cls } = await failWith({ body: { ok: false, error: code } });
      expect(err.code).toBe(code);
      expect(cls).toEqual({ retryable: true });
    },
  );

  it("ok:false rate_limited (HTTP 200) is rate-limited too", async () => {
    const { cls } = await failWith({ body: { ok: false, error: "rate_limited" } });
    expect(cls).toEqual({ retryable: true, rateLimited: true });
  });

  it.each(["channel_not_found", "not_in_channel", "invalid_auth", "missing_scope", "invalid_blocks", "some_new_code"])(
    "ok:false %s is permanent, with the code in the message",
    async (code) => {
      const { err, cls } = await failWith({ body: { ok: false, error: code } });
      expect(err.message).toContain(code);
      expect(cls).toEqual({ retryable: false });
    },
  );

  it("a non-JSON 4xx (proxy error page) is permanent", async () => {
    const { err, cls } = await failWith({ status: 403, raw: "<html>Forbidden</html>" });
    expect(err.code).toBe("http_403");
    expect(cls).toEqual({ retryable: false });
  });

  it("Slack's response_metadata.messages end up in the error message", async () => {
    const { err } = await failWith({
      body: { ok: false, error: "invalid_blocks", response_metadata: { messages: ["[ERROR] must be more than 0 characters [json-pointer:/blocks/0/text/text]"] } },
    });
    expect(err.message).toBe(
      "slack chat.postMessage failed: invalid_blocks (HTTP 200): [ERROR] must be more than 0 characters [json-pointer:/blocks/0/text/text]",
    );
  });

  it("5xx and non-JSON bodies are retryable", async () => {
    expect((await failWith({ status: 503, raw: "<html>" })).cls).toEqual({ retryable: true });
    expect((await failWith({ status: 502, body: { ok: false, error: "weird" } })).cls).toEqual({ retryable: true });
    const { err, cls } = await failWith({ status: 200, raw: "<html>" });
    expect(err.code).toBe("invalid_response");
    expect(cls).toEqual({ retryable: true });
  });

  it("network errors are retryable", async () => {
    const fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof globalThis.fetch;
    const ch = slackChannel({ token: "t", fetch });
    const err = await ch.send({ text: "hi" }, "C1", ctx).catch((e: unknown) => e);
    expect(ch.classifyError(err)).toEqual({ retryable: true });
  });
});

describe("slack end to end", () => {
  function setup(fetch: typeof globalThis.fetch, maxMs = 1000) {
    let t = Date.parse("2026-12-04T00:00:00Z");
    const clock = { advance: (ms: number) => void (t += ms) };
    const store = memoryStore();
    const herald = createHerald({
      store,
      channels: { slack: slackChannel({ token: "xoxb-test", fetch }) },
      events: {
        "lead.assigned": defineEvent<{ name: string }>()({
          channels: ["slack"],
          templates: { slack: (p) => ({ text: `Lead assigned: ${p.name}` }) },
        }),
      },
      retry: { maxAttempts: 2, baseMs: 1000, maxMs },
      now: () => new Date(t),
    });
    return { herald, clock, store };
  }

  it("rate limits past maxAttempts never dead-letter; attempts count only real failures", async () => {
    const limited: Reply = { status: 429, body: { ok: false, error: "ratelimited" }, headers: { "retry-after": "1" } };
    const slack = fakeSlack(limited, limited, limited, OK);
    const { herald, clock, store } = setup(slack.fetch);
    const id = await herald.notify("lead.assigned", { name: "Ada" }, { to: [{ channel: "slack", address: "C1" }] });

    for (let i = 0; i < 3; i++) {
      expect(await herald.processPending()).toMatchObject({ retried: 1 });
      const [d] = (await store.getNotification(id))!.deliveries;
      expect(d).toMatchObject({ status: "retry", attempts: 0 });
      expect(await herald.processPending()).toMatchObject({ claimed: 0 }); // not due before Retry-After
      clock.advance(1000);
    }
    expect(await herald.processPending()).toMatchObject({ sent: 1 });
    expect((await store.getNotification(id))!.deliveries[0]).toMatchObject({ status: "sent", attempts: 1 });
    expect(slack.calls).toHaveLength(4);
  });

  it("a permanent Slack error dead-letters on the first try with the code in lastError", async () => {
    const { herald, store } = setup(fakeSlack({ body: { ok: false, error: "not_in_channel" } }).fetch);
    const id = await herald.notify("lead.assigned", { name: "Ada" }, { to: [{ channel: "slack", address: "C1" }] });
    expect(await herald.processPending()).toMatchObject({ dead: 1 });
    const [d] = (await store.getNotification(id))!.deliveries;
    expect(d!.lastError).toContain("not_in_channel");
  });

  async function firstRetryDelay(reply: Reply, maxMs?: number) {
    const { herald, store } = setup(fakeSlack(reply).fetch, maxMs);
    const start = Date.parse("2026-12-04T00:00:00Z");
    const id = await herald.notify("lead.assigned", { name: "Ada" }, { to: [{ channel: "slack", address: "C1" }] });
    expect(await herald.processPending()).toMatchObject({ retried: 1 });
    const [d] = (await store.getNotification(id))!.deliveries;
    expect(d!.attempts).toBe(0);
    return d!.nextAttemptAt!.getTime() - start;
  }

  it("rate-limited without Retry-After waits a fixed minute, not baseMs", async () => {
    expect(await firstRetryDelay({ body: { ok: false, error: "ratelimited" } })).toBe(60_000);
  });

  it("a huge Retry-After is capped at one day", async () => {
    const reply = { status: 429, raw: "", headers: { "retry-after": "1e300" } };
    expect(await firstRetryDelay(reply)).toBe(86_400_000);
  });

  it("inline send posts at once", async () => {
    const slack = fakeSlack(OK);
    const { herald } = setup(slack.fetch);
    await herald.notify("lead.assigned", { name: "Ada" }, { to: [{ channel: "slack", address: "C1" }], inline: true });
    expect(slack.calls).toHaveLength(1);
  });
});
