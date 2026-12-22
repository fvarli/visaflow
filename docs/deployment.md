# Deployment

VisaFlow is a folder of static files. This page says where they go, how they get there and how to go
back. Whether anything is live today is in [session-handoff.md](./session-handoff.md).

## The one rule: the address is permanent

Saved dossiers live in the browser's IndexedDB, which belongs to the **origin** that wrote them.
Publishing at one address and moving to another later strands every dossier saved at the first, and
nobody is told. So:

- Choose the production address before the first real user, on a domain the owner controls.
- Never publish at a temporary one. `wrangler.jsonc` turns off `workers.dev` and preview addresses.
- Roll back by putting an older version on the **same** address.

## Target

Cloudflare Workers with static assets, and no Worker script: `wrangler.jsonc` lists files, a fallback
to `index.html` for the router's addresses, and nothing else. Requests for static assets are free and
unmetered on the free plan (checked 2026-12-22), so there is no recurring cost.

| What | Where |
|---|---|
| Host configuration | `wrangler.jsonc` |
| Security and cache headers | `public/_headers`, copied into `dist/` by the build |
| Gates, deploy, checks | `.github/workflows/ci.yml` |
| Rollback | `.github/workflows/rollback.yml` |
| The browser test for a build or a live site | `scripts/smoke.mjs` |

`_headers` sends a Content-Security-Policy with `default-src 'none'` and `connect-src 'none'`: even
if someone slipped a script in, the page could not send a dossier anywhere. The one inline script in
`index.html` is allowed by hash, and `src/tests/config/security-headers.test.ts` fails when the script
changes and the hash does not.

## First-time setup (owner)

Needs the owner's Cloudflare login and their decision on the address, so nobody else can do it.

1. In Cloudflare, **My Profile → API Tokens → Create Token**, use the **Edit Cloudflare Workers**
   template, limited to the one account and the one zone. The zone is what lets the deploy create the
   DNS record.
2. Copy the **Account ID** from the Workers & Pages overview.
3. In the repository, run these. The first two ask for the value, so it never reaches the shell
   history:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   gh variable set PRODUCTION_ORIGIN --body https://<the permanent address>
   ```

4. Make sure Cloudflare Web Analytics is **not** set to inject its script for that hostname. The
   deploy check compares the published page with the build byte for byte and fails if anything was
   added.

Setting `PRODUCTION_ORIGIN` is the switch: until it exists, the deploy job is skipped.

## What a push to `main` does

1. **Verify** runs format, lint, types, tests, build and the browser smoke test, then keeps the
   `dist/` it tested.
2. **Deploy** publishes that same `dist/`, tagged with the commit.
3. It waits until the address serves exactly this build, then runs the smoke test against it.

A red check after step 2 means the new version **is** live and something is wrong: roll back.

## Rolling back

**Actions → Rollback → Run workflow.** Leave the version empty for the previous one, or paste an ID
from Cloudflare's Deployments page. The app returns to the older files at the same address, so saved
dossiers stay. Then revert the commit on `main`; otherwise the next push publishes it again.

Do not roll back across a `STORAGE_FORMAT_VERSION` or `schemaVersion` increase without checking that
the older build can read what the newer one wrote.

## When GitHub Actions cannot run

Only when the CI *service* is unavailable, such as an exhausted quota. A failing gate is never a
reason to use this.

```bash
pnpm install --frozen-lockfile
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
node scripts/smoke.mjs
npx wrangler@4.176.2 login     # once, in the owner's browser
npx wrangler@4.176.2 deploy --domain <address> --tag "$(git rev-parse --short=12 HEAD)"
node scripts/smoke.mjs --url https://<address>
```

Deploy from a clean, pushed `main`, and record the commit, the version ID that Wrangler prints and the
fact that CI did not run in the handoff.
