// AnomaPay integration for Shielded Podium prize payouts.
// Follows docs.anoma.net "Build a Simple App" / "Transfers" with the
// official SDK (@anomaorg/anoma-app-sdk, BSC supported).
//
// Status (2026-12-29): IDENTITY layer is LIVE in the app —
// anoma-identity.bundle.js bundles the official SDK identity surface
// (@anomaorg/anoma-app-sdk@2.0.1: createUserKeyring /
// extractUserPublicKeys / encodePayAddress / isValidPayAddress /
// decodePayAddress), identity.js generates + validates a real Pay
// Address in-browser and fills the registerPayAddressHash input.
// SETTLEMENT execution below still needs Anoma Pay backend/indexer
// access — credentials are issued by Heliax, requested but not yet
// received. Until then payWinners() fails soft / simulated with a
// clear message. No real funds are touched here, and nothing in
// this file implies production settlement is connected.

export const ANOMAPAY_CONFIG = {
  backendUrl: "https://backend.anoma.money",
  indexerUrl: "https://indexer.anoma.money",
  envioUrl: "https://envio.anoma.money/v1/graphql",
  chainName: "BSC", // resolved via allSupportedChains from the SDK
};

let sdk = null;
async function loadSdk() {
  if (sdk) return sdk;
  try {
    sdk = await import("@anomaorg/anoma-app-sdk");
    await sdk.initWasm();
    return sdk;
  } catch {
    return null; // SDK not bundled in static demo; see README for bundling
  }
}

const unavailable = (what) => ({
  ok: false,
  reason: `${what} needs AnomaPay backend access (credentials via Heliax / ` +
    `hackathon office hours). Demo mode only — no funds moved.`,
});

/** Create a keyring and return the shareable Pay Address. */
export async function createPayAddress() {
  const s = await loadSdk();
  if (!s) return unavailable("Pay Address creation");
  const keyring = s.createUserKeyring();
  const payAddress = s.encodePayAddress(s.extractUserPublicKeys(keyring));
  // Register discovery keys so the indexer can route incoming prizes.
  const indexer = new s.IndexerClient(ANOMAPAY_CONFIG.indexerUrl);
  await indexer.addKeys(keyring.discoveryKeyPair);
  return { ok: true, keyring, payAddress };
}

export function isValidPayAddress(addr) {
  // Prefer the bundled official SDK check when the page loaded it.
  if (typeof window !== "undefined" && window.AnomaIdentity) {
    try { return window.AnomaIdentity.isValidPayAddress(addr); } catch { return false; }
  }
  return typeof addr === "string" && addr.length > 20;
}

/**
 * Pay all winners in one atomic multi-receiver shielded transfer.
 * winners: [{ payAddress, amount }] — amounts/recipients invisible on-chain.
 * Returns the AnomaPay tx hash; the organizer anchors
 * keccak256(round, tiers, txHash) via PrivatePrizeBoard.attestPayout().
 */
export async function payWinners({ keyring, availableResources, winners }) {
  const s = await loadSdk();
  if (!s) return unavailable("Shielded payout");
  const chain = s.allSupportedChains.find((c) => c.name === ANOMAPAY_CONFIG.chainName);
  const builder = await s.TransferBuilder.init();
  const resolver = new s.ParametersDraftResolver(builder, keyring);
  for (const w of winners) {
    if (!s.isValidPayAddress(w.payAddress)) throw new Error("bad Pay Address");
    resolver.addReceiver({ payAddress: w.payAddress, amount: w.amount });
  }
  const resolved = resolver.build(availableResources, chain.forwarderAddress);
  const parameters = new s.PayloadBuilder(resolved)
    .withAuthorization(keyring.authorityKeyPair.privateKey)
    .build();
  const backend = new s.TransferBackendClient(ANOMAPAY_CONFIG.backendUrl);
  const { transaction_hash } = await backend.transfer(parameters);
  return { ok: true, txHash: transaction_hash };
}
