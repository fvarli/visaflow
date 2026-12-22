# Session Handoff — Current State

**Updated:** 2026-12-22 18:40:18 Europe/Istanbul (UTC+03:00), Iteration 39.

This file says what is true **now**. It is rewritten in place each session and kept under 300 lines.
History is in [session-handoff-archive.md](./session-handoff-archive.md) (never read in full), the
working rules in [ai-workflow.md](./ai-workflow.md), and decisions in [decisions.md](./decisions.md).

## 1. Purpose and stage

VisaFlow is an open-source, privacy-first, client-only workspace for preparing a visa application.
Personal data stays in the user's browser (IndexedDB) or in JSON files they export.

**Objective:** the Germany-first short-stay tourism checklist in reliable production use. Greece
improvements and further countries come after launch.

**Stage: ready to deploy, not launched.** The permanent address is confirmed. Publishing waits only for
the owner's Cloudflare token and account ID (section 6).

## 2. Baseline

| Item | Value |
|---|---|
| Canonical branch | `main`; no other branches, open PRs or stashes |
| Baseline this session started from | `c26d4d5d60f0f7315ddfbb7b9e6d0da29831251f`, CI run `51049195719` success |
| Last product-code commit | `13eacfaea52e183c7922bb06a93aa6e940850571` |
| Tests | 2263/2263 in 121 files |
| Lint | 0 errors; the accepted warnings remain |
| Browser smoke | `SMOKE OK` on the local production build (`node scripts/smoke.mjs`) |
| CI | Verify passes on GitHub Actions; look up the current SHA as below |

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
| **B3** no hosting | Prepared, address confirmed; waits for the owner's token (section 6) |

### Open defects

No P0, P1 or known P2. The P2 list from Iteration 38 was fixed in Iteration 39 with regression tests; an
independent tester has not re-checked it. The remaining P3 list is in
[manual-qa.md](./manual-qa.md#launch-qa--real-chrome-production-build-iteration-38).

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

**Permanent address:** `https://visaflow.ferzendervarli.com`, confirmed by the owner on 2026-12-22. The
name had no DNS record that day. It cannot change later without stranding saved dossiers.

The `PRODUCTION_ORIGIN` repository variable is set to that address. Until the two secrets exist, a push to
`main` therefore passes Verify and fails Deploy, publishing nothing. Check with `gh variable list` and
`gh secret list` (names only).

### Owner-only actions

1. Create the Cloudflare API token, with the permissions listed in
   [deployment.md](./deployment.md#first-time-setup-owner).
2. In the owner's own terminal: `gh secret set CLOUDFLARE_API_TOKEN` and
   `gh secret set CLOUDFLARE_ACCOUNT_ID`.
3. Keep Cloudflare Web Analytics from injecting its script on that hostname.

Do not use the `firebase` login on the owner's machine: it belongs to another product.

## 7. Security and dependencies

`react-router-dom`, `zod`, `vite` and `vitest` were updated for their advisories, with patched versions
of affected transitive packages. `pnpm audit --prod` reports none. The full audit went from 58 to 2
moderate, both `minimatch` inside ESLint, which is never shipped.

`main` has no branch protection. Turning it on is an owner decision, not a launch condition.

## 8. Next work

### Authorised, in this order

1. When `gh secret list` shows both secrets, run `gh workflow run ci.yml --ref main`. Watch the deploy and
   its live smoke test.
2. Run the [production QA](./manual-qa.md#production-qa--to-run-on-the-live-address-m40) with an independent
   agent, on the new server if it is ready ([checklist](./fresh-machine-setup.md#moving-the-project-to-another-machine)).
3. [Rehearse a rollback](./deployment.md#rehearsing-a-rollback) with a synthetic dossier saved.
4. If no P0 or P1 remains: version bump, release notes and tag. Only then call it launched.

Meanwhile, the open P3 defects can be fixed.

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

Iteration 39, 2026-12-22. Fixed the remaining P2 defects, confirmed the address, made CI startable by hand
so the first deploy needs no commit, and wrote the token, rollback-rehearsal, production QA and new-machine
instructions. An owner's review package is at `/home/fvarli/relay/visaflow-ai-review.zip`, outside the
repository. Token use: sharded tests and logs kept in files worked; the main waste was large excerpts read
twice around a context summary.
