// Headless UI verification + screenshots for app/ (dev tool, not shipped UI).
//
// The sandbox browser has no direct internet, so RPC requests from the page
// are intercepted over CDP and forwarded by Node to the real BSC testnet
// RPC — the page renders genuine live chain state, unmodified.
// A second pass injects a MOCK window.ethereum to exercise connect /
// commit / owner-controls UI wiring; its transaction hash is fabricated
// and that screenshot is labeled ui-test-mock-wallet.png. No real
// transaction is sent and no tBNB is spent by this script.
//
// Run: node scripts/screenshot-live.mjs   (needs the app served, see below)
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import WebSocket from "ws";
import * as ethers from "ethers";

const APP = "http://127.0.0.1:8734/index.html";
const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell`;
const OWNER = "0x318F75DbAcF10f17b278F0aAb4131fb60A64Bce2";
const MOCK_TX = "0x" + "ab".repeat(32); // fabricated, UI test only
mkdirSync(new URL("../screenshots", import.meta.url), { recursive: true });

const chrome = spawn(CHROME, [
  "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-port=9223", "--user-data-dir=/tmp/sp-chrome-profile",
  "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9223/json/list")).json();
    wsUrl = list[0]?.webSocketDebuggerUrl;
  } catch { await sleep(200); }
}
if (!wsUrl) { console.error("chrome CDP not up"); chrome.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.on("open", r));
let id = 0;
const pending = new Map();
const listeners = [];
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
async function waitFor(expr, label, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await evaluate(expr)) return; } catch { /* page still loading */ }
    await sleep(300);
  }
  throw new Error("timeout waiting for " + label + "; liveStatus=" +
    await evaluate(`document.getElementById('liveStatus')?.textContent`));
}

// Forward page RPC calls to the real testnet RPC; fabricate only the
// receipt for the mock-wallet tx hash.
listeners.push(async (msg) => {
  if (msg.method !== "Fetch.requestPaused") return;
  const { requestId, request } = msg.params;
  try {
    if (request.method === "OPTIONS") { // CORS preflight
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
    const body = JSON.parse(request.postData || "{}");
    let payload;
    if (body.method === "eth_getTransactionReceipt" && body.params?.[0] === MOCK_TX) {
      payload = { jsonrpc: "2.0", id: body.id, result: {
        transactionHash: MOCK_TX, status: "0x1", blockNumber: "0x8c0000" } };
    } else {
      const res = await fetch(RPC, { method: "POST",
        headers: { "content-type": "application/json" }, body: request.postData });
      payload = await res.json();
    }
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

await send("Page.enable");
await send("Runtime.enable");
await send("Fetch.enable", { patterns: [
  { urlPattern: "*bnbchain.org*", requestStage: "Request" },
  { urlPattern: "*publicnode.com*", requestStage: "Request" },
]});

async function shot(name, width, height) {
  await send("Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await sleep(400);
  const r = await send("Page.captureScreenshot",
    { format: "png", captureBeyondViewport: true });
  const path = new URL(`../screenshots/${name}`, import.meta.url);
  writeFileSync(path, Buffer.from(r.result.data, "base64"));
  console.log("screenshot", name);
}

// --- Pass 1: no wallet, live read-only state + demo fallback ---
await send("Page.navigate", { url: APP });
await waitFor(`document.getElementById('stRound').textContent !== '…'`, "live state");
console.log("live DOM:", await evaluate(`JSON.stringify({
  round: stRound.textContent, reveal: stReveal.textContent, tiers: stTiers.textContent,
  players: stPlayers.textContent, wallet: walletState.textContent,
  status: liveStatus.textContent, demoRows: document.querySelectorAll('#board tr').length})`));
await shot("live-frontend-desktop.png", 1100, 1500);
await shot("live-frontend-mobile.png", 420, 1600);

// --- Pass 2: mock wallet (fresh account) — connect + commit UI flow ---
const fresh = ethers.Wallet.createRandom().address;
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__mockAccount = ${JSON.stringify(fresh)};
  window.ethereum = {
    isMetaMask: true,
    on: () => {},
    request: async ({ method, params }) => {
      if (method === 'eth_accounts') return [];
      if (method === 'eth_requestAccounts') return [window.__mockAccount];
      if (method === 'eth_chainId') return '0x61';
      if (method === 'eth_sendTransaction') { window.__lastTx = params[0]; return ${JSON.stringify(MOCK_TX)}; }
      throw new Error('mock: unhandled ' + method);
    },
  };`});
await send("Page.navigate", { url: APP });
await waitFor(`document.getElementById('stRound').textContent !== '…'`, "live state (mock pass)");
await evaluate(`document.getElementById('connectBtn').click()`);
await waitFor(`document.getElementById('walletState').textContent.includes('BSC testnet ✓')`, "mock connect");
console.log("mock connected:", await evaluate(`walletState.textContent + ' | ' + myEntry.textContent`));
await evaluate(`document.getElementById('liveScore').value = '88123';
  document.getElementById('liveCommitBtn').click()`);
await waitFor(`document.getElementById('liveStatus').textContent.includes('Commit confirmed')`, "mock commit");
console.log("mock commit tx data:", await evaluate(`window.__lastTx.data.slice(0, 10)`),
  "| salt saved:", await evaluate(`document.getElementById('liveSalt').value.slice(0, 18)`),
  "| txLog:", await evaluate(`document.querySelector('#txLog li').textContent.trim()`));
await shot("ui-test-mock-wallet.png", 1100, 1500);

// --- Pass 3: mock wallet as contract owner — organizer controls visible ---
await evaluate(`window.__mockAccount = ${JSON.stringify(OWNER)};
  document.getElementById('connectBtn').click()`);
await waitFor(`document.getElementById('ownerBox').style.display !== 'none'`, "owner box");
await waitFor(`document.getElementById('myEntry').textContent.includes('72560')`, "owner entry");
console.log("owner controls visible, myEntry:", await evaluate(`myEntry.textContent`));

ws.close();
chrome.kill();
console.log("ALL UI CHECKS PASS");
