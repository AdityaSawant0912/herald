import type { Channel, ErrorClass } from "./channel.js";
import { HeraldError } from "./errors.js";

/** What a `slack` template returns. */
export interface SlackMessage {
  /** Required: shown in notifications, and the fallback when `blocks` are given. */
  text: string;
  /** Block Kit blocks, passed through to Slack as is. */
  blocks?: unknown[];
  /** Post as a reply in this thread (the parent message's `ts`). */
  threadTs?: string;
}

export interface SlackChannelOptions {
  /** Bot token (`xoxb-…`) with the `chat:write` scope. */
  token: string;
  /** Defaults to the global `fetch`. Pass one for tests or older runtimes. */
  fetch?: typeof fetch;
}

/** A failed `chat.postMessage`. `code` is Slack's error code, or `http_<status>` / `invalid_response`. */
export class SlackError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs: number | undefined;

  constructor(code: string, status: number, retryAfterMs?: number, detail?: string) {
    super(`slack chat.postMessage failed: ${code} (HTTP ${status})${detail ? `: ${detail}` : ""}`);
    this.name = "SlackError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const URL = "https://slack.com/api/chat.postMessage";
const RATE_LIMITED = new Set(["ratelimited", "rate_limited"]);
// Slack's docs call these transient. Every other code (bad token, bot not in channel,
// missing scope, invalid blocks) needs a fix, not a retry: dead now, `retryDelivery` later.
const TRANSIENT = new Set([
  "internal_error",
  "fatal_error",
  "service_unavailable",
  "request_timeout",
  "team_added_to_org",
  "org_login_required",
  "invalid_response",
]);

/** `Retry-After` is in seconds. Missing or junk → undefined (the engine's backoff applies). */
function retryAfter(header: string | null): number | undefined {
  if (header === null || header.trim() === "") return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

/**
 * Posts to Slack via `chat.postMessage`. The address is a Slack conversation
 * id: a channel (`C…`) or a user (`U…`, posted to the bot's DM with them).
 * Slack has no idempotency key, so under at-least-once a crash after Slack
 * accepted a post can post it twice.
 */
export function slackChannel(options: SlackChannelOptions): Channel<SlackMessage, string> {
  if (typeof options?.token !== "string" || options.token === "")
    throw new HeraldError("invalid_config", "slackChannel: token must be a non-empty string");
  const { token } = options;
  const doFetch = options.fetch ?? globalThis.fetch;

  return {
    name: "slack",
    async send(message, to, ctx) {
      if (typeof to !== "string" || to === "")
        throw new HeraldError(
          "invalid_targets",
          `slack address must be a Slack conversation id (a non-empty string), got ${typeof to}`,
        );
      const res = await doFetch(URL, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          channel: to,
          text: message.text,
          ...(message.blocks !== undefined && { blocks: message.blocks }),
          ...(message.threadTs !== undefined && { thread_ts: message.threadTs }),
        }),
        ...(ctx.signal && { signal: ctx.signal }),
      });
      const wait = retryAfter(res.headers.get("retry-after"));
      // Not JSON (e.g. a proxy's HTML error page) → null, classified below.
      const body = (await res.json().catch(() => null)) as {
        ok?: unknown;
        error?: unknown;
        channel?: unknown;
        ts?: unknown;
        response_metadata?: { messages?: unknown };
      } | null;
      if (res.status === 429) throw new SlackError("ratelimited", 429, wait);
      if (body?.ok === true) {
        const { channel, ts } = body;
        return typeof channel === "string" && typeof ts === "string" ? { providerId: `${channel}:${ts}` } : {};
      }
      // A 2xx that isn't Slack JSON is odd but transient; a non-JSON 4xx (a proxy's 403 page) is
      // classified by its status like any other HTTP error.
      const code =
        typeof body?.error === "string"
          ? body.error
          : body === null && res.ok
            ? "invalid_response"
            : `http_${res.status}`;
      // Slack explains e.g. which block is invalid here; it ends up in `lastError`.
      const why = body?.response_metadata?.messages;
      throw new SlackError(code, res.status, wait, Array.isArray(why) ? why.join("; ") : undefined);
    },
    classifyError(err): ErrorClass {
      if (err instanceof HeraldError && err.code === "invalid_targets") return { retryable: false };
      // Network errors, aborts, anything unexpected: transient.
      if (!(err instanceof SlackError)) return { retryable: true };
      const rateLimited = err.status === 429 || RATE_LIMITED.has(err.code);
      const retryable = rateLimited || err.status >= 500 || TRANSIENT.has(err.code);
      return {
        retryable,
        ...(retryable && err.retryAfterMs !== undefined && { retryAfterMs: err.retryAfterMs }),
        ...(rateLimited && { rateLimited: true }),
      };
    },
  };
}
