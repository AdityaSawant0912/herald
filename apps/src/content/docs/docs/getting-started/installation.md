---
title: Installation
description: Install Herald.
---

Herald is published to the GitHub Packages npm registry. Tell npm where the `@adityasawant0912` scope lives, and authenticate with a GitHub token that has `read:packages`:

```ini
# .npmrc
@adityasawant0912:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```sh
npm i @adityasawant0912/useherald
```

Requires Node 20 or newer. Channel and store adapters are separate entry points (`/slack`, `/email`, `/postgres` subpaths) and arrive in later releases.
