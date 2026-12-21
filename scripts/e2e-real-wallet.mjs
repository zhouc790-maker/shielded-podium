// Real-wallet end-to-end test of the Shielded Podium frontend.
//
// Injects an EIP-1193 provider into headless Chrome whose signing backend
// is the BSC-testnet-only wallet in .secrets/testnet-wallet.json, then
// drives the REAL app/ UI buttons: connect (starting on the wrong chain,
// exercising switch -> 4902 -> add-chain), nextRound, commit,
// registerPayAddressHash, openReveal, reveal, attestPayout, and a final
// nextRound that leaves a fresh sealed round open for judges.
// Every transaction is real, on BSC testnet (chain 97) only, value 0,
// to the deployed contract only — asserted before signing. Receipts are
// re-verified through a second public RPC. The private key is read inside
// this process only and never printed or written anywhere.
//
// Run: node scripts/e2e-real-wallet.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import WebSocket from "ws";
import * as ethers from "ethers";

const CONTRACT = "0xa8E4e51ffabd7866B94b378FADCCc6cDFdE4C58a";
const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const RPC2 = "https://bsc-testnet-rpc.publicnode.com";
const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- signing backend (testnet only) ---
const secret = JSON.parse(readFileSync(new URL("../.secrets/testnet-wallet.json", import.meta.url), "utf8"));
const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(secret.privateKey, provider);
const net = await provider.getNetwork();
if (net.chainId !== 97n) throw new Error("refusing: RPC chainId " + net.chainId + " != 97");
const balanceBefore = await provider.getBalance(wallet.address);
console.log("signer", wallet.address, "balance tBNB", ethers.formatEther(balanceBefore));
if (balanceBefore < ethers.parseEther("0.005")) throw new Error("tBNB balance too low for E2E");

// --- static server for app/ ---
const appDir = new URL("../app/", import.meta.url);
const mime = { ".html": "text/html", ".js": "text/javascript", ".md": "text/plain" };
const server = createServer((req, res) => {
  const name = req.url === "/" ? "index.html" : req.url.replace(/^\//, "").split("?")[0];
  try {
    const body = readFileSync(new URL(name, appDir));
    res.writeHead(200, { "content-type": mime[name.slice(name.lastIndexOf("."))] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(8735, "127.0.0.1", r));
const APP = "http://127.0.0.1:8735/index.html";

// --- headless chrome + CDP ---
mkdirSync(new URL("../screenshots", import.meta.url), { recursive: true });
const chrome = spawn(CHROME, [
  "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-port=9224", "--user-data-dir=/tmp/sp-e2e-profile",
  "about:blank",
], { stdio: "ignore" });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9224/json/list")).json();
    wsUrl = list[0]?.webSocketDebuggerUrl;
  } catch { await sleep(200); }
}
if (!wsUrl) { console.error("chrome CDP not up"); chrome.kill(); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.on("open", r));
let id = 0;
const pending = new Map();
const listeners = [];
const consoleErrors = [];
ws.on("message", (raw) => {
  const msg = JSON.parse(raw);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else listeners.forEach((fn) => fn(msg));
});
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id;
  pending.set(mid, resolve);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
};
async function waitFor(expr, label, timeout = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await evaluate(expr)) return; } catch { /* loading */ }
    await sleep(400);
  }
  throw new Error("timeout: " + label + "; liveStatus=" +
    await evaluate(`document.getElementById('liveStatus')?.textContent`));
}

// Forward the page's public-RPC reads to the real testnet RPC (sandbox
// browser has no direct internet); page code itself is unmodified.
listeners.push(async (msg) => {
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error")
    consoleErrors.push(msg.params.args.map((a) => a.value || a.description || "").join(" "));
  if (msg.method === "Runtime.exceptionThrown")
    consoleErrors.push("exception: " + (msg.params.exceptionDetails?.text || ""));
  if (msg.method !== "Fetch.requestPaused") return;
  const { requestId, request } = msg.params;
  try {
    if (request.method === "OPTIONS") {
      await send("Fetch.fulfillRequest", {
        requestId, responseCode: 204,
        responseHeaders: [
          { name: "access-control-allow-origin", value: "*" },
          { name: "access-control-allow-methods", value: "POST, GET, OPTIONS" },
          { name: "access-control-allow-headers", value: "*" },
        ], body: "",
      });
      return;
    }
    const res = await fetch(RPC, { method: "POST",
      headers: { "content-type": "application/json" }, body: request.postData });
    const payload = await res.json();
    await send("Fetch.fulfillRequest", {
      requestId, responseCode: 200,
      responseHeaders: [
        { name: "content-type", value: "application/json" },
        { name: "access-control-allow-origin", value: "*" },
      ],
      body: Buffer.from(JSON.stringify(payload)).toString("base64"),
    });
  } catch (e) {
    await send("Fetch.failRequest", { requestId, errorReason: "Failed" });
  }
});

// --- EIP-1193 provider backed by the real testnet signer ---
let chainHex = "0x1"; // start on the wrong chain on purpose
let authorized = false;
let switchAttempts = 0;
const sentTxs = [];
async function handleProvider(method, params) {
  switch (method) {
    case "eth_accounts": return authorized ? [wallet.address] : [];
    case "eth_requestAccounts": authorized = true; return [wallet.address];
    case "eth_chainId": return chainHex;
    case "wallet_switchEthereumChain":
      if (++switchAttempts === 1) { const e = new Error("chain not added"); e.code = 4902; throw e; }
      chainHex = params[0].chainId; return null;
    case "wallet_addEthereumChain":
      chainHex = params[0].chainId; return null;
    case "eth_sendTransaction": {
      const tx = params[0];
      if (chainHex !== "0x61") throw new Error("refusing: provider chain " + chainHex);
      if (!tx.to || tx.to.toLowerCase() !== CONTRACT.toLowerCase())
        throw new Error("refusing: tx.to " + tx.to);
      if (tx.value && BigInt(tx.value) !== 0n) throw new Error("refusing: nonzero value");
      const sent = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: 0 });
      sentTxs.push(sent.hash);
      return sent.hash;
    }
    default: { const e = new Error("unsupported method " + method); e.code = 4200; throw e; }
  }
}
listeners.push(async (msg) => {
  if (msg.method !== "Runtime.bindingCalled" || msg.params.name !== "__e2eBridge") return;
  const { id: pid, method, params } = JSON.parse(msg.params.payload);
  try {
    const value = await handleProvider(method, params);
    await evaluate(`window.__e2ePending[${pid}].res(${JSON.stringify(value ?? null)}); delete window.__e2ePending[${pid}]`);
  } catch (e) {
    await evaluate(`window.__e2ePending[${pid}].rej(Object.assign(new Error(${JSON.stringify(e.message)}), {code: ${e.code ?? -32603}})); delete window.__e2ePending[${pid}]`);
  }
});

await send("Page.enable");
await send("Runtime.enable");
await send("Fetch.enable", { patterns: [
  { urlPattern: "*bnbchain.org*", requestStage: "Request" },
  { urlPattern: "*publicnode.com*", requestStage: "Request" },
]});
await send("Runtime.addBinding", { name: "__e2eBridge" });
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__e2eSeq = 0; window.__e2ePending = {};
  window.ethereum = {
    isMetaMask: true,
    on: () => {},
    request: ({ method, params }) => new Promise((res, rej) => {
      const pid = ++window.__e2eSeq;
      window.__e2ePending[pid] = { res, rej };
      window.__e2eBridge(JSON.stringify({ id: pid, method, params }));
    }),
  };`});

async function shot(name, width, height) {
  await send("Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await sleep(400);
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(new URL(`../screenshots/${name}`, import.meta.url), Buffer.from(r.result.data, "base64"));
  console.log("screenshot", name);
}
async function clickAndConfirm(clickExpr, label) {
  const before = sentTxs.length;
  await evaluate(clickExpr);
  await waitFor(`document.getElementById('liveStatus').textContent.includes(${JSON.stringify(label + " confirmed")})`,
    label);
  if (sentTxs.length !== before + 1) throw new Error(label + ": expected exactly 1 tx");
  console.log(label, "confirmed, tx", sentTxs[sentTxs.length - 1]);
  return sentTxs[sentTxs.length - 1];
}

const steps = {};
try {
  await send("Page.navigate", { url: APP });
  await waitFor(`document.getElementById('stRound').textContent !== '…'`, "live state");
  console.log("live DOM before connect:", await evaluate(`JSON.stringify({
    round: stRound.textContent, reveal: stReveal.textContent, tiers: stTiers.textContent,
    players: stPlayers.textContent, phaseHint: phaseHint.textContent})`));

  await evaluate(`document.getElementById('connectBtn').click()`);
  await waitFor(`document.getElementById('walletState').textContent.includes('BSC testnet ✓')`, "connect+switch");
  await waitFor(`document.getElementById('ownerBox').style.display !== 'none'`, "owner box");
  console.log("connected (wrong-chain -> 4902 -> add-chain path), switchAttempts =", switchAttempts,
    "|", await evaluate(`walletState.textContent`));

  steps.nextRoundToTestRound = await clickAndConfirm(
    `document.getElementById('nextRoundBtn').click()`, "Next round");
  const testRound = await evaluate(`document.getElementById('stRound').textContent`);
  console.log("test round =", testRound,
    "| commit enabled:", await evaluate(`!document.getElementById('liveCommitBtn').disabled`),
    "| reveal disabled:", await evaluate(`document.getElementById('liveRevealBtn').disabled`));

  steps.commit = await clickAndConfirm(
    `document.getElementById('liveScore').value = '88123';
     document.getElementById('liveCommitBtn').click()`, "Commit");
  console.log("myEntry:", await evaluate(`document.getElementById('myEntry').textContent`));

  steps.registerPayAddressHash = await clickAndConfirm(
    `document.getElementById('payAddress').value = 'shielded-podium-e2e-test-pay-address';
     document.getElementById('registerPayBtn').click()`, "Register Pay Address hash");

  steps.openReveal = await clickAndConfirm(
    `document.getElementById('openRevealBtn').click()`, "Open reveal");
  console.log("after openReveal: commit disabled =",
    await evaluate(`document.getElementById('liveCommitBtn').disabled`),
    "| reveal enabled =", await evaluate(`!document.getElementById('liveRevealBtn').disabled`),
    "| phaseHint:", await evaluate(`document.getElementById('phaseHint').textContent`));

  steps.reveal = await clickAndConfirm(
    `document.getElementById('liveRevealBtn').click()`, "Reveal");
  await waitFor(`document.getElementById('myEntry').textContent.includes('88123')`, "verified score in UI");
  console.log("myEntry:", await evaluate(`document.getElementById('myEntry').textContent`));

  steps.attestPayout = await clickAndConfirm(
    `document.getElementById('attestInput').value =
       'shielded-podium E2E test round ${testRound} (no real payout; AnomaPay credentials pending)';
     document.getElementById('attestBtn').click()`, "Attest payout");

  steps.nextRoundForJudges = await clickAndConfirm(
    `document.getElementById('nextRoundBtn').click()`, "Next round");
  const judgeRound = await evaluate(`document.getElementById('stRound').textContent`);
  console.log("fresh judge round =", judgeRound,
    "| reveal:", await evaluate(`document.getElementById('stReveal').textContent`),
    "| players:", await evaluate(`document.getElementById('stPlayers').textContent`));
  await shot("e2e-real-wallet-desktop.png", 1100, 1500);
  await shot("e2e-real-wallet-mobile.png", 420, 1600);

  // Independent receipt verification via a second public RPC.
  const provider2 = new ethers.JsonRpcProvider(RPC2);
  const receipts = {};
  for (const [name, hash] of Object.entries(steps)) {
    const rcpt = await provider2.getTransactionReceipt(hash);
    if (!rcpt || rcpt.status !== 1) throw new Error(name + " receipt not successful via RPC2");
    receipts[name] = {
      hash, block: rcpt.blockNumber, gasUsed: rcpt.gasUsed.toString(),
      feeTBNB: ethers.formatEther(rcpt.gasUsed * rcpt.gasPrice),
      explorer: "https://testnet.bscscan.com/tx/" + hash,
    };
    console.log(name, "block", rcpt.blockNumber, "gas", rcpt.gasUsed.toString(),
      "fee tBNB", receipts[name].feeTBNB);
  }
  const abi = ["function roundId() view returns(uint256)", "function revealOpen() view returns(bool)",
    "function verifiedScore(uint256,address) view returns(uint256)",
    "function payoutAttestation(uint256) view returns(bytes32)"];
  const board = new ethers.Contract(CONTRACT, abi, provider2);
  const finalState = {
    roundId: (await board.roundId()).toString(),
    revealOpen: await board.revealOpen(),
    verifiedScoreTestRound: (await board.verifiedScore(BigInt(testRound), wallet.address)).toString(),
    attestationTestRound: await board.payoutAttestation(BigInt(testRound)),
  };
  console.log("final on-chain state (RPC2):", JSON.stringify(finalState));
  const balanceAfter = await provider.getBalance(wallet.address);
  const result = {
    date: new Date().toISOString(), network: "BSC testnet", chainId: 97,
    contract: CONTRACT, signer: wallet.address,
    method: "headless Chrome + injected EIP-1193 provider, signing backend = testnet wallet; real app/ UI buttons",
    testRound, judgeRound, steps: receipts, finalState,
    balanceBeforeTBNB: ethers.formatEther(balanceBefore),
    balanceAfterTBNB: ethers.formatEther(balanceAfter),
    consoleErrors,
  };
  writeFileSync(new URL("../e2e-real-wallet-result.json", import.meta.url),
    JSON.stringify(result, null, 2) + "\n");
  console.log("console errors:", JSON.stringify(consoleErrors));
  console.log("balance after tBNB", result.balanceAfterTBNB);
  console.log("E2E REAL WALLET PASS");
} finally {
  ws.close();
  chrome.kill();
  server.close();
}
