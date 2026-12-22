# Session Handoff — Current State

**Updated:** 2026-12-22 14:45:26 Europe/Istanbul (UTC+03:00), Iteration 38.

This file says what is true **now**. It is rewritten in place each session and kept under 300 lines.
History is in [session-handoff-archive.md](./session-handoff-archive.md) (never read in full), the
working rules in [ai-workflow.md](./ai-workflow.md), and decisions in [decisions.md](./decisions.md).

## 1. Purpose and stage

VisaFlow is an open-source, privacy-first, client-only workspace for preparing a visa application.
Personal data stays in the user's browser (IndexedDB) or in JSON files they export.

**Objective:** the Germany-first short-stay tourism checklist in reliable production use. Greece
improvements and further countries come after launch.

**Stage: ready to deploy, not launched.** The defects that blocked launch are fixed. Nothing is
published, because the permanent address and the hosting account need the owner (section 6).

## 2. Baseline

| Item | Value |
|---|---|
| Canonical branch | `main`; no other branches, open PRs or stashes |
| Baseline this session started from | `e0d904f0dc9eb41db8e60693b343d73d34a6bc80`, CI run `51001261946` success |
| Last product-code commit | `61c3e930749df730af04546d06b2989cf1af66cb` |
| Tests | 2244/2244 in 120 files, 0 `act` warnings |
| Lint | 0 errors, 147 accepted warnings |
| Browser smoke | 57/57 checks on the production build (`node scripts/smoke.mjs`) |
| CI on the last product-code commit | Run `51047971863`: success, browser smoke test included; deploy skipped (no address yet) |

A commit cannot contain its own SHA: take the current one from `git log -1`, and its CI result from
`gh run list -c "$(git rev-parse HEAD)"`.

| Version axis | Value |
|---|---|
| App | `1.1.0` (released 2026-08-25; tags `v1.0.0`, `v1.1.0`). The changes since are under `[Unreleased]` in the changelog |
| Dossier `schemaVersion` | `1.4.0`, reads 1.0.0–1.4.0 |
| `STORAGE_FORMAT_VERSION` | `2` |
| Germany `templateVersion` | `1.13.0`, 27/27 verified, `verified` |
| Greece `templateVersion` | `1.15.0`, 24/28 verified, `partially_verified` |

## 3. Architecture in brief

- React 19, TypeScript strict, Vite 8, Tailwind 4, React Router 7 in client-only browser-history mode.
  No server, API calls, analytics or environment variables. `pnpm build` writes about 2 MB to `dist/`.
- `DossierProvider` holds the open dossier in a reducer. `WorkspaceProvider` saves it to IndexedDB
  through `DossierRepository`. Zod schemas are the source of truth for import and export.
- A country pack is composed from three layers: Common Schengen → Destination → Filing jurisdiction
  (ADR-052). Occupation is a second applicability axis (ADR-053).
- A migration entitlement is scoped to the compositions that shipped it, and this is enforced
  mechanically (ADR-053b). `EMPLOYER_TAX_PLATE` is entitled in Germany alone.
- `EMPLOYER_TAX_PLATE` carries an owner map for `employee`, which nothing consults yet (ADR-049b).

Canonical map: [architecture.md](./architecture.md). Before authoring any requirement, read
[country-pack-guide.md](./country-pack-guide.md).

## 4. Germany MVP readiness

Requirements are complete. `company_owner`, `employee` and `independent_professional` pass from an
empty browser to an identical restored backup, in Turkish and English, desktop and phone width.
Results, and what was checked independently: [manual-qa.md](./manual-qa.md#launch-qa--real-chrome-production-build-iteration-38).

| Former blocker | State |
|---|---|
| **B1** first trip date crashed `/trip` | Fixed. The reducer starts every section from its schema defaults; damaged stored dossiers are repaired on load |
| **B2** an unfinished backup lost whole sections | Fixed. Import and storage ask whether data is readable, not whether it is complete |
| **D1** Greece preselected | Fixed: Germany first |
| **D2** untranslated error pages | Fixed |
| **D3** currency added by import | Fixed |
| **B3** no hosting | Prepared; waits for the owner (section 6) |

### Open defects

No P0 or P1. The P2 and P3 list is in
[manual-qa.md](./manual-qa.md#launch-qa--real-chrome-production-build-iteration-38). Most worth fixing
first: no warning when the whole trip is to another country, expired documents counted as ready, and
misleading timeline guidance.

## 5. Greece

Partially verified, 24/28, and usable as such. It is not a launch dependency. Undecided:

- Activating `EMPLOYER_TAX_PLATE` in Greece, its requiredness there, and widening it to `employee`.
  ADR-049b admits this in principle; ADR-054 rule 7 ties requiredness to the identity. A Greek
  activation would fail closed for unclassified applicants (ADR-053b).
- The requiredness of `EMPLOYER_SIGNATURE_CIRCULAR`.

## 6. Production deployment

**Nothing is deployed.** No provider account, deployment ID or production URL exists, and rollback has
not been rehearsed because there is nothing to roll back.

Ready in the repository and described in [deployment.md](./deployment.md):

- `wrangler.jsonc`: Cloudflare Workers static assets, no server code, no recurring cost.
- `public/_headers`: a strict Content-Security-Policy and cache rules.
- `.github/workflows/ci.yml`: verify, then deploy the tested build, then smoke-test the live site.
  The deploy job is skipped until `PRODUCTION_ORIGIN` exists. **It has never run against a real
  host**, so treat the first run as a test.
- `.github/workflows/rollback.yml`: puts an earlier version back at the same address.

**Proposed address:** `https://visaflow.ferzendervarli.com`. The domain's DNS is on Cloudflare and that
name was unused on 2026-12-22. The address cannot change later without stranding saved dossiers.

### Owner-only actions

1. Confirm the permanent address.
2. Create a Cloudflare API token from the **Edit Cloudflare Workers** template, for that account and zone.
3. Run `gh secret set CLOUDFLARE_API_TOKEN`, `gh secret set CLOUDFLARE_ACCOUNT_ID` and
   `gh variable set PRODUCTION_ORIGIN --body https://visaflow.ferzendervarli.com`.
4. Keep Cloudflare Web Analytics from injecting its script on that hostname.

Do not use the `firebase` login on the owner's machine: it belongs to another product.

## 7. Security and dependencies

`react-router-dom`, `zod`, `vite` and `vitest` were updated for their advisories, with patched versions
of affected transitive packages. `pnpm audit --prod` reports none. The full audit went from 58 to 2
moderate, both `minimatch` inside ESLint, which is never shipped.

`main` has no branch protection. Turning it on is an owner decision, not a launch condition.

## 8. Next work

### Authorised, in this order

1. After the owner's actions, push or re-run CI on `main`. Watch the deploy and its live smoke test.
2. Run the production QA in [manual-qa.md](./manual-qa.md) against the real address, headers included.
3. Rehearse a rollback with a synthetic dossier saved, and confirm that it survives.
4. If no P0 or P1 remains: version bump, release notes and tag. Only then call it launched.

Meanwhile, the open defects in section 4 can be fixed, highest severity first.

### Not authorised

- Publishing at a temporary address, or anything with a recurring cost.
- Activating or widening Greece, or changing any Greek requiredness, including
  `EMPLOYER_SIGNATURE_CIRCULAR`.
- Spain evidence retrieval or authoring.
- ADR-052d decision 8 (composition-scoped evidence gaps).
- A backend, accounts, analytics or cloud storage of dossiers.
- Reopening ADR-049b or ADR-053b, or a new ADR without a real unresolved decision.

**GitHub Actions quota:** the owner reported it might be exhausted until 2027-01-01. Let CI run
normally, record any quota error exactly, and do not investigate limits before that date.

## 9. What to read first

| Task | Read |
|---|---|
| Any | `CLAUDE.md`, this file, `docs/ai-workflow.md` |
| Deployment | `docs/deployment.md`, `.github/workflows/ci.yml` |
| Browser checks | The header of `scripts/smoke.mjs`, the last section of `docs/manual-qa.md` |
| Import or stored data | `docs/json-schema.md`, `src/domain/schemas/renderable.ts`, `src/features/workspace/migrations.ts` |

## 10. Last session

Iteration 38, 2026-12-22. Fixed the launch blockers and the serious findings of an independent browser
QA, patched dependencies, added a repeatable browser test, and prepared hosting. Token use: focused
excerpts, sharded tests and logs kept in files worked; the main waste was repeated builds and browser
runs, and time lost to test pages the memory watchdog had killed (see ai-workflow.md, Browser checks).
