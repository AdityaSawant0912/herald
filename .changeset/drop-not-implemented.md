---
"@useherald/core": minor
---

Pre-1.0 API cleanup: `not_implemented` is removed from `HeraldErrorCode`. Nothing has thrown it since 0.6.0; code that switches over every error code drops that case. No other export changes ahead of the 1.0 freeze.
