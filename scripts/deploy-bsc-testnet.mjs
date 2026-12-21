// Deploy PrivatePrizeBoard to BSC testnet (chain 97) and run demo:
// commit -> openReveal -> reveal -> attestPayout.
// Reads testnet-only private key from ../.secrets/testnet-wallet.json.
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const RPC = process.env.BSC_TESTNET_RPC || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const { privateKey } = JSON.parse(readFileSync(new URL("../.secrets/testnet-wallet.json", import.meta.url), "utf8"));

const ethers = await import("ethers");
const solc = (await import("solc")).default;

const source = readFileSync(new URL("../contracts/PrivatePrizeBoard.sol", import.meta.url), "utf8");
const input = {
  language: "Solidity",
  sources: { "PrivatePrizeBoard.sol": { content: source } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (out.errors || []).filter((e) => e.severity === "error");
if (errors.length) { console.error(errors); process.exit(1); }
const c = out.contracts["PrivatePrizeBoard.sol"].PrivatePrizeBoard;

const provider = new ethers.JsonRpcProvider(RPC);
const net = await provider.getNetwork();
console.log("Chain ID:", net.chainId.toString());
if (net.chainId !== 97n) { console.error("Refusing: not BSC testnet (97)"); process.exit(1); }
const wallet = new ethers.Wallet(privateKey, provider);
console.log("Deployer:", wallet.address);
const bal = await provider.getBalance(wallet.address);
console.log("Balance (tBNB):", ethers.formatEther(bal));
if (bal === 0n) { console.error("No tBNB yet."); process.exit(1); }

const factory = new ethers.ContractFactory(c.abi, c.evm.bytecode.object, wallet);
const board = await factory.deploy([5000, 3000, 2000]);
const deployTx = board.deploymentTransaction();
await board.waitForDeployment();
const address = await board.getAddress();
console.log("PrivatePrizeBoard:", address);
console.log("Deploy tx:", deployTx.hash);

const score = 72560n;
const salt = "0x" + randomBytes(32).toString("hex");
const commitment = await board.commitmentFor(score, salt, wallet.address);
const tx1 = await board.commit(commitment);
console.log("commit tx:", tx1.hash); await tx1.wait();

const tx2 = await board.openReveal();
console.log("openReveal tx:", tx2.hash); await tx2.wait();

const tx3 = await board.reveal(score, salt);
console.log("reveal tx:", tx3.hash); await tx3.wait();
console.log("Verified on-chain score:", (await board.verifiedScore(1, wallet.address)).toString());

// Demo payout attestation: hash of a (demo) shielded payout batch descriptor.
const attestation = ethers.keccak256(ethers.toUtf8Bytes(`shielded-podium-demo-payout-round1-${address}`));
const tx4 = await board.attestPayout(1, attestation);
console.log("attestPayout tx:", tx4.hash); await tx4.wait();

const balAfter = await provider.getBalance(wallet.address);
console.log("Balance after (tBNB):", ethers.formatEther(balAfter));

writeFileSync(new URL("../deployment.json", import.meta.url), JSON.stringify({
  network: "BSC testnet", chainId: 97, contract: address,
  explorer: `https://testnet.bscscan.com/address/${address}`,
  deployer: wallet.address, deployTx: deployTx.hash,
  commitTx: tx1.hash, openRevealTx: tx2.hash, revealTx: tx3.hash, attestTx: tx4.hash,
  verifiedScore: score.toString(), balanceAfterTBNB: ethers.formatEther(balAfter),
  deployedAt: new Date().toISOString(),
}, null, 2));
console.log("Saved deployment.json");
