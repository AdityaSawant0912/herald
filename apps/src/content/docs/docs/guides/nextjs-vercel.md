---
title: Deploy on Next.js and Vercel
description: Wire Herald into a Next.js app with Postgres, schedule delivery with Vercel Cron, serve the in-app inbox, and go to production.
sidebar:
  order: 3
---

An end-to-end setup for a Next.js (App Router) app on Vercel with a Postgres database (Neon, Supabase, RDS, anything). Other frameworks and hosts follow the same shape: one Herald module, a migration, a scheduled `processPending()`, and an inbox route.

## 1. Install

```sh
npm i @useherald/core pg
npm i -D @types/pg tsx
```

## 2. One Herald module

Create Herald once and import it wherever you notify. Keep it server-only.

```ts
// lib/herald.ts
import "server-only";
import { Pool } from "pg";
import { createHerald, defineEvent, inAppChannel } from "@useherald/core";
import { postgresStore } from "@useherald/core/postgres";
import { slackChannel } from "@useherald/core/slack";
import { emailChannel } from "@useherald/core/email";
import { emailTransport } from "./email-transport"; // see the email setup guide
import { db } from "./db";                           // your own data access

// Reuse one pool across hot reloads in development.
const g = globalThis as unknown as { heraldPool?: Pool };
const pool = (g.heraldPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));

export const store = postgresStore({ db: pool });

export const herald = createHerald({
  store,
  channels: {
    inapp: inAppChannel(store),
    slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }),
    email: emailChannel({ from: "Acme <notifications@mail.acme.com>", transport: emailTransport }),
  },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["inapp", "slack", "email"],
      templates: {
        inapp: (p) => ({ title: "Lead assigned", body: p.name, data: { leadId: p.leadId } }),
        slack: (p) => ({ text: `Lead assigned: ${p.name}` }),
        email: (p) => ({ subject: `Lead assigned: ${p.name}`, text: `${p.name} is yours.` }),
      },
    }),
  },
  resolveAddress: async (recipient, channel) => {
    if (channel === "inapp") return recipient.id;
    const user = await db.users.find(recipient.id);
    if (channel === "slack") return user?.slackUserId ?? null;
    if (channel === "email") return user?.email ?? null;
    return null;
  },
  hooks: {
    onDead: (d) => console.error("notification dead", d), // or Sentry, your logger
  },
});
```

`slackChannel` and `emailChannel` throw at startup on a missing token or bad `from`, so a misconfigured deploy fails loudly instead of dead-lettering every notification. See [Set up Slack](/docs/guides/slack-setup/) and [Set up email](/docs/guides/email-setup/) for the tokens and `slackUserId`.

## 3. Create the tables

Run the migration as a deploy step, never on a cold start:

```ts
// scripts/migrate-herald.ts
import { Pool } from "pg";
import { postgresStore } from "@useherald/core/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await postgresStore({ db: pool }).migrate();
await pool.end();
```

```json
// package.json
{ "scripts": { "build": "tsx scripts/migrate-herald.ts && next build" } }
```

Vercel exposes project environment variables during the build, so `DATABASE_URL` reaches the script. Preview deployments run the build too: give them their own database (or skip the migration there), or a preview build migrates production. Using Drizzle, Prisma or plain SQL migrations instead? Paste `postgresSchemaSql()` into a migration and skip `migrate()`. See [Postgres store](/docs/stores/postgres/#creating-the-tables), including the permissions a managed database may need.

## 4. Notify

From a server action, route handler or background job:

```ts
// app/leads/actions.ts
"use server";
import { herald } from "@/lib/herald";
import { db } from "@/lib/db";

export async function assignLead(leadId: string, ownerId: string) {
  const lead = await db.leads.assign(leadId, ownerId);
  await herald.notify(
    "lead.assigned",
    { leadId, name: lead.name },
    { to: [{ id: ownerId }], subject: `lead:${leadId}` },
  );
}
```

`notify()` only writes to your database, so it's fast and never fails because Slack or email is down.

## 5. Deliver: a cron route

`processPending()` does the sending. Expose it as a route that only Vercel Cron can call:

```ts
// app/api/cron/herald/route.ts
import { herald } from "@/lib/herald";

export const maxDuration = 60; // seconds; keep budgetMs well below it

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return new Response("Unauthorized", { status: 401 });
  const summary = await herald.processPending({ budgetMs: 40_000 });
  return Response.json(summary);
}
```

Set a long random `CRON_SECRET` in the project's environment variables: Vercel sends it as `Authorization: Bearer <CRON_SECRET>` on every cron call. Then schedule the route:

```json
// vercel.json
{
  "crons": [
    { "path": "/api/cron/herald", "schedule": "* * * * *" },
    { "path": "/api/cron/herald-purge", "schedule": "0 3 * * *" }
  ]
}
```

Cron runs only on **production** deployments, in UTC, and Vercel doesn't retry a failed run (the next run picks up the work; nothing is lost).

### On the Hobby plan

Hobby crons run at most **once a day**, which is too slow for notifications. Send at notify time instead and keep the daily cron as the sweeper for retries:

```ts
await herald.notify("lead.assigned", payload, { to: [{ id: ownerId }], inline: true });
```

```json
{ "crons": [{ "path": "/api/cron/herald", "schedule": "0 9 * * *" }] }
```

A failed inline send becomes a retry that waits for the next cron run, so on Hobby a retry can take up to a day. If that's too slow, call the cron route from an external scheduler (GitHub Actions, a free cron service) with the same bearer secret, or move to a plan with per-minute cron. See [Processing and scheduling](/docs/concepts/processing/).

## 6. The inbox API

The bell in your UI reads from Herald through your own routes. Take the recipient id from the **session**, never from the request:

```ts
// app/api/notifications/route.ts
import { herald } from "@/lib/herald";
import { auth } from "@/lib/auth";

export async function GET(req: Request) {
  const user = await auth();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const cursor = new URL(req.url).searchParams.get("cursor") ?? undefined;
  const [page, unread] = await Promise.all([
    herald.inbox.list({ recipientId: user.id, limit: 20, cursor }),
    herald.inbox.unreadCount(user.id),
  ]);
  return Response.json({ ...page, unread });
}

export async function POST(req: Request) {
  const user = await auth();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { ids } = await req.json();
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
    return new Response("Bad request", { status: 400 });
  await herald.inbox.markRead(user.id, ids);
  return new Response(null, { status: 204 });
}
```

The [in-app channel](/docs/channels/in-app/) page has the client side: badge, list and live updates.

## 7. Keep the tables small

Delivered and dead rows stay until you purge them. A daily cron:

```ts
// app/api/cron/herald-purge/route.ts
import { store } from "@/lib/herald";

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return new Response("Unauthorized", { status: 401 });
  const purged = await store.purge({ olderThan: new Date(Date.now() - 30 * 24 * 3600_000) });
  return Response.json({ purged });
}
```

## Environment variables

| Variable | Used by |
|---|---|
| `DATABASE_URL` | Postgres store and migration |
| `SLACK_BOT_TOKEN` | Slack channel ([setup](/docs/guides/slack-setup/)) |
| `RESEND_API_KEY` / `MAILTRAP_API_TOKEN` / `SMTP_URL` | your email transport ([setup](/docs/guides/email-setup/)) |
| `CRON_SECRET` | cron route auth |

## Production checklist

- [ ] Migration runs on deploy; the version table shows the latest schema version after upgrading Herald.
- [ ] `processPending()` runs on a schedule (cron route returns `{ claimed, sent, retried, dead }`), or `inline: true` plus a sweeper.
- [ ] `budgetMs` is well below the function's `maxDuration`.
- [ ] Cron routes check `CRON_SECRET`.
- [ ] Inbox routes take `recipientId` from the session.
- [ ] `onDead` reports to your error tracker; a dead delivery is something to look at.
- [ ] A way to re-queue dead deliveries after a fix: `store.retryDelivery(id)` from an admin action, with `store.listDeliveries({ status: "dead" })` to find them.
- [ ] Daily `purge`.
- [ ] Slack bot invited to private channels; email domain verified (SPF, DKIM, DMARC).
- [ ] Payloads are JSON-serializable (a `Date` comes back as a string).
