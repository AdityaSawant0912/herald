# PRD 7 — Email channel

Depends on: PRD 6 (Slack channel, rate-limit refund; released with PRD 5 as `0.6.0`). Decisions in force: email works over **any transport** (PLAN goals); adapters live in subpath entry points and core never imports mail libraries (CLAUDE.md); adapters classify their errors (PLAN "Errors" row); Herald never stores addresses (PLAN "Addresses" row); marketing/bulk email is a non-goal.

## Goal

An app adds `email` to an event and the template's subject, text and HTML go out through whatever the app already sends mail with: an HTTP API (Mailtrap, Resend, Postmark, SES), SMTP via nodemailer, or a local catcher (Mailpit). Herald brings retries, rate-limit handling, idempotency keys and delivery state; the app brings a small transport function. Passes the channel contract suite.

First consumer check: SK CRM sends through Mailtrap's HTTP API in production and Mailpit locally, both with plain `fetch`, rendering HTML itself (`renderEmail`, synchronous). Its existing `sendEmail(message)` is already almost a transport.

## Scope

1. **`emailChannel({ from, transport, classifyError? })`** at `@useherald/core/email`.
2. **Transport = one function** the app writes (D1), with Herald's idempotency key and abort signal passed in.
3. **Default error classification** from a conventional error shape (`status`, `retryAfterMs`), overridable per app (D3).
4. **Contract suite** with a fake transport; transport recipes in docs.
5. **Docs**: email channel guide with transport recipes (Mailtrap, Resend, nodemailer/SMTP, Mailpit for local dev), error classification, duplicates; channels overview, quick start.

## Out of scope

Shipping provider transports in the package (D2). Attachments, CC/BCC, custom headers, `List-Unsubscribe` (transactional only, no marketing). Async templates (React Email's `render()` is async; render inside the transport or pre-render, documented). Digests (Q2, later). Bounce/complaint webhooks and suppression lists (inbound, same as Q4). Per-recipient `from`.

## Proposed design (review these)

### D1. Transport is a function

```ts
import { emailChannel } from "@useherald/core/email";

const email = emailChannel({
  from: "SK CRM <notifications@example.com>",
  transport: async (mail, ctx) => {
    const res = await fetch("https://send.api.mailtrap.io/api/send", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.MAILTRAP_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ from: { email: "notifications@example.com" }, to: [{ email: mail.to }], subject: mail.subject, text: mail.text, html: mail.html }),
      signal: ctx.signal,
    });
    if (!res.ok) throw Object.assign(new Error(`Mailtrap ${res.status}: ${await res.text()}`), { status: res.status });
    return { id: (await res.json()).message_ids?.[0] };
  },
});
```

```ts
export interface Email {
  from: string;          // from the channel config
  to: string;            // the delivery's address
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}
export type EmailTransport = (
  mail: Email,
  ctx: { idempotencyKey: string; signal?: AbortSignal },
) => Promise<{ id?: string } | void>;
```

- A function, not an interface with one method: fewest concepts, and any SDK fits in a few lines.
- `ctx.idempotencyKey` is stable per delivery; transports whose provider supports one (e.g. Resend's `Idempotency-Key` header) pass it through and get no duplicates on retry.
- `providerId` = the returned `id`, if any.

### D2. No provider transports in the package

Every provider needs its own request shape, auth and error format, and each one shipped is API surface to maintain and test live. The docs carry copy-paste recipes instead (Mailtrap, Resend, nodemailer for SMTP, Mailpit for local). Add a shipped transport when a second real app needs the same one.

- Alternative: ship `resendTransport` / `mailtrapTransport` over `fetch` (still zero deps). Rejected for now: one consumer, and it already has its transport code.

### D3. Error classification

The channel classifies; the transport just throws. Default `classifyError`:

| Thrown | Class |
|---|---|
| `HeraldError("invalid_targets")` (bad address) | permanent |
| anything with `status: 429` | retryable, `rateLimited`, `retryAfterMs` from the error's `retryAfterMs` if present |
| anything with `status` 400 to 499 | permanent |
| anything else (5xx, network, timeout, unknown) | retryable |

So a transport that does `throw Object.assign(err, { status })` gets correct behavior for free (the recipes do), and a transport that throws plain errors is retried (safe default). Apps with an SDK error shape pass `classifyError` to override; it replaces the default entirely.

- Alternative: transports classify themselves (return a typed result). More ceremony for every transport.

### D4. Message and address

```ts
export interface EmailMessage {   // what an `email` template returns
  subject: string;
  text: string;          // required: deliverability and plain-text clients
  html?: string;
  replyTo?: string;
}
```

- **Address = an email address string**, from `resolveAddress` (Herald never stores it) or a raw target `{ channel: "email", address: "ops@example.com" }`. Display-name form (`Ada <ada@example.com>`) passes through; the transport formats it.
- Validation: non-empty string containing `@` and no CR/LF (header injection guard, since some transports build raw headers). Anything else → `invalid_targets`, permanent. Same check on `from` at construction (`invalid_config`) and on `replyTo` at send.
- Subject with CR/LF is a template bug: rejected the same way (permanent).

### D5. Testing

- `runChannelContract` with a fake transport that records mails (`delivered`); a second run with a fake that dedupes on `idempotencyKey` and `dedupes: true`, proving the key reaches the transport.
- Unit: mail shape passed to the transport (from, to, optional fields omitted when absent), `providerId`, signal pass-through, every D3 row, custom `classifyError`, every D4 validation.
- End to end: event with `email` via `processPending` and `inline: true`; a 429 from the transport is refunded (reuses PRD 6 path); a 422 goes dead.
- Live: none in this repo (no shipped transports). The CRM wiring in PRD 8 is the real-provider test.

### Duplicates (documented)

At-least-once: a crash or timeout after the provider accepted the mail re-sends it, unless the provider honors the idempotency key. Docs list which recipe providers support one.

## Deliverables

```
src/email.ts                   emailChannel, EmailMessage, Email, EmailTransport, EmailChannelOptions
tsup.config.ts, package.json   ./email entry + export
test/email.test.ts             contract (plain + deduping fake), classification, validation, mail shape, end to end
apps/src/content/docs/docs/
  channels/email.md            setup, transport function, recipes (Mailtrap, Resend, nodemailer, Mailpit), errors, rendering HTML (incl. async React Email), duplicates
  channels/overview.md         email → available
  getting-started/quick-start.md, installation.md
.changeset/*.md                minor
```

## Tasks

1. Owner confirms D1 to D5.
2. Verify recipe facts against provider docs: Mailtrap send API shape and errors, Resend `Idempotency-Key` and 429 behavior, nodemailer `sendMail` result/errors, Mailpit `/api/v1/send`.
3. `src/email.ts` + subpath entry.
4. Tests.
5. Mutation check: drop address validation, treat 4xx as retryable, drop key pass-through, ignore custom `classifyError`.
6. Docs pages.
7. Code review; fix findings.
8. Changeset (minor), PR, CI green, release, docs deployed.

## Acceptance criteria

- An event with `email` sends via `processPending` and `inline: true` through an app-supplied transport.
- 4xx → `dead` on first try; 429 → refunded retry; 5xx/network → backoff; custom `classifyError` replaces the default.
- Bad address, `from`, `replyTo` or subject (CR/LF) rejected before reaching the transport.
- `emailChannel` passes `runChannelContract`; the idempotency key reaches the transport.
- Main entry does not import `email.ts`; core still zero runtime deps. Docs published; released and deployed.

## Review questions

1. **D1**: transport is a single async function `(mail, ctx) => { id? }`?
2. **D2**: no provider transports shipped, recipes in docs only (Mailtrap, Resend, nodemailer, Mailpit)?
3. **D3**: default classification from `err.status` (429 rate-limited, 4xx permanent, else retry), overridable by `classifyError`?
4. **D4**: message `{ subject, text, html?, replyTo? }`, text required; address = email string, CR/LF rejected?
5. **Async templates** stay out (render HTML synchronously, or inside the transport)?

## Risks

- **Plain-error transports retry 4xx errors** until `maxAttempts`: safe (no lost mail) but slow to dead-letter. Recipes attach `status`; docs explain.
- **No shipped transport = untested provider code** lives in apps. Accepted (D2); PRD 8 exercises Mailtrap for real.
- **Duplicates** with providers lacking idempotency keys (Mailtrap, SMTP). Inherent; documented.
