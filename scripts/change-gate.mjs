#!/usr/bin/env node
// change-gate: the deploy and run gate that REFUSES (exit 1) when a build or run would show Google more change than
// really changed, or much at once. Canonical copy: mba tools/change-gate/change-gate.mjs; each site vendors it as
// scripts/change-gate.mjs (no dependencies, Node 18+) and calls it before its deploy goes live.
//
// The goal it holds (Chris, 14 Dec, #r3072): "Google must never see more of a site change than really changed, and
// never much at once." With #r2532 (no bulk date moves, pings or resubmits), #r2374 (lastmod moves only with content),
// #r2534 (5 % of pages a week, 1 % a day on big sites, 2 % between scans when demoted), #r2398 (10 % growth), #r634.
//
// What it compares: the candidate's sitemaps (local files, or a candidate server's URL) against the LIVE sitemaps.
//   moved    = URLs in both whose <lastmod> differs (added or removed lastmod counts too)
//   new      = URLs only in the candidate (growth)
//   removed  = URLs only live (retraction; refused on a demoted site)
//   bytes    = pages in both, date not moved, whose HTML differs from live (sample fetch) or from a previous build dir
// The budget is rolling and needs no ledger a build can lose: the live sitemap itself says how many URLs were dated in
// the last day / week / scan window. Each budget is max(floor, share x live URLs) minus what is already used.
// The numbers in DEFAULTS are mba-3329's proposal from Chris's rewrite shares, not his words for dates and bytes.
//
// Usage: node scripts/change-gate.mjs [--config change-gate.json] [--root <built dir>] [--candidate <url>]
//          [--prev-root <dir>] [--bytes off|prev-root|live-sample:N] [--ledger <file>] [--changed-out <file>]
//          [--simulate-bulk] [--no-record] [--json]
//   --simulate-bulk  pretend every candidate date moved: the proof that the gate refuses (must exit 1)
//   --changed-out    writes the moved + new URLs, one a line: the only URLs a ping script may send
// Exit 0 pass, 1 refused, 2 could not check (a missing live sitemap or candidate is a refusal too: nothing ships blind).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DEFAULTS = {
  site: null, // https://example.com
  sitemap: "/sitemap.xml", // the live path; the candidate's file is the same path under root (or candidate url)
  root: null, // built output folder (static sites)
  candidate: null, // a candidate server's base URL (server-rendered sites), used instead of root
  demoted: false,
  floor: 3, // always allowed per window, so a 12-page site can still change a page
  dayShare: 0.01, // applies when the site has >= bigSite URLs
  bigSite: 1000,
  weekShare: 0.05,
  scanShare: 0.02, // demoted only, over scanDays
  scanDays: 14,
  growthShare: 0.1,
  bytes: "live-sample:40", // "live-sample:N" | "prev-root" | "off"
  bytesShare: 0.05, // refuse when more than this share of sampled unchanged-date pages differ
  ledger: null, // file where the deploy runs (not in the build) recording byte-changed pages per deploy, for a weekly byte budget
  hreflangOnly: "count", // pages whose only change is in <link hreflang> / og:locale:alternate (a translation's twins): "count" in the byte budget, or "exempt" (open question to Chris, 14 Dec)
  ignore: [], // regexes stripped from both sides before the byte compare (only a visible "last checked" date, #r2374)
};

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const cfgPath = opt("--config") || "change-gate.json";
const cfg = { ...DEFAULTS, ...(fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {}) };
if (opt("--root")) cfg.root = opt("--root");
if (opt("--candidate")) cfg.candidate = opt("--candidate");
if (opt("--site")) cfg.site = opt("--site");
if (opt("--bytes")) cfg.bytes = opt("--bytes");
if (opt("--ledger")) cfg.ledger = opt("--ledger");
const prevRoot = opt("--prev-root");
const UA = "change-gate/1 (+deploy check)";
const fail = (msg) => { console.error(`change-gate: cannot check, refusing: ${msg}`); process.exit(2); };
if (!cfg.site) fail("no site in change-gate.json");
if (!cfg.root && !cfg.candidate) fail("no --root or --candidate");
const siteOrigin = new URL(cfg.site).origin;

async function get(url, { tries = 3 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA, "cache-control": "no-cache" }, redirect: "follow" });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      const buf = Buffer.from(await r.arrayBuffer());
      return url.endsWith(".gz") && buf[0] === 0x1f ? zlib.gunzipSync(buf).toString("utf8") : buf.toString("utf8");
    } catch (e) { if (i + 1 >= tries) throw e; await new Promise((s) => setTimeout(s, 500 * (i + 1))); }
  }
}
function readLocal(p) {
  const f = path.join(cfg.root, decodeURIComponent(p));
  const buf = fs.readFileSync(f);
  return f.endsWith(".gz") ? zlib.gunzipSync(buf).toString("utf8") : buf.toString("utf8");
}
const locs = (x) => [...x.matchAll(/<sitemap>\s*<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
function urls(x) {
  const out = new Map();
  for (const m of x.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(m[1]);
    if (!loc) continue;
    const lm = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(m[1]);
    out.set(loc[1].replace(/&amp;/g, "&"), lm ? lm[1] : null);
  }
  return out;
}
// Reads a sitemap tree. side "live" fetches from the site; "cand" reads root files or the candidate server, mapping
// each child sitemap's live URL onto the same path there.
async function tree(side) {
  const all = new Map();
  const seen = new Set();
  async function load(p) {
    if (seen.has(p) || seen.size > 500) return;
    seen.add(p);
    let x;
    if (side === "live") x = await get(siteOrigin + p);
    else if (cfg.root) x = readLocal(p);
    else x = await get(new URL(p, cfg.candidate).href);
    for (const l of locs(x)) await load(new URL(l, siteOrigin).pathname);
    for (const [u, d] of urls(x)) all.set(u, d);
  }
  await load(cfg.sitemap);
  return all;
}

const day = (s) => (s ? Date.parse(s.length === 10 ? s + "T00:00:00Z" : s) : NaN);
const now = Date.now();
const H = 3600e3;

let live, cand;
try { live = await tree("live"); } catch (e) { fail(`live sitemap: ${e.message}`); }
try { cand = await tree("cand"); } catch (e) { fail(`candidate sitemap: ${e.message}`); }
if (!live.size) fail("live sitemap has no URLs");
if (!cand.size) fail("candidate sitemap has no URLs");

const N = live.size;
const moved = [], added = [], removed = [];
for (const [u, d] of cand) {
  if (!live.has(u)) added.push(u);
  else if (flag("--simulate-bulk") || live.get(u) !== d) moved.push(u);
}
for (const u of live.keys()) if (!cand.has(u)) removed.push(u);

// Budget used already: live URLs dated inside each window (rewrites and recent additions alike, the safe side).
const within = (ms) => [...live.values()].filter((d) => now - day(d) < ms).length;
const cap = (share) => Math.max(cfg.floor, Math.floor(N * share));
const windows = [{ name: "week", cap: cap(cfg.weekShare), used: within(7 * 24 * H) }];
if (N >= cfg.bigSite) windows.push({ name: "day", cap: cap(cfg.dayShare), used: within(24 * H) });
if (cfg.demoted) windows.push({ name: `scan (${cfg.scanDays} days, demoted)`, cap: cap(cfg.scanShare), used: within(cfg.scanDays * 24 * H) });

const refusals = [];
for (const w of windows) {
  const left = Math.max(0, w.cap - w.used);
  if (moved.length > left) refusals.push(`${moved.length} sitemap dates would move; the ${w.name} budget is ${w.cap} of ${N} URLs and ${w.used} are already dated inside it, so ${left} may move`);
}
const growCap = cap(cfg.growthShare);
if (added.length > growCap) refusals.push(`${added.length} new URLs; growth is capped at ${growCap} (${cfg.growthShare * 100} % of ${N}) per step`);
if (cfg.demoted && removed.length > cfg.floor) refusals.push(`${removed.length} live URLs would leave the sitemap on a demoted site (#r634)`);

// Page bytes: pages whose date did not move must not change.
let bytesNote = "bytes: off", bytePages = 0;
const strip = (h) => cfg.ignore.reduce((s, re) => s.replace(new RegExp(re, "g"), ""), h);
const movedSet = new Set(moved);
const steady = [...cand.keys()].filter((u) => live.has(u) && !movedSet.has(u));
const pageOf = (u) => { const p = decodeURIComponent(new URL(u).pathname); return p.endsWith("/") ? p + "index.html" : /\.[a-z0-9]+$/i.test(p) ? p : p + ".html"; };
async function candHtml(u) {
  if (cfg.candidate) return get(new URL(new URL(u).pathname + new URL(u).search, cfg.candidate).href);
  const p = path.join(cfg.root, pageOf(u));
  if (fs.existsSync(p)) return fs.readFileSync(p, "utf8");
  const alt = path.join(cfg.root, decodeURIComponent(new URL(u).pathname), "index.html");
  return fs.readFileSync(alt, "utf8");
}
if (cfg.bytes !== "off" && steady.length) {
  let pool = steady, mode = cfg.bytes;
  if (mode === "prev-root" && !prevRoot) mode = "live-sample:40";
  if (mode.startsWith("live-sample")) {
    const k = Math.min(Number(mode.split(":")[1] || 40), steady.length);
    pool = Array.from({ length: k }, (_, i) => steady[Math.floor((i * steady.length) / k)]);
  }
  const changed = [], hrefOnly = [];
  const noHref = (h) => h.replace(/<link\b[^>]*\bhreflang=[^>]*>\s*/gi, "").replace(/<meta\b[^>]*og:locale:alternate[^>]*>\s*/gi, "");
  let read = 0;
  for (const u of pool) {
    let a, b;
    try {
      b = await candHtml(u);
      a = mode === "prev-root" ? fs.readFileSync(path.join(prevRoot, pageOf(u)), "utf8") : await get(u);
    } catch { continue; }
    read++;
    if (strip(a) === strip(b)) continue;
    if (noHref(strip(a)) === noHref(strip(b))) { hrefOnly.push(u); if (cfg.hreflangOnly === "exempt") continue; }
    changed.push(u);
  }
  if (!read) refusals.push("bytes: no page could be compared");
  const share = read ? changed.length / read : 0;
  bytesNote = `bytes: ${changed.length} of ${read} ${mode === "prev-root" ? "pages" : "sampled pages"} with an unmoved date differ (${hrefOnly.length} only in hreflang, ${cfg.hreflangOnly === "exempt" ? "exempt" : "counted"})`;
  if (share > cfg.bytesShare && changed.length > (mode === "prev-root" ? Math.min(cfg.floor, read) : 1))
    refusals.push(`${bytesNote} (${(share * 100).toFixed(1)} %, over ${cfg.bytesShare * 100} %): a deploy that changes pages whose content did not change, e.g.\n  ${changed.slice(0, 5).join("\n  ")}`);
  bytePages = mode === "prev-root" ? changed.length : Math.round(share * steady.length);
}
// Weekly byte budget across deploys, from a ledger kept where the deploy runs.
let ledger = [];
if (cfg.ledger) {
  try { ledger = JSON.parse(fs.readFileSync(cfg.ledger, "utf8")).filter((e) => now - e.t < 7 * 24 * H); } catch {}
  const usedB = ledger.reduce((a, e) => a + e.pages, 0), capB = cap(cfg.weekShare);
  windows.push({ name: "bytes week", cap: capB, used: usedB });
  if (bytePages + moved.length > Math.max(0, capB - usedB)) refusals.push(`${bytePages} pages change bytes and ${moved.length} dates move; the weekly page budget is ${capB} and ${usedB} were used by earlier deploys`);
}

const changedOut = opt("--changed-out");
if (changedOut) fs.writeFileSync(changedOut, [...moved, ...added].join("\n") + (moved.length + added.length ? "\n" : ""));

const summary = `change-gate ${siteOrigin}: ${N} live URLs, ${cand.size} in candidate; ${moved.length} dates moved, ${added.length} new, ${removed.length} removed; ${windows.map((w) => `${w.name} ${w.used}/${w.cap} used`).join(", ")}; ${bytesNote}${flag("--simulate-bulk") ? " [simulated bulk move]" : ""}`;
if (flag("--json")) console.log(JSON.stringify({ site: siteOrigin, live: N, candidate: cand.size, moved: moved.length, added: added.length, removed: removed.length, windows, refusals }));
if (refusals.length) {
  console.error(`${summary}\nREFUSED, nothing may go live:\n- ${refusals.join("\n- ")}\nExamples moved: ${moved.slice(0, 5).join(" ")}`);
  process.exit(1);
}
if (cfg.ledger && !flag("--simulate-bulk") && !flag("--no-record") && bytePages + moved.length + added.length) {
  ledger.push({ t: now, pages: bytePages + moved.length, added: added.length });
  fs.mkdirSync(path.dirname(path.resolve(cfg.ledger)), { recursive: true });
  fs.writeFileSync(cfg.ledger, JSON.stringify(ledger));
}
console.log(`${summary}\nPASS`);
