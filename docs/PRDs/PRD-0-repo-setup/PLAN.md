# PRD 0 — Repo Setup

Depends on: none. Reference: `R:\vantage` (`.github/workflows`, `.changeset`, `packages/config`).

## Goal

Empty but fully wired repo: build, typecheck, lint, test, CI, and automated npm release via changesets. After this PRD, shipping code in PRD 1+ needs no tooling work.

## Scope

- Package: `@adityasawant0912/useherald` on GitHub Packages (npm registry `npm.pkg.github.com`), ESM, built with tsup.
- Tooling: pnpm, TypeScript, tsup, vitest, eslint + typescript-eslint, changesets.
- CI on PR + push to main. Release workflow on push to main.
- Repo hygiene: LICENSE (MIT), README stub, `.gitignore`, `.npmrc`, `CLAUDE.md`.
- Docs site skeleton: Astro + Starlight in `apps/`, modeled on `R:\optimus\apps` (standalone npm project, `@astrojs/starlight`, `/docs/*` subpath via `src/content/docs/docs/`, landing page at `/`). Docs content is stubs only, but the **landing page is real**: hero (tagline + `npm i useherald` copy button), the `notify()` snippet, channel/store pluggability, "how it works" flow (event → preferences → render → channels → delivery log), feature grid from the Goals list, links to docs and GitHub. Responsive, dark/light, accessible, no placeholder lorem.
- Placeholder `src/index.ts` + one smoke test, so every pipeline step runs for real.

## Out of scope

Any Herald logic. Docs content beyond stubs. Docs hosting/deploy (Q7, PRD 8). Postgres service in CI (added in PRD 4). Adapter subpath entries (added by the PRD that creates each).

## Decisions to confirm first (Q5, Q6)

- **Q5 layout.** Default: single package, no workspace. Subpath exports (`useherald/postgres`, `/slack`, `/email`) added as tsup entries by later PRDs. Alternative: pnpm workspace with a package per adapter like vantage; more config, buys independent versioning. Switch only if answered.
- **Q6 resolved.** Publish via GitHub Packages (npm registry), so the name is scoped to the owner: `@adityasawant0912/useherald`. Consumers need an `.npmrc` scope mapping plus a token with `read:packages`, even for a public package. Documented in the install page and README.

## Deliverables

```
.github/workflows/ci.yml
.github/workflows/release.yml
.changeset/config.json
src/index.ts
test/smoke.test.ts
apps/package.json  apps/astro.config.mjs  apps/tsconfig.json
apps/src/content.config.ts
apps/src/pages/index.astro  (+ components under apps/src/components/)
apps/src/styles/global.css
apps/src/content/docs/docs/index.mdx
apps/src/content/docs/docs/getting-started/{installation,quick-start}.md
eslint.config.js
tsconfig.json
tsup.config.ts
vitest.config.ts
package.json
.gitignore  .npmrc  LICENSE  README.md  CLAUDE.md
```

## Tasks

1. `git init`, default branch `main`, create GitHub remote.
2. Resolve Q5/Q6. Record result in `STATUS.md`.
3. `package.json`: name `@adityasawant0912/useherald`, `publishConfig.registry: https://npm.pkg.github.com`, `repository`, `type: module`, `exports` (`.` with types + import), `files: ["dist"]`, `engines`, pinned `packageManager`, `sideEffects: false`, `publishConfig.access: public`, scripts `build`, `dev`, `test`, `typecheck`, `lint`, `changeset`, `release`.
4. `tsconfig.json`: strict, `noUncheckedIndexedAccess`, ESM resolution, `noEmit`.
5. `tsup.config.ts`: entry `src/index.ts`, ESM, dts, sourcemap, clean.
6. `vitest.config.ts` and `eslint.config.js` (flat config, typescript-eslint).
7. Placeholder export + smoke test.
8. Changesets: `config.json` (`access: public`, `baseBranch: main`).
9. `ci.yml`: checkout → pnpm setup → Node 24 + pnpm cache → `pnpm install --frozen-lockfile` → build → typecheck → lint → test. Test matrix Node 20 + 24.
10. `release.yml`: on push to main → build → `changesets/action@v1` with `publish: pnpm release`. Auth: built-in `GITHUB_TOKEN` as `NODE_AUTH_TOKEN`, `setup-node` with `registry-url` + `scope`. Permissions `contents: write`, `pull-requests: write`, `packages: write`. No npm token.
11. `CLAUDE.md`: PRD method, hard constraints (core zero deps, no infra clients in core), "read docs/PLAN.md and docs/STATUS.md first", how to add a changeset.
12. `README.md` stub: what it is, "pre-release", link to docs.
13. Repo setting: Actions workflow permissions read/write + allow Actions to create PRs. Branch protection on `main`: require CI.
14. Dry run: `pnpm pack`, inspect tarball (only `dist`, README, LICENSE, package.json).
15. Docs site: copy `R:\optimus\apps` config shape (not `node_modules`, `dist`, demo components); set `title: 'Herald'`, GitHub link, `site` placeholder (Q7); sidebar groups Getting Started / Core Concepts / Channels / Stores / API Reference; stub pages; build the landing page (see Scope; use the `impeccable` / `designer` skills for design, Tailwind v4 like optimus); `.gitignore` `apps/dist`, `apps/.astro`. `cd apps && npm install && npm run build` passes.
16. `ci.yml`: add `docs-build` job (Node 24, npm cache on `apps/package-lock.json`, `npm ci`, `npm run build`, `working-directory: apps`), same as optimus.
16b. Docs deploy: `release.yml` (or a `docs.yml` triggered by the release) publishes `apps/dist` to the chosen host in the same release as the package. Needs Q7 answered; until then CI builds only and the first feature PRD is blocked on it.
16c. `.github/pull_request_template.md` with checklist: changeset, tests, docs pages included.
17. Open PR with a changeset; CI green; merge; confirm changesets bot opens "Version Packages" PR.

## Acceptance criteria

- Fresh clone: `pnpm install && pnpm build && pnpm typecheck && pnpm lint && pnpm test` all pass.
- CI green on a PR and on main, including `docs-build`.
- `cd apps && npm ci && npm run build` produces a site with `/` and `/docs/` pages.
- Landing page reviewed in browser at mobile + desktop widths, light + dark; no console errors; Lighthouse accessibility ≥ 95.
- `apps/` is not published (not in `files`) and ignored by changesets.
- A release publishes the package and deploys the docs together (once Q7 is answered).
- PR template exists with a docs checkbox.
- Merging a PR with a changeset opens a "Version Packages" PR; merging that publishes `@adityasawant0912/useherald` to GitHub Packages (first publish may be a `0.0.1` placeholder).
- `pnpm pack` tarball contains only intended files.
- `docs/STATUS.md` shows PRD 0 `done`.

## Risks

- npm name taken (Q6): rename ripples through docs. Check first.
- GitHub Packages installs need auth even for public packages. Every consumer (SK CRM, CI) needs `.npmrc` + token. Mitigation: documented; revisit npmjs.com publishing if friction hurts adoption.
- Package must be linked to the repo (`repository` field) so `GITHUB_TOKEN` can publish.
