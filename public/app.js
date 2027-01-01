/* SciDigest website: settings, accounts and sync, topics, saved papers, reading history,
   sharing, citations and offline support. No AI is used here: changing settings only
   re-sorts papers that were already published, so it never costs anything. */
(function () {
  "use strict";
  var C = window.SCIDIGEST || {};
  var ROOT = C.root || "";
  var TOPICS = C.topics || {};
  var STATE_KEY = "scidigest-v1", ACCOUNT_KEY = "scidigest-account", FLASH_KEY = "scidigest-flash";
  var LIMITS = { read: 500, saved: 300, ideas: 25 };
  function qkey(q) { return String(q || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }

  // ------------------------------------------------------------- storage
  function load(key) { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; } }
  function save(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  function forget(key) { try { localStorage.removeItem(key); } catch (e) {} }

  function paperLimit() { var n = +(S && S.count); return n === 0 ? 0 : (n > 0 ? n : 6); }

  function defaults() {
    return { topics: [], theme: "", size: "m", count: 6, saver: false, motion: false, dimread: true,
             citeStyle: "apa", ideaLevel: "undergraduate", ideaTime: "term", ideaWatch: true, follows: [], cards: {},
             ideaUrl: "", ideaToken: "", saved: {}, read: {}, ideas: [], updated: 0 };
  }

  var S = load(STATE_KEY);
  if (!S) {                         // first visit, or migrate settings from the previous version
    S = defaults();
    var legacy = function (k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
    if (legacy("scidigest-topics")) S.topics = legacy("scidigest-topics").split(",").filter(Boolean);
    S.theme = legacy("scidigest-theme");
    S.ideaUrl = legacy("scidigest-idea-url");
    S.ideaToken = legacy("scidigest-idea-token");
    save(STATE_KEY, S);
  }
  S = Object.assign(defaults(), S);
  S.topics = (S.topics || []).filter(function (t) { return TOPICS[t]; });

  var account = load(ACCOUNT_KEY);   // {token, email, lastSync}

  function trim() {
    var keys = Object.keys(S.read).sort(function (a, b) { return S.read[b] - S.read[a]; });
    keys.slice(LIMITS.read).forEach(function (k) { delete S.read[k]; });
    var sk = Object.keys(S.saved).sort(function (a, b) { return (S.saved[b].at || 0) - (S.saved[a].at || 0); });
    sk.slice(LIMITS.saved).forEach(function (k) { delete S.saved[k]; });
    S.ideas = (S.ideas || []).slice(0, LIMITS.ideas);
  }

  function commit(opts) {
    trim();
    S.updated = Date.now();
    save(STATE_KEY, S);
    if (!(opts && opts.noSync)) scheduleSync();
  }

  function server() { return (S.ideaUrl || C.ideaUrl || "").replace(/\/+$/, ""); }

  // ------------------------------------------------------------- appearance
  function applyLook() {
    var h = document.documentElement;
    if (S.theme) h.dataset.theme = S.theme; else delete h.dataset.theme;
    if (S.size && S.size !== "m") h.dataset.size = S.size; else delete h.dataset.size;
    if (S.motion) h.dataset.motion = "reduce"; else delete h.dataset.motion;
    if (S.saver) h.dataset.saver = "1"; else delete h.dataset.saver;
    if (S.dimread) h.dataset.dimread = "1"; else delete h.dataset.dimread;
  }
  applyLook();

  // ------------------------------------------------------------- helpers
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return [].slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // App-style pop-up instead of the browser's alert/confirm. Tapping outside or Esc closes it.
  function modal(title, message, okLabel, cancelLabel, danger) {
    return new Promise(function (resolve) {
      var d = el("dialog", "mini"), body = el("div", "mb"), foot = el("div", "mf");
      body.appendChild(el("h2", null, title)); if (message) body.appendChild(el("p", null, message));
      if (cancelLabel) { var c = el("button", "secondary", cancelLabel); c.type = "button"; c.onclick = function () { done(false); }; foot.appendChild(c); }
      var ok = el("button", "primary" + (danger ? " danger" : ""), okLabel || "OK"); ok.type = "button"; ok.onclick = function () { done(true); }; foot.appendChild(ok);
      d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
      function done(v) { if (d.open) d.close(); d.parentNode && d.parentNode.removeChild(d); resolve(v); }
      d.addEventListener("cancel", function (e) { e.preventDefault(); done(false); });
      d.addEventListener("click", function (e) { if (e.target === d) done(false); });
      d.showModal(); ok.focus();
    });
  }
  function ask(title, message, okLabel, danger) { return modal(title, message, okLabel, "Cancel", danger); }
  function tell(title, message) { return modal(title, message, "OK"); }

  // A short message at the bottom. With undo, it shows an Undo button and stays a little longer.
  var toastTimer;
  function toast(msg, undo) {
    var old = $(".toast"); if (old) old.remove();
    clearTimeout(toastTimer);
    document.dispatchEvent(new Event("scidigest:toast"));   // the small privacy notice makes room
    var t = el("div", "toast" + (undo ? " has-undo" : ""));
    t.setAttribute("role", "status");
    t.appendChild(el("span", null, msg));
    if (undo) {
      var u = el("button", "undo", "Undo"); u.type = "button";
      u.onclick = function () { clearTimeout(toastTimer); t.remove(); undo(); };
      t.appendChild(u);
    }
    document.body.appendChild(t);
    toastTimer = setTimeout(function () { t.remove(); }, undo ? 6000 : 3200);
  }


  // Copies text. Resolves true when it worked; when the browser blocks copying, it shows the text in a
  // small pop-up, already selected, so it can be copied by hand, and resolves false.
  function copyFallback(text) {
    var ta = el("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    ta.remove();
    return ok;
  }
  function copyByHand(text) {
    var d = el("dialog", "mini"), body = el("div", "mb"), foot = el("div", "mf");
    body.appendChild(el("h2", null, "Copy this"));
    body.appendChild(el("p", null, "Your browser didn't allow copying automatically. Select the text and copy it."));
    var box = el("textarea", "copybox"); box.value = text; box.setAttribute("readonly", ""); box.rows = Math.min(6, Math.ceil(text.length / 40) + 1);
    body.appendChild(box);
    var ok = el("button", "primary", "Done"); ok.type = "button"; foot.appendChild(ok);
    d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
    function done() { if (d.open) d.close(); if (d.parentNode) d.parentNode.removeChild(d); }
    ok.onclick = done; d.addEventListener("close", function () { if (d.parentNode) d.parentNode.removeChild(d); });
    d.addEventListener("click", function (e) { if (e.target === d) done(); });
    d.showModal(); box.focus(); box.select();
  }
  function copy(text) {
    var fail = function () { if (copyFallback(text)) return true; copyByHand(text); return false; };
    try {
      if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, fail);
      }
    } catch (e) {}
    return Promise.resolve(fail());
  }

  function api(path, method, body) {
    var url = server();
    if (!url) return Promise.reject(new Error("Add your SciDigest server address under “Server for Idea Check and accounts” first."));
    var headers = { "Content-Type": "application/json" };
    if (account && account.token) headers.Authorization = "Bearer " + account.token;
    return fetch(url + path, { method: method || "GET", headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) { var e = new Error(d.error || ("Server error " + r.status)); e.status = r.status; throw e; }
          return d;
        });
      }, function () { throw new Error("Couldn't reach the server. Check your connection and the server address."); });
  }

  // ------------------------------------------------------------- sync
  function syncable() {
    return { topics: S.topics, theme: S.theme, size: S.size, count: S.count, saver: S.saver, motion: S.motion, dimread: S.dimread,
             citeStyle: S.citeStyle, ideaLevel: S.ideaLevel, ideaTime: S.ideaTime, ideaWatch: S.ideaWatch, follows: S.follows,
             saved: S.saved, read: S.read, ideas: S.ideas, updated: S.updated };
  }

  var syncTimer;
  function scheduleSync() {
    if (!account) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushNow, 1500);       // batch quick changes into one request
  }

  function pushNow() {
    if (!account) return Promise.resolve();
    return api("/me/data", "PUT", { data: syncable() }).then(function () {
      account.lastSync = Date.now(); save(ACCOUNT_KEY, account); renderAccount();
    }, function (e) {
      if (e.status === 401) { account = null; forget(ACCOUNT_KEY); renderAccount(); toast("Please sign in again to keep syncing."); }
    });
  }

  function merge(remote) {
    remote = remote || {};
    var newer = (remote.updated || 0) > (S.updated || 0);
    if (newer) ["topics", "theme", "size", "count", "saver", "motion", "dimread", "citeStyle", "ideaLevel", "ideaTime", "ideaWatch", "follows"].forEach(function (k) { if (k in remote) S[k] = remote[k]; });
    S.saved = Object.assign({}, remote.saved || {}, S.saved);
    S.read = Object.assign({}, remote.read || {}, S.read);
    var seen = {}, ideas = [];
    (S.ideas || []).concat(remote.ideas || []).sort(function (a, b) { return (b.at || 0) - (a.at || 0); })
      .forEach(function (i) { var k = qkey(i.q); if (!seen[k]) { seen[k] = 1; ideas.push(i); } });
    S.ideas = ideas;
    S.topics = (S.topics || []).filter(function (t) { return TOPICS[t]; });
  }

  function signedIn(result, message) {
    account = { token: result.token, email: result.account.email, lastSync: Date.now() };
    save(ACCOUNT_KEY, account);
    merge(result.account.data);
    commit({ noSync: true });
    return pushNow().then(function () {
      try { sessionStorage.setItem(FLASH_KEY, message); } catch (e) {}
      location.reload();
    });
  }

  // On load: quietly pull changes made on other devices (at most every 10 minutes).
  function pullIfStale() {
    if (!account || !server()) return;
    if (Date.now() - (account.lastSync || 0) < 600000) return;
    api("/me").then(function (me) {
      var before = JSON.stringify(syncable());
      merge(me.data); commit({ noSync: true });
      account.lastSync = Date.now(); save(ACCOUNT_KEY, account);
      if (JSON.stringify(syncable()) !== before) { applyLook(); pushNow(); }
    }, function (e) { if (e.status === 401) { account = null; forget(ACCOUNT_KEY); } });
  }

  // ------------------------------------------------------------- account UI
  var acctMode = "signin";
  function renderAccount() {
    document.dispatchEvent(new Event("scidigest:account"));
    var box = $("#account-box"); if (!box) return;
    box.innerHTML = "";
    var wrap = el("div", "acct"); box.appendChild(wrap);

    if (account) {
      var who = el("div", "who"), av = el("div", "av", (account.email || "?")[0].toUpperCase()), t = el("div");
      t.appendChild(el("div", "em", account.email));
      t.appendChild(el("div", "st", account.lastSync ? "Synced " + new Date(account.lastSync).toLocaleString() : "Signed in"));
      who.appendChild(av); who.appendChild(t); wrap.appendChild(who);
      wrap.appendChild(el("p", "help", "Your topics, settings, saved papers, reading history and idea checks are saved to your account and sync to every device where you sign in."));
      var checks = el("div", "who"); checks.style.display = "none"; wrap.appendChild(checks);
      api("/me").then(function (me) {
        if (!me.checks) return;
        checks.style.display = "";
        var t = el("div"); t.appendChild(el("div", "em", "Idea Check"));
        t.appendChild(el("div", "st", me.checks.free_left + " of " + me.checks.free_per_day + " free checks left today · " + me.checks.credits + " bought check" + (me.checks.credits === 1 ? "" : "s") + " left"));
        checks.appendChild(t);
        api("/billing/info").then(function (b) {
          if (!b.enabled) return;
          var buy = el("button", "listbtn", "Buy " + b.pack_size + " more checks for " + b.price); buy.type = "button";
          buy.onclick = function () { buyChecks(buy); };
          checks.parentNode.insertBefore(buy, checks.nextSibling);
        });
      }, function () {});
      var row = el("div", "btnlist");
      var syncBtn = el("button", "listbtn", "Sync now"); syncBtn.type = "button";
      syncBtn.onclick = function () { syncBtn.disabled = true; pushNow().then(function () { syncBtn.disabled = false; toast("Synced"); }); };
      var out = el("button", "listbtn", "Sign out"); out.type = "button";
      out.onclick = function () { account = null; forget(ACCOUNT_KEY); renderAccount(); toast("Signed out. Your settings stay on this device."); };
      var del = el("button", "listbtn danger", "Delete account"); del.type = "button";
      del.onclick = function () { acctMode = "delete"; renderDelete(wrap); };
      row.appendChild(syncBtn); row.appendChild(out); row.appendChild(del); wrap.appendChild(row);
      return;
    }

    if (!server()) {
      wrap.appendChild(el("p", "help", "Create an account to save your topics, saved papers and idea checks and use them on all your devices. Accounts need the SciDigest server: add its address below under “Server for Idea Check and accounts”. Until then, everything is saved in this browser."));
      return;
    }

    var tabs = el("div", "seg"), modes = [["signin", "Sign in"], ["signup", "Create account"]];
    modes.forEach(function (m) {
      var l = el("label"), i = el("input"); i.type = "radio"; i.name = "acctmode"; i.checked = acctMode === m[0];
      i.onchange = function () { acctMode = m[0]; renderAccount(); };
      l.appendChild(i); l.appendChild(document.createTextNode(m[1])); tabs.appendChild(l);
    });
    if (acctMode === "signin" || acctMode === "signup") wrap.appendChild(tabs);

    var form = el("form", "acct"); form.noValidate = true; wrap.appendChild(form);
    function field(label, type, name, auto) {
      var f = el("label", "field"); f.appendChild(el("span", null, label));
      var i = el("input"); i.type = type; i.name = name; i.autocomplete = auto; i.required = true; f.appendChild(i); form.appendChild(f); return i;
    }
    var msg = el("div", "msg hidden");
    function show(text, ok) { msg.textContent = text; msg.className = "msg " + (ok ? "ok" : "err"); }

    if (acctMode === "reset") {
      var em = field("Email", "email", "email", "email"), code = field("Recovery code", "text", "code", "one-time-code"),
          pw = field("New password (8+ characters)", "password", "new", "new-password");
      form.appendChild(msg);
      var go = el("button", "primary", "Reset password"); go.type = "submit"; form.appendChild(go);
      var back = el("button", "linkbtn", "Back to sign in"); back.type = "button"; back.onclick = function () { acctMode = "signin"; renderAccount(); };
      form.appendChild(back);
      form.onsubmit = function (ev) {
        ev.preventDefault(); go.disabled = true;
        api("/auth/reset", "POST", { email: em.value, recovery_code: code.value, new_password: pw.value })
          .then(function (r) { showCode(wrap, r, "Password changed. You're signed in."); }, function (e) { show(e.message); go.disabled = false; });
      };
      return;
    }

    var email = field("Email", "email", "email", "email");
    var pass = field(acctMode === "signup" ? "Password (8+ characters)" : "Password", "password", "password",
                     acctMode === "signup" ? "new-password" : "current-password");
    form.appendChild(msg);
    var submit = el("button", "primary", acctMode === "signup" ? "Create account" : "Sign in"); submit.type = "submit";
    form.appendChild(submit);
    if (acctMode === "signin") {
      var forgot = el("button", "linkbtn", "Forgot password?"); forgot.type = "button";
      forgot.onclick = function () { acctMode = "reset"; renderAccount(); }; form.appendChild(forgot);
    } else {
      var terms = consentBox("I agree to the ", [["Terms of Service", "terms.html"], [" and ", null], ["Privacy Policy", "privacy.html"]]);
      var age = consentBox("I'm 16 or older", []);
      form.insertBefore(terms.wrap, msg); form.insertBefore(age.wrap, msg);
      form.appendChild(el("p", "help", "Your settings, saved papers and idea checks on this device will be copied to the new account. Your password is stored only as a secure hash. You can delete the account at any time."));
    }
    form.onsubmit = function (ev) {
      ev.preventDefault();
      if (!email.value || !pass.value) { show("Enter your email and password."); return; }
      if (acctMode === "signup" && !(terms.input.checked && age.input.checked)) {
        show("To create an account, please accept the Terms and Privacy Policy and confirm you're 16 or older."); return;
      }
      submit.disabled = true;
      if (acctMode === "signup") {
        api("/auth/signup", "POST", { email: email.value, password: pass.value, data: syncable(),
                                      consent: { terms: true, age16: true, version: C.legalVersion } })
          .then(function (r) { showCode(wrap, r, "Account created. You're signed in."); }, function (e) { show(e.message); submit.disabled = false; });
      } else {
        api("/auth/login", "POST", { email: email.value, password: pass.value })
          .then(function (r) { return signedIn(r, "Signed in. Your settings are synced."); }, function (e) { show(e.message); submit.disabled = false; });
      }
    };
  }

  function consentBox(text, links) {
    var wrap = el("label", "consent"), input = el("input"); input.type = "checkbox"; input.required = true;
    var span = el("span", null, text);
    links.forEach(function (l) {
      if (!l[1]) { span.appendChild(document.createTextNode(l[0])); return; }
      var a = el("a", null, l[0]); a.href = ROOT + l[1]; a.target = "_blank"; a.rel = "noopener"; span.appendChild(a);
    });
    wrap.appendChild(input); wrap.appendChild(span);
    return { wrap: wrap, input: input };
  }

  // Paid idea-check packs (Stripe Checkout). Card details are entered on Stripe's page, never here.
  function buyChecks(btn) {
    if (!account) { toast("Sign in first (Settings → Account)."); return; }
    if (btn) btn.disabled = true;
    api("/billing/checkout", "POST", {}).then(function (r) { location.href = r.url; },
      function (e) { if (btn) btn.disabled = false; toast(e.message); });
  }

  function showCode(wrap, result, message) {
    wrap.innerHTML = "";
    wrap.appendChild(el("p", "msg ok", message));
    wrap.appendChild(el("p", "help", "Save this recovery code somewhere safe. It's the only way to reset your password if you forget it, and it won't be shown again."));
    var code = el("div", "code", result.recovery_code); wrap.appendChild(code);
    var row = el("div", "btnlist");
    var c = el("button", "listbtn", "Copy recovery code"); c.type = "button";
    c.onclick = function () { copy(result.recovery_code).then(function (ok) { if (ok) toast("Recovery code copied"); }); };
    var done = el("button", "primary", "I've saved it"); done.type = "button";
    done.onclick = function () { signedIn(result, message); };
    row.appendChild(c); row.appendChild(done); wrap.appendChild(row);
  }

  function renderDelete(wrap) {
    wrap.innerHTML = "";
    wrap.appendChild(el("p", "help", "Deleting your account permanently removes it and everything synced to it from the server. Your settings on this device stay. Enter your password to confirm."));
    var f = el("label", "field"); f.appendChild(el("span", null, "Password"));
    var pw = el("input"); pw.type = "password"; pw.autocomplete = "current-password"; f.appendChild(pw); wrap.appendChild(f);
    var msg = el("div", "msg hidden"); wrap.appendChild(msg);
    var row = el("div", "btnlist");
    var go = el("button", "listbtn danger", "Delete my account permanently"); go.type = "button";
    var cancel = el("button", "listbtn", "Cancel"); cancel.type = "button";
    cancel.onclick = function () { acctMode = "signin"; renderAccount(); };
    go.onclick = function () {
      go.disabled = true;
      api("/me/delete", "POST", { password: pw.value }).then(function () {
        account = null; forget(ACCOUNT_KEY); renderAccount(); toast("Your account was deleted.");
      }, function (e) { msg.textContent = e.message; msg.className = "msg err"; go.disabled = false; });
    };
    row.appendChild(go); row.appendChild(cancel); wrap.appendChild(row);
  }

  // ------------------------------------------------------------- settings sheet
  var dlg = $("#settings");
  if (dlg) {
    var boxes = $$("input[name=topic]", dlg), all = $("#all-topics");
    var syncAll = function () {
      all.checked = !boxes.some(function (b) { return b.checked; });
      $$(".selgroup", dlg).forEach(function (btn) {
        var g = boxes.filter(function (b) { return b.dataset.group === btn.dataset.group; });
        btn.textContent = g.every(function (b) { return b.checked; }) ? "Clear" : "Select all";
      });
    };
    var open = function () {
      boxes.forEach(function (b) { b.checked = S.topics.indexOf(b.value) >= 0; });
      $$("input[name=theme]", dlg).forEach(function (r) { r.checked = r.value === (S.theme || ""); });
      $$("input[name=size]", dlg).forEach(function (r) { r.checked = r.value === (S.size || "m"); });
      $$("input[name=count]", dlg).forEach(function (r) { r.checked = +r.value === paperLimit(); });
      $("#opt-saver").checked = !!S.saver; $("#opt-motion").checked = !!S.motion; $("#opt-dimread").checked = !!S.dimread;
      $("#idea-url").value = S.ideaUrl || ""; $("#idea-token").value = S.ideaToken || "";
      $("#opt-cite").value = S.citeStyle || "apa"; $("#opt-level").value = S.ideaLevel || "undergraduate";
      $("#opt-time").value = S.ideaTime || "term"; $("#opt-watch").checked = S.ideaWatch !== false;
      syncAll(); acctMode = "signin"; renderAccount();
      dlg.showModal();
      var c = $(".content", dlg); if (c) c.scrollTop = 0;
    };
    boxes.forEach(function (b) { b.addEventListener("change", syncAll); });
    all.addEventListener("change", function () { if (all.checked) boxes.forEach(function (b) { b.checked = false; }); syncAll(); });
    $$(".selgroup", dlg).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var g = boxes.filter(function (b) { return b.dataset.group === btn.dataset.group; }), on = !g.every(function (b) { return b.checked; });
        g.forEach(function (b) { b.checked = on; }); syncAll();
      });
    });
    // Appearance and reading options preview instantly.
    $$("input[name=theme], input[name=size], #opt-saver, #opt-motion, #opt-dimread", dlg).forEach(function (i) {
      i.addEventListener("change", function () {
        var prev = { theme: S.theme, size: S.size, saver: S.saver, motion: S.motion, dimread: S.dimread };
        // Keep the control you just tapped in the same place, even when the text size changes the layout.
        var box = $(".content", dlg), anchor = i.closest(".setrow, .seg") || i, top = anchor.getBoundingClientRect().top;
        readLook(); applyLook(); Object.assign(S, prev);   // preview only; Save keeps it
        if (box) box.scrollTop += anchor.getBoundingClientRect().top - top;
      });
    });
    function readLook() {
      var th = $("input[name=theme]:checked", dlg), sz = $("input[name=size]:checked", dlg);
      S.theme = th ? th.value : ""; S.size = sz ? sz.value : "m";
      var ct = $("input[name=count]:checked", dlg); S.count = ct ? +ct.value : 6;
      S.saver = $("#opt-saver").checked; S.motion = $("#opt-motion").checked; S.dimread = $("#opt-dimread").checked;
    }
    $$("[data-close]", dlg).forEach(function (b) { b.addEventListener("click", function () { dlg.close(); applyLook(); }); });
    dlg.addEventListener("cancel", function () { applyLook(); });
    dlg.addEventListener("click", function (ev) { if (ev.target === dlg) { dlg.close(); applyLook(); } });

    $("#save-settings").addEventListener("click", function () {
      var before = S.topics.join(",");
      S.topics = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
      readLook();
      S.ideaUrl = $("#idea-url").value.trim(); S.ideaToken = $("#idea-token").value.trim();
      S.citeStyle = $("#opt-cite").value; S.ideaLevel = $("#opt-level").value; S.ideaTime = $("#opt-time").value;
      S.ideaWatch = $("#opt-watch").checked;
      commit();
      var msg = S.topics.join(",") !== before
        ? (S.topics.length ? "Saved. Every day and review now shows your topics first." : "Saved. Showing all topics.")
        : "Settings saved.";
      try { sessionStorage.setItem(FLASH_KEY, msg); } catch (e) {}
      // Let a pending sync go out before reloading.
      (account ? pushNow() : Promise.resolve()).then(function () { location.reload(); });
    });

    $("#export-data").addEventListener("click", function () {
      var blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), account: account ? account.email : null, data: syncable() }, null, 2)],
                          { type: "application/json" });
      var a = el("a"); a.href = URL.createObjectURL(blob); a.download = "scidigest-my-data.json";
      document.body.appendChild(a); a.click(); a.remove();
    });
    $("#clear-history").addEventListener("click", function () {
      ask("Clear history?", "Remove your saved papers, reading history and idea checks?" + (account ? " This also clears them from your account." : ""), "Clear", true)
        .then(function (yes) { if (!yes) return; S.saved = {}; S.read = {}; S.ideas = []; commit(); markCards(); toast("Cleared."); });
    });
    $("#reset-all").addEventListener("click", function () {
      ask("Reset this device?", "This resets all settings on this device and signs you out. Your account, if you have one, is not deleted.", "Reset", true)
        .then(function (yes) {
          if (!yes) return;
          forget(STATE_KEY); forget(ACCOUNT_KEY);
          try { sessionStorage.setItem(FLASH_KEY, "Everything on this device was reset."); } catch (e) {}
          location.reload();
        });
    });
    var ih = $("[data-install-help]"); if (ih) ih.addEventListener("click", function () {
      var b = $("[data-install]"); if (b && installPrompt) { b.click(); return; }
      tell("Add to your home screen", "iPhone or iPad: open this site in Safari, tap the Share button, then \u201cAdd to Home Screen\u201d.\n\nAndroid: open the browser menu (\u22ee), then \u201cInstall app\u201d or \u201cAdd to Home screen\u201d.\n\nComputer (Chrome or Edge): click the install icon at the right of the address bar.");
    });

    $$("[data-open-settings]").forEach(function (b) { b.addEventListener("click", open); });
  }

  // ------------------------------------------------------------- "your topics" bar
  function topicSummary() {
    if (!S.topics.length) return "All topics";
    var n = S.topics.map(function (t) { return TOPICS[t]; });
    return n.length <= 2 ? n.join(", ") : n[0] + ", " + n[1] + " +" + (n.length - 2);
  }
  $$(".mytopics").forEach(function (b) {
    $(".t", b).textContent = S.topics.length ? "Your topics" : "Showing all topics";
    $(".s", b).textContent = topicSummary();
    $(".act", b).textContent = S.topics.length ? "Edit" : "Choose topics";
  });

  // ------------------------------------------------------------- report pages
  var main = $("#report-body");
  if (main && S.topics.length) {
    var cards = $$("article.card", main);
    var mine = cards.filter(function (c) { return S.topics.indexOf(c.dataset.topic) >= 0; });
    mine.sort(function (a, b) {
      var ea = a.dataset.editors === "1", eb = b.dataset.editors === "1";
      if (ea !== eb) return ea ? -1 : 1;
      return ea ? (+a.dataset.rank - +b.dataset.rank) : (+b.dataset.score - +a.dataset.score);
    });
    var sec = el("section"), grid = el("div", "grid");
    sec.appendChild(el("h2", null, "For you"));
    if (mine.length) { mine.forEach(function (c) { grid.appendChild(c); }); sec.appendChild(grid); }
    else sec.appendChild(el("p", "sub", "Nothing new in your topics in this report. Here are the other highlights instead."));
    main.insertBefore(sec, main.firstChild);
    var eh = $("h2.editors", main), eg = $(".editors-grid", main);
    if (eh) { if (eg && eg.children.length) eh.textContent = "Also worth reading"; else { eh.classList.add("hidden"); if (eg) eg.classList.add("hidden"); } }
    $$(".topic-section", main).forEach(function (s) { if (!$("article.card", s)) s.classList.add("hidden"); });
    var bt = $("h2.by-topic", main); if (bt && !$(".topic-section:not(.hidden)", main)) bt.classList.add("hidden");
    var chips = $(".chips"); if (chips) chips.classList.add("hidden");
  }

  // Idea watch: papers in today's digest that match one of your Idea Check ideas get a "Your idea" tag
  // and come first. Matching is done on this device with the search terms each check used (no AI).
  function ideaStem(w) { return w.length > 6 ? w.slice(0, w.length - 2) : w.length > 4 ? w.slice(0, w.length - 1) : w; }
  var IDEA_STOP = " with from into about over under between among their there these those which while than using based study effect effects role does".split(" ");
  function ideaFor(card, ideas) {
    var text = (card.textContent || "").toLowerCase();
    for (var i = 0; i < ideas.length; i++) {
      var kw = ideas[i].kw || [];
      for (var j = 0; j < kw.length; j++) {
        var words = String(kw[j]).toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 4 && IDEA_STOP.indexOf(" " + w) < 0 && IDEA_STOP.indexOf(w) < 0; });
        if (words.length < 2) continue;
        var hit = words.filter(function (w) { return text.indexOf(ideaStem(w)) >= 0; }).length;
        if (hit === words.length || (words.length >= 4 && hit >= words.length - 1)) return ideas[i];
      }
    }
    return null;
  }
  if (main) {
    var watched = S.ideaWatch === false ? [] : (S.ideas || []).filter(function (i) { return i.kw && i.kw.length; });
    var ideaHits = 0;
    if (watched.length) $$("article.card", main).forEach(function (c) {
      var idea = ideaFor(c, watched); if (!idea) return;
      c.dataset.idea = "1"; ideaHits++;
      var k = $(".kicker", c), tag = el("span", "pill idea", "Your idea");
      tag.title = "Related to your idea: " + idea.q;
      if (k) k.appendChild(tag);
    });
    if (ideaHits) setTimeout(function () {
      toast(ideaHits === 1 ? "1 paper here relates to one of your ideas." : ideaHits + " papers here relate to your ideas.");
    }, 1200);
  }

  // Papers per report: show the N best (your topics first, then editor's picks, then by significance);
  // the rest stay one tap away. Picking a topic chip shows every paper in that topic.
  if (main) {
    var limit = paperLimit(), allCards = $$("article.card", main);
    if (limit && allCards.length > limit) {
      var isMine = function (c) { return c.dataset.idea === "1" || S.topics.indexOf(c.dataset.topic) >= 0; };
      var order = allCards.slice().sort(function (a, b) {
        var ma = isMine(a), mb = isMine(b);
        if (ma !== mb) return ma ? -1 : 1;
        var ea = a.dataset.editors === "1", eb = b.dataset.editors === "1";
        if (ea !== eb) return ea ? -1 : 1;
        return ea ? (+a.dataset.rank - +b.dataset.rank) : (+b.dataset.score - +a.dataset.score);
      });
      order.slice(limit).forEach(function (c) { c.classList.add("over"); });
      $$(".grid, .topic-section", main).forEach(function (g) { if (!$("article.card:not(.over)", g)) g.classList.add("over"); });
      var eh2 = $("h2.editors", main), bt2 = $("h2.by-topic", main);
      if (eh2 && eh2.nextElementSibling && eh2.nextElementSibling.classList.contains("over")) eh2.classList.add("over");
      if (bt2 && !$(".topic-section:not(.over)", main)) bt2.classList.add("over");
      var hiddenCount = allCards.length - limit, box = el("div", "morebox");
      box.appendChild(el("p", "small", "Showing the " + limit + " best of " + allCards.length + " papers. You can change this in Settings."));
      var more = el("button", "listbtn", "Show " + hiddenCount + " more paper" + (hiddenCount === 1 ? "" : "s")); more.type = "button";
      more.onclick = function () { main.classList.add("showall"); box.hidden = true; };
      box.appendChild(more); main.appendChild(box);
    }
  }

  // Editions: each day's digest is published the afternoon before (UTC) and revealed at 8am in
  // the reader's own time zone. Runs on load, when the app comes back to the screen, and every minute.
  function releasedAt(iso) { var p = String(iso || "").split("-"); return new Date(+p[0], +p[1] - 1, +p[2], 8, 0, 0); }
  function released(iso) { return !iso || Date.now() >= releasedAt(iso).getTime(); }
  var shownEdition = null;
  function revealEditions() {
    var eds = $$("section.edition[data-release]");
    var current = null;
    eds.forEach(function (s) { if (!current && released(s.dataset.release)) current = s; });
    if (!current && eds.length) current = eds[eds.length - 1];
    eds.forEach(function (s) { s.hidden = s !== current; });
    var link = $("[data-today-link]");
    if (link && current) link.setAttribute("href", current.dataset.report + "#start");
    $$("a.row[data-release]").forEach(function (r) {
      // The edition featured above isn't repeated in "Earlier daily digests".
      var isCurrent = !!current && r.hasAttribute("data-daily") && r.getAttribute("href") === current.dataset.report;
      r.hidden = !released(r.dataset.release) || isCurrent;
    });
    var now = current ? current.dataset.release : null;
    if (shownEdition && now && now !== shownEdition) toast("Today's digest is out.");
    shownEdition = now;
  }
  revealEditions();
  // A brand-new edition may have been published since this page loaded: check now and then.
  function checkForNew() {
    if (!navigator.onLine || !$("section.edition")) return;   // home page only
    fetch((window.SCIDIGEST && window.SCIDIGEST.root || "") + "data/index.json", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (idx) {
        var newest = (idx.days || []).map(function (d) { return d.date; }).filter(released)[0];
        if (!newest || document.querySelector('[data-release="' + newest + '"]')) return;
        if ($(".newbar")) return;
        var seenKey = "scidigest-newbar";
        try { if (localStorage.getItem(seenKey) === newest) return; } catch (e) {}   // already handled once
        var done = function () { try { localStorage.setItem(seenKey, newest); } catch (e) {} bar.hidden = true; };
        var bar = el("div", "notice newbar"); bar.setAttribute("role", "status");
        bar.appendChild(el("span", null, "Today's digest is out."));
        var go = el("button", null, "Show it"); go.type = "button";
        go.onclick = function () {
          done();
          // Fetch the page past every cache first, so the reload really shows the new edition.
          fetch(location.pathname, { cache: "reload" }).catch(function () {}).then(function () { location.reload(); });
        };
        var x = el("button", "linkbtn", "Dismiss"); x.type = "button"; x.onclick = done;
        bar.appendChild(go); bar.appendChild(x); document.body.appendChild(bar);
      }, function () {});
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { revealEditions(); checkForNew(); } });
  setInterval(revealEditions, 60000);
  setInterval(checkForNew, 30 * 60000);
  setTimeout(checkForNew, 1500);
  window.SciDigestReleased = released;

  // ------------------------------------------------------------- since your last visit + follows
  // A visit starts after 30 minutes away. The home page then shows what's new since the previous visit:
  // papers in your topics, papers matching searches you follow, and new papers in the storylines of
  // papers you saved. Everything is worked out on this device from data/search.json and storylines.json.
  var VISIT_GAP = 30 * 60 * 1000;
  (function trackVisit() {
    var now = Date.now();
    if (!S.lastActive || now - S.lastActive > VISIT_GAP) { S.prevVisit = S.lastActive || 0; }
    S.lastActive = now;
    save(STATE_KEY, S);
  })();
  function followWords(q) { return String(q || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean); }
  function wordStart(hay, w) {   // "als" matches "ALS" and "ALS-linked", not "signals"
    var re = new RegExp("(^|[^a-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return re.test(hay);
  }
  function matchesFollow(p, f) {
    var hay = [p.h, p.i, p.j, p.tn, p.o].join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return followWords(f.q).every(function (w) { return wordStart(hay, w); }) && (!f.t || f.t === p.t);
  }
  window.SciDigestWordStart = wordStart;
  function paperDate(p) { var m = /(\d{4}-\d{2}-\d{2})/.exec(p.r || ""); return m ? m[1] : ""; }
  function renderSince() {
    var box = $("#since"); if (!box || !S.prevVisit) return;
    var rel = window.SciDigestReleased || function () { return true; };

    Promise.all([
      fetch(ROOT + "data/search.json").then(function (r) { return r.json(); }),
      fetch(ROOT + "data/storylines.json").then(function (r) { return r.ok ? r.json() : { links: {} }; }, function () { return { links: {} }; }),
    ]).then(function (res) {
      // New = its edition was revealed (8am local on its date) after the previous visit, and is out now.
      var papers = (res[0].papers || []).filter(function (p) { var d = paperDate(p); return d && rel(d) && releasedAt(d).getTime() > S.prevVisit; });
      if (!papers.length) return;
      var mine = S.topics.length ? papers.filter(function (p) { return S.topics.indexOf(p.t) >= 0; }) : [];
      var followed = [], seenF = {};
      (S.follows || []).forEach(function (f) { papers.forEach(function (p) { if (!seenF[p.k] && matchesFollow(p, f)) { seenF[p.k] = 1; followed.push(p); } }); });
      var links = res[1].links || {}, fresh = {};
      papers.forEach(function (p) { fresh[p.k] = p; });
      var story = [];
      Object.keys(S.saved || {}).forEach(function (k) {
        (links[k] || []).forEach(function (l) { if (fresh[l.k] && story.every(function (s) { return s.p.k !== l.k; })) story.push({ p: fresh[l.k], about: S.saved[k].h }); });
      });
      box.innerHTML = "";
      var days = Math.max(1, Math.round((Date.now() - S.prevVisit) / 86400000));
      var head = el("div", "sechead"); head.appendChild(el("h2", null, "Since your last visit"));
      head.appendChild(el("span", "small", days === 1 ? "yesterday" : days + " days ago")); box.appendChild(head);
      var list = el("div", "sincegrid");
      function group(title, items, note) {
        if (!items.length) return;
        var g = el("section", "flat sincebox"); g.appendChild(el("h3", null, title));
        if (note) g.appendChild(el("p", "small", note));
        var ul = el("ul");
        items.slice(0, 4).forEach(function (p) {
          var li = el("li"), a = el("a", null, p.h); a.href = ROOT + p.r; li.appendChild(a);
          li.appendChild(el("span", "small", (p.tn || "") + (p.j ? " · " + p.j : ""))); ul.appendChild(li);
        });
        g.appendChild(ul);
        if (items.length > 4) g.appendChild(el("p", "small", "and " + (items.length - 4) + " more"));
        list.appendChild(g);
      }
      group(papers.length + " new paper" + (papers.length === 1 ? "" : "s"), papers, null);
      if (mine.length) group("In your topics", mine, null);
      if (followed.length) group("Searches you follow", followed, (S.follows || []).slice(0, 4).map(function (f) { return "\u201c" + f.q + "\u201d"; }).join(", ") + ((S.follows || []).length > 4 ? " and more" : ""));
      if (story.length) group("New in storylines you saved", story.map(function (s) { return s.p; }), "Follow-ups to papers in your Saved list.");
      box.appendChild(list);
      box.hidden = false;
    }).catch(function () {});
  }
  renderSince();
  // Follow a search (search page): new matching papers show up in "Since your last visit".
  window.SciDigestFollow = {
    list: function () { return (S.follows || []).slice(); },
    has: function (q, t) { return (S.follows || []).some(function (f) { return f.q.toLowerCase() === q.toLowerCase() && (f.t || "") === (t || ""); }); },
    add: function (q, t) {
      q = String(q || "").trim().slice(0, 100); if (q.length < 2 || this.has(q, t)) return true;
      if ((S.follows || []).length >= 20) return false;   // the caller says why
      S.follows = [{ q: q, t: t || "", at: Date.now() }].concat(S.follows || []); commit(); return true;
    },
    remove: function (q, t) { S.follows = (S.follows || []).filter(function (f) { return !(f.q.toLowerCase() === q.toLowerCase() && (f.t || "") === (t || "")); }); commit(); },
  };

  // Cards: <article class="card" data-...> holding a <details> (the expandable summary) and a
  // quick Save button that works without opening the card.
  function cardInfo(c) {
    return { h: c.dataset.headline, u: c.dataset.url, c: c.dataset.cite, t: c.dataset.topicname, j: c.dataset.journal,
             d: c.dataset.date, r: c.dataset.report, i: c.dataset.image, at: Date.now(),
             m: window.SciDigestCite ? window.SciDigestCite.fromCard(c) : undefined };
  }
  function markCards() {
    $$("article.card").forEach(function (c) {
      var saved = !!S.saved[c.dataset.key];
      c.classList.toggle("is-saved", saved);
      c.classList.toggle("is-read", !!S.read[c.dataset.key]);
      var q = $(".qsave", c);
      if (q) { q.setAttribute("aria-pressed", String(saved)); q.setAttribute("aria-label", saved ? "Saved. Tap to remove from Saved" : "Save this paper"); q.title = saved ? "Saved" : "Save"; }
    });
  }
  markCards();
  $$("article.card > details").forEach(function (d) {
    d.addEventListener("toggle", function () {
      var c = d.parentNode;
      if (d.open && !S.read[c.dataset.key]) { S.read[c.dataset.key] = Date.now(); commit(); c.classList.add("is-read"); }
    });
  });
  document.addEventListener("click", function (ev) {
    var btn = ev.target.closest && ev.target.closest(".act[data-act]"); if (!btn) return;
    var c = btn.closest("article.card"); if (!c) return;
    ev.preventDefault();
    var k = c.dataset.key, act = btn.dataset.act;
    if (act === "save") {
      if (S.saved[k]) {
        var was = S.saved[k];
        delete S.saved[k];
        toast("Removed from Saved", function () { S.saved[k] = was; commit(); markCards(); toast("Back in Saved"); });
      } else { S.saved[k] = cardInfo(c); toast("Saved. Find it in the Saved tab."); }
      commit(); markCards();
    } else if (act === "cite") {
      if (window.SciDigestCite) window.SciDigestCite.open(window.SciDigestCite.fromCard(c));
      else copy(c.dataset.cite).then(function (ok) { if (ok) toast("Citation copied (APA)"); });
    } else if (act === "share") {
      var link = new URL(ROOT + c.dataset.report, location.href).href;
      if (navigator.share) navigator.share({ title: c.dataset.headline, text: c.dataset.headline, url: link }).catch(function () {});
      else copy(link).then(function (ok) { if (ok) toast("Link copied"); });
    }
  });
  // Tapping outside an expanded card (or pressing Esc) closes it, like a pop-up.
  function closeCards(except) {
    $$("article.card > details[open]").forEach(function (d) {
      if (d.parentNode !== except) { d.open = false; d.parentNode.classList.toggle("open", false); }
    });
  }
  document.addEventListener("click", function (ev) {
    if (!$("article.card > details[open]")) return;
    var t = ev.target;
    var inCard = t.closest && t.closest("article.card");
    if (inCard) { if (t.closest("summary")) closeCards(inCard); return; }   // opening one card closes the others
    if (t.closest && (t.closest("dialog") || t.closest(".tabbar") || t.closest(".topbar"))) return;
    closeCards();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && !$("dialog[open]")) closeCards();
  });

  // Open the card a shared link points to.
  if (location.hash && /^#p\d+$/.test(location.hash)) {
    var target = $(location.hash), det = target && $("details", target);
    if (det) { det.open = true; target.classList.add("open"); setTimeout(function () { target.scrollIntoView({ block: "start" }); }, 50); }
  }

  // Reading mode: "Start reading" on the home page lands on the first paper, already open, and
  // "Next paper" walks through the whole digest one full explanation at a time.
  function readable() {
    return $$("#report-body article.card").filter(function (c) { return c.offsetParent !== null; });
  }
  function moreButton() { var b = $(".morebox .listbtn"); return b && b.offsetParent !== null ? b : null; }
  function updateNext(card) {
    var bar = $(".nextbar", card); if (!bar) return;
    var list = readable(), i = list.indexOf(card), last = i === list.length - 1, more = moreButton();
    $(".pos", bar).textContent = i >= 0 ? "Paper " + (i + 1) + " of " + list.length : "";
    $(".nextbtn", bar).textContent = !last ? "Next paper" : (more ? "Show more papers" : "Back to all papers");
  }
  function openCard(card) {
    closeCards(card);
    var d = $("details", card); d.open = true; card.classList.add("open"); updateNext(card);
    try { history.replaceState(null, "", "#" + card.id); } catch (e) {}
    setTimeout(function () { card.scrollIntoView({ block: "start", behavior: "smooth" }); }, 30);
  }
  if (main) {
    $$("article.card > details > .full", main).forEach(function (f) {
      var bar = el("div", "nextbar");
      bar.appendChild(el("span", "pos"));
      var b = el("button", "nextbtn"); b.type = "button"; bar.appendChild(b);
      f.appendChild(bar);
      var card = f.parentNode.parentNode;
      f.parentNode.addEventListener("toggle", function () { if (f.parentNode.open) updateNext(card); });
    });
    document.addEventListener("click", function (ev) {
      var b = ev.target.closest && ev.target.closest(".nextbtn"); if (!b) return;
      var card = b.closest("article.card"), list = readable(), i = list.indexOf(card);
      if (i >= 0 && i < list.length - 1) return openCard(list[i + 1]);
      var more = moreButton();
      if (more) { more.click(); list = readable(); i = list.indexOf(card); if (list[i + 1]) return openCard(list[i + 1]); }
      closeCards(); try { history.replaceState(null, "", location.pathname); } catch (e) {}
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    if (location.hash === "#start") { var first = readable()[0]; if (first) openCard(first); }
  }

  // Reading progress: "4 of 20 read" with a bar, and an estimated reading time for what's left.
  function updateProgress() {
    var box = $("#progress"); if (!box || !main) return;
    var cards = $$("article.card", main); if (!cards.length) return;
    var read = cards.filter(function (c) { return S.read[c.dataset.key]; }).length;
    var words = 0;
    cards.forEach(function (c) { if (!S.read[c.dataset.key]) words += ($(".full", c) || c).textContent.split(/\s+/).length; });
    var mins = Math.max(1, Math.round(words / 230));
    $("#prog-text").textContent = read + " of " + cards.length + " read" + (read < cards.length ? " · about " + mins + " min left" : " · all done");
    $("#prog-bar").style.width = Math.round(100 * read / cards.length) + "%";
    box.hidden = false;
  }
  updateProgress();
  $$("article.card > details").forEach(function (d) { d.addEventListener("toggle", function () { setTimeout(updateProgress, 0); }); });

  // Keyboard shortcuts on paper pages: J/K next/previous paper, O to open/close, S to save, C to cite,
  // / to search, ? for the list. Ignored while typing or when a pop-up is open.
  var kIndex = -1;
  function kMove(step) {
    var list = readable(); if (!list.length) return;
    var open = $("article.card.open");
    var cur = open ? list.indexOf(open) : kIndex;
    var next = cur < 0 ? (step > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, cur + step));
    $$(".card.kfocus").forEach(function (c) { c.classList.toggle("kfocus", false); });
    kIndex = next;
    if (open) openCard(list[next]);
    else {
      list[next].classList.add("kfocus");
      list[next].scrollIntoView({ block: "center", behavior: "smooth" });
      var sm = $("summary", list[next]); if (sm) sm.focus({ preventScroll: true });
    }
  }
  function kCurrent() { return $("article.card.open") || $(".card.kfocus") || null; }
  function showShortcuts() {
    var d = el("dialog", "mini"), body = el("div", "mb"), foot = el("div", "mf");
    body.appendChild(el("h2", null, "Keyboard shortcuts"));
    var ul = el("ul", "keys");
    [["J", "Next paper"], ["K", "Previous paper"], ["O", "Open or close the paper"], ["S", "Save or unsave"],
     ["C", "Cite"], ["/", "Search"], ["Esc", "Close"], ["?", "Show this list"]]
      .forEach(function (k) { var li = el("li"); li.appendChild(el("kbd", null, k[0])); li.appendChild(document.createTextNode(k[1])); ul.appendChild(li); });
    body.appendChild(ul);
    var ok = el("button", "primary", "Close"); ok.type = "button"; foot.appendChild(ok);
    d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
    var done = function () { if (d.open) d.close(); };
    ok.onclick = done;
    d.addEventListener("close", function () { if (d.parentNode) d.parentNode.removeChild(d); });
    d.addEventListener("click", function (e) { if (e.target === d) done(); });
    d.showModal(); ok.focus();
  }
  $$("[data-shortcuts]").forEach(function (b) { b.addEventListener("click", showShortcuts); });
  document.addEventListener("keydown", function (ev) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.defaultPrevented) return;
    var t = ev.target, tag = t && t.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable) || $("dialog[open]")) return;
    var k = ev.key;
    if (k === "/") { ev.preventDefault(); location.href = ROOT + "search.html"; return; }
    if (k === "?") { ev.preventDefault(); showShortcuts(); return; }
    if (!main) return;
    if (k === "j" || k === "J") { ev.preventDefault(); kMove(1); }
    else if (k === "k" || k === "K") { ev.preventDefault(); kMove(-1); }
    else if (k === "o" || k === "O") {
      var c = kCurrent(); if (!c) { kMove(1); c = kCurrent(); }
      if (c) { ev.preventDefault(); if (c.classList.contains("open")) closeCards(); else openCard(c); }
    } else if (k === "s" || k === "S") {
      var c2 = kCurrent(); if (c2) { ev.preventDefault(); $(".qsave", c2).click(); }
    } else if (k === "c" || k === "C") {
      var c3 = kCurrent(); if (c3 && window.SciDigestCite) { ev.preventDefault(); window.SciDigestCite.open(window.SciDigestCite.fromCard(c3)); }
    }
  });

  // ------------------------------------------------------------- feedback form
  // "Contact" and "Report a problem" open this form. Messages go to the SciDigest server (no email
  // address or account needed), so no personal contact details have to be published on the site.
  function openFeedback(kind, about) {
    var d = el("dialog", "mini feedback"), body = el("div", "mb"), foot = el("div", "mf");
    body.appendChild(el("h2", null, kind === "summary" ? "Report a problem with this summary" : "Contact and feedback"));
    if (about) body.appendChild(el("p", "fbabout", "\u201c" + about + "\u201d"));
    var lab = el("label", "field"); lab.appendChild(el("span", null, kind === "summary" ? "What's wrong?" : "Your message"));
    var ta = el("textarea"); ta.rows = 5; ta.maxLength = 3000;
    ta.placeholder = kind === "summary" ? "For example: the summary says it was tested in people, but the paper used mice." : "Questions, ideas, problems, anything.";
    lab.appendChild(ta); body.appendChild(lab);
    var lab2 = el("label", "field"); lab2.appendChild(el("span", null, "Your email, if you'd like a reply (optional)"));
    var em = el("input"); em.type = "email"; em.autocomplete = "email"; lab2.appendChild(em); body.appendChild(lab2);
    var msg = el("p", "help"); msg.setAttribute("role", "status"); body.appendChild(msg);
    var cancel = el("button", "secondary", "Cancel"); cancel.type = "button";
    var send = el("button", "primary", "Send"); send.type = "button";
    foot.appendChild(cancel); foot.appendChild(send);
    d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
    var done = function () { if (d.open) d.close(); };
    cancel.onclick = done;
    d.addEventListener("close", function () { if (d.parentNode) d.parentNode.removeChild(d); });
    d.addEventListener("click", function (e) { if (e.target === d) done(); });
    send.onclick = function () {
      var text = ta.value.trim();
      if (text.length < 5) { msg.textContent = "Please write a few words."; ta.focus(); return; }
      var url = server();
      if (!url) { msg.textContent = "Feedback can't be sent from this copy of the site."; return; }
      send.disabled = true; msg.textContent = "Sending…";
      fetch(url + "/feedback", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: (about ? "[" + about + "] " : "") + text, kind: kind || "feedback", page: location.pathname + location.hash, reply_to: em.value.trim() }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "Couldn't send it. Please try again."); }); })
        .then(function () { done(); toast("Thanks! Your message was sent."); },
              function (e) { send.disabled = false; msg.textContent = e.message === "Failed to fetch" ? "Couldn't send it: check your connection and try again." : e.message; });
    };
    d.showModal(); ta.focus();
  }
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href="#feedback"]');
    if (!a) return;
    ev.preventDefault();
    var dlg = a.closest("dialog"); if (dlg && dlg.open && dlg.classList.contains("settings")) dlg.close();
    openFeedback(a.getAttribute("data-feedback-kind") || "feedback", a.getAttribute("data-feedback-about") || "");
  });

  // ------------------------------------------------------------- expert reviews
  // Invited scientists can mark a summary as checked, or flag a problem. Everyone sees the result on the
  // paper. Reviewers turn on reviewer mode in Settings with the code the owner gave them.
  function reviewBadge(card, r) {
    $$(".rvbadge, .rvflag", card).forEach(function (x) { x.parentNode.removeChild(x); });
    if (!r) return;
    var when = new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    var k = $(".kicker", card);
    if (k) k.appendChild(el("span", "pill " + (r.status === "checked" ? "rvok" : "rvbad") + " rvbadge",
      r.status === "checked" ? "\u2713 Checked by a scientist" : "Flagged by a scientist"));
    var lab = $(".ailabel", card);
    if (lab) {
      var box = el("p", "rvflag " + (r.status === "checked" ? "ok" : "bad"));
      box.appendChild(el("strong", null, r.status === "checked" ? "\u2713 Checked by a scientist. " : "A scientist flagged this summary. "));
      box.appendChild(document.createTextNode((r.status === "checked" ? "Reviewed as accurate by " : "") + (r.status === "checked" ? r.by : "") +
        (r.status === "checked" ? " on " + when + "." : "\u201c" + r.note + "\u201d (" + r.by + ", " + when + ")")));
      lab.parentNode.insertBefore(box, lab.nextSibling);
    }
  }
  var myRid = null;
  function ridFor(code) {   // same short hash the server publishes with each review (never the code itself)
    if (!code || !window.crypto || !crypto.subtle) return Promise.resolve(null);
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode("scidigest-reviewer:" + code)).then(function (d) {
      return [].slice.call(new Uint8Array(d), 0, 6).map(function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    });
  }
  function reviewRequest(path, body) {
    return fetch(server() + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || "The server had a problem (" + r.status + "). Please try again.");
          return j;
        });
      }, function () { throw new Error("Couldn't reach the server. Check your connection and try again."); });
  }
  var reviewsNow = {};
  function reviewerBar(card) {
    if (!S.reviewer || $(".rvbar", card)) return;
    var full = $("details > .full", card); if (!full) return;
    var bar = el("div", "rvbar"); bar.appendChild(el("span", "small", "Reviewer (" + S.reviewer.name + "):"));
    var ok = el("button", "secondary", "Summary is accurate"), bad = el("button", "secondary", "Flag a problem"), clr = el("button", "linkbtn", "Clear my review");
    [ok, bad, clr].forEach(function (b) { b.type = "button"; bar.appendChild(b); });
    var sync = function () {
      var r = reviewsNow[card.dataset.key];
      var theirs = r && myRid && r.rid && r.rid !== myRid;
      clr.hidden = !(r && (!r.rid || r.rid === myRid));
      ok.disabled = bad.disabled = !!theirs;
      ok.title = bad.title = theirs ? "Another reviewer has already reviewed this paper." : "";
    };
    bar._sync = sync; sync();
    var busy = false;
    var send = function (status, note) {
      if (busy) return Promise.reject(new Error("Still saving…"));
      busy = true; [ok, bad, clr].forEach(function (b) { b.disabled = true; });
      return reviewRequest("/review", { code: S.reviewer.code, key: card.dataset.key, status: status, note: note || "", headline: card.dataset.headline })
        .then(function () {
          var r = status === "clear" ? null : { status: status, note: note, by: S.reviewer.name, at: new Date().toISOString(), rid: myRid };
          if (r) reviewsNow[card.dataset.key] = r; else delete reviewsNow[card.dataset.key];
          reviewBadge(card, r);
          toast(status === "clear" ? "Review removed." : "Thanks! Your review is now shown to readers.");
        })
        .finally(function () { busy = false; [ok, bad, clr].forEach(function (b) { b.disabled = false; }); sync(); });
    };
    ok.onclick = function () { send("checked").catch(function (e) { toast(e.message); }); };
    clr.onclick = function () { send("clear").catch(function (e) { toast(e.message); }); };
    bad.onclick = function () {
      var d = el("dialog", "mini feedback"), body = el("div", "mb"), foot = el("div", "mf");
      body.appendChild(el("h2", null, "Flag a problem"));
      var ta = el("textarea"); ta.rows = 4; ta.maxLength = 600; ta.placeholder = "What's wrong? Readers will see this note.";
      var lab = el("label", "field"); lab.appendChild(el("span", null, "Your note")); lab.appendChild(ta); body.appendChild(lab);
      var msg = el("p", "help"); msg.setAttribute("role", "status"); body.appendChild(msg);
      var c = el("button", "secondary", "Cancel"), p = el("button", "primary", "Publish flag"); c.type = p.type = "button";
      foot.appendChild(c); foot.appendChild(p); d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
      c.onclick = function () { d.close(); };
      d.addEventListener("close", function () { if (d.parentNode) d.parentNode.removeChild(d); });
      p.onclick = function () {
        if (ta.value.trim().length < 5) { msg.textContent = "Please say briefly what's wrong (at least 5 characters)."; ta.focus(); return; }
        p.disabled = true; msg.textContent = "Publishing…";
        send("flagged", ta.value.trim()).then(function () { d.close(); }, function (e) { p.disabled = false; msg.textContent = e.message; });
      };
      d.showModal(); ta.focus();
    };
    full.appendChild(bar);
  }
  function loadReviews(fresh) {
    if (!main || !server()) return;
    fetch(server() + "/reviews" + (fresh ? "?fresh=" + Date.now() : ""), fresh ? { cache: "no-store" } : {})
      .then(function (r) { return r.ok ? r.json() : { reviews: {} }; }).then(function (d) {
        reviewsNow = d.reviews || {};
        $$("article.card", main).forEach(function (c) { reviewBadge(c, reviewsNow[c.dataset.key]); var b = $(".rvbar", c); if (b && b._sync) b._sync(); });
      }).catch(function () {});
  }
  function reviewerOn() {
    ridFor(S.reviewer && S.reviewer.code).then(function (rid) { myRid = rid; if (main) $$("article.card", main).forEach(reviewerBar); loadReviews(true); });
  }
  function reviewerOff() { myRid = null; $$(".rvbar").forEach(function (b) { b.parentNode.removeChild(b); }); }
  if (main && server()) { if (S.reviewer) reviewerOn(); else loadReviews(false); }
  // Settings: turn reviewer mode on with a code.
  var rvBtn = $("#reviewer-signin");
  if (rvBtn) {
    var rvBox = $("#reviewer-box"), rvCode = $("#reviewer-code"), rvMsg = $("#reviewer-msg");
    var rvShow = function () { rvMsg.textContent = S.reviewer ? "Reviewer mode is on (" + S.reviewer.name + "). Open any paper to review it." : ""; rvBtn.textContent = S.reviewer ? "Turn off reviewer mode" : "Turn on reviewer mode"; rvCode.hidden = !!S.reviewer; };
    rvShow();
    rvBtn.addEventListener("click", function () {
      if (S.reviewer) { delete S.reviewer; save(STATE_KEY, S); rvCode.value = ""; reviewerOff(); rvShow(); toast("Reviewer mode is off."); return; }
      var code = rvCode.value.trim(); if (!code) { rvCode.focus(); return; }
      if (!server()) { rvMsg.textContent = "Reviews need the SciDigest server."; return; }
      rvBtn.disabled = true;
      reviewRequest("/review/verify", { code: code })
        .then(function (j) { S.reviewer = { code: code, name: j.name }; save(STATE_KEY, S); rvShow(); reviewerOn(); toast("Reviewer mode is on. Thank you!"); },
              function (e) { rvMsg.textContent = e.message; })
        .then(function () { rvBtn.disabled = false; });
    });
  }

  // ------------------------------------------------------------- key terms to review (knowledge trail)
  // Opening a paper keeps its key terms as review cards (spaced repetition: a card you know comes back
  // after 1, 3, 7, 16 and then 35 days; one you don't comes back tomorrow). Reviewed on the Saved page.
  var CARD_GAPS = [1, 3, 7, 16, 35];
  function collectCards(card) {
    var dl = $("details .side dl", card); if (!dl) return;
    S.cards = S.cards || {};
    var dts = $$("dt", dl), added = 0;
    dts.forEach(function (dt) {
      var dd = dt.nextElementSibling; if (!dd) return;
      var term = dt.textContent.replace(/:\s*$/, "").trim(), meaning = dd.textContent.trim();
      var id = term.toLowerCase();
      if (!term || S.cards[id]) return;
      S.cards[id] = { id: id, t: term.slice(0, 80), m: meaning.slice(0, 220), h: (card.dataset.headline || "").slice(0, 140), r: card.dataset.report, box: 0, due: Date.now() + 86400000, at: Date.now() };
      added++;
    });
    var ids = Object.keys(S.cards);
    if (ids.length > 150) ids.sort(function (a, b) { return S.cards[a].at - S.cards[b].at; }).slice(0, ids.length - 150).forEach(function (k) { delete S.cards[k]; });
    if (added) commit();
  }
  $$("article.card > details").forEach(function (d) { d.addEventListener("toggle", function () { if (d.open) collectCards(d.parentNode); }); });
  window.SciDigestCards = {
    due: function () { var now = Date.now(); return Object.keys(S.cards || {}).map(function (k) { return S.cards[k]; }).filter(function (c) { return c.due <= now; }); },
    count: function () { return Object.keys(S.cards || {}).length; },
    answer: function (c, knew) {
      var card = S.cards[c.id || c.t.toLowerCase()]; if (!card) return;
      card.box = knew ? Math.min(card.box + 1, CARD_GAPS.length - 1) : 0;
      card.due = Date.now() + (knew ? CARD_GAPS[card.box] : 1) * 86400000;
      commit();
    },
  };

  // ------------------------------------------------------------- shared API for other pages
  window.SciDigestApp = {
    state: S, commit: commit, server: server, token: function () { return S.ideaToken; },
    authToken: function () { return account && account.token; },
    signedIn: function () { return !!account; },
    api: api,
    buyChecks: buyChecks,
    openFeedback: openFeedback,
    openSettings: function () { var b = $("[data-open-settings]"); if (b) b.click(); },
    toast: toast, copy: copy, el: el, ask: ask, tell: tell,
    addIdea: function (entry) {
      S.ideas = [entry].concat((S.ideas || []).filter(function (i) { return qkey(i.q) !== qkey(entry.q); }));
      commit();
    },
  };
  document.dispatchEvent(new Event("scidigest:ready"));

  // ------------------------------------------------------------- "Get the app" (install)
  // Android and desktop Chrome/Edge: the browser's own install prompt. iPhone/iPad: Apple doesn't allow
  // a one-tap install, so show the 3 steps (or open the App Store app if one is published).
  var installPrompt = null;
  var standalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var ua = navigator.userAgent || "";
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function showInstall(on) { $$("[data-install]").forEach(function (b) { b.hidden = !on; }); }
  if (!standalone) {
    if (isIOS || C.appstoreUrl) showInstall(true);
    window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installPrompt = e; showInstall(true); });
    window.addEventListener("appinstalled", function () { showInstall(false); toast("SciDigest is installed. Find it on your home screen."); });
  }
  $$("[data-install]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (installPrompt) {
        installPrompt.prompt();
        installPrompt.userChoice.then(function () { installPrompt = null; });
      } else if (isIOS && C.appstoreUrl) {
        location.href = C.appstoreUrl;
      } else if (isIOS) {
        tell("Add SciDigest to your Home Screen",
             "1. Tap the Share button (the square with an arrow) in Safari's toolbar.\n" +
             "2. Scroll down and tap \u201cAdd to Home Screen\u201d.\n" +
             "3. Tap \u201cAdd\u201d. SciDigest opens full screen, like an app.");
      } else {
        tell("Install SciDigest", "Open your browser menu (\u22ee or \u2026) and choose \u201cInstall app\u201d or \u201cAdd to Home screen\u201d.");
      }
    });
  });

  // ------------------------------------------------------------- storage notice (first visit)
  var NOTICE_KEY = "scidigest-notice";
  if (!load(NOTICE_KEY) && C.page !== "legal") {
    // Information only (nothing to consent to), so it stays small and goes away once the reader has
    // scrolled a bit or seen a message, instead of covering the page.
    var n = el("div", "notice privacy"); n.setAttribute("role", "region"); n.setAttribute("aria-label", "Privacy notice");
    var t = el("p", null, "No cookies, ads or tracking. Settings stay on this device. ");
    var more = el("a", null, "How it works"); more.href = ROOT + "cookies.html"; t.appendChild(more);
    var ok = el("button", null, "OK"); ok.type = "button";
    var seen = function () { save(NOTICE_KEY, 1); if (n.parentNode) n.parentNode.removeChild(n); window.removeEventListener("scroll", onScroll); };
    var onScroll = function () { if (window.scrollY > 600) seen(); };
    ok.onclick = seen;
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("scidigest:toast", seen);
    n.appendChild(t); n.appendChild(ok); document.body.appendChild(n);
  }

  // ------------------------------------------------------------- flash + sync + offline
  var flash = ""; try { flash = sessionStorage.getItem(FLASH_KEY) || ""; sessionStorage.removeItem(FLASH_KEY); } catch (e) {}
  if (flash) toast(flash);
  pullIfStale();
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register(ROOT + "sw.js").catch(function () {});
  }
})();
