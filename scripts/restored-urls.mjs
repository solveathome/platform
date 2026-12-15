#!/usr/bin/env node
// restored-urls: the growth check for pages a deploy brings back from 404 or 410 (mba ask 13190; copied from horrorgamestoplay,
// the pattern of guideforthefew, mba ask 13056). Run by scripts/deploy-check.sh on server01 right after scripts/gate-html.mjs
// passed, against the same candidate.
//
// An entry the site listed and that later left its lists keeps its page (Chris #r3115, #r403, #r114, #r119, #r61). Such a page is
// off the sitemap, so the change gate, which compares sitemaps, cannot see it come back; yet an address going 404/410 -> 200
// is growth (Chris: 10 % per 14 days, "Keep 10 % as now"). So every such address (--paths: one path a line, made from the
// candidate's database copy) is read on the live site and on the candidate (no redirects followed), and those that go
// 404/410 -> 200 are new URLs. Their count, with what the gate's ledger holds for the last growthDays (this deploy's own
// sitemap growth included: the gate wrote it just before), must stay within the gate's growth cap,
// max(floor, floor(growthShare x live sitemap URLs)); else it refuses (exit 1) and nothing goes live. When it passes it
// appends { pages: 0, added: <back> } to the ledger, so later deploys count them as the gate counts its own.
// It refuses too when any such address that answers 200 live would go 404/410 on the candidate: no such page goes again.
//   node scripts/restored-urls.mjs --candidate <url> --paths <file> [--config change-gate.json] [--ledger <file>] [--no-record]
import fs from "node:fs";

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const cfg = { floor: 3, growthShare: 0.1, growthDays: 14, ...JSON.parse(fs.readFileSync(opt("--config") || "change-gate.json", "utf8")) };
if (opt("--ledger")) cfg.ledger = opt("--ledger");
const site = new URL(cfg.site).origin;
const candidate = opt("--candidate");
const fail = (msg) => { console.error(`restored-urls: cannot check, refusing: ${msg}`); process.exit(2); };
if (!candidate) fail("no --candidate");
if (!cfg.ledger) fail("no ledger (--ledger or change-gate.json ledger)");
const paths = [...new Set(fs.readFileSync(opt("--paths"), "utf8").split("\n").map((k) => k.trim()).filter((k) => k.startsWith("/")))];
const UA = "change-gate/1 (+deploy check)";

async function status(base, p) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(base + p, { redirect: "manual", headers: { "user-agent": UA, "cache-control": "no-cache", accept: "text/html" } });   // as a browser or crawler asks (this site answers JSON otherwise)
      await r.arrayBuffer();
      return r.status;
    } catch (e) {
      if (i >= 2) throw new Error(`${base}${p}: ${e.message}`);
      await new Promise((s) => setTimeout(s, 500 * (i + 1)));
    }
  }
}

const rows = [];
let next = 0;
async function worker() {
  while (next < paths.length) {
    const p = paths[next++];
    rows.push({ p, live: await status(site, p), cand: await status(candidate, p) });
  }
}
try { await Promise.all(Array.from({ length: 4 }, worker)); } catch (e) { fail(e.message); }
const goneCode = (s) => s === 404 || s === 410;
const back = rows.filter((r) => goneCode(r.live) && r.cand === 200);
const gone = rows.filter((r) => r.live === 200 && goneCode(r.cand));
const still = rows.filter((r) => goneCode(r.live) && goneCode(r.cand));

let N = 0;
try {
  const top = await (await fetch(site + cfg.sitemap, { headers: { "user-agent": UA } })).text();
  const subs = [...top.matchAll(/<sitemap>\s*<loc>\s*([^<\s]+)/g)].map((m) => m[1]);
  if (!subs.length) N = (top.match(/<url>/g) || []).length;
  for (const u of subs) N += ((await (await fetch(u, { headers: { "user-agent": UA } })).text()).match(/<url>/g) || []).length;
} catch (e) { fail(`live sitemap: ${e.message}`); }
if (!N) fail("live sitemap has no URLs");
const cap = Math.max(cfg.floor, Math.floor(N * cfg.growthShare));
let ledger = [];
try { ledger = JSON.parse(fs.readFileSync(cfg.ledger, "utf8")); } catch {}
const now = Date.now();
const prev = ledger.filter((e) => now - e.t < cfg.growthDays * 864e5).reduce((a, e) => a + (e.added || 0), 0);

console.log(`restored-urls: ${paths.length} addresses of entries that were listed and left; ${back.length} back 404/410 -> 200, ` +
  `${still.length} still 404/410 (waiting their turn), ${gone.length} going 404/410; growth ${back.length} + ${prev} in ` +
  `${cfg.growthDays} days of ${cap} (${cfg.growthShare * 100} % of ${N})`);
for (const r of back) console.log(`  back: ${r.p}`);
if (gone.length) {
  console.error(`REFUSED: ${gone.length} addresses of entries that were listed would go 404/410:\n  ${gone.slice(0, 5).map((r) => r.p).join("\n  ")}`);
  process.exit(1);
}
if (back.length + prev > cap) {
  console.error(`REFUSED: ${back.length} pages back from 404/410 and ${prev} URLs added in ${cfg.growthDays} days; growth is capped at ${cap}`);
  process.exit(1);
}
if (back.length && !args.includes("--no-record")) {
  ledger.push({ t: now, pages: 0, added: back.length, restored: back.length, why: "listed entries back from 404/410 (mba ask 13190)" });
  try { fs.writeFileSync(cfg.ledger, JSON.stringify(ledger)); } catch (e) { fail(`could not record in ${cfg.ledger}: ${e.message}`); }
}
console.log("PASS");
