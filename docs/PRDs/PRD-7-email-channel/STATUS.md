# PRD 7 — Status

State: **done**
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5
- [x] 2. Verify recipe facts against provider docs
- [x] 3. `src/email.ts` + `./email` subpath entry
- [x] 4. Tests
- [x] 5. Mutation check
- [x] 6. Docs pages
- [x] 7. Code review; fix findings
- [x] 8. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1 to D5 approved with defaults 2026-12-04. Implementation started at owner request while 0.6.0 (PRDs 5 and 6) awaited npm approval.
- Provider facts: Mailtrap (docs.mailtrap.io): `from`/`to[]`/`reply_to` are `{ email, name }` objects (reply_to a single object), Bearer or `Api-Token` auth, `{ success, message_ids }`, no idempotency key, 429 on rate limit. Resend (resend.com/docs): `reply_to`, `Idempotency-Key` header (24 h, 409 while in flight or on changed payload), `retry-after` seconds on 429, SDK returns `{ data, error }`. Nodemailer docs site unreadable; verified from installed nodemailer 10.3.1 + @types: `sendMail` resolves `messageId`, errors carry `responseCode` and `code` (`EENVELOPE`, `ECONNECTION`, ...), option `replyTo`. Mailpit docs schema unreadable; recipe follows SK CRM's working Mailpit call (`From {Email,Name}`, `To [...]`, `ReplyTo [...]`, `Subject`, `Text`, `HTML`). Port 8025 is Mailpit's usual default (Supabase local: 54324), not verified here.
- Plan correction: "render async HTML inside the transport" does not work (the transport never sees the payload). Docs say async renderers are not supported yet.
- Validation failures (`invalid_targets`) stay permanent even with a custom `classifyError`.
- Review fixes (code review, medium): 408, 409 and 425 are retryable by default (Resend's 409 for an idempotency key still in flight would otherwise dead-letter a mail that may have been sent); addresses must be exactly one address (lists via `,`/`;` rejected, display names with commas must be quoted, both sides of `@` non-empty); `text` must be a string and `html` a string when given; Resend docs claim qualified; recipes self-contained (`EmailTransport` import, shared `address` helper). Each fix mutation-checked.
- Mutation check: loose address check (3), no `to` validation (3), 4xx retryable (4), key not passed (1), custom classifier ignored (1), 429 not rate-limited (4); after review: loose addr-spec (9), any display name (1), no transient 4xx (3), no text check (1). All caught.

## Blockers

None. 0.6.0 (PRDs 5 and 6) is live.

## Log

- 2026-12-04: Done. PR #24 merged; released as `0.7.0` (Version Packages #25); docs deployed by Vercel from `main`.
- 2026-12-04: Implemented; code review done and its 5 code/docs findings fixed. Typecheck, lint, tests, build, docs-build green.
- 2026-12-04: PLAN.md drafted and approved (defaults). Implementation started.
