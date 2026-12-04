---
title: Installation
description: Install Herald.
sidebar:
  order: 1
---

```sh
npm i @useherald/core
```

Requires Node 22 or newer. Adapters are separate entry points with no extra dependencies: [`@useherald/core/postgres`](/docs/stores/postgres/), [`@useherald/core/slack`](/docs/channels/slack/), [`@useherald/core/email`](/docs/channels/email/) and `@useherald/core/memory`.

For Postgres, install the driver you already use (`pg`, Neon's serverless `Pool`, ...). Herald doesn't depend on one.
