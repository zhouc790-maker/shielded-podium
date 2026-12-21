// Local EVM end-to-end test of PrivateScoreBoard (no testnet funds needed).
//   npm i ethers solc@0.8.26 ganache && node scripts/local-test.mjs
import * as ethers from "ethers";
import solc from "solc";
import Ganache from "ganache";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const src = readFileSync(new URL("../contracts/PrivateScoreBoard.sol", import.meta.url), "utf8");
const out = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources: { "PrivateScoreBoard.sol": { content: src } },
  settings: { optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
})));
const errs = (out.errors || []).filter((e) => e.severity === "error");
if (errs.length) { console.error(errs); process.exit(1); }
const c = out.contracts["PrivateScoreBoard.sol"].PrivateScoreBoard;

const server = Ganache.server({ logging: { quiet: true } });
await server.listen(0);
const provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${server.address().port}`);
const [owner, player] = await Promise.all([provider.getSigner(0), provider.getSigner(1)]);
const board = await new ethers.ContractFactory(c.abi, c.evm.bytecode.object, owner).deploy();
await board.waitForDeployment();
console.log("deployed:", await board.getAddress());

const score = 72560n;
const salt = "0x" + randomBytes(32).toString("hex");
const commitment = await board.commitmentFor(score, salt, await player.getAddress());
await (await board.connect(player).commit(commitment)).wait();
console.log("commit ok, score hidden");

let blocked = false;
try { await board.connect(player).reveal.staticCall(score, salt); } catch { blocked = true; }
console.log("reveal before open blocked:", blocked);

await (await board.openReveal()).wait();
let badBlocked = false;
try { await board.connect(player).reveal.staticCall(999999n, salt); } catch { badBlocked = true; }
console.log("fake score reveal blocked:", badBlocked, "revealOpen:", await board.revealOpen(), "round:", (await board.roundId()).toString(), "owner:", await board.owner(), "signer0:", await owner.getAddress());

await (await board.connect(player).reveal(score, salt, { gasLimit: 200000 })).wait();
const verified = await board.verifiedScore(1, await player.getAddress());
console.log("verified score:", verified.toString(), verified === score ? "PASS" : "FAIL");
if (!blocked || !badBlocked || verified !== score) process.exit(1);
console.log("ALL TESTS PASS"); await server.close();
