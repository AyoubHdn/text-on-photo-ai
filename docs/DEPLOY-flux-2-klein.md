# Deploy: FLUX.2 [klein] 4B behind the "flux-schnell" option

Branch `feat/flux-2-klein` = `seo/remove-adsense` (282f062, daa1f32, reviewed, not deployed)
+ the provider switch. One deploy ships both. Base of everything: production commit 49bd72a.

What changes for users: the 1-credit "flux-schnell" option now calls
`black-forest-labs/flux-2-klein-4b` instead of `black-forest-labs/flux-schnell`.
Model ID, price (1 credit/image), UI labels and DB values are unchanged.
klein has no `num_outputs`, so the server runs one prediction per requested image
(in parallel, same 120 s timeout as before). N images still cost N credits.

Everything below is run by you. Nothing here has been pushed or deployed.

---

## 0. Before you start

- Current production Worker version (deployed 2026-11-11, app 49bd72a):
  `a3013bbf-d7e3-4be3-bb54-b9d14c202f86`. Re-check it is still the live one:

  ```powershell
  npx wrangler deployments status --name namedesignai-cloudflare-production
  ```

  Below, `<PROD_CURRENT>` = the version at 100% in that output.

- Production config file used for 49bd72a (not in git):
  `C:\Users\ULTRAPC\Documents\Codex\production-root-deploy-49bd72ad-clean2\wrangler.production.rollout.jsonc`.
  Reuse it unchanged.

## 1. Push the branch (triggers build-only CI)

```powershell
cd C:\Users\ULTRAPC\Documents\GitHub\SaaS\ndai-flux-2-klein
git push -u origin feat/flux-2-klein
```

This triggers **Cloudflare production Stripe-fix artifact build**
(`.github/workflows/cloudflare-production-build.yml`). For this branch it checks out and pins
the pushed commit (`APP_SOURCE_SHA = github.sha`), runs the tests, typechecks, OpenNext build,
dry-runs and provenance, and uploads the artifact
`namedesignai-open-next-production-flux-2-klein-<sha>`. It does not deploy.

```powershell
$SHA = git rev-parse feat/flux-2-klein
gh run list --workflow cloudflare-production-build.yml --branch feat/flux-2-klein --limit 1
gh run watch <RUN_ID> --exit-status
```

## 2. Staging (namedesignai-cloudflare-staging)

Staging uses `wrangler.jsonc` in the repo (worker `namedesignai-cloudflare-staging`,
`DB_SERVICE` -> `namedesignai-db-staging`). Build the staging artifact with the staging
workflow (it supports manual runs on any branch; its source gates pass on this branch):

```powershell
gh workflow run cloudflare-staging-build.yml --ref feat/flux-2-klein -f enable_async_client=false
gh run list --workflow cloudflare-staging-build.yml --branch feat/flux-2-klein --limit 1
gh run watch <STAGING_RUN_ID> --exit-status
```

Deploy it from a clean checkout of the same commit:

```powershell
cd C:\Users\ULTRAPC\Documents\Codex
git -C C:\Users\ULTRAPC\Documents\GitHub\SaaS\text-on-photo-ai worktree add --detach staging-flux-2-klein $SHA
cd staging-flux-2-klein
npm ci --include=dev
gh run download <STAGING_RUN_ID> -n "namedesignai-open-next-async-client-disabled-$SHA" -D .open-next
Test-Path .open-next\worker.js
npx wrangler deploy --config wrangler.jsonc --dry-run
npx wrangler deploy --config wrangler.jsonc
```

(I could not find a record of how earlier staging builds were deployed. If you normally use
`wrangler versions upload` on staging too, use the same flow as step 3 with `--config wrangler.jsonc`.)

### What to test on staging

Open `https://namedesignai-cloudflare-staging.hdnstudio.workers.dev`, sign in with a test
account that has credits, and keep `npx wrangler tail namedesignai-cloudflare-staging` open.

1. Real provider, not mock: a generation returns a new image, not the fixed placeholder.
   If you get the placeholder, `MOCK_REPLICATE` is `true` on staging. Fix that before testing.
2. `/name-art-generator`, default model (flux-schnell), 1 image, ratio **1:1**: image appears;
   credits go down by exactly 1; the Replicate dashboard shows one
   `black-forest-labs/flux-2-klein-4b` prediction (none on flux-schnell).
3. Same page, **4 images** (or the max the UI allows): 4 images come back, credits go down by 4,
   Replicate shows 4 klein predictions for that click.
4. Each other ratio once: **4:5, 3:2, 16:9, 21:9**. Check that the image has the right shape.
5. Files are `.webp` (S3 URL / Network tab) and look sharp at about 1 MP.
6. `/couples-name-art-generator` with flux-schnell: works (the only other page offering it).
7. The saved icon/generation rows still say `model = "flux-schnell"`, and credits charged = 1 per image.
8. Regression: one generation each with **flux-dev** and **ideogram** (should be unchanged).
9. No AdSense: page source has no `adsbygoogle` / `googlesyndication` (ships in the same deploy).
10. `wrangler tail`: no new errors, no `Generation timed out`.

Optional, before or after staging, to compare quality, time and cost on 4 real style prompts
(16 images, about $0.03, no DB, no credits):

```powershell
$env:REPLICATE_API_TOKEN = "<your token>"   # stays in this shell only
node --experimental-strip-types scripts/compare-flux-models.mjs
# images: .\tmp\model-compare\   (gitignored)
```

## 3. Production (same flow as 49bd72a: CI artifact + provenance, versions upload, 0% then 100%)

49bd72a was deployed from a clean worktree of the exact app commit, containing the CI artifact
(`.open-next/build-provenance.json`), with `wrangler versions upload` and then two
`wrangler versions deploy` steps (new version placed at 0%, then promoted to 100%). The
commands below are reconstructed from the logs in
`Documents\Codex\production-root-deploy-49bd72ad-clean2\` (wrangler 4.148.0).

```powershell
# 3.1 Clean checkout of the exact commit CI built
cd C:\Users\ULTRAPC\Documents\Codex
git -C C:\Users\ULTRAPC\Documents\GitHub\SaaS\text-on-photo-ai worktree add --detach "production-root-deploy-$($SHA.Substring(0,8))" $SHA
cd "production-root-deploy-$($SHA.Substring(0,8))"
git status --porcelain          # must be empty
npm ci --include=dev

# 3.2 Download the CI artifact into .open-next and verify provenance
gh run download <RUN_ID> -n "namedesignai-open-next-production-flux-2-klein-$SHA" -D .open-next
$p = Get-Content .open-next\build-provenance.json | ConvertFrom-Json
if ($p.applicationSha -ne $SHA -or $p.workflowRunId -ne "<RUN_ID>") { throw "provenance mismatch" }
Select-String -Path .open-next\server-functions\default\handler.mjs -SimpleMatch "black-forest-labs/flux-2-klein-4b" -Quiet   # True

# 3.3 Same production config as 49bd72a
Copy-Item C:\Users\ULTRAPC\Documents\Codex\production-root-deploy-49bd72ad-clean2\wrangler.production.rollout.jsonc .
npx wrangler versions upload --config wrangler.production.rollout.jsonc --dry-run

# 3.4 Upload a new version (it gets no traffic yet). Note the "Worker Version ID" = <NEW>
npx wrangler versions upload --config wrangler.production.rollout.jsonc --message "flux-schnell -> FLUX.2 klein 4B + AdSense removal ($($SHA.Substring(0,8)))"

# 3.5 Placement: current 100%, new 0%
npx wrangler versions deploy <PROD_CURRENT>@100% <NEW>@0% --config wrangler.production.rollout.jsonc --yes

# 3.6 Promotion: new 100%
npx wrangler versions deploy <NEW>@100% <PROD_CURRENT>@0% --config wrangler.production.rollout.jsonc --yes
```

As with 49bd72a, wrangler warns that the local config differs from the dashboard's `services`
entry. That is expected with this config.

After promotion: run test 2 and test 3 from the staging list on www.namedesignai.com with one
real account, and watch `npx wrangler tail namedesignai-cloudflare-production` for about 15 minutes.

The generation Lambda (`workers/generation-lambda`) was updated for consistency only. The async path
is off in production (`ASYNC_GENERATION_ENABLED=false`). Do not deploy it as part of this change.

## 4. Rollback

Send all traffic back to the previous version (no rebuild needed):

```powershell
npx wrangler versions deploy <PROD_CURRENT>@100% <NEW>@0% --config wrangler.production.rollout.jsonc --yes
```

With `<PROD_CURRENT>` = `a3013bbf-d7e3-4be3-bb54-b9d14c202f86` unless step 0 showed another version.
This also rolls back the AdSense removal, which ships in the same version.
Staging rollback: `npx wrangler rollback --name namedesignai-cloudflare-staging` (to its previous deployment).
