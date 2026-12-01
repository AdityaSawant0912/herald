---
title: Quick start
description: Send your first notification.
---

_Coming with the first usable release._ The target shape:

```ts
await herald.notify("lead.created", { leadId }, { to: [owner], channels: ["slack", "inapp"] });
```
