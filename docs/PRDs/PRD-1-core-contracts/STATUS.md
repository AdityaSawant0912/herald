# PRD 1 — Status

State: **in review** (implemented; PR open, then changeset release) (D1–D3, Q1, Q3 approved; Store details open to CRM input)
Last updated: 2026-12-01

## Checklist

- [x] 1. Owner confirms D1–D3, Q1, Q3 (D4–D6 not objected to; CRM Store needs pending)
- [x] 2. `types.ts`, `channel.ts`, `store.ts`, `errors.ts`
- [x] 3. `events.ts` + inference
- [x] 4. `herald.ts` (`createHerald`, validation, `not_implemented` stubs)
- [x] 5. Type tests (positive + negative)
- [x] 6. Validation tests
- [x] 7. Docs pages (concepts + API + quick-start)
- [x] 8. Type tests run via existing `pnpm typecheck` (tsc checks `@ts-expect-error`); no separate `*.test-d.ts` needed
- [ ] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1: events declare allowed channels + templates; `notify()` narrows per call. Approved.
- D2: throwing `send` + required `classifyError`. Approved.
- D3: templates render at send time. Approved.
- Q1: at-least-once. Q3: plain TS template functions.
- `EventDef` carries the template map type `T` (third generic) so `createHerald` can compare each template's return type to the channel's message type. Without it the type was erased to `unknown`.
- `createHerald` checks events with `events: Ev & { [E in keyof Ev]: Conform<Ev[E], Ch> }`. Error messages on a mismatch are verbose but point at the offending event.
- `notify()` already does the cheap `unknown_event` / `channel_not_allowed` checks before throwing `not_implemented`.
- Store: owner will report CRM needs later; interface is designed without them and may gain methods (pre-1.0).

## Blockers

- Owner's CRM Store requirements (non-blocking for types/Channel; may add Store methods).

## Log

- 2026-12-01: PLAN.md drafted.
