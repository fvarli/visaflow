# Session Handoff — Current State

**Updated:** 2026-12-22 10:32 Europe/Istanbul (UTC+03:00), Iteration 37.

This file says what is true **now**. It is rewritten in place each session and kept under 300 lines.
History is in [session-handoff-archive.md](./session-handoff-archive.md) (never read in full), the
working rules in [ai-workflow.md](./ai-workflow.md), and decisions in [decisions.md](./decisions.md).

## 1. Purpose and objective

VisaFlow is an open-source, privacy-first, client-only workspace for preparing a visa application.
Personal data stays in the user's browser (IndexedDB) or in JSON files they export.

**Current objective: get the Germany-first short-stay tourism checklist into reliable production
use.** Greece improvements and further countries come after launch.

**Stage: not launchable yet.** Germany's requirements are complete, but a crash on the trip page (B1)
and the absence of any hosting (B3) both block launch.

## 2. Baseline

| Item | Value |
|---|---|
| Canonical branch | `main`; no other branches, open PRs or stashes |
| Last product-code commit | `34dcabe` (everything after it is documentation) |
| Baseline this session started from | `1a70576a2a13d29bd575d84be605d4c08143936f` |
| CI on that baseline | run `50071196344`, success (format, lint, typecheck, tests, act check, build) |
| Tests | 2177/2177 in 115 files, as recorded for the Iteration 36 audit; the CI run above is green |
| Lint | 0 errors, 118 accepted warnings |
| Local production build | PASS on 2026-12-22 |

The commit carrying this file is documentation only. Get its SHA from `git log -1` and its CI result
from `gh run list -c "$(git rev-parse HEAD)"`.

| Version axis | Value |
|---|---|
| App | `1.1.0` (released 2026-08-25; tags `v1.0.0`, `v1.1.0`) |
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

**Verified in real Chrome on the production build**, with synthetic `company_owner`, `employee` and
`independent_professional` dossiers: creation, occupation-specific checklist, IndexedDB persistence
across reload, direct links to `/documents` and `/review/print`, export, and import into an empty
profile with an identical checklist. Details, limits and untested areas:
[manual-qa.md](./manual-qa.md#germany-first-mvp-smoke--real-chrome-production-build-2026-12-22).

### Open blockers and defects

| ID | Severity | Item |
|---|---|---|
| **B1** | P0, blocks launch | Typing the first trip date in a newly created dossier crashes `/trip`. The malformed trip is autosaved, so the page stays broken after a reload. Cause: `UPDATE_TRIP` in `src/app/providers/DossierProvider.tsx` casts a partial payload to `Trip`, and `src/features/trip/trip-model.ts` reads `.length` on arrays that are missing. Present since v1.0.0. |
| **B2** | P1, recommended before launch | Re-importing an export with an unfinished applicant drops the whole applicant. An unfinished trip would, by inspection, drop the whole application. Backups made midway are not safe. |
| **B3** | blocks launch | No production hosting exists (section 6). |
| D1 | P2, owner decision | Onboarding preselects Greece (`DEFAULT_DESTINATION_COUNTRY = 'GR'` in `src/features/onboarding/onboarding-model.ts`). |
| D2 | P2 | No route `errorElement` and no `*` route: unknown URLs and page exceptions show an untranslated developer screen. |
| D3 | P3 | Export → import adds the default `employment.currency: "EUR"`. |

B1 and D3 share one cause: the reducer creates sections without their schema defaults. The casts for
employment, financing and appointment need the same review.

## 5. Greece

Partially verified, 24/28, and usable as such. It is not a launch dependency. Undecided:

- Activating `EMPLOYER_TAX_PLATE` in Greece, its requiredness there, and widening it to `employee`.
  ADR-049b admits this in principle; ADR-054 rule 7 ties requiredness to the identity. A Greek
  activation would fail closed for unclassified applicants (ADR-053b).
- The requiredness of `EMPLOYER_SIGNATURE_CIRCULAR`.

## 6. Production deployment

**Nothing is deployed and no target has been chosen.** On 2026-12-22 the repository had no hosting
configuration, Dockerfile, deployment script or deployment workflow. GitHub showed no Pages site,
deployment, environment, Actions secret or homepage URL. `main` has no branch protection.

What any host must provide:

- **A permanent HTTPS origin, chosen before the first user.** IndexedDB belongs to the origin, so
  changing domain later strands every saved dossier.
- An SPA fallback serving `index.html` for every route, since the router uses browser history.
- Static files from `dist/` only. Never expose `vite dev` or `vite preview`.
- `no-cache` on `index.html`, long-lived caching on hashed `/assets/*`, and security headers. A CSP
  must allow the inline theme script in `index.html` by hash.
- A rollback that republishes an earlier build on the **same** origin.
- No injected analytics or scripts, which would break the privacy promise.

**Recommendation, not a decision:** a managed static host with SPA fallback, custom headers and
one-step rollback, such as Cloudflare Pages or Netlify, on a domain the owner controls. GitHub Pages
fits less well: it has no custom headers and no true SPA fallback, and without a custom domain it
needs a base path. Confirm current host features before choosing.

**Owner decisions needed:** the host and account, the production domain, and whether a push to `main`
deploys automatically or needs a manual approval.

## 7. Security and dependencies

37 open Dependabot alerts on 2026-12-22. None was found to be a practical remote risk for the static
production build.

| Class | Alerts | Assessment |
|---|---|---|
| Production runtime | 4 `react-router`, 1 `zod` | Three router alerts concern server features or `redirect()`, which the app does not use. The router ReDoS and the `zod` memory alert can only hang the user's own tab, through a crafted link or import file. Fixed in `react-router` 7.18.4 and `zod` 4.6.6. |
| Network-exposed dev server | 1 critical `vite`, plus `vite` and `vitest` file-access and injection alerts | A risk to a developer who exposes the server, not to users. The Vite config sets no `host`. Never run with `--host`. Fixed in `vite` 8.1.7 and `vitest` 4.1.12. |
| Build and test tools | `undici`, `cross-spawn`, `browserslist`, `postcss`, `source-map-js`, `minimatch`, `baseline-browser-mapping` | Not shipped to users. |

Before launch, make one targeted update of `react-router-dom`, `zod`, `vite` and `vitest`, then run
the full suite. A blanket upgrade is not needed.

## 8. Next work

### Authorised

Nothing beyond Iteration 37 has been authorised in detail. The owner has approved automated
production deployment in principle, once a safe target and implementation exist.

### Recommended next slice, for the owner to authorise

1. **Fix B1.** Build missing sections from their schema defaults and repair stored malformed trips on
   load. Add a regression test that starts from an *empty* dossier, not from the example.
2. **Fix B2**, so that an unfinished dossier survives export and import. This touches the import
   contract, so read [json-schema.md](./json-schema.md) and ADR-041 first.
3. Apply the targeted dependency update in section 7.
4. Turn the Germany smoke into a committed script on top of `scripts/qa-cdp.mjs` that takes the origin
   as an argument, including trip, finance and sponsor entry, so it can also check production.

Once the owner has made the section 6 decisions, a separate slice adds deployment, headers and a
rehearsed rollback, then runs the same smoke on the production origin.

### Not authorised

- Provisioning hosting, changing DNS or secrets, or deploying to production.
- Activating or widening Greece, or changing any Greek requiredness.
- Changing the requiredness of `EMPLOYER_SIGNATURE_CIRCULAR`.
- Spain evidence retrieval or authoring.
- ADR-052d decision 8 (composition-scoped evidence gaps).
- Reopening ADR-049b or ADR-053b, or writing a new ADR without a real unresolved decision.

**GitHub Actions quota:** the owner reported it might be exhausted until 2027-01-01. Let CI run
normally, record any quota error exactly, and do not investigate limits before that date.

## 9. What to read first

| Task | Read |
|---|---|
| Any | `CLAUDE.md`, this file, `docs/ai-workflow.md` |
| B1 | The `UPDATE_*` cases in `DossierProvider.tsx`, `src/domain/schemas/trip.schema.ts`, `trip-model.ts`, `src/components/trip/TripDatesStep.tsx` |
| B2 | `importPartial` in `src/features/import-export/services/import.service.ts`, `applicant.schema.ts`, `trip.schema.ts` |
| Browser smoke | The header of `scripts/qa-cdp.mjs`, the last section of `docs/manual-qa.md` |
| Deployment | Section 6, `.github/workflows/ci.yml`, `src/app/router/routes.tsx`, `index.html` |

## 10. Last session

Iteration 37, 2026-12-22. Compacted the handoff, added the AI working protocol, ran the Germany flow
in real Chrome, and found B1 and B2. Documentation only; no product code changed.
