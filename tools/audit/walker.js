(async () => {
  "use strict";
  // HUB, SET, MODE and PAGES are filled in by audit.mjs.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = (path, data) => new Promise((r) => GM_xmlhttpRequest({ method: "POST", url: HUB + path, data: JSON.stringify(data), headers: { "Content-Type": "application/json", "X-Library-Badges-Audit": SET }, timeout: 8000, onload: r, onerror: r, ontimeout: r }));
  // The place in the list outlives each page, so a stopped or stalled run can be resumed from the start page.
  const go = (i) => {
    GM_setValue("run", { set: SET, i, at: Date.now() });
    const target = PAGES[i] ? PAGES[i][1] + "#lbaudit" : HUB + "/done";
    const samePage = new URL(target).href.split("#")[0] === location.href.split("#")[0];
    location.href = target;
    // Only the hash changed, which doesn't load the page again
    if (samePage) location.reload();
  };
  const called = location.hash.includes("lbaudit");
  while (!document.body || document.readyState === "loading") await sleep(50);
  if (location.origin === HUB) {
    const start = document.getElementById("start");
    const resume = document.getElementById("resume");
    const last = GM_getValue("run", null);
    if (location.pathname === "/done") GM_setValue("run", null);
    if (start) {
      start.disabled = false;
      start.textContent = `Start (${PAGES.length} pages)`;
      start.onclick = () => post("/begin", {}).then(() => go(0));
      if (last?.set === SET && last.i > 0 && PAGES[last.i]) {
        resume.hidden = false;
        resume.textContent = `Resume at page ${last.i + 1}`;
        resume.onclick = () => go(last.i);
      }
    }
    return;
  }
  const run = GM_getValue("run", null);
  const page = run?.set === SET && PAGES[run.i];
  if (!page || Date.now() - run.at > 10 * 60 * 1000 || new URL(page[1]).hostname !== location.hostname) return;
  if (!called && sessionStorage.getItem("lbaudit") !== String(run.i)) return;
  sessionStorage.setItem("lbaudit", String(run.i));
  const kind = page[0];
  let moved = false;
  const next = () => {
    if (moved) return;
    moved = true;
    sessionStorage.removeItem("lbaudit");
    go(run.i + 1);
  };
  const bar = document.createElement("div");
  bar.id = "lbaudit-bar";
  bar.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:2147483647;background:#151821;color:#fff;font:13px system-ui;padding:8px 10px;border-radius:8px;border:1px solid #10b981;display:flex;gap:8px;align-items:center";
  const label = document.createElement("span");
  bar.append(label);
  const addButton = (text, click) => {
    const b = document.createElement("button");
    b.textContent = text;
    b.style.cssText = "font:inherit;padding:2px 8px;cursor:pointer;color:#000;background:#ddd";
    b.onclick = click;
    bar.append(b);
  };
  addButton("Skip", () => post("/result", { i: run.i, kind, url: page[1], skipped: true }).then(next));
  addButton("Stop", () => {
    moved = true;
    GM_setValue("run", { ...run, at: 0 });
    sessionStorage.removeItem("lbaudit");
    label.textContent = "Stopped";
  });
  const show = (text) => {
    label.textContent = `${MODE === "review" ? "Test" : "Audit"} ${run.i + 1}/${PAGES.length}: ${text}`;
    if (!bar.isConnected) document.documentElement.append(bar);
  };
  const challenged = () => /just a moment|client challenge|verifying your browser|security verification|attention required/i.test(document.title);
  while (challenged() && !moved) {
    show("please pass the check, or Skip");
    await sleep(1500);
  }
  if (moved) return;
  // Review asks you to look at the page and say whether it's right, with an optional note.
  if (MODE === "review") {
    bar.style.flexWrap = "wrap";
    bar.style.maxWidth = "min(620px, calc(100vw - 16px))";
    show(page[2] || "look the page over");
    label.style.flexBasis = "100%";
    const note = document.createElement("input");
    note.placeholder = "What's off (optional)";
    note.style.cssText = "flex:1;min-width:160px;font:inherit;padding:3px 6px;color:#000;background:#fff;border-radius:4px;border:0";
    for (const type of ["keydown", "keyup", "keypress"]) note.addEventListener(type, (event) => event.stopPropagation());
    // A page can carry a probe (a function body, from this PC's own list) whose result is sent with the answer.
    const probe = () => {
      if (!page[3]) return undefined;
      try {
        return new Function(page[3])();
      } catch (error) {
        return `probe failed: ${error.message}`;
      }
    };
    const answer = (verdict) => post("/result", { i: run.i, kind, url: page[1], verdict, note: note.value.trim(), probe: probe() }).then(next);
    bar.insertBefore(note, bar.children[1]);
    addButton("Looks right", () => answer("right"));
    addButton("Something's off", () => answer("off"));
    for (const b of [...bar.querySelectorAll("button")].reverse()) if (/Looks right|Something's off/.test(b.textContent)) bar.insertBefore(b, bar.children[2]);
    return;
  }
  show("waiting for the page");
  await sleep(6500);
  scrollBy(0, 900);
  await sleep(2000);
  scrollTo(0, 0);
  await sleep(1200);
  if (moved) return;
  let result;
  try {
    result = MODE === "scout" ? scout() : await check(kind);
  } catch (e) {
    result = { error: String((e && e.stack) || e) };
  }
  if (moved) return;
  show("saving");
  await post("/result", { i: run.i, kind, url: page[1], ...result });
  await sleep(1500);
  next();

  function nameOf(e) {
    const classes = typeof e.className === "string" ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    return e.tagName.toLowerCase() + (e.dataset?.testid ? `[${e.dataset.testid}]` : e.id ? `#${e.id}` : classes ? `.${classes}` : "");
  }

  function trail(e, depth = 3) {
    const parts = [];
    for (let up = e.parentElement; up && parts.length < depth; up = up.parentElement) parts.unshift(nameOf(up));
    return parts.join(" > ");
  }

  function visible(e) {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // For a site without support: the kinds of links it has, where they sit, a sample of their markup, and IDs it exposes.
  function scout() {
    const IDS = /(?:open\.spotify\.com|musicbrainz\.org|deezer\.com|tidal\.com|music\.apple\.com|discogs\.com|qobuz\.com|last\.fm)\/.*(?:album|artist|release|master|music)/;
    const kinds = {};
    const outside = {};
    for (const a of document.querySelectorAll("a[href]")) {
      let url;
      try {
        url = new URL(a.href);
      } catch {
        continue;
      }
      if (url.hostname !== location.hostname) {
        if (IDS.test(url.href)) (outside[url.hostname] ??= []).push(url.href.slice(0, 120));
        continue;
      }
      if (!visible(a) || a.closest("#lbaudit-bar")) continue;
      const shape = url.pathname.split("/").map((part) => (/^\+/.test(part) || /^[a-z_-]{1,14}$/.test(part) ? part : part && "*")).join("/") + (url.search ? `?${[...url.searchParams.keys()].join("&")}` : "");
      const where = trail(a);
      const kind = (kinds[`${shape} @ ${where}`] ??= { shape, where, count: 0, image: 0, href: url.pathname + url.search, text: "", html: "" });
      kind.count++;
      if (a.querySelector("img, picture")) kind.image++;
      kind.text ||= a.textContent.replace(/\s+/g, " ").trim().slice(0, 80);
      if (!kind.html) {
        let box = a;
        for (let up = a.parentElement; up && up !== document.body && up.outerHTML.length < 2500; up = up.parentElement) box = up;
        kind.html = box.outerHTML.replace(/\s+/g, " ").slice(0, 2500);
      }
    }
    const list = Object.values(kinds).sort((a, b) => b.count - a.count).slice(0, 40);
    return {
      title: document.title.slice(0, 80),
      at: location.pathname,
      links: list.map((kind, i) => (i < 15 ? kind : { ...kind, html: undefined })),
      headings: [...document.querySelectorAll("h1, h2")].filter(visible).slice(0, 12).map((h) => `${trail(h, 2)} > ${nameOf(h)}: ${h.textContent.replace(/\s+/g, " ").trim().slice(0, 60)}`),
      outside: Object.fromEntries(Object.entries(outside).map(([host, urls]) => [host, [...new Set(urls)].slice(0, 5)])),
      meta: [...document.querySelectorAll('meta[property^="og:"], meta[property^="music:"]')].map((m) => `${m.getAttribute("property")}=${(m.content || "").slice(0, 100)}`),
      jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent.trim().slice(0, 600)),
      customElements: [...new Set([...document.querySelectorAll("*")].map((e) => e.localName).filter((n) => n.includes("-")))].slice(0, 40),
    };
  }

  async function check(k) {
    const RX = {
      aoty: ["^/album/\\d+-[^/]*\\.php$", "^/artist/\\d+-[^/]*/$"],
      rym: ["^/release/[^/]+/[^/]+/[^/]+/?$", "^/artist/[^/]+/?$"],
      mb: ["/release(?:-group)?/[0-9a-f-]{36}$", "/artist/[0-9a-f-]{36}$"],
      bc: ["^/(?:album|track)/", "^$"],
      dc: ["/(?:master|release)/\\d+", "/artist/\\d+"],
      sp: ["/album/[A-Za-z0-9]{22}$", "/artist/[A-Za-z0-9]{22}$"],
      td: ["/album/\\d+", "/artist/(?:[^/]+/)?\\d+"],
      dz: ["/album/\\d+$", "/artist/\\d+$"],
      lb: ["^/film/[^/]+/$", "^$"],
      yt: ["^/watch$", "^$"],
      dx: ["/album/\\d+", "/artist/\\d+"],
    }[k] || ["^$", "^$"];
    const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const site = location.hostname.split(".").slice(-2).join(".");
    const pathOf = (a) => {
      try {
        const url = new URL(a.href);
        return url.hostname.endsWith(site) ? url.pathname : "";
      } catch {
        return "";
      }
    };
    const rect = (r) => [r.left, r.top, r.width, r.height].map(Math.round);
    const out = { title: document.title.slice(0, 80), at: location.pathname, w: innerWidth, h: innerHeight };

    const labels = [];
    const host = document.getElementById("library-badges-tally");
    const root = host && host.shadowRoot;
    if (root) {
      const count = root.querySelector(".count");
      const panel = root.querySelector(".panel");
      out.count = count.title;
      if (panel.hidden) count.click();
      await sleep(300);
      out.panel = rect(panel.getBoundingClientRect());
      for (const tab of [...panel.querySelectorAll(".tab:not([hidden])")].map((t) => t.dataset.tab)) {
        panel.querySelector(`.tab[data-tab="${tab}"]`).click();
        await sleep(80);
        const all = panel.querySelector('.state[data-state="all"]');
        if (all) all.click();
        await sleep(80);
        for (const b of panel.querySelectorAll("li button")) labels.push(norm(b.textContent));
      }
      if (!panel.hidden) count.click();
      const c = count.getBoundingClientRect();
      const x = c.left + c.width / 2;
      const y = c.top + c.height / 2;
      out.counter = rect(c);
      out.counterOnTop = document.elementFromPoint(x, y) === host;
      out.counterOver = document.elementsFromPoint(x, y).filter((e) => {
        if (e === host) return false;
        for (let up = e; up && up !== document.body; up = up.parentElement) if (/fixed|sticky/.test(getComputedStyle(up).position)) return true;
        return false;
      }).slice(0, 2).map(nameOf);
    }

    const total = { alb: 0, art: 0 };
    const miss = { alb: {}, art: {} };
    for (const a of document.querySelectorAll("a[href]")) {
      if (a.closest(".lbm, #library-badges") || !visible(a)) continue;
      const path = pathOf(a);
      if (!path) continue;
      ["alb", "art"].forEach((what, n) => {
        if (RX[n] === "^$" || !new RegExp(RX[n]).test(path)) return;
        const text = a.textContent.replace(/\s+/g, " ").trim();
        const x = norm(text);
        if (!x) return;
        total[what]++;
        if (a.querySelector(".lbm") || (a.nextElementSibling && a.nextElementSibling.classList.contains("lbm"))) return;
        if (labels.some((l) => l.includes(x) || (l.length > 3 && x.includes(l)))) return;
        const spot = trail(a);
        miss[what][spot] = miss[what][spot] || [0, text.slice(0, 40)];
        miss[what][spot][0]++;
      });
    }
    const top = (o) => Object.entries(o).sort((a, b) => b[1][0] - a[1][0]).slice(0, 12);
    out.total = total;
    out.labels = labels.length;
    out.miss = { alb: top(miss.alb), art: top(miss.art) };

    const marks = [...document.querySelectorAll(".lbm")].map((e) => [e, e.getBoundingClientRect()]);
    out.marks = marks.length;
    out.have = document.querySelectorAll(".lbm-have").length;
    out.hidden = marks.filter(([, r]) => !r.width).map(([e]) => trail(e)).slice(0, 4);
    out.odd = marks.filter(([, r]) => r.width && (r.height > 34 || r.width > 170)).slice(0, 8).map(([e, r]) => [e.className, `${Math.round(r.width)}x${Math.round(r.height)}`, trail(e)]);
    out.covered = [];
    for (const [e, r] of marks) {
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (!r.width || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const t = document.elementFromPoint(x, y);
      if (t && !e.contains(t) && !t.contains(e) && t.id !== "lbaudit-bar" && t !== host && out.covered.length < 6) out.covered.push([trail(e), nameOf(t)]);
    }
    const seen = {};
    for (const [e, r] of marks) {
      const prev = e.previousElementSibling;
      const a = e.closest("a[href]") || (prev && prev.matches("a[href]") ? prev : null) || [...e.parentElement.querySelectorAll("a[href]")].find((x) => !x.closest(".lbm"));
      const path = a && pathOf(a);
      if (path && r.width) (seen[path] = seen[path] || []).push([Math.round(r.top + scrollY), trail(e)]);
    }
    out.twice = Object.entries(seen).filter(([, l]) => l.some((x, i) => l.some((y, j) => j > i && Math.abs(x[0] - y[0]) < 250))).slice(0, 6).map(([p, l]) => [p.slice(0, 60), l.slice(0, 2).map((x) => x[1])]);

    const row = document.getElementById("library-badges");
    if (row && row.shadowRoot) {
      const groups = [...row.shadowRoot.querySelectorAll(".group")];
      out.row = { text: groups.map((g) => g.textContent.trim()).join(" | ").slice(0, 160), box: rect(row.getBoundingClientRect()), lines: new Set(groups.map((g) => Math.round(g.getBoundingClientRect().top))).size };
    }
    out.sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    return out;
  }
})();
