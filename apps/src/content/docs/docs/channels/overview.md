---
title: Channels
description: The channels Herald ships, and how a channel plugs in.
sidebar:
  label: Overview
  order: 1
---

A channel delivers one kind of message. Every channel implements the same [`Channel`](/docs/api/channel/) interface, so Herald's retries, timeouts, hooks and per-delivery status work identically across all of them.

| Channel | Import | Status |
|---|---|---|
| [In-app](/docs/channels/in-app/) | `inAppChannel` from `@useherald/core` | available |
| [Slack](/docs/channels/slack/) | `slackChannel` from `@useherald/core/slack` | available |
| [Email](/docs/channels/email/) | `emailChannel` from `@useherald/core/email` | available |

## Plugging channels in

Register channels under the names your events use:

```ts
const herald = createHerald({
  store,
  channels: { inapp: inAppChannel(store), slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }) },
  events: { /* each event lists the channel names it may use */ },
});
```

Each event's templates return the message type of the channel they target, checked at compile time.

## Your own channel

Any object with `name`, `send` and `classifyError` is a channel. See [Writing a channel adapter](/docs/channels/writing-a-channel/), and prove it with the channel contract suite.
