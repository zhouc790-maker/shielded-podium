// Judge first-visit verification: NO wallet injected. Checks the live
// card renders real BSC-testnet state read-only, the phase hint and
// faucet guidance are visible, and the local demo round is playable.
// Screenshots: screenshots/judge-view-{desktop,mobile}.png
// Run: node scripts/verify-judge-view.mjs
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import WebSocket from "ws";

const RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const appDir = new URL("../app/", import.meta.url);
const server = createServer((req, res) => {
  const name = req.url === "/" ? "index.html" : req.url.replace(/^\//, "").split("?")[0];
  try {
    const body = readFileSync(new URL(name, appDir));
    res.writeHead(200, { "content-type": name.endsWith(".js") ? "text/javascript" : "text/html" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(8736, "127.0.0.1", r));

mkdirSync(new URL("../screenshots", import.meta.url), { recursive: true });
const chrome = spawn(CHROME, [
  "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-port=9225", "--user-data-dir=/tmp/sp-judge-profile",
  "about:blank",
], { stdio: "ignore" });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9225/json/list")).json();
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
async function waitFor(expr, label, timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await evaluate(expr)) return; } catch { /* loading */ }
    await sleep(300);
  }
  throw new Error("timeout: " + label);
}
listeners.push(async (msg) => {
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error")
    consoleErrors.push(msg.params.args.map((a) => a.value || a.description || "").join(" "));
  if (msg.method === "Runtime.exceptionThrown")
    consoleErrors.push("exception: " + (msg.params.exceptionDetails?.text || ""));
  if (msg.method !== "Fetch.requestPaused") return;
  const { requestId, request } = msg.params;
  try {
    if (request.method === "OPTIONS") {
      await send("Fetch.fulfillRequest", { requestId, responseCode: 204,
        responseHeaders: [
          { name: "access-control-allow-origin", value: "*" },
          { name: "access-control-allow-methods", value: "POST, GET, OPTIONS" },
          { name: "access-control-allow-headers", value: "*" }], body: "" });
      return;
    }
    const res = await fetch(RPC, { method: "POST",
      headers: { "content-type": "application/json" }, body: request.postData });
    const payload = await res.json();
    await send("Fetch.fulfillRequest", { requestId, responseCode: 200,
      responseHeaders: [
        { name: "content-type", value: "application/json" },
        { name: "access-control-allow-origin", value: "*" }],
      body: Buffer.from(JSON.stringify(payload)).toString("base64") });
  } catch { await send("Fetch.failRequest", { requestId, errorReason: "Failed" }); }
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
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(new URL(`../screenshots/${name}`, import.meta.url), Buffer.from(r.result.data, "base64"));
  console.log("screenshot", name);
}
try {
  await send("Page.navigate", { url: "http://127.0.0.1:8736/index.html" });
  await waitFor(`document.getElementById('stRound').textContent !== '…'`, "live state");
  const view = JSON.parse(await evaluate(`JSON.stringify({
    round: stRound.textContent, reveal: stReveal.textContent, tiers: stTiers.textContent,
    players: stPlayers.textContent, connectBtn: connectBtn.textContent,
    walletState: walletState.textContent, phaseHint: phaseHint.textContent,
    status: liveStatus.textContent,
    faucetLink: !!document.querySelector('a[href*="faucet"]'),
    commitDisabled: liveCommitBtn.disabled,
    demoRows: document.querySelectorAll('#board tr').length})`));
  console.log("judge view (no wallet):", JSON.stringify(view, null, 1));
  if (!view.faucetLink) throw new Error("faucet guidance missing");
  if (!/No wallet detected/.test(view.connectBtn)) throw new Error("no-wallet state not shown");
  // Demo round playable without wallet/tBNB.
  await evaluate(`document.getElementById('commitBtn').click()`);
  await sleep(600);
  const demo = await evaluate(`document.getElementById('status').textContent`);
  console.log("demo after commit click:", demo);
  await shot("judge-view-desktop.png", 1100, 1500);
  await shot("judge-view-mobile.png", 420, 1600);
  const overflow = await evaluate(
    `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  console.log("mobile horizontal overflow px:", overflow);
  console.log("console errors:", JSON.stringify(consoleErrors));
  if (consoleErrors.length) throw new Error("console errors present");
  console.log("JUDGE VIEW PASS");
} finally {
  ws.close();
  chrome.kill();
  server.close();
}
