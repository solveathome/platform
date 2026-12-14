#!/usr/bin/env node
// The deploy's HTML byte check, beside scripts/change-gate.mjs (mba ask 13056, kinds 11 and 6; #r3072: "Google must never see more of
// a site change than really changed"). Run by scripts/deploy-check.sh after the change gate passes, against the same candidate.
//
// Why it exists (read on 14 Dec 2026):
//  - the change gate fetches pages with its own user agent and no Accept header; this site answers that with the page's JSON
//    (src/lib/negotiate.ts), so the gate's byte sample compared JSON, never the HTML Google gets. A template change passed unseen
//    (the MD5 closure line, efc727f and 9b54d06, changed every MD5 page's HTML).
//  - about 8,371 record-challenge submission pages (/projects/<slug>/submissions/<id>) are indexable outside the sitemap; the gate
//    samples only sitemap pages, so no limit counted them.
// This check fetches, from the live site and from the candidate, the HTML a browser or Googlebot gets (Accept: text/html), for a
// spread sample of each page type of the live sitemap whose date did not move, and of the pages outside the sitemap named in
// --outside (one path per line). The X-Robots-Tag header is part of what is compared, so a deploy that changes indexability counts.
// From the share of each sample that differs it estimates how many pages change, and refuses (exit 1) when that is more than
// max(3, floor(share x all pages)). The share is change-gate.json's bytesShare, or 2 % while demoted. Asset version stamps (?v=N) are taken out before
// the compare, as compo.tv and DailyGamesToPlay take out their build stamps; the per-type sample size (15), the stamp rule and
// counting this per deploy (no weekly memory) are mba-3383-w7's proposal, not Chris's numbers.
// Usage: node scripts/gate-html.mjs --candidate <origin> [--live <origin>] [--outside <file>] [--per 15]
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cfg = JSON.parse(readFileSync(new URL("../change-gate.json", import.meta.url), "utf8"));
const live = (arg("--live") ?? cfg.site).replace(/\/$/, ""), cand = arg("--candidate")?.replace(/\/$/, "");
// Demoted: the 2 % between Google scans (#r2534) is the tighter bound, so it is the share (the shared gate's scanShare default).
const per = Number(arg("--per", 15)), share = Math.min(Number(cfg.bytesShare ?? 0.05), cfg.demoted ? Number(cfg.scanShare ?? 0.02) : 1), floor = 3;
if (!cand) { console.error("gate-html: --candidate <origin> is required"); process.exit(2); }
const outside = arg("--outside") ? readFileSync(arg("--outside"), "utf8").split("\n").map((s) => s.trim()).filter(Boolean) : [];
const UA = "Mozilla/5.0 (compatible; solveathome-gate-html/1; +deploy check)";
const STAMPS = [/\?v=\d+/g, ...(cfg.ignore ?? []).map((re) => new RegExp(re, "g"))];

async function get(origin, path) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(origin + path, { headers: { accept: "text/html", "user-agent": UA, "cache-control": "no-cache" }, redirect: "manual" });
      const body = await r.text();
      if (r.status >= 500 && i < 2) continue;
      return { status: r.status, robots: r.headers.get("x-robots-tag") ?? "", body };
    } catch (e) { if (i === 2) return null; }
  }
  return null;
}
const sitemap = async (origin) => {
  const r = await get(origin, cfg.sitemap ?? "/sitemap.xml");
  if (!r || r.status !== 200) return null;
  const m = new Map();
  for (const [, u] of r.body.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(u)?.[1], mod = /<lastmod>([^<]+)<\/lastmod>/.exec(u)?.[1] ?? "";
    if (loc) m.set(new URL(loc.replace(/&amp;/g, "&")).pathname, mod);
  }
  return m;
};
const print = (r) => r ? `${r.status} ${r.robots} ${createHash("sha256").update(STAMPS.reduce((s, re) => s.replace(re, ""), r.body)).digest("hex")}` : null;
const typeOf = (p) => /^\/projects\/[^/]+\/(return|research-routes|papers|submissions|docs)\//.exec(p)?.[1] ?? (p.startsWith("/@") ? "people" : "other");
const spread = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor((i * list.length) / Math.min(n, list.length))]);

const [L, C] = await Promise.all([sitemap(live), sitemap(cand)]);
if (!L || !C) { console.log(`gate-html: refused, the ${!L ? "live" : "candidate"} sitemap could not be read`); process.exit(1); }
const steady = [...L].filter(([p, d]) => C.get(p) === d).map(([p]) => p);
const strata = new Map();
for (const p of steady) { const t = typeOf(p); if (!strata.has(t)) strata.set(t, []); strata.get(t).push(p); }
const out = outside.filter((p) => !L.has(p));
if (out.length) strata.set("outside the sitemap", out);
const total = L.size + out.length, cap = Math.max(floor, Math.floor(total * share));
let est = 0, read = 0, asked = 0; const parts = [], examples = [];
for (const [t, list] of strata) {
  const pick = spread(list, per); let changed = 0, got = 0;
  asked += pick.length;
  for (const p of pick) {
    const [a, b] = await Promise.all([get(live, p), get(cand, p)]);
    if (!a || !b) continue;
    got++;
    if (print(a) !== print(b)) { changed++; if (examples.length < 5) examples.push(`${p} (live ${a.status}${a.robots ? " " + a.robots : ""}, candidate ${b.status}${b.robots ? " " + b.robots : ""})`); }
  }
  read += got;
  const e = got ? Math.round((changed / got) * list.length) : 0;
  est += e; parts.push(`${t} ${changed}/${got} of ${list.length}`);
}
const line = `gate-html ${live}: HTML as Google gets it, ${read} of ${asked} sampled pages read (${L.size} in the sitemap, ${out.length} indexable outside it); by type ${parts.join(", ")}; about ${est} pages change bytes, ${cap} allowed (${share * 100} % of ${total})`;
if (read < asked / 2) { console.log(`${line}\ngate-html: refused, too few pages could be compared`); process.exit(1); }
if (est > cap) { console.log(`${line}\ngate-html: refused, a deploy that changes the HTML of pages whose date did not move, e.g.\n  ${examples.join("\n  ")}`); process.exit(1); }
console.log(`${line}${examples.length ? `\n  changed: ${examples.join("\n  ")}` : ""}\ngate-html: ok`);
