import { HeraldError } from "./errors.js";
import type { AnyEventDef } from "./events.js";
import type { NewDelivery, Store } from "./store.js";
import type {
  Logger,
  RawTarget,
  RecipientRef,
  ResolveAddress,
  ResolvePreferences,
  Targets,
} from "./types.js";

export interface NotifyDeps {
  store: Store;
  events: Record<string, AnyEventDef>;
  resolvePreferences?: ResolvePreferences;
  resolveAddress?: ResolveAddress;
  logger?: Logger;
  /** Sends one notification's deliveries now (`targets.inline`). */
  sendInline?: (notificationId: string) => Promise<unknown>;
}

const isRaw = (t: RecipientRef | RawTarget): t is RawTarget => "channel" in t;

/**
 * Validate, narrow by preferences, resolve addresses, and durably queue.
 * Returns the notification id. Resolver failures propagate and nothing is
 * queued (fail closed: never notify someone who may have opted out).
 */
export async function notify(
  deps: NotifyDeps,
  event: string,
  payload: unknown,
  targets: Targets,
): Promise<string> {
  const def = deps.events[event];
  if (!def) throw new HeraldError("unknown_event", `unknown event "${event}"`);
  if (!targets.to?.length)
    throw new HeraldError("invalid_targets", `notify("${event}") needs at least one target in "to"`);

  const channels = [...new Set(targets.channels ?? def.channels)];
  for (const ch of channels) {
    if (!def.channels.includes(ch))
      throw new HeraldError("channel_not_allowed", `event "${event}" does not allow channel "${ch}"`);
  }

  const raws = targets.to.filter(isRaw);
  for (const r of raws) {
    if (!channels.includes(r.channel))
      throw new HeraldError(
        "channel_not_allowed",
        `raw target channel "${r.channel}" is not in the channels requested for "${event}"`,
      );
  }

  const seen = new Set<string>();
  const recipients: RecipientRef[] = [];
  for (const t of targets.to) {
    if (isRaw(t) || seen.has(t.id)) continue;
    seen.add(t.id);
    recipients.push(t);
  }

  const priority = targets.priority ?? "normal";

  // Preferences: one batched call; only narrows; critical bypasses.
  let prefs: ReadonlyMap<string, readonly string[]> | undefined;
  if (deps.resolvePreferences && priority !== "critical" && recipients.length > 0) {
    prefs = await deps.resolvePreferences(recipients, event);
  }

  const pairs = recipients.flatMap((r) => {
    const allowed = prefs?.get(r.id);
    return channels
      .filter((ch) => !allowed || allowed.includes(ch))
      .map((ch) => ({ r, ch }));
  });

  const resolved = await Promise.all(
    pairs.map(async ({ r, ch }): Promise<NewDelivery> => {
      // No resolver configured: the recipient id is the address.
      const address = deps.resolveAddress ? await deps.resolveAddress(r, ch) : r.id;
      return address === null || address === undefined
        ? { channel: ch, address: null, recipientId: r.id, status: "skipped" }
        : { channel: ch, address, recipientId: r.id, status: "pending" };
    }),
  );

  const rawDeliveries: NewDelivery[] = raws.map((r) => ({
    channel: r.channel,
    address: r.address,
    status: "pending",
  }));

  const { id, created } = await deps.store.enqueue({
    event,
    payload,
    priority,
    idempotencyKey: targets.idempotencyKey ?? globalThis.crypto.randomUUID(),
    subject: targets.subject ?? null,
    deliveries: [...resolved, ...rawDeliveries],
  });

  deps.logger?.debug("notification queued", { id, event, created });

  // A duplicate key was already queued (and maybe sent): never send it twice.
  if (targets.inline && created && deps.sendInline) {
    try {
      await deps.sendInline(id);
    } catch (err) {
      // Queued durably already; processPending() picks it up. Never surface to the caller.
      deps.logger?.error("inline send failed; left for processPending()", {
        id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return id;
}
