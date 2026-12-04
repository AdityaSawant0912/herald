# PRD 6 — Slack channel

Depends on: PRD 5 (in-app channel, channel contract suite; release `0.6.0` pending Version Packages PR #22). Decisions in force: adapters live in subpath entry points and core never imports infra clients (CLAUDE.md); errors are classified by the adapter (PLAN "Errors" row); honor 429 `Retry-After` (PLAN "Runtime" row); raw targets like a Slack channel id are allowed (PLAN "Addresses" row). Q4 (inbound actions) defaults to later.

## Goal

An app adds `slack` to an event and its template's message is posted to a Slack channel or a user's DM through the app's bot token. Rate limits (429) are retried at the time Slack asks for, without burning the delivery's attempts. The adapter passes the channel contract suite.

## Scope

1. **`slackChannel({ token })`** at `@useherald/core/slack`: posts via `chat.postMessage` over global `fetch`. No Slack SDK, zero runtime deps.
2. **Error classification**: Slack's `ok: false` codes, HTTP status, `Retry-After`, network errors.
3. **Rate limits don't consume attempts** (D4): fixes the `ponytail:` in `process.ts` that lets a 429 storm dead-letter rows.
4. **Contract suite** against a fake Slack API; optional live smoke test gated on env vars.
5. **Docs**: Slack channel guide (app setup, scopes, addresses, templates, rate limits, duplicates), channels overview, retry concepts, Store `recordResult` change.

## Out of scope

Inbound actions: buttons, interactivity, slash commands (Q4, default later). Incoming webhooks as a transport. Editing or deleting sent messages (`chat.update`). Block Kit types (blocks are passed through untyped). Per-channel rate limiting inside Herald (Slack's 429s pace us). File uploads. Multiple workspaces / token per recipient (multi-tenancy is deferred).

## Proposed design (review these)

### D1. `slackChannel({ token, fetch? })` over plain `fetch`

```ts
import { slackChannel } from "@useherald/core/slack";

const herald = createHerald({
  store,
  channels: { inapp: inAppChannel(store), slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }) },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["inapp", "slack"],
      templates: {
        slack: (p) => ({ text: `Lead assigned: ${p.name}` }),
        // ...
      },
    }),
  },
});
```

- One HTTPS call: `POST https://slack.com/api/chat.postMessage`, JSON body, `Authorization: Bearer <token>`, `signal: ctx.signal` so the send timeout really aborts.
- `fetch` option only so tests can inject a fake; defaults to global `fetch` (Node 22+).
- Bot token (`xoxb-`), scope `chat:write` (plus `chat:write.public` to post in public channels the bot hasn't joined). Token validated as a non-empty string at construction (`invalid_config`).
- `providerId` = `"<channel>:<ts>"` from the response, enough to find or later edit the message (for DMs Slack returns the DM channel id, not the user id).
- Alternative: depend on `@slack/web-api`. Rejected: a runtime dep for one endpoint, and its built-in retries would fight Herald's.

### D2. Message and address

```ts
export interface SlackMessage {
  text: string;            // required: shown in notifications and as the fallback for blocks
  blocks?: unknown[];      // Block Kit, passed through as is
  threadTs?: string;       // reply in a thread
}
```

- **Address = a Slack conversation id**: channel `C…`/`G…`, or user `U…` (Slack posts to the bot's DM with that user). App maps recipient → Slack user id in `resolveAddress`; a raw target `{ channel: "slack", address: "C0123" }` posts to a channel. Non-string/empty address → `invalid_targets`, permanent (same rule as in-app).
- Everything else Slack accepts (`unfurl_links`, `mrkdwn`, `metadata`, …) is out until asked; adding optional fields later is non-breaking.

### D3. Error classification

`send` throws a `SlackError { code, status, retryAfterMs? }` (exported) for any non-ok outcome. `classifyError`:

| Outcome | Class |
|---|---|
| HTTP 429 | retryable, `retryAfterMs` = `Retry-After` seconds × 1000 (fallback: backoff if missing or junk) |
| HTTP 5xx, non-JSON body, network error / `TypeError` from fetch | retryable |
| `ok: false`, code in `ratelimited`, `internal_error`, `fatal_error`, `service_unavailable`, `request_timeout` | retryable |
| any other `ok: false` (`channel_not_found`, `not_in_channel`, `is_archived`, `invalid_auth`, `token_revoked`, `missing_scope`, `invalid_blocks`, `msg_too_long`, `user_not_found`, …) | **permanent** → `dead` at once |
| `invalid_targets` (bad address) | permanent |
| anything unknown (not a `SlackError`) | retryable |

Allow-list for retryable Slack codes, so a config error (bad token, bot not in channel) dead-letters immediately with a clear `lastError` instead of retrying for an hour; `retryDelivery` re-runs it after the fix. Exact code list verified against Slack's `chat.postMessage` docs in task 2.

### D4. Rate-limited retries don't count as attempts

Today `claim` increments `attempts`, and a 429 is just another failed attempt (`process.ts` ponytail). With concurrency 10 and `maxAttempts` 5, a burst to one Slack channel can dead-letter real notifications after a few 1-second `Retry-After`s.

- `ErrorClass` gets `rateLimited?: boolean`. The Slack adapter sets it on 429/`ratelimited`.
- `DeliveryResult` retry variant gets `refundAttempt?: true`; the engine sets it when the class says `rateLimited`. Stores then write `attempts = attempts - 1` along with the retry. Store contract: one new case. Memory store and Postgres: one-line changes, **no schema change**.
- The `attempt` passed in `SendContext` and the `maxAttempts` check then mean "real failures", which is what users expect.
- ponytail ceiling: a channel that rate-limits forever retries forever, paced by `Retry-After`. Upgrade if it ever matters: a separate rate-limit counter column.
- Alternative: keep counting 429s and only document raising `maxAttempts`. Cheaper, but leaves the failure mode the roadmap calls out.

### D5. Testing

- **Unit + contract**: `runChannelContract` against `slackChannel({ token, fetch: fakeSlack })`, where `fakeSlack` records posts (gives `delivered`). `dedupes: false`: Slack has no idempotency key.
- Adapter tests with the fake: request shape (URL, headers, body, signal), each D3 row, `Retry-After` parsing (missing, `"0"`, junk), `providerId`.
- Engine test: a 429 then success → `sent` with attempts not consumed; 429 > `maxAttempts` times → still not `dead`.
- **Live smoke test** (`test/slack.live.test.ts`): runs only if `SLACK_TOKEN` and `SLACK_TEST_CHANNEL` are set; skipped in CI. Owner runs it once against a test workspace before release.

### Duplicates (documented, not fixed)

`chat.postMessage` has no idempotency key, so at-least-once means a crash or timeout after Slack accepted the post can post it twice. Docs say so plainly, next to the in-app channel's exactly-once.

## Deliverables

```
src/slack.ts                   slackChannel, SlackMessage, SlackError
src/channel.ts                 ErrorClass.rateLimited
src/store.ts                   DeliveryResult retry: refundAttempt
src/process.ts                 sets refundAttempt; ponytail comment removed
src/memory.ts, src/postgres.ts refund on recordResult
src/testing/index.ts           refund contract case
tsup.config.ts, package.json   ./slack entry + export
test/slack.test.ts             contract (fake fetch), classification, request shape, engine 429 path
test/slack.live.test.ts        env-gated smoke test
apps/src/content/docs/docs/
  channels/slack.md            setup (create app, scopes, token), addresses + resolveAddress, templates, threads, rate limits, duplicates, errors table
  channels/overview.md         Slack → available
  concepts/ (retries page)     rate-limited retries don't consume attempts
  api/channel.md               ErrorClass.rateLimited
  api/store.md                 recordResult refundAttempt
.changeset/*.md                minor
```

## Tasks

1. Owner confirms D1 to D5 (and Q4 = later).
2. Verify Slack facts against Slack docs: retryable error codes, 429 body/header, DM-by-user-id behavior, response fields.
3. D4: `ErrorClass.rateLimited`, `refundAttempt`, engine, Store contract case, memory + Postgres.
4. `src/slack.ts` + subpath entry.
5. Tests: contract, classification, request shape, engine 429 path.
6. Live smoke test file; owner runs it.
7. Mutation check: drop the refund in each store, mark a permanent code retryable, ignore `Retry-After`; confirm failures.
8. Docs pages.
9. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- An event with `slack` posts via `processPending` and `inline: true` (fake Slack in CI, live smoke test once by owner).
- 429 → retried at `Retry-After`, attempts unchanged; permanent Slack errors → `dead` on first try with the Slack code in `lastError`.
- `slackChannel` passes `runChannelContract`; refund case passes on memory and Postgres.
- `@useherald/core` main entry does not import `slack.ts`; core still zero runtime deps.
- Docs published; released and deployed.

## Review questions

1. **D1**: plain `fetch` to `chat.postMessage`, no Slack SDK; bot token only?
2. **D2**: message = `text` + optional `blocks` + `threadTs`; address = Slack conversation id (channel or user id)?
3. **D3**: allow-list of retryable Slack codes, everything else permanent?
4. **D4**: rate-limited retries refund the attempt (Store contract change, no schema change)? Or just document raising `maxAttempts`?
5. **Q4**: inbound actions stay out of v1 (default later)?

## Risks

- **Infinite rate-limit loop** (D4): only if Slack 429s a channel indefinitely; spaced by `Retry-After`, visible in `lastError`. Accepted, ponytail-marked.
- **Duplicate posts**: inherent to Slack's API under at-least-once; documented.
- **Allow-list too strict**: an unlisted transient Slack code dead-letters. Mitigation: `retryDelivery`, and add the code when seen.
- **Fetch differences on serverless runtimes**: global `fetch` exists on Node 22+, Vercel, Workers; `fetch` option covers the rest.
