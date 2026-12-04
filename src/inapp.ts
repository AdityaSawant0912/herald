import type { Channel } from "./channel.js";
import { HeraldError } from "./errors.js";
import type { Store } from "./store.js";

/** What an `inapp` template returns. */
export interface InAppMessage {
  title: string;
  body: string;
  /** Anything your UI needs, e.g. `{ leadId }` for a link. Stored as JSON. */
  data?: unknown;
}

/**
 * Delivers to the in-app inbox in your own store. The address is the
 * recipient id (the default when no `resolveAddress` is configured).
 * Exactly-once: the delivery's idempotency key is the inbox item key, so a
 * retried delivery never shows twice.
 */
export function inAppChannel(store: Store): Channel<InAppMessage, string> {
  return {
    name: "inapp",
    async send(message, to, ctx) {
      if (typeof to !== "string" || to === "")
        throw new HeraldError(
          "invalid_targets",
          `inapp address must be the recipient id (a non-empty string), got ${typeof to}`,
        );
      const item = await store.inboxAdd({
        recipientId: to,
        notificationId: ctx.notificationId,
        title: message.title,
        body: message.body,
        ...(message.data !== undefined && { data: message.data }),
        key: ctx.idempotencyKey,
      });
      return { providerId: item.id };
    },
    // A bad address never fixes itself; anything else is a store error: retry.
    classifyError: (err) => ({
      retryable: !(err instanceof HeraldError && err.code === "invalid_targets"),
    }),
  };
}
