---
"@useherald/core": minor
---

Email channel.

- New `@useherald/core/email` entry: `emailChannel({ from, transport, classifyError? })`. The transport is one async function you write around any provider, SMTP library or local catcher; it receives `{ from, to, subject, text, html?, replyTo? }` plus the delivery's `idempotencyKey` and abort `signal`, and may return `{ id }` (becomes `providerId`). No provider code shipped, no dependencies. Exports `EmailMessage`, `Email`, `EmailTransport`, `EmailChannelOptions`, `defaultEmailClassify`.
- Default classification reads `status` on the thrown error: 429 is a rate limit (attempt not consumed, `retryAfterMs` honored), other 4xx go `dead` at once except 408, 409 and 425 (retried), everything else retries. `classifyError` replaces it.
- Address, `from` and `replyTo` must be exactly one address (no lists, display names with commas quoted), no field may contain CR/LF, and `text` must be a string. Checked before the transport runs; failures are permanent.
