// Verify app/wallet.js (hand-rolled Keccak-256 + ABI codec, zero deps)
// against ethers and against the live BSC testnet contract via eth_call.
// Read-only: sends NO transactions, spends no tBNB.
// Run: node scripts/verify-frontend-encoding.mjs
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import vm from "node:vm";
import * as ethers from "ethers";

const code = readFileSync(new URL("../app/wallet.js", import.meta.url), "utf8");
const sandbox = { module: { exports: {} }, console, TextEncoder, TextDecoder, fetch, setTimeout };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const W = sandbox.module.exports;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  cond ? pass++ : fail++;
};
const eq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// --- Keccak-256 vs ethers, incl. rate-boundary lengths (136-byte rate) ---
for (const len of [0, 1, 31, 32, 84, 135, 136, 137, 200, 272]) {
  const bytes = randomBytes(len);
  check(`keccak256 ${len}B`, eq(W.keccak256Hex([...bytes]), ethers.keccak256(bytes)));
}
check("keccak256 utf8", eq(W.keccak256Utf8("shielded-podium"),
  ethers.keccak256(ethers.toUtf8Bytes("shielded-podium"))));

// --- ABI encoding vs ethers Interface for every contract function ---
const ABI = [
  "function owner() view returns (address)",
  "function roundId() view returns (uint256)",
  "function revealOpen() view returns (bool)",
  "function tiersOf(uint256) view returns (uint16[])",
  "function playersOf(uint256) view returns (address[])",
  "function entries(uint256,address) view returns (bytes32,uint256,bool,uint64)",
  "function verifiedScore(uint256,address) view returns (uint256)",
  "function payAddressHash(address) view returns (bytes32)",
  "function payoutAttestation(uint256) view returns (bytes32)",
  "function commitmentFor(uint256,bytes32,address) pure returns (bytes32)",
  "function commit(bytes32)",
  "function reveal(uint256,bytes32)",
  "function openReveal()",
  "function registerPayAddressHash(bytes32)",
  "function attestPayout(uint256,bytes32)",
  "function nextRound(uint16[])",
];
const iface = new ethers.Interface(ABI);
const ADDR = "0x318F75DbAcF10f17b278F0aAb4131fb60A64Bce2";
const SALT = "0x" + randomBytes(32).toString("hex");
const HASH = "0x" + randomBytes(32).toString("hex");
const cases = [
  ["owner()", [], []],
  ["roundId()", [], []],
  ["revealOpen()", [], []],
  ["tiersOf(uint256)", ["uint256"], [1n]],
  ["playersOf(uint256)", ["uint256"], [1n]],
  ["entries(uint256,address)", ["uint256", "address"], [1n, ADDR]],
  ["verifiedScore(uint256,address)", ["uint256", "address"], [1n, ADDR]],
  ["payAddressHash(address)", ["address"], [ADDR]],
  ["payoutAttestation(uint256)", ["uint256"], [1n]],
  ["commitmentFor(uint256,bytes32,address)", ["uint256", "bytes32", "address"], [72560n, SALT, ADDR]],
  ["commit(bytes32)", ["bytes32"], [HASH]],
  ["reveal(uint256,bytes32)", ["uint256", "bytes32"], [72560n, SALT]],
  ["openReveal()", [], []],
  ["registerPayAddressHash(bytes32)", ["bytes32"], [HASH]],
  ["attestPayout(uint256,bytes32)", ["uint256", "bytes32"], [1n, HASH]],
  ["nextRound(uint16[])", ["uint16[]"], [[5000, 3000, 2000]]],
  ["nextRound(uint16[])", ["uint16[]"], [[10000]]],
];
for (const [sig, types, values] of cases) {
  const mine = W.encodeCall(sig, types, values);
  const theirs = iface.encodeFunctionData(sig, values);
  check(`encode ${sig}`, eq(mine, theirs));
}

// --- Commitment scheme vs ethers packed hashing ---
check("commitmentFor packed scheme",
  eq(W.commitmentFor(72560n, SALT, ADDR),
     ethers.solidityPackedKeccak256(["uint256", "bytes32", "address"], [72560, SALT, ADDR])));

// --- Live eth_call reads: wallet.js codec vs ethers contract ---
const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const provider = new ethers.JsonRpcProvider(RPC);
const board = new ethers.Contract(W.CONFIG.contract, ABI, provider);
const [round, revealOpen, owner] = await Promise.all([
  W.CALLS.roundId(), W.CALLS.revealOpen(), W.CALLS.owner()]);
check("live roundId", round === await board.roundId(), `round=${round}`);
check("live revealOpen", revealOpen === await board.revealOpen(), `revealOpen=${revealOpen}`);
check("live owner", eq(owner, await board.owner()), owner);
const tiers = await W.CALLS.tiersOf(round);
check("live tiersOf", tiers.map(String).join() === (await board.tiersOf(round)).map(String).join(),
  tiers.map(String).join("/"));
const players = await W.CALLS.playersOf(round);
check("live playersOf", players.map(p => p.toLowerCase()).join() ===
  (await board.playersOf(round)).map(p => p.toLowerCase()).join(),
  `${players.length} player(s)`);
const attest = await W.CALLS.payoutAttestation(round);
check("live payoutAttestation", eq(attest, await board.payoutAttestation(round)), attest.slice(0, 18) + "…");
const entry = await W.CALLS.entryOf(round, owner);
const entryE = await board.entries(round, owner);
check("live entries(owner)", eq(entry.commitment, entryE[0]) && entry.score === entryE[1] &&
  entry.revealed === entryE[2], `score=${entry.score} revealed=${entry.revealed}`);
check("live verifiedScore(owner)",
  (await W.CALLS.verifiedScore(round, owner)) === await board.verifiedScore(round, owner));
check("live commitmentFor == local keccak",
  eq(await W.CALLS.commitmentForOnChain(72560n, SALT, ADDR), W.commitmentFor(72560n, SALT, ADDR)));

// --- Write-path simulation via eth_call (no tx sent, no gas spent) ---
const fresh = ethers.Wallet.createRandom().address;
const simCommit = await W.ethCall(
  W.encodeCall("commit(bytes32)", ["bytes32"], [W.commitmentFor(12345n, SALT, fresh)]), fresh);
check("simulate commit(fresh wallet) would succeed", simCommit === "0x");

async function expectRevert(name, data, from, errorName) {
  try {
    await W.ethCall(data, from);
    check(name, false, "did not revert");
  } catch (e) {
    const decoded = W.decodeRevert(e.data) || "";
    check(name, decoded.startsWith(errorName), decoded);
  }
}
// Phase-aware: sealed round -> RevealNotOpen fires first; open round ->
// NoCommitment. Either proves the revert decoding path.
await expectRevert("simulate reveal(no commitment) reverts",
  W.encodeCall("reveal(uint256,bytes32)", ["uint256", "bytes32"], [1n, SALT]), fresh,
  revealOpen ? "NoCommitment" : "RevealNotOpen");
await expectRevert("simulate attestPayout(non-owner) reverts NotOwner",
  W.encodeCall("attestPayout(uint256,bytes32)", ["uint256", "bytes32"], [round, HASH]), fresh, "NotOwner");
await expectRevert("simulate nextRound(bad tiers, as owner) reverts BadTiers",
  W.encodeCall("nextRound(uint16[])", ["uint16[]"], [[5000, 3000]]), owner, "BadTiers");
if (players.length) {
  await expectRevert("simulate commit(again) reverts AlreadyCommitted",
    W.encodeCall("commit(bytes32)", ["bytes32"], [HASH]), players[0], "AlreadyCommitted");
} else {
  check("simulate commit(again) reverts AlreadyCommitted", true,
    "N/A this round (no players committed yet; covered by E2E round 2)");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
