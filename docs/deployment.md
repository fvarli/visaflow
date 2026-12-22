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

**The permanent address is `https://visaflow.ferzendervarli.com`**, confirmed by the owner on 2026-12-22.

## Target

Cloudflare Workers with static assets, and no Worker script: `wrangler.jsonc` lists files, a fallback
to `index.html` for the router's addresses, and nothing else. Cloudflare's pricing page says "Requests to
static assets are free and unlimited", and it lists no charge for custom domains (checked 2026-12-22).
The free plan allows 20,000 files per version and 25 MiB per file; the build has about 110 small ones.
If Cloudflare ever asks for a paid plan or an add-on during setup, stop: none is needed or approved.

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

Needs the owner's Cloudflare login, so nobody else can do it.

1. In Cloudflare, **My Profile → API Tokens → Create Token**, start from the **Edit Cloudflare Workers**
   template and **remove** what this site does not use: Workers KV Storage, Workers R2 Storage and
   Workers Tail. Keep:

   | Scope | Permission |
   |---|---|
   | Account | Workers Scripts: Edit; Account Settings: Read |
   | Zone | Workers Routes: Edit |
   | User | User Details: Read; Memberships: Read |

   Limit it to the one account and the `ferzendervarli.com` zone, and give it an expiry date. Cloudflare
   does not document the exact permissions for attaching a custom domain, so this list is the official
   template minus the unused storage permissions, not a proven minimum. If the first deploy reports an
   authentication error, add only the permission it names.
2. Copy the **Account ID** from the Workers & Pages overview.
3. In your own terminal, in the repository, run these. The first two ask for the value, so it never
   reaches the shell history. Never paste the token into a chat or a file:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   gh variable set PRODUCTION_ORIGIN --body https://visaflow.ferzendervarli.com   # may already be set
   ```

4. Cloudflare Web Analytics can add its script to proxied sites automatically. Under **Analytics &
   Logs → Web Analytics**, if `ferzendervarli.com` is listed, open **Manage site** and choose
   **Disable** or exclude this hostname. The CSP would block the script anyway, but the deploy check
   compares the published page with the build byte for byte and fails if anything was added.
5. The name must have no DNS record yet; Cloudflare refuses a custom domain over an existing CNAME. It
   was unused on 2026-12-22. The deploy creates the record and the certificate itself.
6. Publish the current `main`: `gh workflow run ci.yml --ref main`, then `gh run watch`.

Setting `PRODUCTION_ORIGIN` is the switch: until it exists, the deploy job is skipped. If it exists and
the secrets do not, the deploy job fails and nothing is published.

## What a push to `main` does

Starting the CI workflow by hand on `main` does the same.

1. **Verify** runs format, lint, types, tests, build and the browser smoke test, then keeps the
   `dist/` it tested.
2. **Deploy** publishes that same `dist/`, tagged with the commit.
3. It waits until the address serves exactly this build, then runs the smoke test against it.

A red check after step 2 means the new version **is** live and something is wrong: roll back.

## Rolling back

**Actions → Rollback → Run workflow.** Leave the version empty for the previous one, or paste an ID
from Cloudflare's Deployments page. The app returns to the older files at the same address, so saved
dossiers stay. Then revert the commit on `main`; otherwise the next push publishes it again.

Cloudflare keeps the 100 most recent versions available for this. A rollback applies to the custom
domain too.

Do not roll back across a `STORAGE_FORMAT_VERSION` or `schemaVersion` increase without checking that
the older build can read what the newer one wrote.

### Rehearsing a rollback

Needs two deployed versions, so it follows the second deploy. Both builds must have the same
`STORAGE_FORMAT_VERSION` and `schemaVersion`.

1. On the live address, create a synthetic dossier, note its checklist, and export it.
2. Run the Rollback workflow with the version empty. Its smoke test must pass.
3. In the same browser profile, reload: the dossier is still listed and its checklist is identical.
4. Run the CI workflow on `main` to publish the current build again, and repeat step 3.
5. Record both version IDs and the result in the handoff.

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
