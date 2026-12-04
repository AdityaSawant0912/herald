export interface SendContext {
  /** Stable per delivery across retries. Pass to providers that dedupe. */
  idempotencyKey: string;
  /** 1-based attempt number. */
  attempt: number;
  /** The notification this delivery belongs to. */
  notificationId: string;
  /** This delivery (one recipient, one channel). */
  deliveryId: string;
  /** Aborts after `sendTimeoutMs`. Herald stops waiting then, whether or not the adapter listens. */
  signal?: AbortSignal;
}

export interface SendResult {
  providerId?: string;
}

export interface ErrorClass {
  /** `false` = permanent, the delivery goes straight to `dead`. */
  retryable: boolean;
  /** From e.g. a Slack 429 `Retry-After`. Overrides backoff when present. */
  retryAfterMs?: number;
  /**
   * The provider rate-limited the send. The retry does not use up one of the
   * delivery's `maxAttempts`. Ignored when `retryable` is false.
   */
  rateLimited?: boolean;
}

/**
 * One delivery mechanism. `send` throws on failure; the engine asks
 * `classifyError` whether to retry. Adapters own that classification.
 */
export interface Channel<TMessage = unknown, TAddress = unknown> {
  readonly name: string;
  send(message: TMessage, to: TAddress, ctx: SendContext): Promise<SendResult>;
  classifyError(err: unknown): ErrorClass;
}
