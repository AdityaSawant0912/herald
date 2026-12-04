---
title: Set up email
description: Pick a provider, verify your sending domain, catch mail locally, and send your first Herald email.
sidebar:
  order: 2
---

Herald's [email channel](/docs/channels/email/) sends through a small transport function you write around your provider. This guide covers everything around it: the provider account, the DNS records that keep your mail out of spam, local testing, and your first send.

## 1. Pick a provider

Any provider with an HTTP API or SMTP works. Things that matter for notifications:

- **Idempotency key support.** With one (e.g. Resend's `Idempotency-Key` header), a retried delivery is never sent twice. Without one (Mailtrap, plain SMTP), a rare duplicate is possible: see [duplicates](/docs/channels/email/#duplicates).
- **A transactional stream.** Keep notifications apart from marketing mail, so bulk-mail complaints don't hurt the mail people are waiting for.
- **Rate limits.** Herald honors a 429 and retries without using up attempts, but the [transport recipes](/docs/channels/email/#transport-recipes) show how to pass `Retry-After` through.

## 2. Verify your sending domain

Providers only send from a domain you prove you own. In your provider's dashboard, add the domain you'll send from (a subdomain like `mail.acme.com` keeps notification reputation separate from your main domain) and add the DNS records it shows you:

| Record | What it does |
|---|---|
| **SPF** (`TXT`) | Lists the servers allowed to send for your domain |
| **DKIM** (`TXT` or `CNAME`) | Lets receivers check each mail is signed by your domain |
| **DMARC** (`TXT` on `_dmarc`) | Tells receivers what to do with mail that fails SPF/DKIM. Start with `v=DMARC1; p=none;` and tighten later |
| **Return-Path / bounce** (`CNAME`, some providers) | Routes bounces back to the provider |

DNS can take minutes to hours to propagate; the dashboard shows when the domain is verified. Until then, sends fail with a 4xx (usually 403), and Herald marks those deliveries `dead` at once.

Then use an address on that domain as `from`:

```ts
emailChannel({ from: "Acme <notifications@mail.acme.com>", transport });
```

## 3. Store the API key

```sh
# .env.local
RESEND_API_KEY=re_...          # or MAILTRAP_API_TOKEN=..., SMTP_URL=smtps://user:pass@smtp.example.com
```

Give the key the narrowest permission the provider offers (send-only, one domain).

## 4. Catch mail locally with Mailpit

In development, send to [Mailpit](https://mailpit.axllent.org) instead of real inboxes: it accepts everything and shows it in a web UI.

```sh
docker run -d --name mailpit -p 8025:8025 -p 1025:1025 axllent/mailpit
# UI and HTTP API: http://localhost:8025   SMTP: localhost:1025
```

Pick the transport by environment:

```ts
const transport = process.env.NODE_ENV === "production" ? resendTransport : mailpitTransport;
```

Both are in the [transport recipes](/docs/channels/email/#transport-recipes). Running Supabase locally? It already includes Mailpit; its UI is on port 54324.

## 5. Send your first email

```ts
import { createHerald, defineEvent } from "@useherald/core";
import { memoryStore } from "@useherald/core/memory";
import { emailChannel } from "@useherald/core/email";

const herald = createHerald({
  store: memoryStore(),
  channels: { email: emailChannel({ from: "Acme <notifications@mail.acme.com>", transport }) },
  events: {
    "test.ping": defineEvent<{ name: string }>()({
      channels: ["email"],
      templates: {
        email: (p) => ({
          subject: "Herald test",
          text: `Hello ${p.name}, email from Herald works.`,
          html: `<p>Hello ${escapeHtml(p.name)}, email from Herald works.</p>`,
        }),
      },
    }),
  },
});

await herald.notify("test.ping", { name: "Ada" }, {
  to: [{ channel: "email", address: "you@example.com" }],
  inline: true,
});
```

Escape anything from a payload you put into `html`. Herald doesn't escape for you: it doesn't know which parts of your HTML are trusted.

## Troubleshooting

The transport's error message lands in the delivery's `lastError`.

| Symptom | Likely cause | Fix |
|---|---|---|
| 401 | Wrong or missing API key | Check the env var reaches the server (and the deployment) |
| 403 | Sending domain not verified, or `from` not on it | Finish step 2; use a `from` on the verified domain |
| 422 / 400 | Provider rejected the message (bad field, missing `text`) | Read the provider's message in `lastError` |
| 429 | Provider rate limit | Nothing: Herald waits and retries without using up attempts |
| Delivered, but in spam | SPF/DKIM/DMARC missing or misaligned | Check the records; send a test to [mail-tester.com](https://www.mail-tester.com) |
| `email address must be one email address…` | `resolveAddress` returned something that isn't a single address | Fix the stored address; lists like `a@x.com, b@y.com` are rejected on purpose |

Rejected mail (4xx) goes `dead` at once. After fixing the cause, re-queue with [`store.retryDelivery(id)`](/docs/api/store/).
