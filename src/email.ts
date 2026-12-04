import type { Channel, ErrorClass } from "./channel.js";
import { HeraldError } from "./errors.js";

/** What an `email` template returns. */
export interface EmailMessage {
  subject: string;
  /** Required: plain-text clients and deliverability. */
  text: string;
  html?: string;
  replyTo?: string;
}

/** What the transport receives: the template's message plus `from` and `to`. */
export interface Email extends EmailMessage {
  from: string;
  to: string;
}

/**
 * Sends one email through your provider. Throw on failure; attach `status`
 * (and `retryAfterMs` for a 429) to the error so the default classification
 * can tell a rejected mail from a transient failure.
 */
export type EmailTransport = (
  mail: Email,
  ctx: { idempotencyKey: string; signal?: AbortSignal },
) => Promise<{ id?: string } | void>;

export interface EmailChannelOptions {
  /** Sender, e.g. `"Acme <notifications@acme.com>"`. */
  from: string;
  transport: EmailTransport;
  /** Replaces the default classification entirely. Must never throw. */
  classifyError?: (err: unknown) => ErrorClass;
}

const CRLF = /[\r\n]/;
/** One bare address: something@something, nothing that could start a second address. */
const ADDR_SPEC = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;
/** A display name: quoted (anything but quotes), or plain text that can't be read as an address list. */
const NAME = /^(?:"[^"]*"|[^"<>,;@]*)$/;
const TRANSIENT_4XX = new Set([408, 409, 425]);

/**
 * Exactly one address, `ada@example.com` or `Ada <ada@example.com>`. No line
 * breaks (header injection) and no lists: `a@x.com, b@y.com` would reach both
 * through transports that accept address lists.
 */
function isAddress(v: unknown): v is string {
  if (typeof v !== "string" || CRLF.test(v)) return false;
  const named = /^(.*)<([^<>]*)>\s*$/.exec(v);
  if (!named) return ADDR_SPEC.test(v.trim());
  return NAME.test(named[1]!.trim()) && ADDR_SPEC.test(named[2]!.trim());
}

function invalid(what: string): never {
  throw new HeraldError("invalid_targets", what);
}

/**
 * Default: a bad address is permanent; `status` 429 is a rate limit; any other
 * 4xx is permanent (the provider rejected this mail), except 408, 409 and 425,
 * which mean "not now" (e.g. Resend's 409 while a request with the same
 * idempotency key is still in flight); everything else retries.
 */
export function defaultEmailClassify(err: unknown): ErrorClass {
  if (err instanceof HeraldError && err.code === "invalid_targets") return { retryable: false };
  const e = (typeof err === "object" && err !== null ? err : {}) as { status?: unknown; retryAfterMs?: unknown };
  if (e.status === 429) {
    const wait = e.retryAfterMs;
    return {
      retryable: true,
      rateLimited: true,
      ...(typeof wait === "number" && Number.isFinite(wait) && wait >= 0 && { retryAfterMs: wait }),
    };
  }
  if (typeof e.status === "number" && e.status >= 400 && e.status < 500 && !TRANSIENT_4XX.has(e.status))
    return { retryable: false };
  return { retryable: true };
}

/**
 * Sends email through a transport function you supply (any provider, SMTP, or
 * a local catcher). The address is an email address string.
 */
export function emailChannel(options: EmailChannelOptions): Channel<EmailMessage, string> {
  if (!isAddress(options?.from))
    throw new HeraldError("invalid_config", 'emailChannel: from must be one email address, e.g. "Acme <notifications@acme.com>"');
  if (typeof options.transport !== "function")
    throw new HeraldError("invalid_config", "emailChannel: transport must be a function");
  const { from, transport } = options;

  return {
    name: "email",
    async send(message, to, ctx) {
      if (!isAddress(to)) invalid("email address must be one email address without line breaks");
      if (message.replyTo !== undefined && !isAddress(message.replyTo))
        invalid("email replyTo must be one email address without line breaks");
      if (typeof message.subject !== "string" || CRLF.test(message.subject))
        invalid("email subject must be a string without line breaks");
      if (typeof message.text !== "string") invalid("email text must be a string");
      if (message.html !== undefined && typeof message.html !== "string") invalid("email html must be a string");
      const res = await transport(
        {
          from,
          to,
          subject: message.subject,
          text: message.text,
          ...(message.html !== undefined && { html: message.html }),
          ...(message.replyTo !== undefined && { replyTo: message.replyTo }),
        },
        { idempotencyKey: ctx.idempotencyKey, ...(ctx.signal && { signal: ctx.signal }) },
      );
      return res && typeof res.id === "string" ? { providerId: res.id } : {};
    },
    // Herald's own validation failures stay permanent even with a custom classifier.
    classifyError: (err) =>
      err instanceof HeraldError && err.code === "invalid_targets"
        ? { retryable: false }
        : (options.classifyError ?? defaultEmailClassify)(err),
  };
}
