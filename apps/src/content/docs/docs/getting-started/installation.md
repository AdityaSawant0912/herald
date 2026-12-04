---
title: Installation
description: Install Herald.
---

```sh
npm i @useherald/core
```

Requires Node 22 or newer. Adapters are separate entry points with no extra dependencies: [`@useherald/core/postgres`](/docs/stores/postgres/), [`@useherald/core/slack`](/docs/channels/slack/) and `@useherald/core/memory` today; `@useherald/core/email` arrives in a later release.

For Postgres, install the driver you already use (`pg`, Neon's serverless `Pool`, ...). Herald doesn't depend on one.
