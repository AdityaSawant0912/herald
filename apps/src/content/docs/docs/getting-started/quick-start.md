---
title: Quick start
description: Configure Herald with events, channels and a store.
sidebar:
  order: 2
---

:::caution
Herald is pre-release. The [in-app](/docs/channels/in-app/), [Slack](/docs/channels/slack/) and [email](/docs/channels/email/) channels and the [Postgres store](/docs/stores/postgres/) are available. Any other channel is a small object you write.
:::

```ts
import { createHerald, defineEvent, inAppChannel } from "@useherald/core";
import { memoryStore } from "@useherald/core/memory";
import { slackChannel } from "@useherald/core/slack";

const store = memoryStore();  // or postgresStore(...) in production

const herald = createHerald({
  store,
  channels: {
    slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }),
    inapp: inAppChannel(store),
  },
  events: {
    "lead.created": defineEvent<{ leadId: string; name: string }>()({
      channels: ["slack", "inapp"],
      templates: {
        slack: (p) => ({ text: `New lead: ${p.name}` }),
        inapp: (p) => ({ title: "New lead", body: p.name }),
      },
    }),
  },
});

await herald.notify(
  "lead.created",
  { leadId: "42", name: "Ada" },
  { to: [{ id: "user_1" }], channels: ["slack"], subject: "lead:42" },
);
```

Then deliver what is due. You schedule this: an interval, a cron route, or a queue trigger.

```ts
await herald.processPending(); // { claimed, sent, retried, dead }
```

No Slack token in local development? A channel is any object with `name`, `send` and `classifyError`, so a console channel stands in:

```ts
import type { Channel } from "@useherald/core";

const slack: Channel<{ text: string }, string> = {
  name: "slack",
  async send(message, to) {
    console.log(`[slack → ${to}] ${message.text}`);
    return {};
  },
  classifyError: () => ({ retryable: true }),
};
```

The payload, channel names and template return types are all checked at compile time. The optional `subject` tags what the notification is about, so you can later [cancel](/docs/api/store/) or list everything for `lead:42`. A missing template throws when `createHerald` runs, not when a notification is sent.

Setting up for real: [Set up Slack](/docs/guides/slack-setup/), [Set up email](/docs/guides/email-setup/), [Deploy on Next.js and Vercel](/docs/guides/nextjs-vercel/).

Concepts: [Sending a notification](/docs/concepts/notifying/), [Processing and scheduling](/docs/concepts/processing/), [Events](/docs/concepts/events/), [Channels](/docs/concepts/channels/), [Stores](/docs/concepts/stores/).
