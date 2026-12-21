# Deploy Shielded Podium (2 user steps, ~2 minutes)

Status 2026-12-16: everything is built and verified; publishing is
blocked only because the GitHub automation integration cannot create
repositories (403 `Resource not accessible by integration`) and the
account has no existing repository to push to. Anonymous no-signup
hosts expire in 1 hour–7 days — too short for the judging window
(deadline 2027-01-15), so they were rejected.

## Step 1 — user: create the repository
GitHub → New repository → name `shielded-podium`, **Public**,
do NOT initialize with a README. Then tell the assistant; it will push
exactly these files (nothing else):

- `index.html` (redirects to `app/index.html`)
- `README.md`, `PLAN.md`, `DEPLOY.md`, `deployment.json`,
  `e2e-real-wallet-result.json`, `package.json`, `package-lock.json`,
  `.gitignore`
- `app/` (index.html, wallet.js, app.js, anomapay.js, README.md)
- `contracts/` (PrivatePrizeBoard.sol, PrivateScoreBoard.sol)
- `scripts/` (all .mjs)

Never pushed: `.secrets/` (testnet key), `SUBMISSION.md` (internal
notes), `screenshots/`, `dist/`, `node_modules/`.

## Step 2 — user: enable GitHub Pages
Repo → Settings → Pages → Source: Deploy from a branch →
Branch `main`, folder `/ (root)` → Save.

## Resulting judge URLs
- App: https://zhouc790-maker.github.io/shielded-podium/
  (top-level page, MetaMask injection works, HTTPS)
- CDN mirror (works as soon as the repo exists, even before Pages):
  https://cdn.statically.io/gh/zhouc790-maker/shielded-podium/main/app/index.html
- Code: https://github.com/zhouc790-maker/shielded-podium

## Alternative (no GitHub)
Drag `dist/shielded-podium-site.zip` into Netlify Drop / Cloudflare
Pages, or host `dist/shielded-podium-single-file.html` anywhere static.
Both are the same verified build; the single file inlines wallet.js +
app.js (48 KB, zero dependencies).

## Post-deploy verification (assistant, once URL exists)
Open the URL desktop + mobile, confirm live round state renders from
BSC testnet, zero console errors, connect flow reaches the wallet
prompt. Round 3 is already sealed and open for judge commits.
