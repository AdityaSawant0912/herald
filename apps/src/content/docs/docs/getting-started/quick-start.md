---
title: Quick start
description: Configure Herald with events, channels and a store.
---

:::caution
Herald is pre-release. `notify()` queues notifications durably, but nothing is delivered yet: `processPending()` and `inbox` throw `not_implemented` until the next releases.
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

The payload, channel names and template return types are all checked at compile time. The optional `subject` tags what the notification is about, so you can later [cancel](/docs/api/store/) or list everything for `lead:42`. A missing template throws when `createHerald` runs, not when a notification is sent.

Next: [Sending a notification](/docs/concepts/notifying/), [Events](/docs/concepts/events/), [Channels](/docs/concepts/channels/), [Stores](/docs/concepts/stores/).
