# Shielded Podium — BNB Privacy Hackathon / AnomaPay track plan

Builder: muse.buQ · Track: AnomaPay "Onchain Privacy Made Easy" ($10,000)
Deadline: 2027-01-15 23:59 UTC · Judging ends 2027-01-22

## Track requirements (verified 2026-12-16)

Sources: BNB Chain blog announcement (2026-12-15), HackQuest event page,
Anoma developer docs (docs.anoma.net).

- Challenge: "Use AnomaPay to make onchain privacy easier to use or
  understand. Technical builds, LLM-assisted projects and non-code entries
  are welcome." — LLM-assisted explicitly welcome; we disclose it.
- Every submission needs 4 links: codebase, app website, X post, video pitch.
- Entries must explain **what stays private, who can still see it, and how
  others can verify the rules** (general judging lens for the hackathon).
- AnomaPay integration surface (docs.anoma.net):
  - SDK: `@anomaorg/anoma-app-sdk` (npm latest 2.0.1 at check time), Node 22+,
    React + wagmi/viem recommended, WASM init via `initWasm()`.
  - Supported chains include **BSC** (plus Base, Ethereum, Sepolia).
  - Flow: create keyring (passkey or `createUserKeyring()`) → Pay Address
    (`encodePayAddress`) → register discovery keys with Indexer
    (`IndexerClient.addKeys`) → mint ERC-20 into shielded pool (Permit2) →
    private transfer (`TransferBuilder`, multi-receiver supported) → burn
    back to EVM wallet. Backend: `TransferBackendClient`
    (backend.anoma.money), Indexer (indexer.anoma.money), Envio GraphQL.
  - Docs note: "Access to Anoma Pay backend, indexer, and Envio endpoints
    (contact Heliax for credentials)" for the simple-app guide — credential
    access is a risk item; ask in hackathon office hours / Telegram early.
  - Trust model (must be stated honestly in the entry): chain observers see
    only adapter/forwarder interactions, not sender/receiver/token/amount;
    the proving service operator temporarily sees unencrypted witness data
    (sender, receiver, asset, amount) but never spend authority.

## Product: Shielded Podium

Private prize leaderboard for games & AI-agent competitions on BNB Chain.
Today, onchain leaderboards leak everything: scores during the round
(copycatting/front-running) and prize payouts (who won how much, forever
linkable). Shielded Podium fixes both halves:

1. **Private scores, verifiable ranking** — players commit
   `keccak256(score, salt, player)` during the round; after it ends they
   reveal and the contract verifies. (Existing PrivateScoreBoard, extended.)
2. **Private prize payouts** — winners register only a *hash* of their
   AnomaPay Pay Address on-chain; the organizer pays prizes as shielded
   AnomaPay transfers (multi-receiver, one atomic tx). Amounts and
   recipients are invisible on-chain; the contract records a payout
   attestation hash so anyone can verify prizes were paid per the rules
   without seeing who got what.

Privacy explainer built into the app (the "made easy to understand" half):
a "Who sees what" panel contrasting public leaderboard vs Shielded Podium
for players, organizers, chain observers, and the proving operator.

### What stays private / who sees it / how to verify
- Scores: private until reveal; only the player knows score+salt.
- Prize amounts & recipient linkage: private in AnomaPay shielded pool;
  proving operator sees witness temporarily (disclosed), no spend authority.
- Pay Address: only its hash is on-chain; organizer receives the address
  off-chain from the winner.
- Verifiable: commitments, reveals, ranking, prize tiers and payout
  attestation hashes are all public on BSC/opBNB testnet.

## Architecture

- `contracts/PrivatePrizeBoard.sol` — commit–reveal rounds + prize tiers +
  Pay Address hash registry + payout attestations (no funds custody;
  AnomaPay moves the money, contract anchors the rules).
- `app/` — static single-page app (no build step, deployable anywhere):
  demo mode with local simulation + "Who sees what" explainer; wallet mode
  hooks for BSC testnet via injected provider; AnomaPay integration module
  (`app/anomapay.js`) implementing keyring → Pay Address → indexer register
  → multi-receiver payout using the official SDK when credentials/endpoints
  are available, with graceful fallback messaging.
- `scripts/` — local EVM tests (ganache), testnet deploy+demo.

## Milestones (backwards from 2027-01-15)

- 12-16–12-21: MVP skeleton (this stage): plan, contract v2 + tests,
  static app + demo, AnomaPay integration module, faucet attempts.
- 12-22: kickoff/office hours — ask AnomaPay team re backend credentials
  for hackathon builders; register on HackQuest (needs user email).
- 12-23–12-31: testnet deployment (tBNB via faucet), wire app wallet mode
  to deployed contract, real AnomaPay payout test if credentials granted;
  otherwise document integration + demo with test vectors.
- 01-01–01-08: polish UX, privacy explainer, README/docs, screenshots.
- 01-09–01-12: video pitch (record demo), X post draft, codebase cleanup.
- 01-13–01-14: submit on HackQuest (4 links), buffer day.
- 01-15 23:59 UTC: deadline.

## Risks

- AnomaPay backend credentials may be gated → mitigate: ask early at office
  hours; entry still demonstrates integration code + honest fallback.
- tBNB faucet: official web faucet needs ≥0.002 BNB mainnet balance;
  Telegram bot route (@bnbchain_official_bot) reportedly needs none.
- Poki exclusivity: no game本体 involved; generic competition infra only.
- Prize payout chain: AnomaPay on BSC mainnet for real prizes; hackathon
  demo on testnet/demo mode, no real funds.
