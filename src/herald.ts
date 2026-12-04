import type { Channel } from "./channel.js";
import { HeraldError } from "./errors.js";
import { notify as runNotify } from "./notify.js";
import { processPending as runProcess, type EngineDeps } from "./process.js";
import type { AllowedChannel, AnyEventDef, ChannelMap, Conform, PayloadOf } from "./events.js";
import type { InboxPage, InboxQuery, Store } from "./store.js";
import type {
  Hooks,
  Logger,
  ProcessOptions,
  ProcessSummary,
  ResolveAddress,
  ResolvePreferences,
  RetryPolicy,
  Targets,
} from "./types.js";

export interface HeraldConfig<Ch extends ChannelMap, Ev extends Record<string, AnyEventDef>> {
  store: Store;
  channels: Ch;
  /** Each event must conform to the channel map: registered channels, matching message types. */
  events: Ev & { [E in keyof Ev]: Conform<Ev[E], Ch> };
  resolvePreferences?: ResolvePreferences;
  resolveAddress?: ResolveAddress;
  hooks?: Hooks;
  logger?: Logger;
  retry?: Partial<RetryPolicy>;
  /** Per-send timeout; aborts `ctx.signal`. Default 15_000. */
  sendTimeoutMs?: number;
  /** How long a claimed delivery stays leased. Must exceed `sendTimeoutMs`. Default 60_000. */
  leaseMs?: number;
  /** Clock override for tests. */
  now?: () => Date;
}

export interface Herald<Ev extends Record<string, AnyEventDef>> {
  /** Queue a notification. Resolves with its id; channel failures never reach the caller. */
  notify<E extends keyof Ev & string>(
    event: E,
    payload: PayloadOf<Ev[E]>,
    targets: Targets<AllowedChannel<Ev[E]>>,
  ): Promise<string>;
  /** Claim and deliver due work. The host schedules this (interval, cron, queue trigger). */
  processPending(opts?: ProcessOptions): Promise<ProcessSummary>;
  /**
   * The in-app inbox. `recipientId` must come from your authenticated session,
   * never from the client request.
   */
  inbox: {
    /** Newest first, keyset-paginated. */
    list(q: InboxQuery): Promise<InboxPage>;
    /** Ids belonging to another recipient are ignored. */
    markRead(recipientId: string, ids: readonly string[]): Promise<void>;
    /** For the bell badge. */
    unreadCount(recipientId: string): Promise<number>;
    /** Returns how many items were marked. */
    markAllRead(recipientId: string): Promise<number>;
  };
}

/** A missing session id (`user?.id`) must fail loudly, not read as an empty inbox. */
function who(recipientId: unknown): string {
  if (typeof recipientId !== "string" || recipientId === "")
    throw new HeraldError("invalid_targets", "inbox: recipientId must be a non-empty string");
  return recipientId;
}

export const defaultRetry: RetryPolicy = {
  maxAttempts: 5,
  baseMs: 30_000,
  maxMs: 3_600_000,
  jitter: true,
};

const DEFAULT_SEND_TIMEOUT_MS = 15_000;
const DEFAULT_LEASE_MS = 60_000;

const fn = (v: unknown): boolean => typeof v === "function";

const STORE_METHODS = [
  "enqueue",
  "claim",
  "recordResult",
  "listDeliveries",
  "retryDelivery",
  "cancel",
  "purge",
  "getNotification",
  "inboxAdd",
  "inboxList",
  "inboxMarkRead",
  "inboxUnreadCount",
  "inboxMarkAllRead",
] as const;

function validate(config: HeraldConfig<ChannelMap, Record<string, AnyEventDef>>): void {
  const bad = (msg: string): never => {
    throw new HeraldError("invalid_config", msg);
  };

  const { store, channels, events } = config;
  for (const m of STORE_METHODS) {
    if (!fn((store as unknown as Record<string, unknown> | undefined)?.[m]))
      bad(`store.${m} is not a function`);
  }

  for (const [name, ch] of Object.entries(channels ?? {})) {
    const c = ch as Channel | undefined;
    if (!c || !fn(c.send) || !fn(c.classifyError))
      bad(`channel "${name}" must implement send() and classifyError()`);
  }

  const sendTimeoutMs = config.sendTimeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
  const leaseMs = config.leaseMs ?? DEFAULT_LEASE_MS;
  if (!(sendTimeoutMs > 0)) bad("sendTimeoutMs must be a positive number");
  if (!(leaseMs > sendTimeoutMs))
    bad(`leaseMs (${leaseMs}) must exceed sendTimeoutMs (${sendTimeoutMs}), or a lease can expire mid-send`);

  const r = { ...defaultRetry, ...config.retry };
  if (!(Number.isInteger(r.maxAttempts) && r.maxAttempts >= 1)) bad("retry.maxAttempts must be an integer >= 1");
  if (!(Number.isFinite(r.baseMs) && r.baseMs >= 0)) bad("retry.baseMs must be a finite number >= 0");
  if (!(Number.isFinite(r.maxMs) && r.maxMs >= r.baseMs)) bad("retry.maxMs must be finite and >= retry.baseMs");

  const names = Object.keys(events ?? {});
  if (names.length === 0) bad("at least one event is required");

  for (const [event, def] of Object.entries(events)) {
    if (!def.channels?.length) bad(`event "${event}" must allow at least one channel`);
    for (const ch of def.channels) {
      if (!(ch in channels)) bad(`event "${event}" allows unregistered channel "${ch}"`);
      if (!fn((def.templates as Record<string, unknown> | undefined)?.[ch]))
        throw new HeraldError("missing_template", `event "${event}" has no template for channel "${ch}"`);
    }
    for (const ch of Object.keys(def.templates ?? {})) {
      if (!def.channels.includes(ch))
        bad(`event "${event}" has a template for "${ch}" which is not in its allowed channels`);
    }
  }
}

/**
 * Validates config at startup (missing templates, unregistered channels are
 * errors here, not at send time). `notify` queues durably (and sends inline on
 * request); `processPending` delivers; `inbox` reads the in-app inbox.
 */
export function createHerald<
  const Ch extends ChannelMap,
  Ev extends Record<string, AnyEventDef>,
>(config: HeraldConfig<Ch, Ev>): Herald<Ev> {
  validate(config as unknown as HeraldConfig<ChannelMap, Record<string, AnyEventDef>>);

  const engine: EngineDeps = {
    store: config.store,
    channels: config.channels,
    events: config.events as Record<string, AnyEventDef>,
    ...(config.hooks && { hooks: config.hooks }),
    ...(config.logger && { logger: config.logger }),
    retry: { ...defaultRetry, ...config.retry },
    now: config.now ?? (() => new Date()),
    leaseMs: config.leaseMs ?? DEFAULT_LEASE_MS,
    sendTimeoutMs: config.sendTimeoutMs ?? DEFAULT_SEND_TIMEOUT_MS,
  };

  return {
    notify(event, payload, targets) {
      return runNotify(
        {
          store: config.store,
          events: config.events as Record<string, AnyEventDef>,
          resolvePreferences: config.resolvePreferences,
          resolveAddress: config.resolveAddress,
          logger: config.logger,
          // Inline gets one send-timeout of budget: notify() should not block like a worker run.
          sendInline: (notificationId) =>
            runProcess(engine, {
              notificationId,
              batchSize: Number.POSITIVE_INFINITY,
              budgetMs: engine.sendTimeoutMs,
            }),
        },
        event,
        payload,
        targets as Targets,
      );
    },
    processPending(opts) {
      return runProcess(engine, opts);
    },
    inbox: {
      list: async (q) => config.store.inboxList({ ...q, recipientId: who(q?.recipientId) }),
      markRead: async (recipientId, ids) => config.store.inboxMarkRead(who(recipientId), ids),
      unreadCount: async (recipientId) => config.store.inboxUnreadCount(who(recipientId)),
      markAllRead: async (recipientId) => config.store.inboxMarkAllRead(who(recipientId)),
    },
  };
}
