---
title: Quick start
description: Configure Herald with events, channels and a store.
---

:::caution
Herald is pre-release. The [in-app channel](/docs/channels/in-app/) and the [Postgres store](/docs/stores/postgres/) are available; Slack and email channels arrive in the next releases. Bring your own `Channel` meanwhile.
:::

```ts
import { createHerald, defineEvent } from "@useherald/core";
import { memoryStore } from "@useherald/core/memory";

const store = memoryStore();  // or your own Store adapter

const herald = createHerald({
  store,
  channels: { slack, inapp }, // your Channel adapters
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

A channel is any object with `send` and `classifyError`. A console channel for local development:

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

Next: [Sending a notification](/docs/concepts/notifying/), [Processing and scheduling](/docs/concepts/processing/), [Events](/docs/concepts/events/), [Channels](/docs/concepts/channels/), [Stores](/docs/concepts/stores/).
