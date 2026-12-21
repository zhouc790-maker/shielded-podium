// Shielded Podium demo: local simulation of the commit–reveal flow,
// kept as the no-wallet fallback. The real wallet + BSC testnet mode
// (MetaMask connect, live contract reads, real commit/reveal txs) is in
// wallet.js; shielded AnomaPay payouts in anomapay.js (fail-soft).
// Demo hashing uses SHA-256 via WebCrypto as a stand-in for the
// contract's keccak256(score, salt, player).
const $ = (id) => document.getElementById(id);
const TIERS = [0.5, 0.3, 0.2]; // prize tiers, mirrors contract bps [5000,3000,2000]
const POOL = 100; // demo prize pool (test units)
let players = [];
let revealed = false;

async function hashHex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return "0x" + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const salt = () => [...crypto.getRandomValues(new Uint8Array(16))]
  .map((b) => b.toString(16).padStart(2, "0")).join("");

async function addPlayer(name, score) {
  const s = salt();
  const commitment = await hashHex(`${score}:${s}:${name}`);
  players.push({ name, score, salt: s, commitment, verified: false });
}
function setDemoStep(n) {
  [1, 2, 3].forEach((i) => {
    const el = $("demoStep" + i);
    if (!el) return;
    el.classList.toggle("active", i === n);
    el.classList.toggle("done", i < n);
  });
}
const MEDALS = ["🥇", "🥈", "🥉"];
function render() {
  const ranked = revealed
    ? [...players].sort((a, b) => b.score - a.score) : players;
  $("board").innerHTML = ranked.map((p, i) => `<tr${revealed && TIERS[i] ? ' class="winner"' : ""}>
    <td>${revealed && MEDALS[i] ? MEDALS[i] + " " : ""}${p.name}</td>
    <td class="mono">${p.commitment.slice(0, 18)}…</td>
    <td>${revealed ? p.score.toLocaleString() + (p.verified ? ' <span class="ok">✓ verified</span>' : "") : '<span class="mut">hidden</span>'}</td>
    <td>${revealed && TIERS[i] ? (POOL * TIERS[i]).toFixed(0) + " (shielded)" : "—"}</td>
  </tr>`).join("");
}
async function seed() {
  players = []; revealed = false;
  await addPlayer("agent-alpha", 61200);
  await addPlayer("agent-beta", 48900);
  $("revealBtn").disabled = true;
  setDemoStep(1);
  $("attest").textContent = "";
  $("status").textContent = "Round live: 2 agents committed. Their scores are hidden — commit yours.";
  render();
}
$("commitBtn").onclick = async () => {
  const name = $("name").value.trim() || "you";
  const score = Number($("score").value);
  if (!Number.isFinite(score) || score < 0) return;
  if (players.some((p) => p.name === name)) { $("status").textContent = "Already committed — one entry per player."; return; }
  await addPlayer(name, score);
  $("status").textContent = "Committed. Only the hash is public; your score stays private until reveal.";
  setDemoStep(2);
  $("revealBtn").disabled = false;
  render();
};
$("revealBtn").onclick = async () => {
  revealed = true;
  for (const p of players) p.verified = (await hashHex(`${p.score}:${p.salt}:${p.name}`)) === p.commitment;
  const ranked = [...players].sort((a, b) => b.score - a.score);
  const batch = ranked.slice(0, 3).map((p, i) => `${p.name}:${POOL * TIERS[i]}`).join("|");
  const att = await hashHex("payout:" + batch);
  setDemoStep(3);
  $("status").textContent = "Reveal verified against commitments. Prizes paid as shielded AnomaPay transfers (demo — AnomaPay backend access pending, no funds move).";
  $("attest").innerHTML = `Payout attestation anchored on-chain: <span class="mono">${att.slice(0, 26)}…</span> — winners can recompute it from their receipt; observers learn neither amounts nor recipients.`;
  render();
};
$("resetBtn").onclick = seed;
seed();
