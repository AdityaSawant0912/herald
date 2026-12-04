---
title: Events
description: How events, allowed channels and templates fit together.
sidebar:
  order: 1
---

An **event** is a named thing that happened in your app (`lead.created`). You define it once with [`defineEvent`](/docs/api/define-event/):

- the **payload type**, which your templates and every `notify()` call are checked against
- the **allowed channels**: the most this event can ever go to
- one **template per allowed channel**, a plain TypeScript function from payload to that channel's message

```ts
const leadCreated = defineEvent<{ leadId: string; name: string }>()({
  channels: ["slack", "inapp"],
  templates: {
    slack: (p) => ({ text: `New lead: ${p.name}` }),
    inapp: (p) => ({ title: "New lead", body: p.name }),
  },
});
```

## Routing stays in your app

Each `notify()` call chooses who gets it and, optionally, a **subset** of the allowed channels. Omit `channels` to use all of them. Asking for a channel the event doesn't allow is a compile error, and a `channel_not_allowed` error at runtime for untyped callers.

## Why allowed channels are declared up front

So Herald can check at startup that every channel an event can reach has a template. A missing template is a `missing_template` error from `createHerald`, never a surprise at 3am.

## Templates run at send time

Herald stores the payload and the final channels, and renders when it sends. Changing a template in a deploy therefore also changes notifications that are still waiting to retry.
