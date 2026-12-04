# PRD 8 — CRM integration, docs, 1.0

Depends on: PRD 7 (email channel, `0.7.0`). All three first-party channels, both stores and the setup guides are shipped. Decisions in force: Herald stays CRM-agnostic (PLAN "Subject" row); Q2 digests and Q4 inbound actions default to later; docs ship with code.

## Goal

Prove Herald in its first real app, SK CRM, then freeze the API as **1.0**. Everything the CRM integration teaches us lands before the freeze: a missing driver shim, an awkward API, an unclear doc. After 1.0, breaking changes need a major.

## What the CRM looks like (surveyed 2026-12-04)

- Next.js 16 App Router, Drizzle ORM over **postgres.js** (the `postgres` package, not `pg`), Postgres on **Supabase** (Supabase used for Auth and Storage; the database is plain Postgres to Drizzle).
- A **BullMQ worker** (`worker.ts`) with job schedulers (`lib/jobs/schedules.ts`); deploys as Docker images, not Vercel.
- Email through **Mailtrap** in production and **Mailpit** locally, via its own `lib/email/send.ts` (`fetch`, no SDK), HTML from a synchronous `renderEmail`.
- An activity feed (`lib/activity`) with task, comment, lead and submission events; **no notification system** yet, no Slack integration, no Slack ids on `users`.
- Its own PRD process (`docs/prds/NNN-*`), Sentry, its own review conventions.

## Scope

Two parts, two repos.

**Part A, Herald (this repo), gates 1.0:**

1. **postgres.js support** (D1): Herald's `Queryable` is `pg`-shaped; postgres.js returns rows as an array. Close the gap and prove it with the Store contract suite on postgres.js in CI.
2. **API review before the freeze** (D3): walk every export; fix or remove anything we'd regret at 1.0.
3. **Integration guide** for a long-running app: existing Postgres via Drizzle or postgres.js, a queue worker (BullMQ) scheduling `processPending()`, Docker deploy, Supabase specifics (D2). Complements the Next.js + Vercel guide.
4. **README** rewritten for the npm page.
5. **Docs domain** (Q7 leftover): `site` in `astro.config.mjs` is still the `useherald.dev` placeholder.
6. **1.0.0** release (major changeset), docs deployed.

**Part B, SK CRM (its repo, its own PRD):** wire Herald in. Written as a CRM PRD (`docs/prds/033-notifications`) following the CRM's conventions, planned here only far enough to know what Herald must provide:

- Herald tables via a Drizzle migration in a dedicated **`herald` schema** (D2).
- `users.slack_user_id` column, filled by `users.lookupByEmail` on sign-in or from settings.
- `lib/notifications/herald.ts`: store, channels (in-app, Slack, email over the existing `sendEmail`), events, `resolveAddress`.
- A BullMQ scheduled job running `processPending()` every 30 s, plus a daily `purge`.
- In-app bell: inbox route + badge/list component.
- First events (D4).

## Out of scope

Digests (Q2), Slack buttons and other inbound actions (Q4), notification preference UI in the CRM (Herald's `resolvePreferences` is ready when the CRM wants it), multi-tenancy, `sendAt`, new Store methods beyond what the CRM integration proves it needs.

## Proposed design (review these)

### D1. postgres.js: document a 3-line shim, test it in CI

```ts
import postgres from "postgres";
import { postgresStore } from "@useherald/core/postgres";

const sql = postgres(process.env.DATABASE_URL!);
const store = postgresStore({ db: { query: async (text, values) => ({ rows: await sql.unsafe(text, values as never[]) }) } });
```

- Add `postgres` as a dev dependency and run the Store contract suite through this shim against the CI Postgres service (the same job that runs the `pg` suite). Fix whatever it surfaces (bigint/`count` typing, jsonb parameter handling, `Date` parsing).
- Supabase pooler note: transaction-mode pooling (port 6543) needs `postgres(url, { prepare: false })`; `migrate()` should run over a session connection (5432).
- Alternative: ship `postgresJsStore(sql)` or accept both shapes in `postgresStore`. Rejected unless the shim turns out to need more than a few lines: one documented line beats a second public function to keep forever.

### D2. Integration guide: "Add Herald to an existing app"

A second deploy guide, shaped like the CRM but CRM-agnostic:

- Herald tables in their own Postgres schema (`postgresStore({ schema: "herald" })`), migrated through the app's migration tool with `postgresSchemaSql()` (Drizzle custom migration shown).
- **Supabase**: keep Herald out of `public`. PostgREST exposes `public` to the anon key, so Herald tables there would be readable through the REST API unless RLS is set up. A separate schema that isn't in the exposed list avoids it entirely.
- postgres.js and Drizzle (D1 shim; reuse the app's `sql` client).
- `processPending()` as a BullMQ repeatable job (every 30 s) and `purge` daily; equivalent for any queue/cron.
- Email transport wrapping an existing `sendEmail` helper; Mailpit locally.
- Slack ids on the user table.

### D3. Pre-1.0 API changes

Breaking changes are free now and expensive after. Proposed:

- **Remove `not_implemented` from `HeraldErrorCode`**: reserved since PRD 5, thrown nowhere.
- Keep everything else as is. Walk-through of every export (main, `/memory`, `/postgres`, `/slack`, `/email`, `/testing`) recorded in STATUS, with anything the CRM integration finds awkward added here before release.
- `"engines": { "node": ">=22" }` stays.
- Changeset: **major** (1.0.0), with release notes summarizing the 0.x line and the stability promise (semver from here; Store contract changes are breaking).

### D4. First CRM events

Proposal (owner picks; each is a few lines once Herald is wired):

| Event | Channels | Recipients |
|---|---|---|
| `task.assigned` | in-app, Slack DM, email | the new assignee (not the person assigning) |
| `task.commented` | in-app, Slack DM | the assignee, unless they wrote the comment |
| `lead.assigned` | in-app, Slack DM | the lead owner |
| `submission.received` | Slack channel (raw target) | a sales channel |
| `task.behind_schedule` | in-app | the assignee (from the existing `behind-schedule` job) |

`subject` = `task:<id>` / `lead:<id>`, so deleting a task can `cancel({ subject })` what's still queued.

### D5. 1.0 gate

1.0 is released when the CRM integration runs on the CRM's **staging** environment with all D4 events delivering on all three channels for a few days, and every Herald issue it surfaced is fixed. Not gated on the CRM's production release (its schedule is the client's).

## Deliverables

Herald:

```
package.json                   devDependency postgres
test/postgres.test.ts          Store contract via postgres.js shim (CI service)
src/errors.ts                  drop not_implemented (D3)
apps/src/content/docs/docs/
  guides/existing-app.md       D2 guide
  stores/postgres.md           postgres.js section, Supabase pooler note
  api/errors.md                not_implemented removed
apps/astro.config.mjs          real site URL (Q7)
README.md                      rewritten
.changeset/*.md                major (1.0.0)
```

SK CRM: its own PRD folder and PR(s), per its conventions.

## Tasks

1. Owner confirms D1 to D5, the D4 event list, and the docs domain (Q7).
2. postgres.js shim + contract suite in CI; fix what it finds.
3. Integration guide (D2), Postgres page update.
4. CRM: write `docs/prds/033-notifications` (PLAN, STATUS) in the CRM repo; owner reviews there.
5. CRM: implement on a CRM branch against the published `0.x`; deploy to staging.
6. Feed back: every Herald issue found in 5 fixed here (patch/minor releases), CRM bumped.
7. D3 API walk-through; remove `not_implemented`.
8. README; site URL.
9. Code review; fix findings.
10. Major changeset, PR, CI green, release 1.0.0, docs deployed.

## Acceptance criteria

- Store contract passes on `pg`, PGlite and postgres.js in CI.
- The CRM sends every D4 event on staging through in-app, Slack and email, delivery state visible in its database; `processPending` runs from its worker.
- Integration guide and README published; docs on the real domain.
- `@useherald/core@1.0.0` on npm; no `not_implemented` in the types.

## Review questions

1. **D1**: postgres.js via a documented shim (not a new export), tested in CI?
2. **D2**: dedicated `herald` schema for the CRM, and the Supabase warning in the guide?
3. **D3**: remove `not_implemented` at 1.0; anything else you want changed before the freeze?
4. **D4**: which CRM events, which channels? (Table above is a proposal.)
5. **D5**: 1.0 after a few days green on CRM staging, not CRM production?
6. **Q7**: what's the docs domain? (`useherald.dev` placeholder today.)
7. CRM work: OK to plan it as a CRM PRD in the CRM repo, following its process, with its own review?

## Risks

- **CRM priorities**: the CRM has several PRDs in flight; the integration competes with them. Mitigation: Part A doesn't wait for Part B except the 1.0 gate.
- **Driver surprises** in postgres.js (type parsing, parameter typing): the contract suite in CI is meant to surface them early.
- **Supabase pooling**: prepared statements over a transaction pooler fail at runtime, not at startup. The guide and the CRM plan call it out.
- **Freeze regret**: something awkward found after 1.0 needs a major. D5 makes staging use the last pre-freeze check.
