# PRD 1 — Core Contracts

Depends on: PRD 0 (done). Decisions: Q1 at-least-once, Q3 plain TS template functions (both decided 2026-12-01). D1–D3 approved by owner 2026-12-01; Store review (question 6) pending owner input.

## Goal

Fix the shapes everything else builds on: the public types, the `Channel` and `Store` interfaces, the typed event registry, config validation, and a `createHerald()` entry point. After this PRD, PRD 2 (enqueue) and PRD 3 (processing) fill in behavior without changing a public signature.

Zero runtime behavior beyond validation: `notify()`, `processPending()` and `inbox.*` exist and are fully typed, but throw `HeraldError("not_implemented")` until PRD 2/3.

## Scope

1. **Domain types**: recipient, target, notification, delivery, delivery status, priority.
2. **`Channel<TMessage>` interface**: send + error classification.
3. **`Store` interface**: everything PRD 2/3/4/5 need, designed against Postgres `SKIP LOCKED` but not Postgres-shaped.
4. **Typed event registry**: `defineEvent` + `createHerald({ events })`, payload types flow into templates and `notify()`.
5. **Config**: resolvers, hooks, logger, retry policy, clock.
6. **Startup validation**: unknown channel, missing template, empty config → `HeraldError`.
7. **`HeraldError`** with stable codes.
8. **Docs**: concept + API pages for all of the above (rule: docs ship with code).

## Out of scope

Any queueing, sending, retry, or SQL. In-memory store (PRD 2). Contract test suite (PRD 2). Real channels (PRD 5–7). Postgres (PRD 4).

## Proposed design (review these; they are the contract)

### D1. Events declare their allowed channels and templates

```ts
const herald = createHerald({
  store,
  channels: { slack, email, inapp },
  events: {
    "lead.created": defineEvent<{ leadId: string; name: string }>()({
      channels: ["slack", "inapp"],
      templates: {
        slack: (p) => ({ text: `New lead: ${p.name}` }),
        inapp: (p) => ({ title: "New lead", body: p.name }),
      },
    }),
  },
  resolvePreferences, resolveAddress, hooks, logger,
});

await herald.notify("lead.created", { leadId, name }, { to: [owner], channels: ["slack"] });
```

- Routing stays app-owned: each `notify()` picks recipients and a channel subset. The event's `channels` is the **allowed set**; asking for a channel outside it is a compile error and a runtime `HeraldError`.
- The allowed set exists so "a targeted channel with no template" can be a **startup** error (locked decision), not a runtime surprise.
- `defineEvent<Payload>()({...})` is curried so `Payload` is explicit while channel names and template message types are inferred from `channels`.
- Template message type comes from the channel: `Channel<TMessage>` → template for that channel must return `TMessage`.
- Templates run at **send time** in PRD 3 (stored record holds payload + final channels, not rendered text). Consequence: a deploy that changes a template affects pending retries. Accepted for v1.

### D2. `Channel<TMessage>`

```ts
interface Channel<TMessage = unknown, TAddress = string> {
  readonly name: string;
  send(msg: TMessage, to: TAddress, ctx: SendContext): Promise<SendResult>;
  classifyError(err: unknown): { retryable: boolean; retryAfterMs?: number };
}
interface SendContext { idempotencyKey: string; attempt: number; signal?: AbortSignal; }
interface SendResult { providerId?: string }
```

- `send` throws on failure; the engine calls `classifyError` (required, per locked decision) to choose retry vs dead and to honor `Retry-After`.
- `idempotencyKey` is per delivery and stable across retries, so adapters whose provider supports dedupe can use it. Guarantee level depends on Q1 (default at-least-once).
- `AbortSignal` carries the processing time budget into in-flight sends.

### D3. `Store`

Methods, grouped by who calls them. All async, all take plain data, none leak a driver type.

| Group | Method | Used by |
|---|---|---|
| Enqueue | `enqueue(n: NewNotification): Promise<{ id; created: boolean }>` — atomic: notification + one delivery row per (recipient, channel); unique on idempotency key, `created:false` returns the existing id | PRD 2 |
| Processing | `claim({ limit, now, leaseMs }): Promise<ClaimedDelivery[]>` — due `pending`/`retry` rows plus rows whose lease expired; sets lease; Postgres uses `FOR UPDATE SKIP LOCKED` | PRD 3 |
| Processing | `recordResult(deliveryId, result: Sent \| Retry{at,error} \| Dead{error}): Promise<void>` — updates status, attempts, error, clears lease; appends an attempt row | PRD 3 |
| Inbox | `inboxAdd`, `inboxList({ recipientId, unreadOnly, limit, cursor })`, `inboxMarkRead(ids)` | PRD 5 |
| Admin | `getNotification(id)` (returns notification + deliveries) | PRD 2 tests, app debugging |
| Lifecycle | `migrate?()`, `close?()` | PRD 4 |

- Crash safety comes from the lease: a killed worker's rows reappear after `leaseMs`. That is what makes "no notification lost" true and makes delivery **at-least-once** (Q1 default).
- "Never twice" is best-effort via the idempotency key at the provider; documented honestly in the concepts page.
- Delivery status: `pending → sending → sent | retry → sending … | dead`.
- Stores never see templates, channels, or preferences.

### D4. Recipients and targets

```ts
type RecipientRef = { id: string };                       // app extends via generics
type RawTarget   = { channel: string; address: unknown }; // e.g. a Slack channel id
interface Targets { to: (RecipientRef | RawTarget)[]; channels?: ChannelName[]; priority?: "normal" | "critical"; idempotencyKey?: string; }
```

- `channels` omitted = all of the event's allowed channels.
- `resolveAddress(recipient, channel) => TAddress | null`: `null` skips that delivery (recorded as skipped, not failed).
- `resolvePreferences(recipients, event) => Map<recipientId, ChannelName[]>`: batched once per `notify()`; only narrows; `critical` bypasses. Behavior lands in PRD 2; the types land here.

### D5. Config, hooks, errors

- `retry: { maxAttempts = 5, baseMs = 30_000, maxMs = 3_600_000, jitter = true }` (types + defaults only; used in PRD 3).
- `hooks: { onSent, onFailed, onDead }` each `(info: DeliveryInfo) => void | Promise<void>`; hook errors never affect delivery.
- `logger: { debug, info, warn, error }` (defaults to no-op, `console` not touched by default).
- `now?: () => Date` clock for tests.
- `HeraldError` with `code`: `invalid_config | unknown_event | channel_not_allowed | missing_template | not_implemented`.

### D6. Package shape

- Single package `@useherald/core`; this PRD adds only the root entry. Subpath entries come with each adapter PRD.
- Zero runtime dependencies. No `node:` imports in core (keeps edge/serverless runtimes open).

## Amendment A (2026-12-01): CRM Store requirements

Owner supplied the SK CRM's needs after release 0.1.0. Added to `Store` (all required, shipped as 0.2.0):
`inboxUnreadCount`, `inboxMarkAllRead`, `listDeliveries` (keyset on createdAt+id, subject filter), `retryDelivery`, `cancel({ subject })`, `purge({ olderThan, statuses? })`.
Also: nullable indexed `subject` on notifications (`Targets.subject`, not part of the idempotency key), a `cancelled` delivery status, `createdAt` on deliveries.
Contract rules: `recordResult` is a no-op unless the row is still `sending`; `cancel` only touches `pending`/`retry`; `purge` only touches terminal rows and not the inbox; `retryDelivery` resets attempts to 0.
Deferred until asked: `inboxDelete`, `getAttempts`, `countByStatus`.

## Deliverables

```
src/index.ts                public exports
src/types.ts                domain types
src/channel.ts              Channel interface
src/store.ts                Store interface + record types
src/events.ts               defineEvent + event-map types
src/herald.ts               createHerald + config validation + stubs
src/errors.ts               HeraldError
test/types.test-d.ts        type-level tests (expectTypeOf, ts-expect-error)
test/validation.test.ts     startup validation
apps/src/content/docs/docs/concepts/{events,channels,stores,delivery-model}.md
apps/src/content/docs/docs/api/{create-herald,define-event,channel,store,errors}.md
apps/src/content/docs/docs/getting-started/quick-start.md   (updated: shows config; notes behavior lands next)
.changeset/*.md             minor
```

## Tasks

1. Confirm D1–D6 with the owner (see Review questions). Record answers in `STATUS.md`.
2. Write `types.ts`, `channel.ts`, `store.ts`, `errors.ts`.
3. Write `events.ts` with `defineEvent` and the inference helpers; iterate on type tests until inference is clean.
4. Write `herald.ts`: `createHerald` validates, returns `{ notify, processPending, inbox }` with typed signatures that throw `not_implemented`.
5. Type tests: payload flows to templates; wrong payload fails; channel outside the allowed set fails; template return type must match the channel's message type; unknown event fails.
6. Validation tests: missing template, template for a channel not in `channels`, `channels` entry not in the channel map, no events.
7. Docs pages listed above. Concepts pages explain at-least-once and the lease honestly.
8. Type tests: `expectTypeOf` plus `@ts-expect-error` in normal `*.test.ts` files; `pnpm typecheck` (tsc) is what enforces the negative cases.
9. Changeset (`minor`), PR, CI green, docs deployed on release.

## Acceptance criteria

- `createHerald` throws `HeraldError` with the right code for each invalid config in task 6.
- All type tests pass, including the negative cases.
- `notify`, `processPending`, `inbox.list`, `inbox.markRead` are typed and throw `not_implemented`.
- Core has zero runtime dependencies (`dependencies` empty) and no `node:` imports.
- Every public export has a docs page; `docs-build` green.
- Release published; docs deployed from `main`.

## Review questions (answer before task 2)

1. **D1:** events declare an allowed channel set plus templates, `notify()` narrows per call. OK? (Alternative: templates registered separately and validated lazily. Weaker: breaks the startup-error decision.)
2. **D2:** `classifyError` as a separate required method vs `send` returning a result union. I prefer the throwing `send` + `classifyError`. OK?
3. **D3:** templates render at send time, not at enqueue. OK? (Alternative: render at enqueue and store the output; stable across deploys but couples enqueue to every channel's renderer and bloats rows.)
4. **Q1:** confirm at-least-once (lease-based) so the Store contract is lease-shaped.
5. **Q3:** confirm plain TS template functions.
6. Anything missing from `Store` you already know the CRM needs (e.g. querying deliveries by recipient, or purge/retention)?

## Risks

- Type inference for `defineEvent` is the hardest part. Time-box it; fall back to explicit generics if inference gets unreadable.
- A `Store` method missed here forces a breaking change in PRD 2–5. Pre-1.0 so allowed, but each is a docs + changeset churn. Review question 6 exists to catch these early.
