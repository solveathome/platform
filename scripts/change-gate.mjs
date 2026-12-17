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
  ledger: null, // file where the deploy runs (not in the build) recording each deploy's byte-changed pages, new URLs and removed
  // URLs. Unset: ~/.change-gate/<host>.json on the machine that runs the gate (mba ask 12985: the gate used to forget earlier
  // deploys, so ten deploys in a row could each add 10 %). false: no memory possible (a Cloudflare Pages build), said in the output.
  growthDays: 14, // growth and (demoted) removals count across this many days of earlier deploys: mba-3363's proposal for
  // "between two Google scans" (#r2398), the same 14 days as the demoted scan window
  hreflangOnly: "count", // pages whose only change is links to translated twins (<link hreflang>, og:locale:alternate, a language
  // menu's <a hreflang>, cfg.hreflangExtra): "count" in the byte budget, or "exempt" (Chris, 14 Dec, card 9984: "Does not
  // count: German as planned", for funny.io; any other byte change still counts, and their sitemap dates must not move)
  ignore: [], // regexes stripped from both sides before the byte compare (only a visible "last checked" date, #r2374)
  // ---- EveryHexCode additions (mba ask 12985, kind 10), not yet in mba tools/change-gate ----
  basis: null, // the page count the date and byte budgets are shares of. null: the live sitemap's URL count. A number, or
  // CHANGE_GATE_BASIS / --basis: the count the site's own scheduler uses (EveryHexCode: lib/rewrites.ts basisOf, Google's
  // indexed pages at the scan), so the gate is no looser than the site. Growth and removals stay shares of the sitemap.
  sampleBy: null, // "sitemap": the live-sample is drawn per page type (each child sitemap, its -pN / -x part cut off by
  // `strata`), at least sampleMin pages of each, so a template change to a small type (hubs) cannot pass unseen
  strata: "-(?:p\\d+|[0-9a-f])$",
  sampleMin: 12,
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
if (process.env.CHANGE_GATE_LEDGER) cfg.ledger = process.env.CHANGE_GATE_LEDGER;
if (opt("--basis")) cfg.basis = Number(opt("--basis"));
if (process.env.CHANGE_GATE_BASIS) cfg.basis = Number(process.env.CHANGE_GATE_BASIS);
const basisFrom = process.env.CHANGE_GATE_BASIS_FROM || (opt("--basis") ? "--basis" : cfg.basis ? "change-gate.json basis" : "the live sitemap");
const prevRoot = opt("--prev-root");
const UA = "change-gate/1 (+deploy check)";
const fail = (msg) => { console.error(`change-gate: cannot check, refusing: ${msg}`); process.exit(2); };
if (!cfg.site) fail("no site in change-gate.json");
if (!cfg.root && !cfg.candidate) fail("no --root or --candidate");
const siteOrigin = new URL(cfg.site).origin;
if (cfg.ledger == null && process.env.HOME) cfg.ledger = path.join(process.env.HOME, ".change-gate", `${new URL(cfg.site).host}.json`);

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
const typeOf = new Map(); // live URL -> its page type (the child sitemap it is listed in, cfg.strata cut off)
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
    const type = path.basename(p).replace(/\.xml(\.gz)?$/, "").replace(new RegExp(cfg.strata), "");
    for (const [u, d] of urls(x)) { all.set(u, d); if (side === "live") typeOf.set(u, type); }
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
if (cfg.basis != null && !(cfg.basis > 0)) fail(`basis ${cfg.basis} is not a page count`);
const B = cfg.basis || N; // date and byte budgets: shares of B (the site's own basis); growth and removals: of N
const cap = (share) => Math.max(cfg.floor, Math.floor(B * share));
const capN = (share) => Math.max(cfg.floor, Math.floor(N * share));
const windows = [{ name: "week", cap: cap(cfg.weekShare), used: within(7 * 24 * H) }];
if (N >= cfg.bigSite) windows.push({ name: "day", cap: cap(cfg.dayShare), used: within(24 * H) });
if (cfg.demoted) windows.push({ name: `scan (${cfg.scanDays} days, demoted)`, cap: cap(cfg.scanShare), used: within(cfg.scanDays * 24 * H) });

const refusals = [];
for (const w of windows) {
  const left = Math.max(0, w.cap - w.used);
  if (moved.length > left) refusals.push(`${moved.length} sitemap dates would move; the ${w.name} budget is ${w.cap} of ${N} URLs and ${w.used} are already dated inside it, so ${left} may move`);
}
// Memory of earlier deploys (the ledger): growth and demoted removals add up across cfg.growthDays, not per deploy.
let ledgerAll = [];
if (cfg.ledger) try { ledgerAll = JSON.parse(fs.readFileSync(cfg.ledger, "utf8")); } catch {}
const recent = (days) => ledgerAll.filter((e) => now - e.t < days * 24 * H);
const prevAdded = recent(cfg.growthDays).reduce((a, e) => a + (e.added || 0), 0);
const prevRemoved = recent(cfg.growthDays).reduce((a, e) => a + (e.removed || 0), 0);
const growCap = capN(cfg.growthShare);
if (added.length + prevAdded > growCap) refusals.push(`${added.length} new URLs, and ${prevAdded} added by earlier deploys in ${cfg.growthDays} days; growth is capped at ${growCap} (${cfg.growthShare * 100} % of ${N}) in that window`);
if (cfg.demoted && removed.length + prevRemoved > cfg.floor) refusals.push(`${removed.length} live URLs would leave the sitemap on a demoted site, and ${prevRemoved} left in the last ${cfg.growthDays} days; at most ${cfg.floor} in that window (#r634)`);

// Page bytes: pages whose date did not move must not change.
let bytesNote = "bytes: off", bytePages = 0;
// Page code is not a page change (Chris, 17 Dec, #r3253: "make sure we don't block byte changes anywhere in our catalogue"):
// what Google counts is the page's text, links, structured data, title and meta, and dates. Scripts (but not JSON-LD),
// style blocks, inline style attributes, stylesheet and preload links, comments, and nonce/integrity values are cut from
// both sides before the compare, so a swapped ad or bar block, a hashed asset name or a build id passes and is not counted
// in the week's budget. A page whose only difference is there is reported as "only in page code". cfg.pageCode "count"
// restores the old compare (nothing in the catalogue sets it).
const codeless = (h) => cfg.pageCode === "count" ? h : h
  .replace(/<!--(?!\s*\[if)[\s\S]*?-->/g, "")
  .replace(/<script\b(?![^>]*\btype=["']?application\/ld\+json)[^>]*>[\s\S]*?<\/script\s*>/gi, "")
  .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
  .replace(/<link\b[^>]*\brel=["']?(?:stylesheet|preload|modulepreload|prefetch|preconnect|dns-prefetch)\b[^>]*>/gi, "")
  .replace(/\s(?:style|nonce|integrity)=(?:"[^"]*"|'[^']*')/gi, "")
  .replace(/\s+/g, " ");
const strip = (h) => codeless(cfg.ignore.reduce((s, re) => s.replace(new RegExp(re, "g"), ""), h));
const raw = (h) => cfg.ignore.reduce((s, re) => s.replace(new RegExp(re, "g"), ""), h);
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
let strata = null; // per page type: { t, list (its steady URLs), pick (sampled), changed, read }
if (cfg.bytes !== "off" && steady.length) {
  let pool = steady, mode = cfg.bytes;
  if (mode === "prev-root" && !prevRoot) mode = "live-sample:40";
  if (mode.startsWith("live-sample")) {
    const k = Math.min(Number(mode.split(":")[1] || 40), steady.length);
    const spread = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor((i * list.length) / Math.min(n, list.length))]);
    if (cfg.sampleBy === "sitemap") {
      const byType = new Map();
      for (const u of steady) { const t = typeOf.get(u) || "?"; if (!byType.has(t)) byType.set(t, []); byType.get(t).push(u); }
      strata = [...byType].map(([t, list]) => ({ t, list, k: Math.max(cfg.sampleMin, Math.round((k * list.length) / steady.length)) }));
      pool = strata.flatMap((x) => (x.pick = spread(x.list, x.k)));
    } else pool = spread(steady, k);
  }
  const changed = [], hrefOnly = [];
  // A translated twin's links: <link hreflang>, og:locale:alternate, a language menu's <a hreflang> entries, plus any
  // site-specific twin-link patterns (cfg.hreflangExtra, e.g. a "switch to German" offer keyed by language).
  const noHref = (h) => (cfg.hreflangExtra || []).reduce((x, re) => x.replace(new RegExp(re, "g"), ""), h
    .replace(/<link\b[^>]*\bhreflang=[^>]*>\s*/gi, "").replace(/<meta\b[^>]*og:locale:alternate[^>]*>\s*/gi, "")
    .replace(/<a\b[^>]*\bhreflang=[^>]*>[^<]*<\/a>/gi, ""));
  // A scheduled language slice (funny.io, Chris 14 Dec, #r3077 "Does not count: German as planned", #r2956): on the released
  // language's existing pages, for cfg.sliceMenu.days after the slice's release date in cfg.sliceMenu.file
  // (languages.<lang>.slices[].released/cats), the language's navigation gaining what the slice adds is not counted:
  //   li       the category menu item of each of the slice's own categories ({lang}, {cat})
  //   addOnly  the items of a list the slice reshapes (a search filter's top-tag options, which new games re-rank)
  //   superAttr JSON-in-attribute dictionaries (a filter's names) that only gain keys, no existing key changed
  // Anything else on those pages, <main> included, still counts.
  const slices = [];
  if (cfg.sliceMenu) {
    const rel = JSON.parse(fs.readFileSync(cfg.sliceMenu.file, "utf8"));
    for (const [lang, L] of Object.entries(rel.languages || {}))
      for (const sl of L.slices || []) {
        if (!sl.released || now < day(sl.released) || now - day(sl.released) > (cfg.sliceMenu.days ?? 7) * 24 * H) continue;
        slices.push({ lang, res: sl.cats.map((cat) => new RegExp(cfg.sliceMenu.li.replaceAll("{lang}", lang).replaceAll("{cat}", cat), "g")) });
      }
  }
  const unent = (x) => x.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  function sliceNorm(u, a, b) {
    const mine = slices.filter((x) => new URL(u).pathname.startsWith(`/${x.lang}/`));
    if (!mine.length) return [a, b + "\u0000"];
    for (const x of mine) for (const re of x.res) { a = a.replace(re, ""); b = b.replace(re, ""); }
    for (const pat of cfg.sliceMenu.addOnly || []) {
      const re = new RegExp(pat, "g");
      a = a.replace(re, ""); b = b.replace(re, "");
    }
    for (const attr of cfg.sliceMenu.superAttr || []) {
      const re = new RegExp(`${attr}="([^"]*)"`, "g"), olds = [...a.matchAll(re)].map((m) => m[1]);
      let i = 0;
      b = b.replace(re, (m, v) => {
        const o = olds[i++];
        try {
          const A = JSON.parse(unent(o)), B = JSON.parse(unent(v));
          const sup = (p, q) => p && typeof p === "object" ? Object.keys(p).every((k) => k in q && sup(p[k], q[k])) : p === q;
          return sup(A, B) ? `${attr}="${o}"` : m;
        } catch { return m; }
      });
    }
    return [a, b];
  }
  const sliceSame = (u, a, b) => { const [x, y] = sliceNorm(u, a, b); return x === y; };
  const menuOnly = [], codeOnly = [];
  let read = 0;
  for (const u of pool) {
    let a, b;
    try {
      b = await candHtml(u);
      a = mode === "prev-root" ? fs.readFileSync(path.join(prevRoot, pageOf(u)), "utf8") : await get(u);
    } catch { continue; }
    read++;
    const st = strata && strata.find((x) => x.t === (typeOf.get(u) || "?"));
    if (st) st.read = (st.read || 0) + 1;
    if (strip(a) === strip(b)) { if (raw(a) !== raw(b)) codeOnly.push(u); continue; }
    if (noHref(strip(a)) === noHref(strip(b))) { hrefOnly.push(u); if (cfg.hreflangOnly === "exempt") continue; }
    else if (slices.length && cfg.hreflangOnly === "exempt" && sliceSame(u, noHref(strip(a)), noHref(strip(b)))) { menuOnly.push(u); continue; }
    changed.push(u);
    if (st) st.changed = (st.changed || 0) + 1;
    if (opt("--explain") && new URL(u).pathname === opt("--explain")) {
      let [x, y] = slices.length ? sliceNorm(u, noHref(strip(a)), noHref(strip(b))) : [noHref(strip(a)), noHref(strip(b))], i = 0;
      while (i < x.length && x[i] === y[i]) i++;
      console.error(`explain ${u} at ${i}:\n- ${JSON.stringify(x.slice(Math.max(0, i - 120), i + 160))}\n+ ${JSON.stringify(y.slice(Math.max(0, i - 120), i + 160))}`);
    }
  }
  if (!read) refusals.push("bytes: no page could be compared");
  const share = read ? changed.length / read : 0;
  bytesNote = `bytes: ${changed.length} of ${read} ${mode === "prev-root" ? "pages" : "sampled pages"} with an unmoved date differ (${codeOnly.length} only in page code: scripts, styles, build ids, not counted (#r3253); ${hrefOnly.length} only in twin links, ${cfg.hreflangOnly === "exempt" ? "exempt" : "counted"}${slices.length ? `; ${menuOnly.length} only in the new language slice's navigation, exempt` : ""})`;
  // Per page type: each type's sampled share of changed pages, times its steady pages, is the estimate of pages changed;
  // any changed sampled page counts (no free page), and the estimate must fit the byte share of the basis.
  const est = strata ? Math.round(strata.reduce((a, x) => a + (x.read ? ((x.changed || 0) / x.read) * x.list.length : 0), 0)) : null;
  if (strata) {
    bytesNote += `; by page type ${strata.map((x) => `${x.t} ${x.changed || 0}/${x.read || 0} of ${x.list.length}`).join(", ")}; about ${est} pages changed, ${cap(cfg.bytesShare)} allowed (${cfg.bytesShare * 100} % of ${B})`;
    if (est > cap(cfg.bytesShare)) refusals.push(`${bytesNote}: a deploy that changes pages whose content did not change, e.g.\n  ${changed.slice(0, 5).join("\n  ")}`);
  } else if (share > cfg.bytesShare && changed.length > (mode === "prev-root" ? Math.min(cfg.floor, read) : 1))
    refusals.push(`${bytesNote} (${(share * 100).toFixed(1)} %, over ${cfg.bytesShare * 100} %): a deploy that changes pages whose content did not change, e.g.\n  ${changed.slice(0, 5).join("\n  ")}`);
  bytePages = mode === "prev-root" ? changed.length : est ?? Math.round(share * steady.length);
}
// Weekly byte budget across deploys, from a ledger kept where the deploy runs.
let ledger = recent(7);
if (cfg.ledger) {
  const usedB = ledger.reduce((a, e) => a + e.pages, 0), capB = cap(cfg.weekShare);
  windows.push({ name: "bytes week", cap: capB, used: usedB });
  if (bytePages + moved.length > Math.max(0, capB - usedB)) refusals.push(`${bytePages} pages change bytes and ${moved.length} dates move; the weekly page budget is ${capB} and ${usedB} were used by earlier deploys`);
}

const changedOut = opt("--changed-out");
if (changedOut) fs.writeFileSync(changedOut, [...moved, ...added].join("\n") + (moved.length + added.length ? "\n" : ""));

const summary = `change-gate ${siteOrigin}: ${N} live URLs, ${cand.size} in candidate; budgets of ${B} pages (${basisFrom}); ${moved.length} dates moved, ${added.length} new, ${removed.length} removed; ${windows.map((w) => `${w.name} ${w.used}/${w.cap} used`).join(", ")}; ${bytesNote}${flag("--simulate-bulk") ? " [simulated bulk move]" : ""}`;
if (flag("--json")) console.log(JSON.stringify({ site: siteOrigin, live: N, candidate: cand.size, moved: moved.length, added: added.length, removed: removed.length, windows, refusals }));
if (refusals.length) {
  console.error(`${summary}\nREFUSED, nothing may go live:\n- ${refusals.join("\n- ")}\nExamples moved: ${moved.slice(0, 5).join(" ")}`);
  process.exit(1);
}
if (cfg.ledger && !flag("--simulate-bulk") && !flag("--no-record") && bytePages + moved.length + added.length + removed.length) {
  const keep = recent(Math.max(7, cfg.growthDays, cfg.scanDays));
  keep.push({ t: now, pages: bytePages + moved.length, added: added.length, removed: removed.length });
  try {
    fs.mkdirSync(path.dirname(path.resolve(cfg.ledger)), { recursive: true });
    fs.writeFileSync(cfg.ledger, JSON.stringify(keep));
  } catch (e) { console.error(`change-gate: passed, but could not record this deploy in ${cfg.ledger}: ${e.message}`); process.exit(2); }
}
console.log(`${summary}; memory: ${cfg.ledger ? `${cfg.ledger} (${prevAdded} added, ${prevRemoved} removed in ${cfg.growthDays} days)` : "none (ledger false)"}\nPASS`);
