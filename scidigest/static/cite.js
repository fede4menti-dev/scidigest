/* SciDigest citations: APA, MLA, Harvard, Vancouver, Chicago, plus BibTeX and RIS files for
   Zotero, Mendeley and EndNote. Works on plain objects, so the paper pages, Saved and Idea Check
   share it:
   { authors: ["First Last", ...], count: total authors, last: "First Last" (the last author when the
     list is cut short), title, journal, year, doi, url, apa: ready-made APA text for old saves } */
(function () {
  "use strict";
  var PARTICLES = ["van", "von", "der", "den", "de", "del", "della", "da", "di", "du", "la", "le", "dos", "das", "ter", "ten"];

  function splitName(full) {
    full = String(full || "").replace(/\s+/g, " ").trim();
    if (!full) return null;
    if (full.indexOf(",") > 0) {
      var parts = full.split(",");
      return { last: parts[0].trim(), given: parts.slice(1).join(" ").trim() };
    }
    var t = full.split(" ");
    if (t.length === 1) return { last: t[0], given: "" };
    var i = t.length - 1;
    while (i > 1 && PARTICLES.indexOf(t[i - 1].toLowerCase()) >= 0) i--;
    return { last: t.slice(i).join(" "), given: t.slice(0, i).join(" ") };
  }
  function initials(given, sep) {
    return given.split(/[\s.]+/).filter(Boolean).map(function (g) {
      return g.split("-").map(function (h) { return h.charAt(0).toUpperCase() + "."; }).join("-");
    }).join(sep);
  }
  function people(info) {
    var list = (info.authors || []).map(splitName).filter(Boolean);
    var total = Math.max(info.count || 0, list.length);
    var last = info.last && total > list.length ? splitName(info.last) : null;
    return { list: list, total: total, last: last };
  }
  function doiUrl(info) { return info.doi ? "https://doi.org/" + String(info.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, "") : (info.url || ""); }
  function endDot(s) { s = String(s || "").trim(); return /[.?!]$/.test(s) ? s : s + "."; }
  function esc(s) { return String(s || "").replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function joinAnd(names, and) {
    if (names.length <= 1) return names.join("");
    if (names.length === 2) return names[0] + " " + and + " " + names[1];
    return names.slice(0, -1).join(", ") + ", " + and + " " + names[names.length - 1];
  }

  var STYLES = {
    apa: { label: "APA 7", fmt: function (info, P) {
      var n = P.list.map(function (a) { return a.last + (a.given ? ", " + initials(a.given, " ") : ""); });
      var who;
      if (P.total > 20) who = n.slice(0, 19).join(", ") + ", \u2026 " + (P.last ? P.last.last + ", " + initials(P.last.given, " ") : n[n.length - 1]);
      else if (P.total > n.length) who = n.join(", ") + ", et al.";
      else who = n.length > 1 ? n.slice(0, -1).join(", ") + ", & " + n[n.length - 1] : n.join("");
      return { pre: (who ? endDot(who) + " " : "") + "(" + (info.year || "n.d.") + "). " + endDot(info.title) + " ",
               ital: info.journal, post: ". " + doiUrl(info) };
    } },
    mla: { label: "MLA 9", fmt: function (info, P) {
      var a = P.list, who = "";
      if (a.length) {
        var first = a[0].last + (a[0].given ? ", " + a[0].given : "");
        who = P.total >= 3 ? first + ", et al." : P.total === 2 && a[1] ? first + ", and " + (a[1].given ? a[1].given + " " : "") + a[1].last : first;
      }
      return { pre: (who ? endDot(who) + " " : "") + "“" + endDot(info.title) + "” ", ital: info.journal,
               post: ", " + (info.year || "n.d.") + ", " + doiUrl(info).replace(/^https:\/\//, "") + "." };
    } },
    harvard: { label: "Harvard", fmt: function (info, P) {
      var n = P.list.map(function (a) { return a.last + (a.given ? ", " + initials(a.given, "") : ""); });
      var who = P.total > 3 ? n[0] + " et al." : joinAnd(n, "and");
      return { pre: (who ? who + " " : "") + "(" + (info.year || "n.d.") + ") ‘" + String(info.title || "").replace(/\.$/, "") + "’, ",
               ital: info.journal, post: ". Available at: " + doiUrl(info) + "." };
    } },
    vancouver: { label: "Vancouver", fmt: function (info, P) {
      var n = P.list.slice(0, 6).map(function (a) { return a.last + (a.given ? " " + initials(a.given, "").replace(/[.-]/g, "") : ""); });
      var who = n.join(", ") + (P.total > 6 ? ", et al" : "");
      return { pre: (who ? endDot(who) + " " : "") + endDot(info.title) + " ", ital: "", post: endDot(info.journal) + " " + (info.year || "") + "." +
               (info.doi ? " doi:" + String(info.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, "") : " " + doiUrl(info)) };
    } },
    chicago: { label: "Chicago", fmt: function (info, P) {
      var a = P.list, names = a.map(function (x, i) { return i === 0 ? x.last + (x.given ? ", " + x.given : "") : (x.given ? x.given + " " : "") + x.last; });
      var who = P.total > 10 ? names.slice(0, 7).join(", ") + ", et al." : P.total > names.length ? names.join(", ") + ", et al." : joinAnd(names, "and");
      return { pre: (who ? endDot(who) + " " : "") + (info.year || "n.d.") + ". “" + endDot(info.title) + "” ", ital: info.journal,
               post: ". " + doiUrl(info) + "." };
    } },
  };

  function format(info, style) {
    if (!info.title && info.apa) return { text: info.apa, html: esc(info.apa) };      // papers saved before this existed
    var s = STYLES[style] || STYLES.apa, parts = s.fmt(info, people(info));
    var text = (parts.pre + (parts.ital || "") + parts.post).replace(/\s+/g, " ").trim();
    var html = (esc(parts.pre) + (parts.ital ? "<i>" + esc(parts.ital) + "</i>" : "") + esc(parts.post)).replace(/\s+/g, " ").trim();
    return { text: text, html: html };
  }

  function key(info) {
    var a = (info.authors || [])[0], last = a ? splitName(a).last : "paper";
    var word = (String(info.title || "").toLowerCase().match(/[a-z]{4,}/) || ["x"])[0];
    return (last.normalize ? last.normalize("NFD").replace(/[̀-ͯ]/g, "") : last).replace(/[^A-Za-z]/g, "").toLowerCase() + (info.year || "") + word;
  }
  function bibtex(infos) {
    var used = {};
    return infos.map(function (info) {
      var k = key(info); while (used[k]) k += "a"; used[k] = 1;
      var P = people(info), names = P.list.map(function (a) { return a.last + (a.given ? ", " + a.given : ""); });
      if (P.total > names.length) names.push("others");
      var f = [["author", names.join(" and ")], ["title", "{" + (info.title || "") + "}"], ["journal", info.journal], ["year", info.year],
               ["doi", info.doi ? String(info.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, "") : ""], ["url", doiUrl(info)]]
        .filter(function (x) { return x[1]; }).map(function (x) { return "  " + x[0] + " = {" + String(x[1]).replace(/[{}]/g, function (c) { return x[0] === "title" ? c : ""; }) + "}"; });
      return "@article{" + k + ",\n" + f.join(",\n") + "\n}";
    }).join("\n\n") + "\n";
  }
  function ris(infos) {
    return infos.map(function (info) {
      var P = people(info), lines = ["TY  - JOUR"];
      P.list.forEach(function (a) { lines.push("AU  - " + a.last + (a.given ? ", " + a.given : "")); });
      if (P.last) lines.push("AU  - " + P.last.last + (P.last.given ? ", " + P.last.given : ""));
      if (info.title) lines.push("TI  - " + info.title);
      if (info.journal) lines.push("T2  - " + info.journal);
      if (info.year) lines.push("PY  - " + info.year);
      if (info.doi) lines.push("DO  - " + String(info.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, ""));
      if (doiUrl(info)) lines.push("UR  - " + doiUrl(info));
      lines.push("ER  - ");
      return lines.join("\r\n");
    }).join("\r\n\r\n") + "\r\n";
  }

  function download(name, text, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.parentNode && a.parentNode.removeChild(a); }, 500);
  }
  // Copies with formatting (italic journal) where the browser allows, so it pastes nicely into Word or Docs.
  function copyRich(c) {
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write && window.isSecureContext) {
        return navigator.clipboard.write([new ClipboardItem({
          "text/plain": new Blob([c.text], { type: "text/plain" }),
          "text/html": new Blob([c.html], { type: "text/html" }),
        })]).then(function () { return true; }, function () { return window.SciDigestApp.copy(c.text); });
      }
    } catch (e) {}
    return window.SciDigestApp.copy(c.text);
  }
  // The style lives in Settings (Studying and research), so it syncs with an account.
  function remembered() { var a = window.SciDigestApp; return (a && a.state && STYLES[a.state.citeStyle]) ? a.state.citeStyle : "apa"; }
  function remember(s) { var a = window.SciDigestApp; if (a && a.state) { a.state.citeStyle = s; a.commit(); } }
  function fileName(infos, ext) { return (infos.length === 1 ? key(infos[0]) : "scidigest-references") + "." + ext; }

  // The pop-up: pick a style, see the reference, copy it, or download it for a reference manager.
  function open(infos, title) {
    infos = [].concat(infos);
    var app = window.SciDigestApp, el = app.el, style = remembered();
    var d = el("dialog", "mini cite"), body = el("div", "mb");
    body.appendChild(el("h2", null, title || (infos.length === 1 ? "Cite this paper" : "Cite " + infos.length + " papers")));
    var seg = el("div", "cstyles"); seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", "Citation style");
    var box = el("div", "cbox"); box.setAttribute("aria-live", "polite");
    function list() {
      return infos.map(function (i) { return format(i, style); })
        .sort(function (a, b) { return infos.length > 1 && style !== "vancouver" ? a.text.localeCompare(b.text) : 0; });
    }
    function draw() {
      box.innerHTML = list().map(function (c) { return "<p>" + c.html + "</p>"; }).join("");
      [].forEach.call(seg.children, function (b) { b.setAttribute("aria-checked", String(b.dataset.s === style)); });
    }
    Object.keys(STYLES).forEach(function (s) {
      var b = el("button", null, STYLES[s].label); b.type = "button"; b.dataset.s = s; b.setAttribute("role", "radio");
      b.onclick = function () { style = s; remember(s); draw(); };
      seg.appendChild(b);
    });
    body.appendChild(seg); body.appendChild(box);
    var row = el("div", "cfiles");
    row.appendChild(el("span", "small", "For Zotero, Mendeley or EndNote:"));
    var r = el("button", "linkbtn", "Download .ris"); r.type = "button"; r.onclick = function () { download(fileName(infos, "ris"), ris(infos), "application/x-research-info-systems"); };
    var bb = el("button", "linkbtn", "Download .bib"); bb.type = "button"; bb.onclick = function () { download(fileName(infos, "bib"), bibtex(infos), "application/x-bibtex"); };
    row.appendChild(r); row.appendChild(bb); body.appendChild(row);
    var foot = el("div", "mf");
    var close = el("button", "secondary", "Close"); close.type = "button";
    var cp = el("button", "primary", infos.length === 1 ? "Copy citation" : "Copy reference list"); cp.type = "button";
    cp.onclick = function () {
      var all = list(), c = { text: all.map(function (x) { return x.text; }).join("\n\n"), html: all.map(function (x) { return "<p>" + x.html + "</p>"; }).join("") };
      copyRich(c).then(function (ok) { if (ok !== false) app.toast("Copied (" + STYLES[style].label + ")"); });
    };
    foot.appendChild(close); foot.appendChild(cp);
    d.appendChild(body); d.appendChild(foot); document.body.appendChild(d);
    function done() { if (d.open) d.close(); d.parentNode && d.parentNode.removeChild(d); }
    close.onclick = done;
    d.addEventListener("close", function () { d.parentNode && d.parentNode.removeChild(d); });
    d.addEventListener("click", function (e) { if (e.target === d) done(); });
    draw(); d.showModal(); cp.focus();
  }

  // Cards on digest pages carry the paper's details in data- attributes.
  function fromCard(c) {
    var x = c.dataset;
    return { authors: (x.authors || "").split("|").filter(Boolean), count: +x.acount || 0, last: x.alast || "",
             title: x.title || "", journal: x.journal || "", year: x.year || "", doi: x.doi || "", url: x.url || "", apa: x.cite || "" };
  }
  // Idea Check's related papers have an author line like "A. One, B. Two, C. Three et al.".
  function fromAuthorLine(p) {
    var line = String(p.authors || ""), etal = /et al\.?$/.test(line);
    var authors = line.replace(/\s*et al\.?$/, "").split(/,\s*/).filter(Boolean);
    return { authors: authors, count: etal ? authors.length + 1 : authors.length, last: "", title: p.title || "", journal: p.venue || "",
             year: p.year || "", doi: p.doi || "", url: p.url || "" };
  }

  window.SciDigestCite = { format: format, bibtex: bibtex, ris: ris, open: open, fromCard: fromCard, fromAuthorLine: fromAuthorLine, styles: STYLES };
})();
