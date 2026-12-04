---
title: Slack
description: Post notifications to Slack channels and DMs with your bot token.
---

The Slack channel posts each delivery with Slack's [`chat.postMessage`](https://docs.slack.dev/reference/methods/chat.postMessage). It uses the platform `fetch`: no Slack SDK, no extra dependencies.

## Setup

1. Create a Slack app at [api.slack.com/apps](https://api.slack.com/apps) and install it to your workspace.
2. Give its bot the `chat:write` scope. Add `chat:write.public` if it should post in public channels it hasn't joined; otherwise invite the bot to each channel.
3. Copy the **Bot User OAuth Token** (`xoxb-…`) into your environment.

```ts
import { createHerald, defineEvent, inAppChannel } from "@useherald/core";
import { slackChannel } from "@useherald/core/slack";

const herald = createHerald({
  store,
  channels: {
    inapp: inAppChannel(store),
    slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }),
  },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["inapp", "slack"],
      templates: {
        inapp: (p) => ({ title: "Lead assigned", body: p.name }),
        slack: (p) => ({ text: `Lead assigned: ${p.name}` }),
      },
    }),
  },
});
```

`slackChannel` throws `invalid_config` at startup if the token is missing. On runtimes without a global `fetch`, pass one: `slackChannel({ token, fetch })`.

## Messages

A `slack` template returns:

```ts
interface SlackMessage {
  text: string;        // required: shown in notifications, and the fallback for blocks
  blocks?: unknown[];  // Block Kit, passed to Slack as is
  threadTs?: string;   // reply in this thread
}
```

```ts
slack: (p) => ({
  text: `Lead assigned: ${p.name}`,
  blocks: [
    { type: "section", text: { type: "mrkdwn", text: `*Lead assigned:* <https://crm.example.com/leads/${p.leadId}|${p.name}>` } },
  ],
}),
```

Keep `text` under 4,000 characters; Slack truncates very long messages. Escape `&`, `<` and `>` in user-provided text you put into `mrkdwn`.

## Addresses

The address is a **Slack conversation id**:

| Address | Posts to |
|---|---|
| `C…` (or `G…`) | that channel |
| `U…` (a user id) | the bot's DM with that user (the app's Messages tab) |

Post to a person by mapping the recipient to their Slack user id in `resolveAddress`. Herald never stores it; you look it up:

```ts
resolveAddress: async (recipient, channel) => {
  if (channel === "inapp") return recipient.id;
  if (channel === "slack") return (await db.users.find(recipient.id))?.slackUserId ?? null; // null = skipped
  return null;
},
```

Post to a shared channel with a [raw target](/docs/concepts/notifying/#raw-targets):

```ts
await herald.notify("lead.created", payload, { to: [{ channel: "slack", address: "C0123SALES" }] });
```

Use ids, not `#channel-names`: names change, ids don't. An address that isn't a non-empty string fails the delivery as `dead` immediately.

## Errors and retries

| Slack says | Herald does |
|---|---|
| HTTP `429` / `ratelimited` | retry after `Retry-After`, **without** using up an attempt ([rate limits](/docs/concepts/retries/#rate-limits)) |
| `internal_error`, `fatal_error`, `service_unavailable`, `request_timeout`, `team_added_to_org`, `org_login_required`, HTTP `5xx`, a `2xx` that isn't Slack JSON, a network error | retry with backoff |
| anything else: `invalid_auth`, `token_revoked`, `missing_scope`, `channel_not_found`, `not_in_channel`, `is_archived`, `invalid_blocks`, …, or a non-JSON `4xx` (say, a proxy's error page) | `dead` immediately |

Configuration errors don't fix themselves, so retrying them for an hour helps no one. The Slack error code is in the delivery's `lastError` (`slack chat.postMessage failed: not_in_channel (HTTP 200)`), followed by Slack's explanation when it gives one, such as which block is invalid. After fixing the cause (invite the bot, add the scope), re-queue it with [`store.retryDelivery(id)`](/docs/api/store/).

`send` throws a `SlackError` with `code` (Slack's error code, or `http_<status>` / `invalid_response`), `status` and `retryAfterMs`. You only see it if you call `send` yourself.

## Rate limits

Slack allows about one message per second per channel, with short bursts. A burst of notifications to one channel gets 429s; each delivery waits its own `Retry-After` (one minute if Slack gives none) and is retried without counting toward `maxAttempts`, so a busy channel delays messages but never drops them.

## Duplicates

Slack has no idempotency key, so Slack deliveries are [at-least-once](/docs/concepts/delivery-model/): if Slack accepts a post and the send then times out, or the worker crashes before recording it, the retry posts it again. This is rare and unavoidable with Slack's API. (The [in-app channel](/docs/channels/in-app/) is exactly-once, because Herald owns its storage.)

## Provider id

A sent delivery's `providerId` is `"<channel>:<ts>"`, for example `C0123SALES:1700000000.000100`. For a DM it holds the DM's `D…` id. Together they locate the message in Slack, e.g. to link to it.

## Not yet

Buttons and other interactive messages, slash commands, editing sent messages, incoming webhooks and multiple workspaces are not supported yet. [Open an issue](https://github.com/AdityaSawant0912/herald/issues) if you need one.
