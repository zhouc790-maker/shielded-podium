// Shielded Podium — live wallet layer (zero dependencies, no SDK, no build).
//
// Talks to PrivatePrizeBoard on BSC testnet (chain 97) two ways:
//   1. Read-only via public JSON-RPC (works with no wallet installed):
//      round / tiers / players / attestation are loaded live on page open.
//   2. Real transactions via an injected EIP-1193 wallet (MetaMask):
//      connect, switch/add BSC testnet, commit / reveal /
//      registerPayAddressHash / openReveal / attestPayout / nextRound.
// ABI encoding and Keccak-256 are hand-rolled below and verified against
// ethers + live eth_call in ../scripts/verify-frontend-encoding.mjs.
// The local demo in app.js remains as the no-wallet fallback, and
// anomapay.js (shielded payouts) stays fail-soft until backend access lands.
(function () {
  "use strict";

  var CONFIG = {
    chainId: 97,
    chainIdHex: "0x61",
    chainName: "BNB Smart Chain Testnet",
    rpcUrls: [
      "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
      "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
      "https://bsc-testnet-rpc.publicnode.com",
    ],
    nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
    explorer: "https://testnet.bscscan.com",
    contract: "0xa8E4e51ffabd7866B94b378FADCCc6cDFdE4C58a",
  };

  // ---------- Keccak-256 (Keccak-f[1600], rate 1088, domain suffix 0x01) ----------
  var MASK64 = (1n << 64n) - 1n;
  var RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
    0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
    0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
    0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
    0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
    0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
    0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
  ];
  // Rotation offsets, index = x + 5*y.
  var ROT = [
    0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39,
    41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
  ];
  function rotl(v, n) {
    if (n === 0) return v;
    var b = BigInt(n);
    return ((v << b) | (v >> (64n - b))) & MASK64;
  }
  function keccakF(a) {
    for (var round = 0; round < 24; round++) {
      var c = [], d = [], b = new Array(25);
      for (var x = 0; x < 5; x++)
        c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
      for (x = 0; x < 5; x++) d[x] = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (var i = 0; i < 25; i++) a[i] ^= d[i % 5];
      for (var y = 0; y < 5; y++)
        for (x = 0; x < 5; x++)
          b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x + 5 * y]);
      for (y = 0; y < 5; y++)
        for (x = 0; x < 5; x++)
          a[x + 5 * y] =
            b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & b[((x + 2) % 5) + 5 * y] & MASK64);
      a[0] ^= RC[round];
    }
  }
  function keccak256Bytes(bytes) {
    var RATE = 136;
    var a = new Array(25).fill(0n);
    var padded = Array.from(bytes);
    var padLen = RATE - (padded.length % RATE); // pad10*1, domain bit 0x01
    if (padLen === 1) padded.push(0x81);
    else {
      padded.push(0x01);
      for (var p = 0; p < padLen - 2; p++) padded.push(0x00);
      padded.push(0x80);
    }
    for (var off = 0; off < padded.length; off += RATE) {
      for (var i = 0; i < RATE; i++) {
        var lane = (i / 8) | 0;
        a[lane] ^= BigInt(padded[off + i]) << BigInt(8 * (i % 8));
      }
      keccakF(a);
    }
    var out = [];
    for (i = 0; i < 32; i++)
      out.push(Number((a[(i / 8) | 0] >> BigInt(8 * (i % 8))) & 0xffn));
    return out;
  }
  function bytesToHex(bytes) {
    return "0x" + bytes.map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }
  function hexToBytes(hex) {
    hex = hex.replace(/^0x/, "");
    if (hex.length % 2) hex = "0" + hex;
    var out = [];
    for (var i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
    return out;
  }
  function utf8Bytes(str) { return Array.from(new TextEncoder().encode(str)); }
  function keccak256Hex(hexOrBytes) {
    var bytes = typeof hexOrBytes === "string" ? hexToBytes(hexOrBytes) : hexOrBytes;
    return bytesToHex(keccak256Bytes(bytes));
  }
  function keccak256Utf8(str) { return bytesToHex(keccak256Bytes(utf8Bytes(str))); }
  // Contract scheme: keccak256(abi.encodePacked(score, salt, player))
  function commitmentFor(score, saltHex, player) {
    var packed = []
      .concat(hexToBytes(BigInt(score).toString(16).padStart(64, "0")))
      .concat(hexToBytes(saltHex))
      .concat(hexToBytes(player));
    return keccak256Hex(packed);
  }

  // ---------- Minimal ABI codec (only the types this contract uses) ----------
  function word(v) { return BigInt(v).toString(16).padStart(64, "0"); }
  function encodeArg(type, value) {
    if (type === "uint256" || type === "uint16" || type === "uint64") return word(value);
    if (type === "bool") return word(value ? 1 : 0);
    if (type === "address") return value.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    if (type === "bytes32") return value.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    throw new Error("unsupported static type " + type);
  }
  // types: e.g. ["uint256","bytes32","address"], ["uint16[]"], []
  function encodeCall(signature, types, values) {
    var selector = keccak256Utf8(signature).slice(0, 10);
    var head = "", tail = "";
    types.forEach(function (type, i) {
      if (type.endsWith("[]")) {
        head += word(32 * types.length + tail.length / 2);
        var arr = values[i];
        tail += word(arr.length) + arr.map(function (v) {
          return encodeArg(type.slice(0, -2), v);
        }).join("");
      } else {
        head += encodeArg(type, values[i]);
      }
    });
    return selector + head + tail;
  }
  function wordAt(hex, i) { return hex.replace(/^0x/, "").slice(i * 64, i * 64 + 64); }
  function decodeUint(hex, i) { return BigInt("0x" + (wordAt(hex, i || 0) || "0")); }
  function decodeBool(hex, i) { return decodeUint(hex, i) !== 0n; }
  function decodeAddress(hex, i) { return "0x" + wordAt(hex, i || 0).slice(24); }
  function decodeBytes32(hex, i) { return "0x" + wordAt(hex, i || 0); }
  function decodeArray(hex, elemType) {
    var offset = Number(decodeUint(hex, 0)) / 32;
    var len = Number(decodeUint(hex, offset));
    var out = [];
    for (var i = 0; i < len; i++) {
      out.push(elemType === "address"
        ? decodeAddress(hex, offset + 1 + i)
        : decodeUint(hex, offset + 1 + i));
    }
    return out;
  }
  // entries(round, player) -> (bytes32 commitment, uint256 score, bool revealed, uint64 committedAt)
  function decodeEntry(hex) {
    return {
      commitment: decodeBytes32(hex, 0),
      score: decodeUint(hex, 1),
      revealed: decodeBool(hex, 2),
      committedAt: decodeUint(hex, 3),
    };
  }

  var ERRORS = [
    "NotOwner()", "RevealNotOpen()", "RevealAlreadyOpen()", "AlreadyCommitted()",
    "NoCommitment()", "AlreadyRevealed()", "BadReveal()", "BadTiers()",
    "AlreadyAttested()",
  ];
  var ERROR_HINTS = {
    "NotOwner()": "only the round organizer (contract owner) can do this",
    "RevealNotOpen()": "the organizer has not opened the reveal phase yet",
    "RevealAlreadyOpen()": "reveal is already open for this round",
    "AlreadyCommitted()": "this wallet already committed in the current round",
    "NoCommitment()": "this wallet has no commitment in the current round",
    "AlreadyRevealed()": "this wallet already revealed",
    "BadReveal()": "score + salt do not match the commitment (wrong salt?)",
    "BadTiers()": "prize tiers must be non-empty and sum to 10000 bps",
    "AlreadyAttested()": "payout for this round was already attested",
  };
  function decodeRevert(data) {
    if (!data || typeof data !== "string") return null;
    for (var i = 0; i < ERRORS.length; i++) {
      if (data.startsWith(keccak256Utf8(ERRORS[i]).slice(0, 10)))
        return ERRORS[i].replace("()", "") + " — " + ERROR_HINTS[ERRORS[i]];
    }
    if (data.startsWith("0x08c379a0")) { // Error(string)
      try {
        var len = Number(decodeUint(data.slice(10), 1));
        var raw = hexToBytes(data.slice(10 + 128, 10 + 128 + len * 2));
        return new TextDecoder().decode(new Uint8Array(raw));
      } catch (e) { /* fall through */ }
    }
    return null;
  }

  // ---------- JSON-RPC (read-only, no wallet needed) ----------
  var rpcId = 0;
  function rpcCall(method, params) {
    var urls = CONFIG.rpcUrls.slice();
    function attempt() {
      var url = urls.shift();
      if (!url) return Promise.reject(new Error("all public BSC testnet RPCs unreachable"));
      return fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: method, params: params }),
      }).then(function (r) {
        if (!r.ok) throw new Error("RPC HTTP " + r.status);
        return r.json();
      }).then(function (j) {
        if (j.error) {
          var err = new Error(j.error.message || "RPC error");
          err.data = j.error.data;
          throw err;
        }
        return j.result;
      }).catch(function (e) {
        if (e.data) throw e; // contract revert: don't retry other endpoints
        return attempt();
      });
    }
    return attempt();
  }
  function ethCall(data, from) {
    var tx = { to: CONFIG.contract, data: data };
    if (from) tx.from = from;
    return rpcCall("eth_call", [tx, "latest"]);
  }

  var CALLS = {
    owner: function () { return ethCall(encodeCall("owner()", [], [])).then(decodeAddress); },
    roundId: function () { return ethCall(encodeCall("roundId()", [], [])).then(function (h) { return decodeUint(h); }); },
    revealOpen: function () { return ethCall(encodeCall("revealOpen()", [], [])).then(function (h) { return decodeBool(h); }); },
    tiersOf: function (round) {
      return ethCall(encodeCall("tiersOf(uint256)", ["uint256"], [round]))
        .then(function (h) { return decodeArray(h, "uint16"); });
    },
    playersOf: function (round) {
      return ethCall(encodeCall("playersOf(uint256)", ["uint256"], [round]))
        .then(function (h) { return decodeArray(h, "address"); });
    },
    payoutAttestation: function (round) {
      return ethCall(encodeCall("payoutAttestation(uint256)", ["uint256"], [round])).then(decodeBytes32);
    },
    entryOf: function (round, player) {
      return ethCall(encodeCall("entries(uint256,address)", ["uint256", "address"], [round, player]))
        .then(decodeEntry);
    },
    verifiedScore: function (round, player) {
      return ethCall(encodeCall("verifiedScore(uint256,address)", ["uint256", "address"], [round, player]))
        .then(function (h) { return decodeUint(h); });
    },
    payAddressHash: function (player) {
      return ethCall(encodeCall("payAddressHash(address)", ["address"], [player])).then(decodeBytes32);
    },
    commitmentForOnChain: function (score, salt, player) {
      return ethCall(encodeCall("commitmentFor(uint256,bytes32,address)",
        ["uint256", "bytes32", "address"], [score, salt, player])).then(decodeBytes32);
    },
  };

  // Exported for the node verification script; harmless in the browser.
  var api = {
    CONFIG: CONFIG, keccak256Hex: keccak256Hex, keccak256Utf8: keccak256Utf8,
    commitmentFor: commitmentFor, encodeCall: encodeCall,
    decodeUint: decodeUint, decodeBool: decodeBool, decodeAddress: decodeAddress,
    decodeBytes32: decodeBytes32, decodeArray: decodeArray, decodeEntry: decodeEntry,
    decodeRevert: decodeRevert, ethCall: ethCall, rpcCall: rpcCall, CALLS: CALLS,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.ShieldedPodium = api;
  if (typeof document === "undefined") return;

  // ---------- UI wiring ----------
  var $ = function (id) { return document.getElementById(id); };
  var state = { account: null, chainId: null, round: null, owner: null, revealOpen: null };
  var ZERO32 = "0x" + "0".repeat(64);

  function short(addr) { return addr ? addr.slice(0, 6) + "…" + addr.slice(-4) : "—"; }
  function setStatus(msg, isError) {
    var el = $("liveStatus");
    el.textContent = msg;
    el.className = isError ? "err" : "mut";
  }
  function logTx(label, hash, note) {
    var li = document.createElement("li");
    li.innerHTML = label + ': <a target="_blank" rel="noopener" href="' +
      CONFIG.explorer + "/tx/" + hash + '"><span class="mono">' +
      hash.slice(0, 18) + "…</span></a> " + (note || "");
    $("txLog").prepend(li);
    return li;
  }
  function friendlyError(e) {
    if (e && e.code === 4001) return "Request rejected in the wallet — nothing was sent.";
    if (e && e.code === -32002) return "A wallet request is already pending — check MetaMask.";
    var revert = decodeRevert(e && (e.data || (e.error && e.error.data)));
    if (revert) return "Contract would revert: " + revert + ".";
    var msg = (e && e.message) || String(e);
    if (/insufficient funds/i.test(msg))
      return "Insufficient tBNB for gas — get testnet BNB from a BSC testnet faucet, then retry.";
    return msg;
  }

  function refreshLive(finalStatus) {
    if (!finalStatus) setStatus("Loading live state from BSC testnet…");
    return Promise.all([CALLS.roundId(), CALLS.revealOpen(), CALLS.owner()])
      .then(function (r) {
        state.round = r[0]; state.revealOpen = r[1]; state.owner = r[2];
        return Promise.all([
          CALLS.tiersOf(state.round), CALLS.playersOf(state.round),
          CALLS.payoutAttestation(state.round),
        ]);
      })
      .then(function (r) {
        var tiers = r[0], players = r[1], attestation = r[2];
        $("stRound").textContent = state.round.toString();
        $("stReveal").textContent = state.revealOpen ? "open" : "not open yet";
        $("stTiers").textContent = tiers.map(function (t) {
          return (Number(t) / 100) + "%";
        }).join(" / ") || "—";
        $("stPlayers").textContent = players.length.toString() +
          (players.length ? " (" + players.map(short).join(", ") + ")" : "");
        $("stOwner").innerHTML = '<a target="_blank" rel="noopener" href="' +
          CONFIG.explorer + "/address/" + state.owner + '">' + short(state.owner) + "</a>";
        $("stAttest").textContent = attestation === ZERO32
          ? "not attested yet" : attestation.slice(0, 18) + "…";
        setStatus(finalStatus ||
          "Live on BSC testnet (chain 97) — read via public RPC, no wallet needed for this view.");
        updateWalletUI();
        return refreshMyEntry();
      })
      .catch(function (e) {
        setStatus("Could not reach BSC testnet RPC (" + friendlyError(e) +
          "). The demo round below still works offline.", true);
      });
  }

  function saltKey() {
    return "shielded-podium:" + CONFIG.contract + ":round" + state.round +
      ":" + (state.account || "").toLowerCase();
  }
  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(saltKey()) || "null"); }
    catch (e) { return null; }
  }
  function refreshMyEntry() {
    var el = $("myEntry");
    if (!state.account || state.round === null) {
      el.textContent = state.account ? "" : "Connect a wallet to see your entry and send real transactions.";
      return Promise.resolve();
    }
    return Promise.all([CALLS.entryOf(state.round, state.account),
      CALLS.payAddressHash(state.account)])
      .then(function (r) {
        var e = r[0], payHash = r[1];
        var parts = [];
        if (e.commitment === ZERO32) parts.push("not committed in round " + state.round);
        else if (e.revealed) parts.push("revealed ✓ verified score " + e.score.toString());
        else parts.push("committed (score hidden) " + e.commitment.slice(0, 18) + "…");
        parts.push(payHash === ZERO32
          ? "no Pay Address hash registered"
          : "Pay Address hash registered " + payHash.slice(0, 18) + "…");
        el.textContent = "Your entry: " + parts.join(" · ");
        var saved = loadSaved();
        if (saved) {
          $("liveScore").value = saved.score;
          $("liveSalt").value = saved.salt;
        }
      })
      .catch(function (err) { el.textContent = "Entry lookup failed: " + friendlyError(err); });
  }

  function updateWalletUI() {
    var hasWallet = typeof window.ethereum !== "undefined";
    var onChain = state.chainId === CONFIG.chainId;
    $("connectBtn").textContent = !hasWallet
      ? "No wallet detected (install MetaMask)"
      : state.account
        ? (onChain ? "Connected " + short(state.account) : "Switch to BSC testnet")
        : "Connect MetaMask";
    $("walletState").textContent = !hasWallet
      ? "No injected wallet found — live state above is read-only; the demo below is fully playable."
      : state.account
        ? "Account " + state.account + " · chain " + state.chainId +
          (onChain ? " (BSC testnet ✓)" : " — wrong network, transactions are blocked until you switch")
        : "Wallet detected, not connected yet.";
    var canTx = !!(state.account && onChain);
    // Phase-aware: commit only while the round is sealed, reveal only
    // after the organizer opens the reveal phase.
    $("liveCommitBtn").disabled = !canTx || state.revealOpen === true;
    $("liveRevealBtn").disabled = !canTx || state.revealOpen !== true;
    $("registerPayBtn").disabled = !canTx;
    var hint = $("phaseHint");
    if (hint) hint.textContent = state.revealOpen === null ? ""
      : state.revealOpen
        ? "Reveal phase is open for round " + state.round +
          " — committed players can reveal now; new commits wait for the next round."
        : "Round " + state.round + " is sealed — commit your score hash now; " +
          "reveal opens when the organizer ends the round.";
    var isOwner = canTx && state.owner &&
      state.account.toLowerCase() === state.owner.toLowerCase();
    $("ownerBox").style.display = isOwner ? "" : "none";
    ["openRevealBtn", "attestBtn", "nextRoundBtn"].forEach(function (id) {
      $(id).disabled = !isOwner;
    });
  }

  function ensureChain() {
    return window.ethereum.request({ method: "eth_chainId" }).then(function (hex) {
      state.chainId = parseInt(hex, 16);
      if (state.chainId === CONFIG.chainId) return;
      return window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: CONFIG.chainIdHex }],
      }).catch(function (e) {
        if (e.code !== 4902) throw e; // chain not added yet
        return window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: CONFIG.chainIdHex, chainName: CONFIG.chainName,
            nativeCurrency: CONFIG.nativeCurrency, rpcUrls: [CONFIG.rpcUrls[0]],
            blockExplorerUrls: [CONFIG.explorer],
          }],
        });
      }).then(function () { state.chainId = CONFIG.chainId; });
    });
  }

  function connect() {
    if (typeof window.ethereum === "undefined") {
      setStatus("No injected wallet (window.ethereum) found. Install MetaMask, " +
        "or keep using the read-only live view + local demo below.", true);
      return;
    }
    setStatus("Connecting wallet…");
    window.ethereum.request({ method: "eth_requestAccounts" })
      .then(function (accounts) {
        state.account = accounts[0];
        return ensureChain();
      })
      .then(function () {
        updateWalletUI();
        return refreshLive("Wallet connected on BSC testnet. Transactions below are real (testnet tBNB gas only).");
      })
      .catch(function (e) { setStatus(friendlyError(e), true); updateWalletUI(); });
  }

  // Preflight with eth_call so a doomed tx fails with a decoded reason
  // instead of burning gas, then send via the wallet and poll the receipt.
  function sendTx(label, data) {
    if (!state.account) return Promise.reject(new Error("connect a wallet first"));
    if (state.chainId !== CONFIG.chainId)
      return Promise.reject(new Error("wrong network — switch to BSC testnet (97) first"));
    setStatus(label + ": simulating…");
    return ethCall(data, state.account).catch(function (e) {
      throw new Error(friendlyError(e));
    }).then(function () {
      setStatus(label + ": confirm in MetaMask…");
      return window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: state.account, to: CONFIG.contract, data: data }],
      });
    }).then(function (hash) {
      var li = logTx(label, hash, '<span class="mut">pending…</span>');
      setStatus(label + " sent — waiting for confirmation…");
      var tries = 0;
      return new Promise(function (resolve, reject) {
        (function poll() {
          rpcCall("eth_getTransactionReceipt", [hash]).then(function (rcpt) {
            if (rcpt) {
              var ok = rcpt.status === "0x1";
              li.innerHTML = li.innerHTML.replace("pending…",
                ok ? '<span class="ok">confirmed ✓ block ' + parseInt(rcpt.blockNumber, 16) + "</span>"
                   : '<span class="err">reverted on-chain</span>');
              if (ok) resolve(rcpt); else reject(new Error(label + " reverted on-chain"));
            } else if (++tries > 60) {
              li.innerHTML = li.innerHTML.replace("pending…", "still pending — check BscScan");
              resolve(null);
            } else setTimeout(poll, 2000);
          }).catch(function () { setTimeout(poll, 3000); });
        })();
      });
    }).then(function () {
      return refreshLive(label + " confirmed on BSC testnet ✓ (state refreshed below)");
    }).catch(function (e) {
      setStatus(label + " failed: " + friendlyError(e), true);
      throw e;
    });
  }

  function randomSalt() {
    var bytes = crypto.getRandomValues(new Uint8Array(32));
    return bytesToHex(Array.from(bytes));
  }

  function liveCommit() {
    var score = $("liveScore").value.trim();
    if (!/^\d+$/.test(score)) { setStatus("Enter a non-negative integer score first.", true); return; }
    var salt = randomSalt();
    var commitment = commitmentFor(BigInt(score), salt, state.account);
    // Cross-check the hand-rolled hash against the contract before sending.
    CALLS.commitmentForOnChain(BigInt(score), salt, state.account).then(function (onChain) {
      if (onChain.toLowerCase() !== commitment.toLowerCase())
        throw new Error("local commitment does not match contract commitmentFor() — aborting");
      localStorage.setItem(saltKey(), JSON.stringify({ score: score, salt: salt }));
      $("liveSalt").value = salt;
      setStatus("Commitment verified against contract. Salt saved in this browser — " +
        "back it up: without score + salt you cannot reveal.");
      return sendTx("Commit", encodeCall("commit(bytes32)", ["bytes32"], [commitment]));
    }).catch(function (e) { setStatus("Commit failed: " + friendlyError(e), true); });
  }

  function liveReveal() {
    var score = $("liveScore").value.trim();
    var salt = $("liveSalt").value.trim();
    if (!/^\d+$/.test(score) || !/^0x[0-9a-fA-F]{64}$/.test(salt)) {
      setStatus("Reveal needs your original score and the 0x… 32-byte salt from commit time.", true);
      return;
    }
    sendTx("Reveal", encodeCall("reveal(uint256,bytes32)",
      ["uint256", "bytes32"], [BigInt(score), salt])).catch(function () {});
  }

  function registerPay() {
    var addr = $("payAddress").value.trim();
    if (addr.length < 8) { setStatus("Paste your AnomaPay Pay Address first (only its hash goes on-chain).", true); return; }
    var hash = keccak256Utf8(addr);
    sendTx("Register Pay Address hash",
      encodeCall("registerPayAddressHash(bytes32)", ["bytes32"], [hash])).catch(function () {});
  }

  function attest() {
    var descriptor = $("attestInput").value.trim() ||
      ("shielded-podium-payout-round" + state.round + "-" + CONFIG.contract);
    var hash = /^0x[0-9a-fA-F]{64}$/.test(descriptor) ? descriptor : keccak256Utf8(descriptor);
    sendTx("Attest payout", encodeCall("attestPayout(uint256,bytes32)",
      ["uint256", "bytes32"], [state.round, hash])).catch(function () {});
  }

  function nextRound() {
    var tiers = $("tiersInput").value.split(/[,\s]+/).filter(Boolean).map(Number);
    if (!tiers.length || tiers.some(function (t) { return !Number.isInteger(t) || t < 0 || t > 65535; }) ||
        tiers.reduce(function (a, b) { return a + b; }, 0) !== 10000) {
      setStatus("Tiers must be integers summing to 10000 bps, e.g. 5000,3000,2000.", true);
      return;
    }
    sendTx("Next round", encodeCall("nextRound(uint16[])", ["uint16[]"], [tiers]))
      .catch(function () {});
  }

  document.addEventListener("DOMContentLoaded", function () {
    $("contractLink").href = CONFIG.explorer + "/address/" + CONFIG.contract;
    $("contractLink").textContent = CONFIG.contract;
    $("connectBtn").onclick = connect;
    $("refreshBtn").onclick = function () { refreshLive(); };
    $("liveCommitBtn").onclick = liveCommit;
    $("liveRevealBtn").onclick = liveReveal;
    $("registerPayBtn").onclick = registerPay;
    $("openRevealBtn").onclick = function () {
      sendTx("Open reveal", encodeCall("openReveal()", [], [])).catch(function () {});
    };
    $("attestBtn").onclick = attest;
    $("nextRoundBtn").onclick = nextRound;
    if (typeof window.ethereum !== "undefined") {
      // Reflect an already-authorized account without prompting.
      window.ethereum.request({ method: "eth_accounts" }).then(function (accounts) {
        if (accounts && accounts[0]) state.account = accounts[0];
        return window.ethereum.request({ method: "eth_chainId" });
      }).then(function (hex) {
        state.chainId = parseInt(hex, 16);
        updateWalletUI();
      }).catch(function () { updateWalletUI(); });
      if (window.ethereum.on) {
        window.ethereum.on("accountsChanged", function (accounts) {
          state.account = accounts[0] || null;
          updateWalletUI(); refreshMyEntry();
        });
        window.ethereum.on("chainChanged", function (hex) {
          state.chainId = parseInt(hex, 16);
          updateWalletUI(); refreshLive();
        });
      }
    }
    updateWalletUI();
    refreshLive();
  });
})();
