---
title: Email
description: Send transactional email through any provider, SMTP server or local mail catcher.
sidebar:
  order: 4
---

The email channel sends through a **transport**: one async function you write around whatever you already send mail with. Herald adds retries, rate-limit handling, an idempotency key and per-delivery status. It ships no provider code and has no dependencies.

New to sending email from an app? [Set up email](/docs/guides/email-setup/) covers the provider account, domain verification (SPF, DKIM, DMARC) and local testing with Mailpit.

## Setup

```ts
import { createHerald, defineEvent } from "@useherald/core";
import { emailChannel } from "@useherald/core/email";

const email = emailChannel({
  from: "Acme <notifications@acme.com>",
  transport: async (mail, ctx) => {
    // mail: { from, to, subject, text, html?, replyTo? }
    // ctx:  { idempotencyKey, signal? }
    // Send it; throw on failure; optionally return { id }.
  },
});

const herald = createHerald({
  store,
  channels: { email },
  events: {
    "lead.assigned": defineEvent<{ leadId: string; name: string }>()({
      channels: ["email"],
      templates: {
        email: (p) => ({
          subject: `Lead assigned: ${p.name}`,
          text: `${p.name} is yours. https://crm.acme.com/leads/${p.leadId}`,
          html: renderLeadAssigned(p), // optional
        }),
      },
    }),
  },
});
```

`emailChannel` throws `invalid_config` at startup if `from` isn't an address or `transport` isn't a function.

## Messages

An `email` template returns:

```ts
interface EmailMessage {
  subject: string;
  text: string;      // required: plain-text clients and deliverability
  html?: string;
  replyTo?: string;
}
```

Templates are synchronous, so render HTML with a synchronous function (string templates or a sync renderer). Async renderers, such as React Email's `render()`, are not supported yet.

## Addresses

The address is an email address string: `ada@example.com` or `Ada <ada@example.com>`. Herald never stores it; return it from `resolveAddress`:

```ts
resolveAddress: async (recipient, channel) =>
  channel === "email" ? (await db.users.find(recipient.id))?.email ?? null : recipient.id,
```

or send to a fixed mailbox with a [raw target](/docs/concepts/notifying/#raw-targets): `{ channel: "email", address: "ops@acme.com" }`.

The address, `from`, `replyTo`, subject and body are checked before the transport runs. An address must be **exactly one** address (`a@x.com, b@y.com` is rejected: many transports would send to both), quote a display name that contains a comma (`"Doe, Jane" <jane@x.com>`), and no field may contain a line break (that would let a payload inject mail headers). `text` must be a string. A failing check marks the delivery `dead` immediately.

## Errors

Throw from the transport when a send fails. By default Herald reads a `status` property on what you throw:

| Thrown | Herald does |
|---|---|
| `status: 429` | retry after the error's `retryAfterMs` (or one minute), **without** using up an attempt |
| `status` 400 to 499, except 408, 409 and 425 | `dead` immediately: the provider rejected this mail, retrying won't help |
| `status` 408, 409, 425 | retry with backoff: "not now", e.g. Resend's 409 while a request with the same idempotency key is still running |
| anything else: 5xx, network error, timeout, no `status` | retry with backoff |

So attach the HTTP status when you throw, as the recipes below do. A transport that throws plain errors is still safe (it retries) but takes `maxAttempts` to give up on a rejected mail.

If your provider's errors look different, pass `classifyError`. It replaces the default:

```ts
emailChannel({ from, transport, classifyError: (err) => ({ retryable: /* … */ true }) });
```

It must never throw. Invalid addresses and subjects stay permanent either way.

## Transport recipes

Each recipe assumes:

```ts
import type { EmailTransport } from "@useherald/core/email";

/** "Ada <ada@example.com>" → { email: "ada@example.com", name: "Ada" } */
function address(value: string) {
  const m = value.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const name = m?.[1]?.replace(/^"|"$/g, "");
  return m ? { email: m[2]!, ...(name && { name }) } : { email: value.trim() };
}
```

### Mailtrap

```ts
const transport: EmailTransport = async (mail, ctx) => {
  const res = await fetch("https://send.api.mailtrap.io/api/send", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.MAILTRAP_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: address(mail.from),
      to: [address(mail.to)],
      ...(mail.replyTo && { reply_to: address(mail.replyTo) }),
      subject: mail.subject,
      text: mail.text,
      ...(mail.html && { html: mail.html }),
    }),
    signal: ctx.signal,
  });
  if (!res.ok) throw Object.assign(new Error(`Mailtrap ${res.status}: ${await res.text()}`), { status: res.status });
  return { id: (await res.json()).message_ids?.[0] };
};
```

Mailtrap has no idempotency key: see [duplicates](#duplicates).

### Resend

Resend honors an `Idempotency-Key` header for 24 hours: a retry with the same key isn't sent again. While the first request is still running, Resend answers `409`; Herald retries that by default, and the next attempt gets the settled result.

```ts
const transport: EmailTransport = async (mail, ctx) => {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": ctx.idempotencyKey,
    },
    body: JSON.stringify({
      from: mail.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      ...(mail.html && { html: mail.html }),
      ...(mail.replyTo && { reply_to: mail.replyTo }),
    }),
    signal: ctx.signal,
  });
  if (!res.ok) {
    const retryAfter = Number(res.headers.get("retry-after"));
    throw Object.assign(new Error(`Resend ${res.status}: ${await res.text()}`), {
      status: res.status,
      ...(retryAfter > 0 && { retryAfterMs: retryAfter * 1000 }),
    });
  }
  return { id: (await res.json()).id };
};
```

With the Resend SDK instead, note that `resend.emails.send()` returns `{ data, error }` rather than throwing: throw `error` yourself.

### SMTP with nodemailer

```ts
import nodemailer from "nodemailer";

const smtp = nodemailer.createTransport(process.env.SMTP_URL);

const email = emailChannel({
  from: "Acme <notifications@acme.com>",
  transport: async (mail) => ({ id: (await smtp.sendMail(mail)).messageId }),
  // SMTP 5xx replies are permanent; 4xx and connection errors are worth retrying.
  classifyError: (err) => {
    const code = (err as { responseCode?: number } | null)?.responseCode;
    return { retryable: !(typeof code === "number" && code >= 500) };
  },
});
```

`mail` already has nodemailer's field names (`from`, `to`, `subject`, `text`, `html`, `replyTo`).

### Mailpit for local development

```ts
const transport: EmailTransport = async (mail, ctx) => {
  const res = await fetch("http://127.0.0.1:8025/api/v1/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      From: { Email: address(mail.from).email },
      To: [{ Email: address(mail.to).email }],
      ...(mail.replyTo && { ReplyTo: [{ Email: address(mail.replyTo).email }] }),
      Subject: mail.subject,
      Text: mail.text,
      ...(mail.html && { HTML: mail.html }),
    }),
    signal: ctx.signal,
  });
  if (!res.ok) throw Object.assign(new Error(`Mailpit ${res.status}: ${await res.text()}`), { status: res.status });
};
```

Pick the transport by environment, e.g. Mailpit when `NODE_ENV !== "production"`. (Supabase's local stack runs Mailpit on port 54324.)

## Duplicates

Email is [at-least-once](/docs/concepts/delivery-model/): if the provider accepts a mail and the send then times out, or the worker crashes before recording it, the retry sends it again. Providers that honor `ctx.idempotencyKey` (Resend, above, within its 24-hour window) close that gap. For the others (Mailtrap, SMTP), a rare duplicate is possible.

## Provider id

Whatever `id` the transport returns becomes the delivery's `providerId`, for matching provider logs and webhooks.

## Not yet

Attachments, CC/BCC, custom headers, bounce and complaint webhooks, and async templates are not supported yet. [Open an issue](https://github.com/AdityaSawant0912/herald/issues) if you need one.
