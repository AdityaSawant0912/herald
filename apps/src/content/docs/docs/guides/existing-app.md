---
title: Add Herald to an existing app
description: Wire Herald into a long-running app that already has Postgres (Drizzle or postgres.js), a queue worker such as BullMQ, and its own email helper. Supabase and Docker notes included.
sidebar:
  order: 4
---

For an app that is already in production: its own Postgres and migration tool, a background worker, an email helper, a user table. Herald slots in next to them. Using Next.js on Vercel without a worker? See [Deploy on Next.js and Vercel](/docs/guides/nextjs-vercel/) instead; the shape is the same, only the scheduling differs.

What you'll add:

1. Herald's tables, in their own schema, through your migrations.
2. One Herald module, reusing your database client and email helper.
3. A scheduled job in your worker that runs `processPending()`, and a daily purge.
4. A Slack id on your users, if you send Slack DMs.
5. `notify()` calls where things happen, and inbox routes for the bell.

## 1. Install

```sh
npm i @useherald/core
```

No driver to add: Herald reuses the client you already have (`pg`, postgres.js, Neon, PGlite).

## 2. Tables in their own schema

Keep Herald's four tables out of `public` with `schema: "herald"`. Your app's tables and Herald's never mix, and on Supabase it keeps them off the REST API (see [Supabase](/docs/stores/postgres/#supabase)).

Herald gives you its DDL as plain, idempotent SQL; put it in a migration so it ships like every other schema change. With Drizzle Kit:

```sh
npx drizzle-kit generate --custom --name=herald
node -e 'import("@useherald/core/postgres").then(m => console.log(m.postgresSchemaSql({ schema: "herald" })))'
```

Paste the printed SQL into the empty migration file Drizzle created, then apply it the way you apply every migration (`drizzle-kit migrate` or your migrate script). Prisma, Knex or plain SQL files: same idea, a migration holding that SQL.

Drizzle Kit only manages the schemas in `schemaFilter` (default `["public"]`), so it won't try to drop Herald's tables on the next `generate`. Leave `herald` out of `schemaFilter` and out of your Drizzle schema files.

**Upgrading Herald**: when a release bumps the schema version (listed in [Postgres store](/docs/stores/postgres/#upgrading)), add a new custom migration with the current `postgresSchemaSql()` output. Re-running the script only applies what's missing.

Don't want it in your migrations? Call `await store.migrate()` from a deploy step instead (step 5 shows where). Pick one, not both.

## 3. One Herald module

Create Herald once; both the web app and the worker import it.

```ts
// lib/notifications/herald.ts
import { createHerald, defineEvent, inAppChannel } from "@useherald/core";
import { postgresStore } from "@useherald/core/postgres";
import { slackChannel } from "@useherald/core/slack";
import { emailChannel } from "@useherald/core/email";
import { sql } from "@/lib/db";               // the postgres.js client you pass to drizzle(sql)
import { sendEmail } from "@/lib/email/send"; // your existing email helper
import { getUser } from "@/lib/users";        // your own data access

export const store = postgresStore({
  schema: "herald",
  db: { query: async (text, values) => ({ rows: await sql.unsafe(text, values as never[]) }) },
});

export const herald = createHerald({
  store,
  channels: {
    inapp: inAppChannel(store),
    slack: slackChannel({ token: process.env.SLACK_BOT_TOKEN! }),
    email: emailChannel({
      from: "Acme <notifications@mail.acme.com>",
      // Your helper does the sending; Herald only hands it the message.
      transport: async (mail) => {
        await sendEmail({ to: mail.to, subject: mail.subject, html: mail.html, text: mail.text });
      },
    }),
  },
  events: {
    "task.assigned": defineEvent<{ taskId: string; title: string; by: string }>()({
      channels: ["inapp", "slack", "email"],
      templates: {
        inapp: (p) => ({ title: "Task assigned", body: p.title, data: { taskId: p.taskId } }),
        slack: (p) => ({ text: `${p.by} assigned you: ${p.title}` }),
        email: (p) => ({ subject: `Task assigned: ${p.title}`, text: `${p.by} assigned you "${p.title}".` }),
      },
    }),
  },
  resolveAddress: async (recipient, channel) => {
    if (channel === "inapp") return recipient.id;
    const user = await getUser(recipient.id);
    if (channel === "slack") return user?.slackUserId ?? null;
    if (channel === "email") return user?.email ?? null;
    return null;
  },
  hooks: {
    onDead: (d) => console.error("notification dead", d), // or Sentry.captureMessage
  },
});
```

Notes:

- **`pg` instead of postgres.js?** Pass the pool directly: `postgresStore({ db: pool, schema: "herald" })`.
- **Supabase transaction pooler (port 6543)**: create the client with `postgres(url, { prepare: false })`. Without it, queries fail at runtime, not at startup.
- **Email transport**: the transport receives `{ from, to, subject, text, html?, replyTo? }`. Map those onto your helper. If your helper throws on a provider error, Herald retries; see [Email errors](/docs/channels/email/#errors) for telling it which errors are permanent. Locally, point your helper at [Mailpit](/docs/guides/email-setup/#4-catch-mail-locally-with-mailpit).
- A `null` from `resolveAddress` skips that channel for that recipient (recorded as `skipped`), so users without a Slack id still get in-app and email.

## 4. Deliver from your worker

`notify()` only writes rows. `processPending()` sends them. In an app with a queue worker, run it as a repeating job. BullMQ (5.16+):

```ts
// worker.ts (or wherever your schedulers live)
import { Queue, Worker } from "bullmq";
import { herald, store } from "@/lib/notifications/herald";

const queue = new Queue("herald", { connection });

await queue.upsertJobScheduler("herald-process", { every: 30_000 }, { name: "process" });
await queue.upsertJobScheduler("herald-purge", { pattern: "0 3 * * *" }, { name: "purge" });

new Worker(
  "herald",
  async (job) => {
    if (job.name === "process") return herald.processPending({ budgetMs: 20_000, batchSize: 200 });
    if (job.name === "purge")
      return { purged: await store.purge({ olderThan: new Date(Date.now() - 30 * 24 * 3600_000) }) };
  },
  { connection },
);
```

- **Keep `budgetMs` below the job's lock duration** (BullMQ's default `lockDuration` is 30 s), so a slow run finishes before BullMQ thinks the worker stalled.
- **`batchSize`** caps deliveries per run (default 50). At one run every 30 s, set it above your peak rate per 30 s.
- **Several workers or replicas are fine**: claiming uses `FOR UPDATE SKIP LOCKED`, so no delivery is sent twice by two workers.
- **Faster first send**: `notify(..., { inline: true })` sends right away from the web process; the worker still handles retries.
- **No BullMQ?** Anything that runs a function on a schedule works: `node-cron`, a `setInterval` in a long-running process, a Kubernetes CronJob calling a script. Missed runs lose nothing; the next run picks the work up. See [Processing and scheduling](/docs/concepts/processing/).

## 5. Deploy (Docker)

The web image and the worker image import the same Herald module and need the same environment variables (`DATABASE_URL`, `SLACK_BOT_TOKEN`, your email provider's key). Migrations run before either starts, as they already do for your app.

If you chose `migrate()` over migration files, run it as a one-off step before the new containers start, never from every container on boot:

```ts
// scripts/migrate-herald.ts
import { store } from "@/lib/notifications/herald";
await store.migrate();
process.exit(0);
```

## 6. Slack ids on your users

Slack DMs need the user's Slack member id (`U…`). Add a nullable column (`slack_user_id`) to your user table and fill it once per user, on sign-in or from a settings page, with `users.lookupByEmail`. [Set up Slack](/docs/guides/slack-setup/) has the bot scopes (`users:read`, `users:read.email`) and the lookup code.

## 7. Notify, and the inbox

Call `notify()` where the thing happens, in the same request:

```ts
await herald.notify(
  "task.assigned",
  { taskId: task.id, title: task.title, by: actor.name },
  { to: [{ id: task.assigneeId }], subject: `task:${task.id}` },
);
```

- Don't notify people about their own actions: skip the call when `actor.id === task.assigneeId`.
- `subject` tags what the notification is about. Deleting the task? ``await store.cancel({ subject: `task:${id}` })`` stops what's still queued.

For the bell, serve the inbox through your own routes, taking the recipient id from the session: the [Next.js guide](/docs/guides/nextjs-vercel/#6-the-inbox-api) has the route code and the [in-app channel](/docs/channels/in-app/) page the client side.

## Production checklist

- [ ] Herald tables in their own schema (`herald`), created by a migration or a one-off `migrate()` step.
- [ ] On Supabase: `herald` is not in the API's exposed schemas; `prepare: false` if you use the transaction pooler.
- [ ] Worker runs `processPending()` every 30 s or so, with `budgetMs` under the job lock time.
- [ ] Daily `purge`.
- [ ] `onDead` reports to your error tracker, and an admin path re-queues dead deliveries: `store.listDeliveries({ status: "dead" })` then `store.retryDelivery(id)`.
- [ ] Inbox routes take `recipientId` from the session.
- [ ] Slack bot invited to any private channel it posts to; email domain verified (SPF, DKIM, DMARC).
- [ ] Payloads are JSON-serializable (a `Date` comes back as a string).
