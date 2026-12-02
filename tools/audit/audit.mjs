import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const [command = "help", ...names] = process.argv.slice(2);
const PORT = Number(process.env.AUDIT_PORT) || 8766;
const HUB = `http://127.0.0.1:${PORT}`;
const here = import.meta.dirname;

function loadSet() {
  if (!names.length) names.push("check");
  const sets = names.map((name) => JSON.parse(fs.readFileSync(path.join(here, "sets", `${name}.json`), "utf8")));
  if (new Set(sets.map((set) => set.mode)).size > 1) throw new Error("Sets with different modes can't run together.");
  return { name: names.join("+"), mode: sets[0].mode, pages: sets.flatMap((set) => set.pages) };
}

const resultsDir = (set) => path.join(os.tmpdir(), "library-badges-audit", set.name);
const resultFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => /^\d+\.json$/.test(file)).sort() : []);

function userscript(set) {
  const version = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const matches = [...new Set([...set.pages.map(([, url]) => `${new URL(url).origin}/*`), `${HUB}/*`])];
  return `// ==UserScript==
// @name         Library Badges audit (temporary)
// @namespace    library-badges-audit
// @version      ${version}
// @description  Walks a fixed list of pages and reports what it sees to this PC. Delete after use.
${matches.map((match) => `// @match        ${match}`).join("\n")}
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      127.0.0.1
// @run-at       document-start
// @noframes
// ==/UserScript==
const HUB = ${JSON.stringify(HUB)}, SET = ${JSON.stringify(set.name)}, MODE = ${JSON.stringify(set.mode)}, PAGES = ${JSON.stringify(set.pages)};
${fs.readFileSync(path.join(here, "walker.js"), "utf8")}`;
}

function serve(set) {
  const dir = resultsDir(set);
  fs.mkdirSync(dir, { recursive: true });
  const script = userscript(set);
  const style = 'style="font:inherit;padding:8px 16px"';
  const page = (body) => `<!doctype html><meta charset="utf-8"><title>Library Badges audit</title><body style="background:#0c0d12;color:#e5e7eb;font:16px system-ui;padding:40px"><h2>Library Badges audit: ${set.name}</h2>${body}`;
  const home = page(`<p><a style="color:#10b981" href="/audit.user.js">Install the audit script</a>, then reload this page. Keep the tab in front while it runs.</p><button id="start" disabled ${style}>Not installed yet</button> <button id="resume" hidden ${style}></button>`);

  // A web page can't send this header here without a CORS preflight, which is never answered.
  const receive = (req, res, done) => {
    if (req.headers["x-library-badges-audit"] !== set.name) return res.writeHead(403).end();
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 4e6) req.destroy();
    });
    req.on("end", () => {
      try {
        done(JSON.parse(body));
        res.end("ok");
      } catch {
        res.writeHead(400).end();
      }
    });
  };

  http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (req.method === "POST" && url === "/begin") {
      return receive(req, res, () => {
        for (const file of resultFiles(dir)) fs.unlinkSync(path.join(dir, file));
      });
    }
    if (req.method === "POST" && url === "/result") {
      return receive(req, res, (data) => {
        if (!Number.isInteger(data.i) || !set.pages[data.i]) throw new Error("Unknown page");
        fs.writeFileSync(path.join(dir, `${String(data.i).padStart(3, "0")}.json`), JSON.stringify(data, null, 1));
        console.log(`${data.i + 1}/${set.pages.length} ${data.kind} ${data.skipped ? "skipped" : data.error ? "error" : "ok"}`);
      });
    }
    res.setHeader("Content-Type", `text/${url.endsWith(".js") ? "javascript" : "html"}; charset=utf-8`);
    if (url === "/audit.user.js") res.end(script);
    else if (url === "/done") res.end(page(`<p>Done. Delete the audit script, then run <code>node tools/audit/audit.mjs report ${names.join(" ")}</code>.</p>`));
    else if (url === "/") res.end(home);
    else res.writeHead(404).end();
  }).listen(PORT, "127.0.0.1", () => console.log(`Open ${HUB}/\nResults: ${dir}`));
}

function checkLines(r) {
  const lines = [];
  const add = (label, items, format) => items?.length && lines.push(`  ${label}: ${items.map(format).join("; ")}`);
  if (!r.marks) lines.push("  no marks on the page");
  add("unlisted album links", r.miss?.alb, ([where, [count, text]]) => `${count}x "${text}" in ${where}`);
  add("unlisted artist links", r.miss?.art, ([where, [count, text]]) => `${count}x "${text}" in ${where}`);
  add("stretched marks", r.odd, ([, size, where]) => `${size} in ${where}`);
  add("marks with no size", r.hidden, (where) => where);
  add("covered marks", r.covered, ([where, by]) => `${where} by ${by}`);
  add("marked twice", r.twice, ([item, spots]) => `${item} (${spots.join(" / ")})`);
  add("counter over", r.counterOver, (what) => what);
  if (r.counterOnTop === false) lines.push("  counter is covered");
  if (r.sideways > 0) lines.push(`  page scrolls ${r.sideways}px sideways`);
  return lines;
}

function scoutLines(r) {
  return [
    ...r.links.slice(0, 15).map((l) => `  ${l.count}x ${l.shape}${l.image ? ` (${l.image} with image)` : ""} in ${l.where}: "${l.text}"`),
    ...Object.entries(r.outside).map(([host, urls]) => `  links out to ${host}: ${urls[0]}`),
  ];
}

function report(set) {
  const dir = resultsDir(set);
  const results = resultFiles(dir).map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")));
  const counts = { clean: 0, flagged: 0, scouted: 0, right: 0, off: 0, skipped: 0, error: 0 };
  for (const r of results) {
    const lines = r.skipped || r.error ? [] : set.mode === "review" ? [r.note && `  ${r.note}`, r.probe !== undefined && `  probe: ${JSON.stringify(r.probe)}`].filter(Boolean) : set.mode === "scout" ? scoutLines(r) : checkLines(r);
    const state = r.skipped ? "skipped" : r.error ? "error" : set.mode === "review" ? r.verdict : set.mode === "scout" ? "scouted" : lines.length ? "flagged" : "clean";
    counts[state]++;
    console.log(`${state.toUpperCase()} ${r.kind} ${r.url}${r.count ? ` (${r.count})` : ""}`);
    for (const line of r.error ? [`  ${r.error.split("\n")[0]}`] : lines) console.log(line);
  }
  const summary = Object.entries(counts).filter(([, count]) => count).map(([state, count]) => `${count} ${state}`).join(", ");
  console.log(`\n${results.length} of ${set.pages.length} pages${summary ? `: ${summary}` : ""}\n${dir}`);
}

if (command === "serve") serve(loadSet());
else if (command === "report") report(loadSet());
else console.log(`node tools/audit/audit.mjs serve|report [set ...]\nSets: ${fs.readdirSync(path.join(here, "sets")).map((file) => path.parse(file).name).join(", ")}`);
