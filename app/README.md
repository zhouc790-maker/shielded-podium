# Shielded Podium app

Static single-page app, no runtime dependencies to serve: deploy this
folder as-is with any static host (`python3 -m http.server` locally).
The one prebuilt asset is `anoma-identity.bundle.js` (official Anoma SDK
identity surface, source entry `../scripts/anoma-identity-entry.mjs`).

- `index.html` — page shell: live contract card, playable demo round,
  "Who sees what" privacy explainer.
- `wallet.js` — **live wallet layer** for PrivatePrizeBoard on BSC testnet
  (chain 97, contract `0xa8E4e51ffabd7866B94b378FADCCc6cDFdE4C58a`):
  - Read-only live state (round, reveal phase, prize tiers, players
    committed, organizer, payout attestation) loaded on page open via
    public JSON-RPC — no wallet needed to look.
  - MetaMask / any injected EIP-1193 wallet: connect, switch or add BSC
    testnet, then send real `commit` / `reveal` /
    `registerPayAddressHash` transactions; organizer (contract owner)
    additionally gets `openReveal` / `attestPayout` / `nextRound`.
  - Hand-rolled Keccak-256 + ABI codec (zero SDK dependency). Commit
    cross-checks the local hash against the contract's `commitmentFor()`
    and preflight-simulates every transaction with `eth_call`, so doomed
    transactions fail with a decoded reason (e.g. `AlreadyCommitted`)
    instead of burning gas. Sent transactions link to testnet.bscscan.com
    and poll for confirmation. Salt is saved in `localStorage` per
    contract/round/account (back it up — losing it blocks reveal).
  - Wrong network blocks transactions; user rejection, insufficient tBNB
    and contract reverts all surface as readable messages.
- `app.js` — local demo round (simulation of the commit–reveal flow),
  kept as the no-wallet / no-tBNB fallback.
- `anoma-identity.bundle.js` + `identity.js` — **live AnomaPay identity
  layer** (2026-12-29): official `@anomaorg/anoma-app-sdk@2.0.1` identity
  surface bundled for the browser (rebuild from repo root:
  `npm run build:identity`). "Generate my Pay Address" creates a keyring,
  encodes + validates the Pay Address (`isValidPayAddress`, decode/
  re-encode round-trip) and fills the `registerPayAddressHash` input.
  Keyring JSON lives only in tab `sessionStorage` with a backup download;
  it is never sent anywhere or put on-chain.
- `anomapay.js` — AnomaPay settlement module: indexer registration →
  multi-receiver shielded payout. Live settlement execution needs Anoma
  Pay backend access (credentials issued by Heliax, requested, not yet
  received); until then it is simulated / fails soft and no funds move.
  Identity generation above and the on-chain Pay Address *hash*
  registration already work for real.

## Verify the frontend encoding (read-only, no gas)

```bash
node ../scripts/verify-frontend-encoding.mjs
# 43 checks: hand-rolled keccak/ABI vs ethers for every function,
# live eth_call reads vs ethers contract, write-path simulations
# (commit would succeed; NoCommitment / NotOwner / BadTiers /
#  AlreadyCommitted reverts decoded) — sends no transactions.
```

Headless UI checks + screenshots (live state rendered from real chain
data; mock-wallet pass exercises connect/commit/owner UI with a
fabricated tx hash, clearly labeled):

```bash
cd app && python3 -m http.server 8734 &
node ../scripts/screenshot-live.mjs   # writes ../screenshots/*.png
```

Contract: `../contracts/PrivatePrizeBoard.sol`, tests:
`node ../scripts/test-prize-board.mjs`. Plan: `../PLAN.md`.
Deployment record: `../deployment.json`.
