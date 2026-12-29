// AnomaPay identity layer UI: generate a real Pay Address in-browser
// with the official @anomaorg/anoma-app-sdk (bundled in
// anoma-identity.bundle.js, exposes window.AnomaIdentity).
//
// Honest scope: identity generation + validation are LIVE and local.
// Shielded settlement execution is simulated / fail-soft until
// AnomaPay backend credentials are issued by Heliax — nothing here
// moves funds. Only keccak256(payAddress) ever goes on-chain, via
// the existing registerPayAddressHash flow in wallet.js.
//
// Keyring handling: the generated keyring JSON is kept ONLY in
// sessionStorage (cleared when the tab closes) so the winner can
// back it up during the session. It is never sent anywhere, never
// put on-chain, and never written to localStorage. Losing it means
// losing access to prizes sent to this Pay Address — the UI says so.
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var STORAGE_KEY = "shielded-podium:anoma-keyring-json";

  function setStatus(html, cls) {
    var el = $("identityStatus");
    if (!el) return;
    el.innerHTML = html;
    el.className = cls || "mut";
  }

  function validateCurrent() {
    var input = $("payAddress");
    if (!input || !window.AnomaIdentity) return;
    var addr = input.value.trim();
    if (!addr) return;
    var ok = false;
    try { ok = window.AnomaIdentity.isValidPayAddress(addr); } catch (e) { ok = false; }
    if (ok) {
      var roundtrip = false;
      try {
        roundtrip = window.AnomaIdentity.encodePayAddress(
          window.AnomaIdentity.decodePayAddress(addr)) === addr;
      } catch (e) { roundtrip = false; }
      setStatus("✓ Valid AnomaPay Pay Address (" + addr.length +
        " chars, SDK isValidPayAddress" +
        (roundtrip ? " + decode/re-encode round-trip" : "") +
        "). Registering puts only its keccak256 hash on-chain.", "ok");
    } else {
      setStatus("✗ That does not validate as an AnomaPay Pay Address " +
        "(SDK isValidPayAddress). Generate one, or paste a full address.", "err");
    }
  }

  function generate() {
    var btn = $("generatePayBtn");
    if (!window.AnomaIdentity) {
      setStatus("Identity bundle failed to load — reload the page. " +
        "No address was generated.", "err");
      return;
    }
    if (btn) btn.disabled = true;
    try {
      var A = window.AnomaIdentity;
      var keyring = A.createUserKeyring();
      var payAddress = A.encodePayAddress(A.extractUserPublicKeys(keyring));
      if (!A.isValidPayAddress(payAddress)) throw new Error("generated address failed validation");
      var roundtrip = A.encodePayAddress(A.decodePayAddress(payAddress)) === payAddress;
      if (!roundtrip) throw new Error("decode/re-encode round-trip mismatch");

      // Session-only backup copy; never persisted beyond the tab.
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(A.toUserKeyringJson(keyring)));
      } catch (e) { /* sessionStorage unavailable: address still usable */ }

      var input = $("payAddress");
      input.value = payAddress;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      setStatus("✓ Pay Address generated locally with the official Anoma SDK " +
        "v" + A.sdkVersion + " (" + payAddress.length + " chars, validated + " +
        "round-trip checked) and filled in above. Next: connect MetaMask and " +
        "click “Register Pay Address hash” — only the hash goes on-chain. " +
        "<b>Back up your keyring now</b> (download button above): it lives only in this " +
        "tab's sessionStorage and is gone when the tab closes; without it, " +
        "prizes sent to this address cannot be claimed.", "ok");
      var dl = $("downloadKeyringBtn");
      if (dl) dl.disabled = false;
    } catch (e) {
      setStatus("Generation failed: " + (e && e.message ? e.message : e) +
        ". Nothing was registered.", "err");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function downloadKeyring() {
    var raw = null;
    try { raw = sessionStorage.getItem(STORAGE_KEY); } catch (e) { raw = null; }
    if (!raw) {
      setStatus("No keyring in this tab session — generate a Pay Address first.", "err");
      return;
    }
    var blob = new Blob([raw], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "anoma-keyring-backup.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    setStatus("Keyring backup downloaded. Store it like a private key — " +
      "anyone with this file controls prizes sent to your Pay Address. " +
      "Never share it with the organizer; only the Pay Address itself is shared.", "mut");
  }

  function init() {
    var gen = $("generatePayBtn");
    if (gen) gen.onclick = generate;
    var dl = $("downloadKeyringBtn");
    if (dl) dl.onclick = downloadKeyring;
    var input = $("payAddress");
    if (input) input.addEventListener("change", validateCurrent);
    // Restore the backup-button state if this tab already generated one.
    try {
      if (sessionStorage.getItem(STORAGE_KEY) && dl) dl.disabled = false;
    } catch (e) { /* ignore */ }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
