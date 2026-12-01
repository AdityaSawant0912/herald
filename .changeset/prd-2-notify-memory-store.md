---
"@useherald/core": minor
---

`notify()` now queues durably (preferences, address resolution, idempotency, subject). Adds `@useherald/core/memory` (in-memory Store) and `@useherald/core/testing` (`runStoreContract`, the shared Store contract suite; vitest is an optional peer). `claim` now increments `attempts`. New error code `invalid_targets`.
