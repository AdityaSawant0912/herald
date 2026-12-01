# PRD 2 — Status

State: **done**
Last updated: 2026-12-01

## Checklist

- [x] 1. Owner confirms D1 to D4
- [x] 2. `invalid_targets` error code; correct attempts wording in docs
- [x] 3. `notify.ts` + tests
- [x] 4. `memory.ts`
- [x] 5. `testing/index.ts` contract suite + `memory.test.ts`
- [x] 6. Mutation sanity check on the suite
- [x] 7. Package entries, exports, optional peer, build check
- [x] 8. Docs pages
- [x] 9. Changeset, PR, CI green, release, docs deployed

## Decisions made during work

- All six review questions approved with defaults 2026-12-01: contract suite at `/testing` with optional vitest peer; no resolver = address is recipient id; preference-suppressed channels create no rows; `claim` increments attempts; raw target outside effective channels is an error; resolver errors fail `notify()` closed.

- Purge clarification found while writing the memory store: notifications are removed only if older than `olderThan` AND left with no deliveries (not merely no deliveries, which would delete brand-new empty notifications). Docs and contract updated.
- `nextAttemptAt = null` means due immediately for `pending` rows (avoids clock skew between app and DB).
- Mutation check: removing lease-expiry reclaim, removing the recordResult sending-guard, and removing the attempts increment each fail the contract suite (1, 1 and 5 tests). Memory store restored afterwards.
- Verified: `dist` has `index`, `memory`, `testing`; vitest is imported only by `testing.js`; no runtime dependencies; no `node:` imports; built package loads via its own subpath exports.

## Blockers

None.

## Log

- 2026-12-01: DONE. PR #13 merged, Version Packages #14 merged, `@useherald/core@0.3.0` published with provenance. First release where the `RELEASE_TOKEN` PAT worked: the release PR was authored by the owner and CI ran on it automatically.

- 2026-12-01: PLAN.md drafted.
