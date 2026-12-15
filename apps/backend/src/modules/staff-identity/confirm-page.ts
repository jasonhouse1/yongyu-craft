// WO-H02-HERO-INTEGRATION-01 · I-A1: the trusted H02 confirmation page (isolated MVP; not mounted in production).
//
// Why a page and not only the JSON view API: the staff member must see the operation as H02 stored it, rendered by
// H02's own origin, before touching the passkey. A business back office can only *link* here (with a suggested
// operation in the query string); it cannot render, frame, script or read this page:
//   - served by the H02 router only, on the H02 origin (the router refuses business origins in its origin list);
//   - Content-Security-Policy: no inline script/style, only same-origin script/style/fetch, frame-ancestors 'none';
//   - X-Frame-Options DENY, COOP/CORP same-origin, Referrer-Policy no-referrer, no-store;
//   - the suggested operation is shown as an unconfirmed suggestion; only a click creates the intent (POST, same-origin,
//     CSRF), and what is then shown for confirmation is read back from the database (GET /step-up/intents/:id);
//   - every value is written with textContent (never innerHTML); the grant id is only handed to same-origin H02 paths.
// The session and CSRF cookies are __Host- cookies of the H02 host: no other host (business back office included) can
// read them, and the signing private key lives only in the H02 process (service-token.ts).

export const CONFIRM_PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; font-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const CONFIRM_HTML = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>永裕 H02｜確認操作</title>
<link rel="stylesheet" href="confirm.css">
</head>
<body>
<main>
  <h1>確認操作</h1>
  <p class="who">此頁由永裕身分系統（H02）提供。內容是資料庫中儲存的操作，不是來源頁面的文字。</p>
  <section id="suggested" hidden>
    <h2>來源頁面提出的操作（尚未建立）</h2>
    <dl id="suggested-list"></dl>
    <button id="propose" type="button">建立確認單</button>
  </section>
  <section id="intent" hidden>
    <h2>待確認的操作</h2>
    <dl id="intent-list"></dl>
    <p id="intent-expires"></p>
    <button id="confirm" type="button">以 passkey 確認</button>
  </section>
  <p id="status" role="status" aria-live="polite"></p>
</main>
<script src="confirm.js"></script>
</body>
</html>
`;

export const CONFIRM_CSS = `:root{color-scheme:light dark;font-family:system-ui,sans-serif}
main{max-width:34rem;margin:2rem auto;padding:0 1rem}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.4rem 1rem}
dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}
button{font:inherit;padding:.6rem 1.2rem;cursor:pointer}
.who{opacity:.8}#status{min-height:1.5em}
`;

export const CONFIRM_JS = `"use strict";
(function () {
  var q = new URLSearchParams(location.search);
  var base = location.pathname.replace(/\\/confirm$/, "");
  var $ = function (id) { return document.getElementById(id); };
  var say = function (t) { $("status").textContent = t; };
  var csrf = function () {
    var m = document.cookie.split("; ").filter(function (c) { return c.indexOf("__Host-yy_staff_csrf=") === 0; });
    return m.length === 1 ? m[0].slice("__Host-yy_staff_csrf=".length) : "";
  };
  var call = function (method, path, body) {
    return fetch(base + path, {
      method: method, credentials: "same-origin", cache: "no-store", redirect: "error",
      headers: body === undefined ? { "X-YY-Staff-CSRF": csrf() } : { "Content-Type": "application/json", "X-YY-Staff-CSRF": csrf() },
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, body: j }; }); });
  };
  var fill = function (dl, rows) {
    while (dl.firstChild) dl.removeChild(dl.firstChild);
    rows.forEach(function (r) {
      var dt = document.createElement("dt"); dt.textContent = r[0];
      var dd = document.createElement("dd"); dd.textContent = r[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
  };
  var b64 = function (s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }).buffer; };
  var u64 = function (b) { var s = ""; new Uint8Array(b).forEach(function (x) { s += String.fromCharCode(x); }); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  var safeReturn = function () { var r = q.get("return") || ""; return /^\\/[A-Za-z0-9_\\-\\/]{0,200}$/.test(r) && r.indexOf("//") < 0 ? r : null; };

  var params = {};
  q.forEach(function (v, k) { if (k.indexOf("p.") === 0) params[k.slice(2)] = v; });

  function show(intentId) {
    call("GET", "/step-up/intents/" + encodeURIComponent(intentId)).then(function (r) {
      if (r.status !== 200) { say("找不到這筆確認單，或它不屬於目前登入的工作階段。"); return; }
      var v = r.body;
      var rows = [["操作", v.action], ["對象", v.targetLabel ? v.targetLabel + "（" + v.target + "）" : v.target]];
      Object.keys(v.params || {}).sort().forEach(function (k) { rows.push(["參數 " + k, v.params[k]]); });
      fill($("intent-list"), rows);
      $("intent-expires").textContent = "有效至 " + new Date(v.expiresAt).toLocaleString();
      $("suggested").hidden = true;
      $("intent").hidden = false;
      $("confirm").disabled = v.confirmed;
      if (v.confirmed) say("這筆確認單已經確認過，不能再用。");
      $("confirm").onclick = function () { confirmIntent(intentId, v.action); };
    });
  }

  function confirmIntent(intentId, action) {
    $("confirm").disabled = true;
    say("請用 passkey 確認……");
    call("POST", "/step-up/intents/" + encodeURIComponent(intentId) + "/begin", {}).then(function (r) {
      if (r.status !== 200) throw new Error("begin");
      var o = r.body;
      return navigator.credentials.get({ publicKey: {
        challenge: b64(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: "required",
        allowCredentials: (o.allowCredentials || []).map(function (c) { return { type: "public-key", id: b64(c.id) }; })
      } });
    }).then(function (cred) {
      var a = cred.response;
      return call("POST", "/step-up/intents/" + encodeURIComponent(intentId) + "/finish", { response: {
        id: cred.id, rawId: u64(cred.rawId), type: cred.type, clientExtensionResults: {},
        response: { clientDataJSON: u64(a.clientDataJSON), authenticatorData: u64(a.authenticatorData), signature: u64(a.signature),
                    userHandle: a.userHandle ? u64(a.userHandle) : undefined } } });
    }).then(function (r) {
      if (r.status !== 200) throw new Error("finish");
      var grant = r.body.grantId;
      if (action === "passkey.add_own") return addOwn(grant);
      say("已確認。授權單 " + grant + "，5 分鐘內只能用一次。");
      var ret = safeReturn();
      if (ret) location.assign(ret + "#grant=" + encodeURIComponent(grant));
    }).catch(function () { say("確認沒有完成。請重新整理此頁再試一次。"); });
  }

  function addOwn(grant) {
    say("請建立新的 passkey……");
    return call("POST", "/passkeys/add/begin", { grantId: grant }).then(function (r) {
      if (r.status !== 200) throw new Error("add-begin");
      var o = r.body;
      return navigator.credentials.create({ publicKey: {
        challenge: b64(o.challenge), rp: o.rp, user: { id: b64(o.user.id), name: o.user.name, displayName: o.user.displayName },
        pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: "none",
        excludeCredentials: (o.excludeCredentials || []).map(function (c) { return { type: "public-key", id: b64(c.id) }; }),
        authenticatorSelection: o.authenticatorSelection
      } });
    }).then(function (cred) {
      var a = cred.response;
      return call("POST", "/passkeys/add/finish", { grantId: grant, response: {
        id: cred.id, rawId: u64(cred.rawId), type: cred.type, clientExtensionResults: {},
        response: { clientDataJSON: u64(a.clientDataJSON), attestationObject: u64(a.attestationObject),
                    transports: a.getTransports ? a.getTransports() : [] } } });
    }).then(function (r) {
      if (r.status !== 204) throw new Error("add-finish");
      say("新的 passkey 已加入你的帳號。");
    });
  }

  if (q.get("intent")) { show(q.get("intent")); return; }
  if (q.get("action") && q.get("target")) {
    var rows = [["操作", q.get("action")], ["對象", q.get("target")]];
    Object.keys(params).sort().forEach(function (k) { rows.push(["參數 " + k, params[k]]); });
    fill($("suggested-list"), rows);
    $("suggested").hidden = false;
    $("propose").onclick = function () {
      $("propose").disabled = true;
      call("POST", "/step-up/intents", { action: q.get("action"), target: q.get("target"), params: params }).then(function (r) {
        if (r.status !== 201) { say("無法建立確認單（沒有權限、參數不正確，或未確認的單太多）。"); return; }
        show(r.body.intentId);
      });
    };
    return;
  }
  say("沒有要確認的操作。");
})();
`;
