export type Priority = "normal" | "critical";

/** The app's own recipient. Herald only needs a stable id; apps carry extra fields freely. */
export interface RecipientRef {
  id: string;
}

/** A destination given directly, bypassing address resolution (e.g. a Slack channel id). */
export interface RawTarget<C extends string = string> {
  channel: C;
  address: unknown;
}

export interface Targets<C extends string = string> {
  to: ReadonlyArray<RecipientRef | RawTarget<C>>;
  /** Subset of the event's allowed channels. Omitted = all of them. */
  channels?: readonly C[];
  /** `critical` bypasses recipient preferences. */
  priority?: Priority;
  /** Herald generates one when omitted. */
  idempotencyKey?: string;
  /**
   * Opaque tag for what this notification is about, e.g. `"lead:42"`. Not part of
   * the idempotency key. Lets you `cancel({ subject })` and filter `listDeliveries`.
   */
  subject?: string;
  /**
   * Send this notification's deliveries before `notify()` resolves. Failures
   * still never reach the caller: they become retries for `processPending()`.
   */
  inline?: boolean;
}

export type DeliveryStatus =
  | "pending"
  | "sending"
  | "sent"
  | "retry"
  | "dead"
  | "skipped"
  | "cancelled";

/** Statuses a delivery never leaves on its own. Only these can be purged. */
export type TerminalStatus = "sent" | "dead" | "skipped" | "cancelled";

/** What hooks receive after each attempt outcome. */
export interface DeliveryInfo {
  notificationId: string;
  deliveryId: string;
  event: string;
  channel: string;
  recipientId?: string;
  attempt: number;
  error?: unknown;
}

export interface Hooks {
  onSent?(info: DeliveryInfo): void | Promise<void>;
  onFailed?(info: DeliveryInfo & { nextAttemptAt: Date }): void | Promise<void>;
  onDead?(info: DeliveryInfo): void | Promise<void>;
}

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface RetryPolicy {
  /** Total attempts including the first. Default 5. */
  maxAttempts: number;
  /** First retry delay. Doubles each attempt. Default 30_000. */
  baseMs: number;
  /** Delay ceiling. Default 3_600_000. */
  maxMs: number;
  /** Randomize delays to avoid thundering herds. Default true. */
  jitter: boolean;
}

/** Narrows channels per recipient. Called once per `notify()` with all recipients. Never adds channels. */
export type ResolvePreferences = (
  recipients: readonly RecipientRef[],
  event: string,
) => Promise<ReadonlyMap<string, readonly string[]>> | ReadonlyMap<string, readonly string[]>;

/** Maps a recipient to a channel address. `null` skips that delivery (recorded as `skipped`). */
export type ResolveAddress = (
  recipient: RecipientRef,
  channel: string,
) => Promise<unknown | null> | unknown | null;

export interface ProcessOptions {
  /** Max deliveries to claim this call. Default 50. */
  batchSize?: number;
  /** Stop claiming new work after this many ms (fits function timeouts). Default 20_000. */
  budgetMs?: number;
  /** Deliveries claimed and sent in parallel at a time. Default 10. */
  concurrency?: number;
}

export interface ProcessSummary {
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
}
