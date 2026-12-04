import type { Channel } from "./channel.js";
import type { AnyEventDef, ChannelMap } from "./events.js";
import type { ClaimedDelivery, DeliveryResult, Store } from "./store.js";
import type {
  DeliveryInfo,
  Hooks,
  Logger,
  ProcessOptions,
  ProcessSummary,
  RetryPolicy,
} from "./types.js";

export interface EngineDeps {
  store: Store;
  channels: ChannelMap;
  events: Record<string, AnyEventDef>;
  hooks?: Hooks;
  logger?: Logger;
  retry: RetryPolicy;
  now: () => Date;
  leaseMs: number;
  sendTimeoutMs: number;
  /** Injectable for deterministic jitter in tests. */
  random?: () => number;
}

export const PROCESS_DEFAULTS = { batchSize: 50, budgetMs: 20_000, concurrency: 10 } as const;

const MAX_ERROR = 1_000;
/** Rate-limited with no Retry-After. */
const RATE_LIMIT_FALLBACK_MS = 60_000;
/** Longest wait a channel's `retryAfterMs` can ask for; a huge value would make an invalid Date. */
const MAX_RETRY_AFTER_MS = 86_400_000;

const errorText = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR);

/**
 * Delay before retry number `attempt + 1`. Exponential, capped, with equal
 * jitter (half fixed, half random) so it never collapses to zero.
 */
export function backoffMs(attempt: number, policy: RetryPolicy, random = Math.random): number {
  const delay = Math.min(policy.maxMs, policy.baseMs * 2 ** (attempt - 1));
  return policy.jitter ? delay / 2 + random() * (delay / 2) : delay;
}

type Outcome = "sent" | "retried" | "dead" | "unrecorded";

/** Render and send one claimed row. Returns the result to record plus the raw error, if any. */
async function attempt(
  deps: EngineDeps,
  row: ClaimedDelivery,
): Promise<{ result: DeliveryResult; error?: unknown }> {
  const n = row.notification;
  const def = deps.events[n.event];
  if (!def) return { result: { status: "dead", error: `unknown event "${n.event}"` } };

  const channel = deps.channels[row.channel] as Channel | undefined;
  const template = (def.templates as Record<string, ((p: unknown) => unknown) | undefined>)[row.channel];
  if (!channel || !template)
    return { result: { status: "dead", error: `unknown channel "${row.channel}" for event "${n.event}"` } };

  let message: unknown;
  try {
    message = template(n.payload);
  } catch (error) {
    // Same payload + same code fails every time: retrying only burns budget.
    return { result: { status: "dead", error: `template failed: ${errorText(error)}` }, error };
  }

  const signal = AbortSignal.timeout(deps.sendTimeoutMs);
  // Enforce the timeout even if the adapter ignores `signal`: a hung send must not outlive its lease.
  const timedOut = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
  );
  try {
    const res = await Promise.race([
      channel.send(message, row.address, {
        idempotencyKey: `${n.idempotencyKey}:${row.id}`,
        attempt: row.attempts,
        notificationId: n.id,
        deliveryId: row.id,
        signal,
      }),
      timedOut,
    ]);
    return { result: { status: "sent", ...(res?.providerId !== undefined && { providerId: res.providerId }) } };
  } catch (error) {
    return { result: failure(deps, row, channel, error, signal.aborted), error };
  }
}

async function deliver(deps: EngineDeps, row: ClaimedDelivery): Promise<Outcome> {
  const { result, error } = await attempt(deps, row);

  try {
    await deps.store.recordResult(row.id, result);
  } catch (err) {
    // Row stays leased; lease expiry hands it to a later run.
    deps.logger?.error("recordResult failed; delivery will be retried after its lease", {
      deliveryId: row.id,
      error: errorText(err),
    });
    return "unrecorded";
  }

  const info: DeliveryInfo = {
    notificationId: row.notification.id,
    deliveryId: row.id,
    event: row.notification.event,
    channel: row.channel,
    ...(row.recipientId !== undefined && { recipientId: row.recipientId }),
    attempt: row.attempts,
  };
  const meta = { deliveryId: row.id, channel: row.channel, attempt: row.attempts };

  if (result.status === "sent") {
    await runHook(deps, "onSent", () => deps.hooks?.onSent?.(info));
    return "sent";
  }
  const failed = { ...info, error: error ?? result.error };
  if (result.status === "retry") {
    const nextAttemptAt = result.nextAttemptAt;
    deps.logger?.warn("delivery failed, will retry", { ...meta, error: result.error, nextAttemptAt: nextAttemptAt.toISOString() });
    await runHook(deps, "onFailed", () => deps.hooks?.onFailed?.({ ...failed, nextAttemptAt }));
    return "retried";
  }
  deps.logger?.error("delivery dead", { ...meta, error: result.error });
  await runHook(deps, "onDead", () => deps.hooks?.onDead?.(failed));
  return "dead";
}

function failure(
  deps: EngineDeps,
  row: ClaimedDelivery,
  channel: Channel,
  err: unknown,
  timedOut: boolean,
): DeliveryResult {
  let retryable = true;
  let retryAfterMs: number | undefined;
  let rateLimited = false;
  let text = errorText(err);

  if (timedOut) {
    // The provider may or may not have accepted it; at-least-once says retry.
    text = `send timed out after ${deps.sendTimeoutMs}ms: ${text}`.slice(0, MAX_ERROR);
  } else {
    try {
      const cls = channel.classifyError(err);
      retryable = cls.retryable;
      // Ignore nonsense (NaN, negative, Infinity) and fall back to backoff.
      if (Number.isFinite(cls.retryAfterMs) && (cls.retryAfterMs as number) >= 0)
        retryAfterMs = cls.retryAfterMs;
      rateLimited = cls.retryable && cls.rateLimited === true;
    } catch (clsErr) {
      deps.logger?.warn("classifyError threw; treating the error as retryable", {
        channel: row.channel,
        error: errorText(clsErr),
      });
    }
  }

  if (!retryable) return { status: "dead", error: text };

  // ponytail: a rate-limited retry gives its attempt back, so a channel that rate-limits
  // forever retries forever (paced by Retry-After). Upgrade: a separate rate-limit counter.
  if (!rateLimited && row.attempts >= deps.retry.maxAttempts) return { status: "dead", error: text };

  // A refunded attempt never grows the backoff, so a rate limit without Retry-After waits a
  // fixed minute instead of hammering at baseMs.
  const wait =
    retryAfterMs !== undefined
      ? Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)
      : rateLimited
        ? RATE_LIMIT_FALLBACK_MS
        : backoffMs(row.attempts, deps.retry, deps.random);
  // At least 1ms, so the row is due strictly after the claim snapshot of the current run.
  const delay = Math.max(1, wait);
  const nextAttemptAt = new Date(deps.now().getTime() + delay);
  return rateLimited
    ? { status: "retry", nextAttemptAt, error: text, refundAttempt: true }
    : { status: "retry", nextAttemptAt, error: text };
}

async function runHook(deps: EngineDeps, name: keyof Hooks, call: () => unknown): Promise<void> {
  try {
    await call();
  } catch (err) {
    try {
      deps.logger?.error(`${name} hook threw; delivery state is unaffected`, { error: errorText(err) });
    } catch {
      // A broken logger must not break delivery either.
    }
  }
}

/**
 * Claim due work in chunks of `concurrency`, send each chunk in parallel, and
 * stop at `batchSize` deliveries or when `budgetMs` has passed (checked before
 * each claim, so every claimed row is sent; in-flight sends are bounded by
 * `sendTimeoutMs`). Never throws for channel failures.
 */
export async function processPending(
  deps: EngineDeps,
  opts: ProcessOptions & { notificationId?: string } = {},
): Promise<ProcessSummary> {
  const batchSize = opts.batchSize ?? PROCESS_DEFAULTS.batchSize;
  const concurrency = opts.concurrency ?? PROCESS_DEFAULTS.concurrency;
  // Due-ness is judged against the call's start time, so a row this call just
  // retried is never re-claimed by the same call (no tight loop on Retry-After: 0).
  const startedAt = deps.now();
  const deadline = startedAt.getTime() + (opts.budgetMs ?? PROCESS_DEFAULTS.budgetMs);
  const summary: ProcessSummary = { claimed: 0, sent: 0, retried: 0, dead: 0 };

  while (summary.claimed < batchSize && deps.now().getTime() < deadline) {
    const elapsed = deps.now().getTime() - startedAt.getTime();
    const rows = await deps.store.claim({
      limit: Math.min(concurrency, batchSize - summary.claimed),
      now: startedAt,
      leaseMs: deps.leaseMs + elapsed, // lease still ends leaseMs from *now*
      ...(opts.notificationId !== undefined && { notificationId: opts.notificationId }),
    });
    if (rows.length === 0) break;
    summary.claimed += rows.length;
    deps.logger?.debug("claimed deliveries", { count: rows.length });

    const outcomes = await Promise.all(
      rows.map((r) => deliver(deps, r).catch((): Outcome => "unrecorded")),
    );
    for (const outcome of outcomes) {
      if (outcome !== "unrecorded") summary[outcome] += 1;
    }
  }
  return summary;
}
