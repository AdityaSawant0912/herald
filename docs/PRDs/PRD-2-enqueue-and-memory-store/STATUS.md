# PRD 2 — Status

State: **in progress** (D1 to D4 approved)
Last updated: 2026-12-01

## Checklist

- [x] 1. Owner confirms D1 to D4
- [ ] 2. `invalid_targets` error code; correct attempts wording in docs
- [ ] 3. `notify.ts` + tests
- [ ] 4. `memory.ts`
- [ ] 5. `testing/index.ts` contract suite + `memory.test.ts`
- [ ] 6. Mutation sanity check on the suite
- [ ] 7. Package entries, exports, optional peer, build check
- [ ] 8. Docs pages
- [ ] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- All six review questions approved with defaults 2026-12-01: contract suite at `/testing` with optional vitest peer; no resolver = address is recipient id; preference-suppressed channels create no rows; `claim` increments attempts; raw target outside effective channels is an error; resolver errors fail `notify()` closed.

## Blockers

None.

## Log

- 2026-12-01: PLAN.md drafted.
