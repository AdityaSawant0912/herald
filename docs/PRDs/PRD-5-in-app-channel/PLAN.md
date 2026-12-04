# PRD 5 — In-app channel

Depends on: PRD 4 (done, `@useherald/core@0.5.0`). Decisions in force: in-app is a channel plus `inbox.list()` / `inbox.markRead()` (PLAN "In-app" row); inbox methods already in the Store contract and implemented by the memory and Postgres stores; `inboxDelete` deferred until asked (PLAN "Store ops" row).

## Goal

The first real channel. An app adds `inapp` to an event, and recipients get items in an inbox stored in the app's own database. The app reads that inbox through `herald.inbox` to render a bell, a badge and a list. Also the first **Channel contract suite**, which CLAUDE.md requires of every channel adapter (Slack and email in PRDs 6 and 7 must pass it too).

## Scope

1. **`inAppChannel(store)`**: a `Channel` that writes to `store.inboxAdd`.
2. **`herald.inbox`**: `list`, `markRead`, plus `unreadCount` and `markAllRead` (already in the Store for the CRM).
3. **Exactly-once inbox items**: `inboxAdd` gets an optional idempotency `key`, so a retried delivery never shows the same item twice (D3). Postgres schema v2.
4. **`SendContext` additions**: `notificationId`, `deliveryId` (D2).
5. **Channel contract suite** at `@useherald/core/testing`: `runChannelContract(...)`, run against the in-app channel.
6. **Docs**: in-app channel guide, inbox API, writing a channel adapter, channels overview (replacing "Coming soon").

## Out of scope

Realtime push (websockets/SSE): the app does it from the `onSent` hook (documented recipe). Inbox delete and inbox retention (`inboxDelete`, inbox purge): deferred until asked, per PLAN. Rich inbox features (archive, categories, per-item actions). Slack and email (PRDs 6, 7).

## Proposed design (review these)

### D1. `inAppChannel(store)`

```ts
import { createHerald, inAppChannel } from "@useherald/core";

const herald = createHerald({
  store,
  channels: { inapp: inAppChannel(store), slack },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["inapp", "slack"],
      templates: {
        inapp: (p) => ({ title: "Lead assigned", body: p.name, data: { leadId: p.leadId } }),
        slack: (p) => ({ text: `Lead assigned: ${p.name}` }),
      },
    }),
  },
});
```

- Message type `InAppMessage = { title: string; body: string; data?: unknown }`, checked at compile time like every template.
- **Address = the recipient id.** With no `resolveAddress` that is already the default. Apps with a `resolveAddress` return `recipient.id` for `inapp` (documented). A raw target `{ channel: "inapp", address: "u1" }` also works.
- Exported from the **main entry**, not a subpath: it has zero dependencies and is only a thin wrapper over the `Store`. (Slack and email stay subpaths because they talk to outside services.)
- `classifyError`: everything is retryable. The only failures are store errors, and those are transient or need a fix and redeploy, which `retryDelivery` covers.

### D2. `SendContext` gets `notificationId` and `deliveryId`

The in-app channel needs the notification id for `InboxItem.notificationId`, and Slack/email adapters will want ids for logging and provider metadata. Additive and non-breaking: the engine fills both. Also fixes the stale `signal` doc comment ("processing time budget" → "after `sendTimeoutMs`").

### D3. Exactly-once inbox items

At-least-once means a delivery can be sent twice: the inbox write succeeds, then `recordResult` fails or the send times out, and the retry writes again. For Slack and email that window is the provider's. For in-app, **we are the provider**, so we can close it:

- `inboxAdd` accepts an optional `key`. If an item with that key already exists, `inboxAdd` returns it and creates nothing.
- The in-app channel passes `ctx.idempotencyKey` (stable per delivery) as the key.
- Store contract: one new case (same key twice → one item, same id). Memory store: a key map. Postgres: **schema v2**, `herald_inbox.idempotency_key text UNIQUE` (nullable), `INSERT ... ON CONFLICT DO NOTHING` plus a read of the existing row, the same pattern as `enqueue`.
- Schema v2 is the first real migration: `migrate()` adds the column with `ADD COLUMN IF NOT EXISTS` and records version 2. `postgresSchemaSql()` stays one idempotent script, so apps with their own migrations add a new migration with the current output. Release notes and docs say so.
- Alternative: accept rare duplicate inbox items and skip the schema change.

### D4. `herald.inbox` API

```ts
herald.inbox.list({ recipientId, unreadOnly?, limit?, cursor? })  // newest first, keyset
herald.inbox.markRead(recipientId, ids)
herald.inbox.unreadCount(recipientId)   // new on Herald, already in Store
herald.inbox.markAllRead(recipientId)   // new on Herald, already in Store
```

Thin pass-throughs to the Store. **`recipientId` must come from the app's authenticated session, never from the client request.** `markRead` already ignores ids belonging to another recipient. The docs show this explicitly in an API-route example.

### D5. Channel contract suite

```ts
import { runChannelContract } from "@useherald/core/testing";

runChannelContract({
  name: "inapp",
  create: async () => ({
    channel,
    message,            // a valid message for this channel
    address,            // a valid address
    delivered: async () => number, // how many times the message actually landed (optional)
    cleanup,
  }),
});
```

What every channel must show:

- `send` resolves with an object (`SendResult`), for a valid message and address.
- `classifyError` **never throws** and always returns `{ retryable: boolean }` with an optional finite, non-negative `retryAfterMs`, for any input: `undefined`, a string, a plain `Error`, `{ status: 500 }`, `{ status: 429, headers: { "retry-after": "2" } }`, and similar.
- `name` is a non-empty string.
- If `delivered` is given: one send lands once, and **a second send with the same `idempotencyKey` does not land again** when the channel declares `dedupes: true` (the in-app channel does; Slack won't).

Deliberately small: it pins down what the engine relies on. Provider-specific behavior (Slack 429 parsing) is tested in each adapter's own tests.

## Deliverables

```
src/inapp.ts                   inAppChannel, InAppMessage
src/channel.ts                 SendContext.notificationId, deliveryId; signal doc fix
src/process.ts                 fills the new ctx fields
src/herald.ts                  inbox.list / markRead / unreadCount / markAllRead
src/store.ts                   inboxAdd key?
src/memory.ts                  key dedupe
src/postgres.ts                schema v2 (idempotency_key), inboxAdd ON CONFLICT
src/testing/index.ts           runChannelContract; inboxAdd key contract case
test/inapp.test.ts             channel contract + engine end to end (notify → processPending → inbox.list)
test/postgres.test.ts          v1 → v2 upgrade test
apps/src/content/docs/docs/
  channels/overview.md         replaces "Coming soon": the channel list and how channels plug in
  channels/in-app.md           setup, templates, address rule, bell/badge/list recipe, realtime via onSent, exactly-once
  channels/writing-a-channel.md   Channel interface + runChannelContract
  api/inbox.md                 herald.inbox methods; auth note
  api/channel.md, concepts/channels.md (new ctx fields), stores/postgres.md (v2 upgrade), api/store.md (inboxAdd key), getting-started/quick-start.md
.changeset/*.md                minor
```

## Tasks

1. Owner confirms D1 to D5.
2. `SendContext` fields + engine + doc comment fix.
3. `inboxAdd` key: Store type, contract case, memory, Postgres v2 + upgrade test.
4. `inapp.ts` + main export.
5. `herald.inbox` methods.
6. `runChannelContract` + run it on the in-app channel (memory and PGlite stores).
7. End-to-end test: notify with `inapp` → `processPending` → `inbox.list`, `unreadCount`, `markRead`; a forced retry after a successful inbox write produces one item.
8. Mutation check: drop the key dedupe in each store, make `classifyError` throw on `undefined`; confirm failures.
9. Docs pages.
10. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- An event with `inapp` lands in the recipient's inbox via `processPending` and via `inline: true`; `herald.inbox.*` reads and updates it.
- A delivery retried after its inbox write succeeded creates exactly one inbox item, on memory and Postgres.
- `migrate()` upgrades a v1 database to v2 without data loss; version table shows 2.
- `runChannelContract` exists, is documented, and the in-app channel passes it.
- Core still zero runtime deps; docs published; released and deployed.

## Review questions

1. **D1**: `inAppChannel(store)` exported from the main entry (not `/inapp`); address = recipient id?
2. **D2**: add `notificationId` and `deliveryId` to `SendContext`?
3. **D3**: exactly-once inbox via an idempotency key on `inboxAdd`, costing a Store contract change and Postgres schema v2? (Alternative: accept rare duplicates.)
4. **D4**: add `unreadCount` and `markAllRead` to `herald.inbox` (they're in the Store already)?
5. **D5**: channel contract scope as above: shape and never-throwing `classifyError` for all channels, dedupe check only for channels that declare it?

## Risks

- **Schema v2 on live databases**: `ADD COLUMN` (nullable, no default) is a metadata-only change in Postgres, instant on any table size; the unique index build on `herald_inbox` locks writes to that table while it builds. Inbox tables are small; documented anyway. `CREATE UNIQUE INDEX CONCURRENTLY` can't run inside the `DO` block.
- **Apps on their own migrations miss v2**: an inbox write without the column fails loudly (`column does not exist`), not silently. Release notes call it out.
- **Unbounded inbox growth**: no inbox retention until asked. Documented with a raw SQL example for apps that need it now.
