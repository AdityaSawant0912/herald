# Herald — Project Plan

Project-level context. Per-PRD scope lives in `docs/PRDs/PRD-N-*/PLAN.md`.
Progress lives in `docs/STATUS.md` (project) and each PRD's `STATUS.md`.
Source problem statement: Claude Doc "Herald — Problem Statement" (2026-12-01). Where this file and the doc differ, the doc wins on *what*, this file wins on *how we build*.

## What Herald is

`@useherald/core` — storage-agnostic notification handler for Node/TypeScript. App calls `notify(event, payload, targets)`. Herald applies recipient preferences, renders per-channel messages, sends through channel adapters, retries, and records delivery state in the app's own DB through a `Store` adapter.

Owns no database, runs no server, has no UI. First consumer: SK CRM.

## Goals (v1)

- One API: `notify(event, payload, targets)`.
- Pluggable `Channel` interface. First-party: Slack, email (any transport), in-app.
- Bring-your-own storage via `Store` interface. v1 ships Postgres only.
- Channels fail independently; per-delivery status.
- Retries with backoff; idempotency keys (never send twice on retry).
- Same API on long-running server and serverless.
- Typed events (names + payloads checked at compile time).
- Zero runtime deps in core. Adapters are separate entry points.

## Non-goals

Hosting/infra/dashboard UI, message queue/broker, storing users/recipients/preferences, marketing/bulk email, visual template editor.

## Locked decisions

| Area | Decision |
|---|---|
| Routing | App owns it: which events, which channels, which recipients. |
| Preferences | App owns *data*; Herald owns *enforcement* via optional `resolvePreferences(recipients, event)`. Preferences only narrow, never add. `priority: "critical"` bypasses. |
| Resolver calls | Once per `notify()`, recipients batched. Checked at queue time; stored record holds final channels. No caching in Herald. |
| Addresses | `resolveAddress(recipient, channel)` hook. Raw targets (Slack channel) allowed. Herald never stores addresses. |
| Runtime | No in-memory state between calls. Host schedules `processPending()`. Bounded batch size + time budget. Honor 429 `Retry-After`. Inline send allowed for low-stakes events. |
| Store | Herald defines `Store`; ships adapter per DB type. v1 Postgres only (`FOR UPDATE SKIP LOCKED`). |
| Errors | Each channel adapter classifies errors: temporary (retry) vs permanent (dead). |
| Idempotency | Optional key on `notify()`; Herald generates one if absent. |
| In-app | A channel, plus `inbox.list()` / `inbox.markRead()`. |
| Templates | Missing template for a targeted channel = startup error. |
| Observability | Hooks `onSent` / `onFailed` / `onDead` + injectable logger. |
| `notify()` return | Notification ID once queued. Channel failures never reach caller. |
| Subject | Notifications carry an optional opaque `subject` (e.g. `lead:42`), a plain indexed column outside the idempotency key. Enables `cancel({ subject })` and subject-filtered `listDeliveries`. Herald stays CRM-agnostic. |
| Store ops | `listDeliveries`, `retryDelivery`, `cancel`, `purge` and inbox count/mark-all are in the Store contract (CRM requirements). `inboxDelete`, `getAttempts`, `countByStatus` deferred until asked. |
| Deferred | `sendAt`, multi-tenancy, event schema versioning. |

## Open questions (block the PRD noted)

| # | Question | Blocks |
|---|---|---|
| Q1 | **Decided 2026-12-01: at-least-once** (lease-based claim + per-delivery idempotency key passed to the provider). A crash after provider accept but before record can duplicate; documented honestly. | PRD 3 |
| Q2 | Digests/batching in v1? | PRD 3 |
| Q3 | **Decided 2026-12-01: plain TypeScript functions.** No template language. | PRD 1 |
| Q4 | Inbound actions (Slack buttons, mark-read) in v1? | PRD 6 |
| Q5 | Package layout: single package with subpath exports (doc wording: `@useherald/core/slack`) vs vantage-style separate package per adapter | PRD 0 |
| Q6 | Resolved: publish to npmjs.com as `@useherald/core` (single package, subpath exports). Needs the npm org `@useherald` owned by us. Publishing via npm trusted publishing (OIDC), no token | PRD 0 |
| Q7 | Docs hosting + domain (optimus uses a personal-domain subdomain placeholder) | PRD 0 (deploy-on-release), needed before first feature release |

Defaults if unanswered: Q2 later, Q4 later, Q5 single package, Q6 resolved, Q7 must be answered before the first feature release (PRD 1+), since docs deploy with each release.

## Repo conventions

- Reference repo: `R:\vantage` (CI, changesets, tsup/vitest/tsconfig setup, `packages/adapter-postgres` as store-adapter shape).
- pnpm, Node 24, TypeScript 5.9, tsup (ESM), vitest, eslint (typescript-eslint), changesets.
- Adapter contract tests: one shared suite every `Store` and `Channel` adapter must pass.
- Core never imports infra clients (`pg`, Slack SDK, etc.).
- Docs site: Astro + Starlight in `apps/` (same shape as `R:\optimus\apps`: standalone npm project, outside the root pnpm package, `src/content/docs/docs/**` so pages serve at `/docs/*`, custom, polished marketing landing page at `/`). Distinct from `docs/` (internal planning: PLAN, STATUS, PRDs).
- **Docs ship with the code, never later.** Any PR that adds or changes user-facing behavior includes its docs (pages under `apps/src/content/docs/docs/`: guide, concepts, API reference as relevant) in the same PR. Docs deploy in the same release as the package. No "docs follow-up" PRs; a PR without its docs is not mergeable. Applies to every PRD from 1 on.

## PRD method

- One folder per PRD: `docs/PRDs/PRD-N-<slug>/` with mandatory `PLAN.md` and `STATUS.md`.
- Each PRD builds on the one before; do not start PRD N+1 until PRD N is `done` in `docs/STATUS.md`.
- PRD `PLAN.md`: goal, scope, out of scope, deliverables, tasks, acceptance criteria, depends-on.
- PRD `STATUS.md`: state, task checklist, decisions made during work, blockers, log.
- Done = acceptance criteria met, CI green, changeset added if a published package changed, **and docs for everything the PRD added are written, building, and deployed with the release**. Every PRD `PLAN.md` lists its docs pages as deliverables.

## PRD roadmap

| PRD | Slug | Outcome |
|---|---|---|
| 0 | repo-setup | Repo scaffold, CI, release via changesets, empty publishable package, Astro Starlight docs site skeleton + CI build |
| 1 | core-contracts | Types and interfaces: `Channel`, `Store`, typed events, config, errors, `createHerald()` shell |
| 2 | enqueue-and-memory-store | `notify()`: validate, resolve prefs + addresses, idempotency, persist. In-memory `Store` + `Store` contract-test suite |
| 3 | processing-engine | `processPending()`, rendering, per-channel send, retry/backoff, error classification, rate limits, lifecycle hooks, inline send |
| 4 | postgres-store | `@useherald/core/postgres` adapter, migrations, `SKIP LOCKED` claiming, passes contract suite |
| 5 | in-app-channel | In-app channel + `inbox.list()` / `inbox.markRead()` |
| 6 | slack-channel | Slack adapter, 429 handling |
| 7 | email-channel | Transport-agnostic email adapter |
| 8 | crm-integration-and-docs | SK CRM wired to Slack + email + in-app; real-app integration guide, docs polish pass, README; 1.0 release (docs already shipped per PRD) |

Roadmap is a draft. Re-cut after PRD 1 if contracts shift scope.
