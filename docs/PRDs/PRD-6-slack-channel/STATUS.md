# PRD 6 — Status

State: **done**
Last updated: 2026-12-04

## Checklist

- [x] 1. Owner confirms D1 to D5 (and Q4 = later)
- [x] 2. Verify Slack API facts against Slack docs
- [x] 3. Rate-limit attempt refund: `ErrorClass.rateLimited`, `refundAttempt`, engine, contract case, memory + Postgres
- [x] 4. `src/slack.ts` + `./slack` subpath entry
- [x] 5. Tests: contract, classification, request shape, engine 429 path
- [x] 6. Live smoke test (owner ran it 2026-12-04: both pass, message received)
- [x] 7. Mutation check
- [x] 8. Docs pages
- [x] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1 to D5 approved with defaults 2026-12-04; Q4 = later. Implementation started at owner request while the PRD 5 release (Version Packages PR #22) was still open.
- Slack docs check (docs.slack.dev, 2026-12-04): 429 + `Retry-After` in seconds; transient codes per docs are `internal_error`, `fatal_error`, `service_unavailable`, `request_timeout`, `team_added_to_org`, `org_login_required`; `rate_limited` exists beside `ratelimited`, both treated as rate limits. `msg_too_long` does not exist (plan's example list was wrong). A `U…` address posts to the app's DM (response carries the `D…` id). JSON body with `charset=utf-8` is accepted.
- Retryable allow-list also covers `invalid_response` (non-JSON body) and any HTTP 5xx. Errors that aren't a `SlackError` (network, abort) are retryable.
- A 429 is always classified `ratelimited` regardless of body. `Retry-After` missing, empty, junk or negative → engine backoff; `0` is honored.
- Rate-limit refund: the engine skips the `maxAttempts` check for a rate-limited retry and sends `refundAttempt: true`; stores decrement `attempts` (floor 0) only on rows still `sending`. Ceiling marked with `ponytail:` in `process.ts`.
- Review fixes (code review, medium): a rate limit without `Retry-After` waits a fixed 60 s (a refunded attempt never grows backoff, so it would otherwise retry at `baseMs` forever); `retryAfterMs` capped at one day in the engine (a huge `Retry-After` made an invalid Date); a non-JSON response is `invalid_response` (transient) only for 2xx, otherwise `http_<status>` (non-JSON 4xx now permanent); Slack's `response_metadata.messages` appended to the error message (reaches `lastError`). Capping at `retry.maxMs` was tried and rejected: it broke the documented "Retry-After is honored exactly" contract. Each fix mutation-checked.
- Docs use channel ids instead of `#names` in raw-target examples.
- Mutation check: no refund in memory (1 failure) / Postgres (1), engine ignoring `rateLimited` (1), `not_in_channel` made retryable (2), `Retry-After` ignored (2), 5xx made permanent (1): all caught.

## Blockers

None.

## Log

- 2026-12-04: Owner ran the live smoke test against a real workspace: post returns `channel:ts`, unknown channel classified permanent, message received.
- 2026-12-04: Done. PR #23 merged; released in `0.6.0` with PRD 5; docs deployed by Vercel from `main`.
- 2026-12-04: Implemented locally: 188 tests pass (50 skipped: real-Postgres and live Slack suites), typecheck, lint, build, docs-build green. Code review done; 4 code findings fixed, 192 tests pass.
- 2026-12-04: PLAN.md drafted and approved (defaults). Implementation started.
