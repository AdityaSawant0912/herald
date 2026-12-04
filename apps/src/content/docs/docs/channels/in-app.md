---
title: In-app
description: A notification inbox stored in your own database, for a bell, a badge and a list.
sidebar:
  order: 2
---

The in-app channel writes notifications to an inbox in your own [store](/docs/concepts/stores/). Your app reads it with [`herald.inbox`](/docs/api/inbox/) to render a bell icon, an unread badge and a list.

## Setup

```ts
import { createHerald, defineEvent, inAppChannel } from "@useherald/core";

const herald = createHerald({
  store,
  channels: { inapp: inAppChannel(store) },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["inapp"],
      templates: {
        inapp: (p) => ({
          title: "Lead assigned",
          body: p.name,
          data: { leadId: p.leadId }, // optional, anything your UI needs (stored as JSON)
        }),
      },
    }),
  },
});

await herald.notify("lead.assigned", { leadId: "42", name: "Ada" }, { to: [{ id: ownerId }] });
```

Pass the **same store** to `inAppChannel` and `createHerald`.

## The address is the recipient id

An inbox item belongs to a recipient, so the in-app address is the recipient's `id`. Without a `resolveAddress`, that's already what Herald uses. If you have a `resolveAddress`, return `recipient.id` for `inapp`:

```ts
resolveAddress: (recipient, channel) =>
  channel === "inapp" ? recipient.id : lookUpAddress(recipient, channel),
```

An address that isn't a non-empty string fails the delivery as `dead` immediately: retrying can't fix it.

## Rendering the bell

Read the inbox in your API, with the **recipient id from your authenticated session**, never from the request:

```ts
// GET /api/notifications
export async function GET(req: Request) {
  const user = await requireUser(req);                 // your auth
  const cursor = new URL(req.url).searchParams.get("cursor") ?? undefined;
  const [page, unread] = await Promise.all([
    herald.inbox.list({ recipientId: user.id, limit: 20, cursor }),
    herald.inbox.unreadCount(user.id),
  ]);
  return Response.json({ ...page, unread });
}

// POST /api/notifications/read   body: { ids: string[] } or { all: true }
export async function POST(req: Request) {
  const user = await requireUser(req);
  const body = await req.json();
  if (body.all) await herald.inbox.markAllRead(user.id);
  else if (Array.isArray(body.ids)) await herald.inbox.markRead(user.id, body.ids.map(String));
  else return new Response(null, { status: 400 });
  return new Response(null, { status: 204 });
}
```

`markRead` ignores ids that belong to someone else, so a user can't mark another user's items.

## Delivery timing

In-app deliveries go through the same queue as every channel: they land when [`processPending()`](/docs/concepts/processing/) runs. The write is cheap and local, so in-app is a good fit for [`inline: true`](/docs/concepts/processing/#serverless-with-rare-cron-inline-send):

```ts
await herald.notify("lead.assigned", payload, { to: [{ id: ownerId }], inline: true });
```

## Realtime updates

Herald doesn't push to browsers. Use the `onSent` hook to tell your realtime layer (websockets, SSE, Pusher, Ably...) that a recipient has something new:

```ts
createHerald({
  // ...
  hooks: {
    onSent: async ({ channel, recipientId }) => {
      if (channel === "inapp" && recipientId) await realtime.publish(`inbox:${recipientId}`, "new");
    },
  },
});
```

Clients then refetch the list and the unread count.

## Exactly once

Herald delivers at least once: a delivery can be retried after it actually landed. For in-app, Herald is its own provider, so it closes that gap: each inbox item is keyed by the delivery's idempotency key, and a retried delivery returns the existing item instead of adding a second one.

## Retention

Inbox items are kept until you delete them; [`purge`](/docs/api/store/) never touches the inbox. Herald has no inbox delete yet. On Postgres, trim old read items with SQL if you need to:

```sql
DELETE FROM herald_inbox WHERE read_at < now() - interval '90 days';
```
