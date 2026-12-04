---
title: Channels
description: The channels Herald ships, and how a channel plugs in.
---

A channel delivers one kind of message. Every channel implements the same [`Channel`](/docs/api/channel/) interface, so Herald's retries, timeouts, hooks and per-delivery status work identically across all of them.

| Channel | Import | Status |
|---|---|---|
| [In-app](/docs/channels/in-app/) | `inAppChannel` from `@useherald/core` | available |
| Slack | `@useherald/core/slack` | next release |
| Email | `@useherald/core/email` | planned |

## Plugging channels in

Register channels under the names your events use:

```ts
const herald = createHerald({
  store,
  channels: { inapp: inAppChannel(store), slack: mySlackChannel },
  events: { /* each event lists the channel names it may use */ },
});
```

Each event's templates return the message type of the channel they target, checked at compile time.

## Your own channel

Any object with `name`, `send` and `classifyError` is a channel. See [Writing a channel adapter](/docs/channels/writing-a-channel/), and prove it with the channel contract suite.
