# AI Working Protocol

Durable rules for any coding agent (Claude, Codex or another) working in this repository. The aim is
maximum useful engineering progress per unit of context, without lowering quality.

## Which document answers what

| Question | Read |
|---|---|
| Conventions, constraints, commands | `CLAUDE.md` |
| What is true **now**, what is authorised next | [session-handoff.md](./session-handoff.md) |
| Why something was decided | [decisions.md](./decisions.md), the relevant ADR only |
| What happened in an earlier session | [session-handoff-archive.md](./session-handoff-archive.md), one entry only |
| What was measured in a browser | [manual-qa.md](./manual-qa.md) |

If documents disagree about current state, the repository wins, then `session-handoff.md`. The
archive is never a task queue: a *Next* in it authorises nothing.

## Session startup

1. Read `CLAUDE.md`, then `docs/session-handoff.md` in full. It is kept short for this reason.
2. Compare its recorded baseline with `git status -sb`, `git rev-parse HEAD origin/main` after a
   fetch, and the latest CI run for `HEAD`.
3. State what is known, what changed since that baseline, and what actually needs rediscovery.
4. Open only the ADRs, archive entries and source files the task needs.

Never read the archive, `decisions.md` or `pnpm-lock.yaml` in full.

## Reading

- Locate first with `rg -n` or `grep -n`, then read a narrow range with `sed -n 'a,bp'`.
- `rg -n '^## ADR-053' docs/decisions.md` gives an ADR's start; the next `^## ` is its end.
- Prefer `git log --oneline -n 10`, `git show --stat`, `git diff --stat` and `--name-only`. Read a
  full diff only for files under review.
- Do not print build output, lockfiles or whole documents, and do not reread an unchanged file.

## Tests and checks

- Run the smallest relevant set first: `pnpm vitest run src/tests/features/<file>`.
- Run the full suite when a change touches schemas, the reducer, rules, composition or dependencies.
  A documentation-only change does not need it; CI still runs it.
- Do not re-run a check that already passed on the same tree. Cite the SHA and the CI run instead.
- Send output to a temporary file and show the exit status, the summary line and any failure context.
- Run independent checks in parallel, with `--maxWorkers=3` on each Vitest shard: memory runs out before
  processors do, and an overloaded run fails tests that are fine. Give every script a timeout and make it clean up after itself.
- If CI cannot run, record the exact error and verify locally: relevant tests, `pnpm typecheck`,
  `pnpm format:check`, `pnpm lint`, `pnpm build`. Never report CI as passed when no run occurred.

## Browser checks

- `node scripts/smoke.mjs` runs the whole launch matrix against `dist/` in about 40 seconds, and
  against a live site with `--url`. Extend it rather than writing a throwaway script. It is built on
  `scripts/qa-cdp.mjs`, which drives the installed Chrome with Node built-ins, so no extension,
  Playwright or new dependency is needed.
- Start from a **newly created** dossier as well as from example or imported data. Imported data has
  passed the Zod defaults; a dossier built by the reducer has not, and that difference hid a crash.
- Use synthetic data only.
- Run one test browser at a time and check `free -m` first. On the owner's machine `earlyoom` kills Chrome
  when memory runs out: test pages die, and the owner's own tabs can go with them.

## Git

- `main` is canonical. Never force-push, never reset away someone's work, never stage unrelated files.
- Commits and pushes to `main` have standing authorisation (owner, 2026-12-22) for work the handoff
  lists as authorised, once its gates pass. A push also deploys when `PRODUCTION_ORIGIN` is set, see
  [deployment.md](./deployment.md). Anything else still needs the owner's word. Use the repository's
  own Git identity. No AI attribution, co-author trailers or assistant signatures of any kind.
- `pnpm` missing from an agent's shell usually means the Node version is not selected: put the nvm `bin`
  directory on `PATH` (Node 22 or newer) instead of installing anything.
- After a push, confirm the live remote SHA and the CI result for that exact SHA before calling the
  work closed.

## Session end

1. Rewrite `docs/session-handoff.md` in place so that it states current truth. Replace stale lines
   rather than adding dated ones; keep it under 300 lines.
2. Append one short entry to the end of `docs/session-handoff-archive.md` and a row to its index.
   Never edit earlier entries.
3. Report the files read in full, the files read by excerpt, the full test runs, the duplicate work
   avoided, the large outputs suppressed and any remaining inefficiency. Do not invent token counts.
4. End with the exact time in Europe/Istanbul (`TZ=Europe/Istanbul date`).
