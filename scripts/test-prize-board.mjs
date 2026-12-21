// Local EVM test of PrivatePrizeBoard (no testnet funds needed).
import * as ethers from "ethers";
import solc from "solc";
import Ganache from "ganache";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const src = readFileSync(new URL("../contracts/PrivatePrizeBoard.sol", import.meta.url), "utf8");
const out = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources: { "PrivatePrizeBoard.sol": { content: src } },
  settings: { optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
})));
const errs = (out.errors || []).filter((e) => e.severity === "error");
if (errs.length) { console.error(errs); process.exit(1); }
const c = out.contracts["PrivatePrizeBoard.sol"].PrivatePrizeBoard;

const server = Ganache.server({ logging: { quiet: true } });
await server.listen(0);
const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${server.address().port}`);
const [owner, p1, p2] = await Promise.all([0, 1, 2].map((i) => provider.getSigner(i)));
const board = await new ethers.ContractFactory(c.abi, c.evm.bytecode.object, owner)
  .deploy([5000, 3000, 2000]);
await board.waitForDeployment();
console.log("deployed:", await board.getAddress(), "tiers:", (await board.tiersOf(1)).join("/"));

const play = async (signer, score) => {
  const salt = "0x" + randomBytes(32).toString("hex");
  const addr = await signer.getAddress();
  await (await board.connect(signer).registerPayAddressHash(
    ethers.keccak256(ethers.toUtf8Bytes("pay-address-of-" + addr)))).wait();
  const commitment = await board.commitmentFor(score, salt, addr);
  await (await board.connect(signer).commit(commitment)).wait();
  return { signer, score, salt, addr };
};
const a = await play(p1, 72560n);
const b = await play(p2, 48900n);
console.log("committed x2, scores hidden, pay-address hashes registered");

let blocked = false;
try { await board.connect(p1).reveal.staticCall(a.score, a.salt); } catch { blocked = true; }
console.log("early reveal blocked:", blocked);

await (await board.openReveal()).wait();
let badBlocked = false;
try { await board.connect(p1).reveal.staticCall(999999n, a.salt); } catch { badBlocked = true; }
console.log("fake score blocked:", badBlocked);

await (await board.connect(p1).reveal(a.score, a.salt)).wait();
await (await board.connect(p2).reveal(b.score, b.salt)).wait();
const s1 = await board.verifiedScore(1, a.addr);
const s2 = await board.verifiedScore(1, b.addr);
console.log("verified scores:", s1.toString(), s2.toString());

const att = ethers.keccak256(ethers.toUtf8Bytes("round1|50,30,20|anomapay-tx-demo"));
await (await board.attestPayout(1, att)).wait();
console.log("payout attested:", (await board.payoutAttestation(1)) === att);

let doubleAttestBlocked = false;
try { await board.attestPayout.staticCall(1, att); } catch { doubleAttestBlocked = true; }
console.log("double attestation blocked:", doubleAttestBlocked);

await (await board.nextRound([6000, 4000])).wait();
console.log("round 2 tiers:", (await board.tiersOf(2)).join("/"));

const pass = blocked && badBlocked && doubleAttestBlocked && s1 === 72560n && s2 === 48900n;
console.log(pass ? "ALL TESTS PASS" : "FAIL");
await server.close();
process.exit(pass ? 0 : 1);
