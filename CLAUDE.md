# VisaFlow - Project Memory

This file provides context for AI assistants working on this codebase.

## Start Here

1. Read this file, then `docs/session-handoff.md` (current state, blockers, authorised next work).
2. Follow `docs/ai-workflow.md` for reading, testing, Git and session-end rules.
3. Open only the ADRs in `docs/decisions.md` that the task needs.

`docs/session-handoff-archive.md` is history. Never read it in full or treat it as a task queue.

## Quick Commands

```bash
pnpm dev          # Start development server (http://localhost:5173)
pnpm lint         # Run ESLint
pnpm lint:fix     # Fix auto-fixable lint issues
pnpm typecheck    # Run TypeScript type checking
pnpm test         # Run tests (Vitest)
pnpm test:watch   # Run tests in watch mode
pnpm build        # Production build
pnpm format       # Format code with Prettier
node scripts/smoke.mjs  # Drive ./dist in a real Chrome (after pnpm build)
```

## Project Overview

VisaFlow is the open-source, privacy-first application workspace for international visa
preparation — a structured dossier, validation engine, timeline, and country-specific
requirements. Greece and Germany (Schengen short-stay tourism, composed for applications lodged in
Türkiye) are the implemented country packs; the architecture is built to add more. See
`docs/vision.md`.

**Key principle:** All personal data stays on the user's device. Dossiers persist in IndexedDB
via the repository port; no personal data in localStorage, no external APIs,
no tracking. Users explicitly export/import JSON files.

## Technology Stack

- React 19 + TypeScript (strict mode)
- Vite 8 + Tailwind CSS v4
- shadcn/ui (new-york style, neutral theme)
- React Router v7 (lazy-loaded pages)
- React Hook Form + Zod v4
- date-fns for dates
- Vitest for testing

## Project Structure

```
src/
├── app/providers/         # DossierProvider (editor state) + WorkspaceProvider
│                          #   (which dossiers exist, which is open, autosave)
├── app/router/            # Route definitions
├── components/ui/         # shadcn/ui components
├── components/layout/     # AppLayout, Sidebar
├── domain/schemas/        # Zod schemas (source of truth)
├── domain/rules/          # Pure function validation rules
├── domain/types/          # Branded types (ApplicantId, DocumentId, etc.)
├── config/countries/      # Country-specific document requirements
├── features/import-export/# JSON import/export services
├── features/workspace/    # Saved-dossier port, adapters, migrations, model
├── pages/                 # Page components
├── data/examples/         # Example dossier JSON
└── tests/                 # Unit tests
```

## Key Conventions

### TypeScript
- Strict mode enabled with `noUncheckedIndexedAccess`
- Use Zod schemas for runtime validation and type inference. Each has a `*DraftSchema`
  twin: the strict one says *complete*, the draft one says *well-formed*. The open
  dossier, storage and import use drafts — people save unfinished work
- Use branded types for IDs (`ApplicantId`, `DocumentId`, etc.)
- Avoid `any`; prefer `unknown` when type is truly unknown

### Validation Rules
- All rules are pure functions: `(dossier: Dossier) => ValidationFinding[]`
- Rules live in `src/domain/rules/`
- Each rule returns an array of findings (may be empty)
- Rules are composed in `src/domain/rules/runner.ts`

### State Management
- `DossierContext` (React `useReducer`) owns the **open dossier's contents**. It is
  synchronous and storage-unaware on purpose.
- Actions: `LOAD_DOSSIER`, `UPDATE_APPLICANT`, `ADD_DOCUMENT`, etc.
- `WorkspaceProvider` sits inside it and owns **which dossiers exist, which one is
  open, and writing the open one down** through `DossierRepository`. Components
  never touch storage (ADR-036).
- Any operation that replaces or empties the editor — open, create, import, close —
  goes through `guardLeave` first, so work that is not in storage is never
  discarded silently (ADR-041).
- No external state library needed

### Privacy Constraints
- NEVER use localStorage for personal data
- NEVER make external API calls
- NEVER add analytics or tracking
- Dossiers persist locally in IndexedDB through `DossierRepository`; React
  components never touch storage APIs directly (ADR-036)
- The ONLY permitted localStorage keys are `visaflow-theme` and
  `visaflow-locale` — non-personal interface preferences (ADR-013)
- Never claim local storage is encrypted; "Session only" is the shared-computer
  escape hatch

### Internationalization
- Bilingual (Turkish default, English). Never hardcode user-visible text —
  add a key under `src/i18n/locales/{tr,en}/<namespace>.json` and render via
  `useTranslation()`. `tr` and `en` must carry identical keys (parity test).
- `t()` is strictly typed; for keys computed at runtime use
  `dynamicT()` from `src/lib/i18n-dynamic.ts`.
- Format dates/numbers/currency only through `src/lib/format.ts`
  (`useFormatters()`), never `Intl` directly. Stored values stay ISO/raw.
- Domain values (enums, `code`, `visaType`, finding `id`/`ruleId`) are
  language-independent; only presentation is translated. Exported JSON must
  not change with language.
- No visa approval/refusal prediction, ever (ADR-016).

### Forms
- Use React Hook Form with `@hookform/resolvers/zod`
- Form schemas should match or extend domain schemas

### Country Configurations
- `country → visa type → requirements`; requirements carry translation keys,
  not prose (`nameKey`/`descriptionKey`/`notesKey`)
- A template is **composed** from three ownership layers — Common Schengen →
  Destination → Filing jurisdiction (ADR-052). A requirement `code` is globally
  unique and owned by exactly one layer. A later layer may **append citations**
  and **append versioned acceptance detail** (`addDetail`) to an earlier one's
  requirement, and **append occupations** (`addApplicableOccupations`, widen-only
  — ADR-052c) — never change its identity, requiredness, owner or base prose,
  never narrow, never suppress or replace (ADR-052b). The owner's `revision`
  stays global; the composed `contractKey` names the effective contract, which
  may differ per composition, and a completion claim is stamped against it
  (ADR-051b). **Acceptance detail moves the key; a widening does not** — it
  changes who is asked, not what satisfies the ask. A composition may also
  declare **satisfaction groups** — "any one of these" — which readiness counts
  once. Register every layer in `src/config/countries/layers.ts` — the identity
  invariants walk it
- Located in `src/config/countries/<country>/`; resolve with
  `resolveVisaTemplate(countryCode, visaType)`, which returns a composition
  built once at module load (so the reference is stable across renders)
- Applicability has **two axes**: coarse `employmentStatus`, and `occupation`
  (ADR-053). The persisted `occupationCode` is an opaque string; only an
  *effective* code — known to this build and legal for the status — reaches a
  condition, so author with `occupationIs()` / `occupationOneOf()`. Moving an
  existing row onto the occupational axis needs `applicabilityMigration` **and**
  a ledger entry in `applicability-migrations.ts` (ADR-053a), or it silently
  withdraws a document from everyone who never answered. The entitlement is
  scoped to the compositions that shipped the prior contract (ADR-053b): the
  entry's `shippedTo` names them, and each of those packs lists the code in its
  `migrationEntitlements`. The composer drops the fallback everywhere else, so
  a later activation or a new pack fails closed for unclassified applicants —
  never extend `shippedTo` to a composition that did not ship it. `ownerByOccupation`
  says whose paper it is where that varies, and is never evidence of a financing
  source (ADR-049a). **The occupational axis, migration, widening and the
  split rules are documented in `docs/country-pack-guide.md` — read it before
  authoring or changing a requirement's applicability.**
- A requirement `code` is an evidence identity. If a shipped code turns out to
  hold two obligations it **splits**: one child keeps the identity and its
  records, the new one starts empty, and no completion claim is ever projected
  across a code boundary (ADR-051c)
- Source metadata is honest: no scraping, no invented dates; unverified stays
  `unverified` (ADR-015). Greece was the first implemented pack and Germany the second;
  add more via `docs/country-pack-guide.md`. Every pack must join the production
  invariant set, not only the registry — see the guide's Register step.

## Testing

- Tests use Vitest + Testing Library
- Focus on validation rules and schema validation
- Test files: `src/tests/`
- Run: `pnpm test`

## Important Files

| File | Purpose |
|------|---------|
| `src/app/providers/DossierProvider.tsx` | Open dossier's contents (reducer) |
| `src/app/providers/WorkspaceProvider.tsx` | Saved dossiers, autosave, leave guard |
| `src/features/workspace/saved-dossier.ts` | The persistence port + record shape |
| `src/domain/rules/runner.ts` | Validation rule composition |
| `src/domain/schemas/dossier.schema.ts` | Combined schema for import/export |
| `src/config/countries/greece/` | Greece country pack (first implemented) |
| `src/config/countries/germany/` | Germany country pack (second; proves the layer model) |
| `src/features/dashboard/dashboard-model.ts` | Dashboard presentation adapter |
| `src/data/examples/example-dossier.json` | Sample data for testing |

## Common Tasks

### Adding a validation rule
1. Create function in `src/domain/rules/`
2. Import and add to `allRules` array in `runner.ts`
3. Add tests in `src/tests/rules/`

### Adding a new country
1. Create the pack under `src/config/countries/<country>/`
2. Register it in `src/config/countries/index.ts`
3. See `docs/country-pack-guide.md` for details

### Adding a new page
1. Create page component in `src/pages/`
2. Add lazy import in `src/app/router/routes.tsx`
3. Add route in router configuration
4. Add navigation link in `AppSidebar`

## Warnings to Ignore

ESLint may show `react-refresh/only-export-components` warnings for route files and context providers. These are acceptable.

## Documentation

- `docs/vision.md` - Product vision, why it exists, Current/Next/Future
- `docs/principles.md` - Product & engineering principles (tied to ADRs)
- `docs/architecture.md` - System map + layer boundaries (canonical)
- `docs/validation-engine.md` - Rules, findings, the i18n boundary
- `docs/dashboard-architecture.md` - Widget-based dashboard + presentation adapter
- `docs/country-pack-guide.md` - Country pack concept + authoring guide
- `docs/playground.md` - The component workbench + demonstrate-before-use rule
- `docs/privacy.md` - Privacy model + data ownership (canonical)
- `docs/json-schema.md` - JSON import/export format
- `docs/roadmap.md` - Product phases
- `docs/decisions.md` - Architectural decision records (ADRs)
- `docs/session-handoff.md` - Current state, blockers and authorised next work
- `docs/session-handoff-archive.md` - Historical iteration entries (append-only)
- `docs/ai-workflow.md` - Working and token-efficiency protocol for AI agents
- `docs/manual-qa.md` - Real-browser QA register
- `docs/deployment.md` - Hosting, headers, deploy pipeline and rollback
