// Deploy PrivateScoreBoard to opBNB testnet and run a 2-transaction demo:
//   tx1: commit a hidden score   tx2: open reveal + reveal (verified on-chain)
// Zero dependencies beyond Node 18+ (uses raw JSON-RPC + a tiny signer via
// built-in crypto? No — signing needs secp256k1; we use `ethers` if present,
// otherwise print setup instructions). Recommended:
//   npm i ethers solc
// Usage:
//   PRIVATE_KEY=0x... node scripts/deploy-and-demo.mjs
// Get testnet tBNB: BSC testnet faucet (https://testnet.bnbchain.org/faucet-smart)
// then bridge to opBNB testnet, or a third-party opBNB faucet.
// RPC: https://opbnb-testnet-rpc.bnbchain.org  Chain ID: 5611
// Explorer: https://testnet.opbnbscan.com
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const RPC = process.env.OPBNB_TESTNET_RPC || "https://opbnb-testnet-rpc.bnbchain.org";
const pk = process.env.PRIVATE_KEY;
if (!pk) {
  console.error("Set PRIVATE_KEY (testnet-only wallet, never a mainnet key).");
  process.exit(1);
}

let ethers, solc;
try {
  ethers = await import("ethers"); // namespace import (no default export)
  solc = (await import("solc")).default;
} catch {
  console.error("Missing deps. Run: npm i ethers solc");
  process.exit(1);
}

// --- compile ---
const source = readFileSync(new URL("../contracts/PrivateScoreBoard.sol", import.meta.url), "utf8");
const input = {
  language: "Solidity",
  sources: { "PrivateScoreBoard.sol": { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors || []).filter((e) => e.severity === "error");
if (errors.length) { console.error(errors); process.exit(1); }
const c = out.contracts["PrivateScoreBoard.sol"].PrivateScoreBoard;

// --- deploy ---
const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(pk, provider);
console.log("Deployer:", wallet.address);
const bal = await provider.getBalance(wallet.address);
console.log("Balance (tBNB):", ethers.formatEther(bal));
if (bal === 0n) {
  console.error("No tBNB. Fund via BSC testnet faucet + opBNB bridge first.");
  process.exit(1);
}
const factory = new ethers.ContractFactory(c.abi, c.evm.bytecode.object, wallet);
const board = await factory.deploy();
await board.waitForDeployment();
const address = await board.getAddress();
console.log("PrivateScoreBoard:", address);
console.log("Explorer:", `https://testnet.opbnbscan.com/address/${address}`);

// --- demo tx1: commit hidden score ---
const score = 72560n;
const salt = "0x" + randomBytes(32).toString("hex");
const commitment = await board.commitmentFor(score, salt, wallet.address);
const tx1 = await board.commit(commitment);
console.log("commit tx:", tx1.hash);
await tx1.wait();

// --- demo tx2: open reveal, then reveal (score verified on-chain) ---
const tx2 = await board.openReveal();
console.log("openReveal tx:", tx2.hash);
await tx2.wait();
const tx3 = await board.reveal(score, salt, { gasLimit: 200000 });
console.log("reveal tx:", tx3.hash);
await tx3.wait();

const verified = await board.verifiedScore(1, wallet.address);
console.log("Verified on-chain score:", verified.toString());

writeFileSync(new URL("../deployment.json", import.meta.url), JSON.stringify({
  network: "opBNB testnet", chainId: 5611, contract: address,
  deployer: wallet.address, commitTx: tx1.hash, openRevealTx: tx2.hash, revealTx: tx3.hash,
}, null, 2));
console.log("Saved deployment.json");
