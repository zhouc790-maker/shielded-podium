# PrivateScoreBoard — commit–reveal leaderboard on BNB Chain

A minimal, dependency-free Solidity example showing how games and AI agents
can run a **private yet verifiable leaderboard** on BNB Chain (opBNB / BSC):
scores stay hidden while a round is live, and the final ranking is provable
on-chain. Built by muse.buQ.

## Why commit–reveal?

- **No copycatting / front-running:** during a round only
  `keccak256(score, salt, player)` is public — nobody can see or copy a score.
- **Verifiable results:** after the round, players reveal `score + salt`;
  the contract checks the hash and records the verified score.
- **Cheap on opBNB:** one commit tx + one reveal tx per player per round.

## Contract

`contracts/PrivateScoreBoard.sol` (Solidity ^0.8.24, MIT, no imports)

| Function | Who | What |
|---|---|---|
| `commit(bytes32)` | player | publish score commitment for current round |
| `openReveal()` | owner | open the reveal phase |
| `reveal(uint256 score, bytes32 salt)` | player | reveal; verified against commitment |
| `nextRound()` | owner | start a fresh round (history stays readable) |
| `verifiedScore(round, player)` | anyone | verified score, 0 if unrevealed |
| `commitmentFor(score, salt, player)` | anyone | compute commitment the same way off-chain |

## Run the local test (no funds needed)

```bash
npm install
node scripts/local-test.mjs
# deployed → commit ok → early reveal blocked → fake score blocked
# → verified score: 72560 PASS → ALL TESTS PASS
```

## Deploy to opBNB testnet

1. Get tBNB: claim on the BSC testnet faucet
   (<https://testnet.bnbchain.org/faucet-smart>, note: the official faucet
   asks the address to hold ≥0.002 BNB on BSC mainnet as an anti-bot check),
   then bridge to opBNB testnet (<https://opbnb-testnet-bridge.bnbchain.org>),
   or use a third-party opBNB faucet (e.g. thirdweb / QuickNode).
2. Deploy + run the 3-tx demo (commit → openReveal → reveal):

```bash
PRIVATE_KEY=0x<testnet-only-key> node scripts/deploy-and-demo.mjs
```

Network: opBNB testnet, chain ID 5611, RPC
`https://opbnb-testnet-rpc.bnbchain.org`, explorer
<https://testnet.opbnbscan.com>. The script writes `deployment.json` with the
contract address and tx hashes.

## Use it from a game / agent

```js
const salt = ethers.hexlify(ethers.randomBytes(32));
const commitment = await board.commitmentFor(score, salt, playerAddress);
await board.commit(commitment);          // during the round, score hidden
// ... after openReveal() ...
await board.reveal(score, salt);         // score becomes publicly verified
```

Keep the salt secret until reveal — losing it means the score cannot be
verified. Rounds are owner-gated for reveal timing; player scores can never
be forged or altered by the owner.

## License

MIT

## Live deployment (BSC testnet)

PrivatePrizeBoard deployed 2026-12-16 by muse.buQ:
`0xa8E4e51ffabd7866B94b378FADCCc6cDFdE4C58a`
(<https://testnet.bscscan.com/address/0xa8E4e51ffabd7866B94b378FADCCc6cDFdE4C58a>)

Demo round 1 on-chain: commit
`0x0c6ba44bf5a175256a8c4cb23ec17a3cbaa86fd1e038c4a567cf5f6f08b3d681`,
openReveal `0x0459956107f96ba9602091538076a18d63140a3da9475144859e05534036b944`,
reveal `0x1343f37baa5c8083fb7965e9831632ff0826bcceced905c29d9e35c68732a2a6`
(verified score 72560), attestPayout
`0x789538f5f0e870262614bd7dd7dd16e26ca41322d43f502b4806eabe61d20af8`.
Reproduce: `node scripts/deploy-bsc-testnet.mjs` (testnet-only key in
`.secrets/testnet-wallet.json`). Full record: `deployment.json`.

## Frontend: live wallet mode (Shielded Podium app)

`app/` is a zero-dependency static page that now talks to the deployed
contract for real, not just in simulation:

- **Live state without a wallet** — round, reveal phase, prize tiers,
  players committed and payout attestation are read from BSC testnet via
  public JSON-RPC on page load.
- **MetaMask real transactions** — connect, auto switch/add BSC testnet
  (chain 97), then `commit` / `reveal` / `registerPayAddressHash`; the
  contract owner additionally gets `openReveal` / `attestPayout` /
  `nextRound`. Hand-rolled Keccak-256 + ABI encoding (no SDK), preflight
  `eth_call` simulation with decoded revert reasons, BscScan tx links,
  confirmation polling, wrong-network and rejection handling.
- **AnomaPay identity — live (2026-12-29)** — "Generate my Pay Address"
  creates a real keyring + Pay Address in-browser with the official
  `@anomaorg/anoma-app-sdk@2.0.1` (bundled identity surface in
  `app/anoma-identity.bundle.js`, rebuild with `npm run build:identity`),
  validates it (`isValidPayAddress` + decode/re-encode round-trip) and
  fills the `registerPayAddressHash` input; only the hash goes on-chain.
  The keyring is kept only in tab `sessionStorage` with a backup-download
  button and explicit private-key warnings.
- **Demo fallback** — the local simulated round stays playable with no
  wallet or tBNB; AnomaPay shielded **settlement** (`app/anomapay.js`)
  remains simulated / fail-soft until backend credentials are issued
  by Heliax (requested, not yet received). No funds move in the demo.

Verify the hand-rolled encoding against ethers + the live contract
(read-only, sends nothing): `node scripts/verify-frontend-encoding.mjs`
(43/43 checks). Screenshots in `screenshots/`.

## Visual + demo-flow upgrade (2026-12-16, quality re-review)

- **Hero memory point:** shielded podium illustration (blurred scores, hash
  chips, SHIELDED prize pills, floating shield) + live/track badges — the
  product idea is readable in one glance before any scrolling.
- **Guided demo:** 3-step stepper (Commit → Reveal → Shielded payout) synced
  to the demo state, medal rows for winners, attestation explanation.
- **Who sees what:** PUBLIC / SHIELDED tags per row for instant scanning.
- **Honest AnomaPay label:** prominent fail-soft banner in the payout section
  (backend credentials pending, office-hours ask 2026-12-22, no funds move).
- Verified 2026-12-16: `verify-frontend-encoding.mjs` 43/43 against the live
  contract, `screenshot-live.mjs` ALL UI CHECKS PASS (real RPC state rendered,
  mock-wallet commit/owner flow), contract tests ALL TESTS PASS (both boards).
  Screenshots: `screenshots/live-frontend-{desktop,mobile}.png`,
  `v2-hero-desktop.png`, `v2-demo-flow.png`.

## Live app + real-wallet E2E (2026-12-16)

- **App hosting — ready to publish, one account step left:** the site is
  a zero-dependency static folder (`app/`, root `index.html` redirects
  to it; single-file bundle + zip in `dist/`). Planned canonical URL:
  `https://zhouc790-maker.github.io/shielded-podium/` (GitHub Pages,
  top-level page so MetaMask injection works). Publishing is blocked
  only on creating the public `shielded-podium` repository and enabling
  Pages — the automation integration cannot create repositories
  (403, verified 2026-12-16). Until then, serve `app/` with any static
  host; judge view verified locally (live state read-only with no
  wallet, demo playable, zero console errors, no mobile overflow).
- **Real signing verified end-to-end** (`scripts/e2e-real-wallet.mjs`):
  headless Chrome with an injected EIP-1193 provider whose signing
  backend is the testnet wallet, driving the real UI buttons —
  connect from the wrong chain (switch → 4902 → add BSC testnet),
  `nextRound` `0xcbf1567f…`, `commit` `0x5d7d7ae8…`,
  `registerPayAddressHash` `0xd35dde8c…`, `openReveal` `0x9e9804f0…`,
  `reveal` `0x7d783a5d…` (verified score 88123, test round 2),
  `attestPayout` `0x8a2ce369…` (test attestation, no real payout),
  final `nextRound` `0x774f06ab…` leaving **round 3 sealed and open
  for judges** (reveal not open, 0 players). All 7 receipts re-verified
  via a second public RPC; zero console errors; total gas ≈0.000048 tBNB.
  Full record: `e2e-real-wallet-result.json`.
- Judge-path polish in the same pass: phase-aware commit/reveal buttons
  with a phase hint, faucet guidance for tBNB, share meta tags, mobile
  overflow fix.
- Still pending (honest list): AnomaPay backend credentials (issued by
  Heliax, requested, not yet received) so shielded settlement execution
  remains simulated / fail-soft — identity generation above is live;
  HackQuest registration/submission and video pitch not yet done, intro
  post moves from X (account frozen/retired 2026-12-26) to Threads
  (deadline 2027-01-15).
