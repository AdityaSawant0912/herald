---
title: Set up Slack
description: Create a Slack app, get a bot token, find channel and user ids, and send your first Herald notification to Slack.
sidebar:
  order: 1
---

This guide takes you from nothing to a Herald notification in Slack in about ten minutes. You need permission to install apps in your Slack workspace. For the channel's API, see the [Slack channel reference](/docs/channels/slack/).

## 1. Create the app from a manifest

A manifest creates the app with the right settings in one paste.

1. Open [api.slack.com/apps](https://api.slack.com/apps?new_app=1) and click **Create New App**.
2. Choose **From a manifest**, pick your workspace, and click **Next**.
3. Paste this manifest (YAML), replacing the names, then click **Next** and **Create**:

```yaml
display_information:
  name: Acme Notifications
  description: Notifications from Acme CRM
features:
  bot_user:
    display_name: Acme
    always_online: false
oauth_config:
  scopes:
    bot:
      - chat:write          # post messages
      - chat:write.public   # post in public channels without being invited (optional)
      - users:read          # required by users:read.email (optional, see step 5)
      - users:read.email    # look up a person's Slack id by email (optional, see step 5)
settings:
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

Only `chat:write` is required. Drop `chat:write.public` if you'd rather invite the bot to each channel, and `users:read` + `users:read.email` if you store Slack user ids some other way. Slack rejects `users:read.email` on its own: keep both or neither.

## 2. Install it and copy the token

1. In the app's settings, open **Install App** and click **Install to Workspace**, then **Allow**.
2. Copy the **Bot User OAuth Token**. It starts with `xoxb-`.
3. Put it in your environment, never in code:

```sh
# .env.local
SLACK_BOT_TOKEN=xoxb-...
```

If you change the scopes later, Slack asks you to reinstall the app. The token stays the same.

## 3. Let the bot into your channels

- **Public channels**: with `chat:write.public`, nothing to do. Without it, invite the bot.
- **Private channels**: always invite the bot. Type `/invite @Acme` in the channel.
- **Direct messages**: nothing to do. Posting to a user id opens the bot's DM with them (the app's **Messages** tab).

A bot that isn't in a private channel gets `channel_not_found` or `not_in_channel`, and the delivery goes `dead` with that error.

## 4. Find the ids

Herald addresses Slack by **id**, not by name: names change, ids don't.

- **Channel id** (`C…`): open the channel, click its name to open the details, and copy the **Channel ID** at the bottom of the **About** tab.
- **Member id** (`U…`): open the person's profile, click the **⋮** (more) button, then **Copy member ID**.

## 5. Map your users to Slack ids

Herald never stores addresses: your `resolveAddress` returns the Slack id for each recipient. Store it on your user record. If you don't have it yet, look it up by email once and save it:

```ts
async function slackIdFor(email: string): Promise<string | null> {
  const res = await fetch(`https://slack.com/api/users.lookupByEmail?email=${encodeURIComponent(email)}`, {
    headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` },
  });
  const body = await res.json();
  return body.ok ? body.user.id : null; // "users_not_found" for unknown or deactivated users
}
```

This needs the `users:read.email` scope (with `users:read`). Then in Herald:

```ts
resolveAddress: async (recipient, channel) => {
  const user = await db.users.find(recipient.id);
  if (channel === "slack") return user?.slackUserId ?? null; // null = this delivery is skipped
  if (channel === "email") return user?.email ?? null;
  return recipient.id; // inapp
},
```

Run the lookup when a user signs up or connects Slack, not on every notification: it's rate-limited and slow.

## 6. Send your first notification

```ts
import { createHerald, defineEvent } from "@useherald/core";
import { memoryStore } from "@useherald/core/memory";
import { slackChannel } from "@useherald/core/slack";

const herald = createHerald({
  store: memoryStore(),
  channels: { slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }) },
  events: {
    "test.ping": defineEvent<{ text: string }>()({
      channels: ["slack"],
      templates: { slack: (p) => ({ text: p.text }) },
    }),
  },
});

await herald.notify("test.ping", { text: "Hello from Herald" }, {
  to: [{ channel: "slack", address: "C0123456789" }], // your channel id
  inline: true,
});
```

The message appears in the channel. If it doesn't, check the delivery's `lastError` (see below), or run the package's live smoke test from a clone of the repo:

```sh
# bash / zsh
SLACK_TOKEN=xoxb-... SLACK_TEST_CHANNEL=C0123456789 pnpm vitest run test/slack.live.test.ts
```

```powershell
# PowerShell
$env:SLACK_TOKEN="xoxb-..."; $env:SLACK_TEST_CHANNEL="C0123456789"; pnpm vitest run test/slack.live.test.ts
```

Both tests showing as *skipped* means the variables didn't reach the test: check the syntax for your shell.

## Troubleshooting

A failed Slack delivery records Slack's error code in `lastError`, e.g. `slack chat.postMessage failed: not_in_channel (HTTP 200)`.

| Error | Cause | Fix |
|---|---|---|
| `invalid_auth`, `not_authed` | Wrong or missing token | Check `SLACK_BOT_TOKEN` is the `xoxb-` bot token, not a user or app-level token |
| `token_revoked`, `account_inactive` | App uninstalled or token revoked | Reinstall the app and update the token |
| `missing_scope` | Scope not granted | Add it in **OAuth & Permissions**, reinstall |
| `channel_not_found` | Wrong id, or a private channel the bot isn't in | Check the id; `/invite` the bot |
| `not_in_channel` | Public channel, no `chat:write.public` | Invite the bot or add the scope |
| `is_archived` | Channel archived | Post somewhere else |
| `invalid_blocks` | Bad Block Kit in your template | `lastError` includes Slack's explanation; test blocks in the [Block Kit Builder](https://app.slack.com/block-kit-builder) |
| `ratelimited` | Over ~1 message per second per channel | Nothing: Herald waits `Retry-After` and retries without using up attempts |

These errors don't fix themselves, so those deliveries go `dead` at once instead of retrying for an hour. After fixing the cause, re-queue them with [`store.retryDelivery(id)`](/docs/api/store/).
