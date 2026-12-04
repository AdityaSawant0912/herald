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

```
npm i @useherald/core
```

Docs: https://herald.adityasawant.dev (source in `apps/`). Planning: `docs/`.

MIT
