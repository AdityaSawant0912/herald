---
"@useherald/core": minor
---

Slack channel and rate-limit-aware retries.

- New `@useherald/core/slack` entry: `slackChannel({ token })` posts via `chat.postMessage` over the platform `fetch` (no Slack SDK). Message `{ text, blocks?, threadTs? }`; address is a Slack conversation id (`C…` channel or `U…` user DM). Exports `SlackMessage` and `SlackError`.
- Slack errors are classified: 429 honors `Retry-After`; transient codes and 5xx retry; every other Slack error (bad token, missing scope, bot not in channel, …) goes `dead` at once with the code in `lastError`.
- `ErrorClass.rateLimited`: a rate-limited retry no longer counts toward `maxAttempts`, so a burst of 429s delays deliveries instead of dead-lettering them.
- Store contract: `DeliveryResult` `retry` gains `refundAttempt?: boolean`; `recordResult` must then decrement `attempts` (never below 0). Memory and Postgres stores do. Custom Store adapters must implement it to pass the contract suite. No schema change.
- Engine: a rate-limited retry with no `retryAfterMs` waits one minute; any `retryAfterMs` is capped at one day.
