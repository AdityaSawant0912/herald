# Herald

Storage-agnostic notification handler for Node/TypeScript.

> Pre-release. API not stable yet.

```ts
await herald.notify("lead.created", { leadId }, { to: [owner], channels: ["slack", "inapp"] });
```

Herald applies recipient preferences, renders per-channel messages, sends through channel adapters, retries failures, and records delivery state in your own database. No server, no UI, no storage of its own.

- Pluggable channels: Slack, email, in-app
- Bring your own storage (Postgres adapter first)
- Retries, idempotency keys, per-channel failure isolation
- Works on long-running servers and serverless

Published to GitHub Packages. Add to `.npmrc`:

```ini
@adityasawant0912:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```
npm i @adityasawant0912/useherald
```

Docs: see `apps/` (Astro site). Planning: `docs/`.

MIT
