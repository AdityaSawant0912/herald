# PRD 1 — Status

State: **in progress** (D1–D3, Q1, Q3 approved; Store details open to CRM input)
Last updated: 2026-12-01

## Checklist

- [x] 1. Owner confirms D1–D3, Q1, Q3 (D4–D6 not objected to; CRM Store needs pending)
- [ ] 2. `types.ts`, `channel.ts`, `store.ts`, `errors.ts`
- [ ] 3. `events.ts` + inference
- [ ] 4. `herald.ts` (`createHerald`, validation, `not_implemented` stubs)
- [ ] 5. Type tests (positive + negative)
- [ ] 6. Validation tests
- [ ] 7. Docs pages (concepts + API + quick-start)
- [ ] 8. Typecheck of `*.test-d.ts` in CI
- [ ] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- D1: events declare allowed channels + templates; `notify()` narrows per call. Approved.
- D2: throwing `send` + required `classifyError`. Approved.
- D3: templates render at send time. Approved.
- Q1: at-least-once. Q3: plain TS template functions.
- Store: owner will report CRM needs later; interface is designed without them and may gain methods (pre-1.0).

## Blockers

- Owner's CRM Store requirements (non-blocking for types/Channel; may add Store methods).

## Log

- 2026-12-01: PLAN.md drafted.
