---
title: HeraldError
description: Errors Herald throws.
sidebar:
  order: 8
---

```ts
class HeraldError extends Error { code: HeraldErrorCode }
```

| Code | When |
|---|---|
| `invalid_config` | `createHerald` got an unusable store, channel or event set. |
| `missing_template` | An event allows a channel but has no template for it. |
| `unknown_event` | `notify()` called with an event that isn't registered. |
| `invalid_targets` | `notify()` called with an empty `to`. |
| `channel_not_allowed` | `notify()` asked for a channel the event doesn't allow, or a raw target's channel isn't among the channels requested. |
| `not_implemented` | Reserved for features announced but not shipped. Nothing throws it today. |

Channel delivery failures are never thrown to the caller of `notify()`. They are recorded per delivery and surface through hooks.
