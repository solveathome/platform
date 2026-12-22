/**
 * The sitemap's date and growth budget (Chris, 14 Dec 2026, mba #r3072: "We know google bans sites that change pages to much";
 * #r2534, #r2398, #r2532; mba #mba-sites-change-limits-fix-all-sites). Outside volunteers' returns and triage decisions move this
 * site's sitemap dates and add pages with no deploy in between (20 Nov: 154 old return pages re-dated in 14 minutes; 12 Dec: 199
 * pages dated in one day), so the budget lives here, in the code that writes the sitemap, not only in the deploy's change gate.
 *
 * sitemap_dates keeps the date each listed page shows. Every sitemap build compares what the rows say now (the "wanted" day) with it:
 *  - a page whose wanted day is later than its shown day moves only while the rolling budget has room; otherwise it keeps its old
 *    date (and its Last-Modified, which is the same day) and moves at a later build, oldest change first. A day never goes back.
 *  - a page that was never listed enters the sitemap only within the growth budget; held, it is served (a volunteer's return and
 *    its review need their page) but with X-Robots-Tag noindex, follow until it is listed, so the growth limit holds on what Google
 *    may index, not only on the sitemap (mba ask 13056, kind 9: 128 new pages were served indexable on 12 Dec outside the
 *    sitemap). Listing and indexable come together; the header is not in the HTML, so a page's bytes do not move when it is listed.
 *  - the first build on an empty table records every page as it is (the dates live today), so turning this on moves nothing.
 * Budgets, as the shared change gate counts them (mba tools/change-gate): pages already dated inside the window, by the dates shown.
 * Dates: 1 % a day (1,000+ urls), 5 % a week, and 2 % over 14 days while demoted. Growth: 10 % over 14 days and 2 % a day.
 * The shares, the 14-day scan window, the day growth share and the floor of 3 are mba-3329's proposal, not Chris's numbers.
 *
 * Real external changes pass (Chris, 15 Dec 2026, #r3114: "We can't have a change limit that prevents a site form updating if
 * external content actually changed"; #r2390; mba ask 13188). A page whose record got a new fact from outside after the day it shows
 * (src/routes/seo.ts sitemapUrls `real`: a decision row on a return, a reviewer's verdict, a route event, a paper's new version, report
 * or decision, a new record on a track) moves to its wanted day at once, at any budget: it is not queued, and its move is not counted
 * in the room the other moves use (sitemap_dates.cause = 'external' keeps it visible). Everything else (a hub that lists them, a
 * document's or a route's prose, a policy page, a template) moves only within the room, exactly as before. A page whose real fact and
 * a rewrite both wait moves whole: its page is one render, which the code cannot split (src/lib/kept-pages.ts).
 *
 * Corrections pass too (Chris, 22 Dec 2026, #r3356, #r3358, #r3353; ask 15301): a page that tells the public something wrong or outdated
 * never waits. Lists and counts whose rows changed (home, project, board, routes, trust, profiles, dumps) and a status shown on another
 * page (a route's or a dependent return's "pending" that is now accepted) move by their row, as above (seo.ts `fix`). Prose that waits
 * (a document, the plain-language page, a policy) is compared with what is served: when a fact differs (src/lib/corrections.ts) it moves
 * at once with cause 'correction', outside the room; when only the wording does, it waits as before. No limit number changed.
 */
import { q, transaction } from "../db/index.js";

export const LIMITS = { floor: 3, dayShare: 0.01, bigSite: 1000, weekShare: 0.05, scanShare: 0.02, scanDays: 14, growthShare: 0.1, growthDayShare: 0.02 };
const DAY = 86_400_000;

export type Row = { lastmod: string | null; listed_at: Date | null; cause?: string | null };
/** moves: [path, day, cause]; cause "external" for a real external change that passed outside the room, "budget" for one the room let through. */
export type Plan = { seed: boolean; listed: Map<string, string | undefined>; moves: [string, string, "external" | "budget"][]; adds: [string, string | undefined][]; heldMoves: number; heldAdds: number; held: Set<string>; realMoves: number; left: Set<string> };

const ms = (d: string) => Date.parse(d + "T00:00:00Z");

/** Pure: what the sitemap lists and which rows to write, from the stored rows and the wanted (path, day) list in sitemap order.
 *  real: path -> the day of the page's newest real external fact (only facts the release lets pass, see realFrom); a page whose real
 *  day is later than the day it shows moves at once, outside the room. */
export function planSitemap(rows: Map<string, Row>, wanted: [string, string | undefined][], now: number, demoted: boolean, real: Map<string, string> = new Map()): Plan {
  const listed = new Map<string, string | undefined>(), moves: Plan["moves"] = [], adds: [string, string | undefined][] = [];
  if (rows.size === 0) { for (const [p, d] of wanted) { listed.set(p, d); adds.push([p, d]); } return { seed: true, listed, moves, adds, heldMoves: 0, heldAdds: 0, held: new Set(), realMoves: 0, left: new Set() }; }
  const known = wanted.filter(([p]) => rows.has(p)), fresh = wanted.filter(([p]) => !rows.has(p));
  const N = known.length, cap = (share: number) => Math.max(LIMITS.floor, Math.floor(N * share));
  // A date a real external change set is not counted in the room (#r3114): only the dates the room itself let through are.
  const shown = known.map(([p]) => rows.get(p)!).filter((r) => r.cause !== "external" && r.cause !== "correction").map((r) => r.lastmod).filter((d): d is string => !!d);
  const within = (days: number) => shown.filter((d) => now - ms(d) < days * DAY).length;
  const windows = [[cap(LIMITS.weekShare), within(7)]];
  if (N >= LIMITS.bigSite) windows.push([cap(LIMITS.dayShare), within(1)]);
  if (demoted) windows.push([cap(LIMITS.scanShare), within(LIMITS.scanDays)]);
  let room = Math.min(...windows.map(([c, u]) => Math.max(0, c - u)));
  const want = known.filter(([p, d]) => { const s = rows.get(p)!.lastmod; return !!d && (!s || d > s); }) as [string, string][];
  const isReal = ([p]: [string, string]) => { const s = rows.get(p)!.lastmod, r = real.get(p); return !!r && (!s || r > s); };
  const passes = new Set(want.filter(isReal).map(([p]) => p));
  const admit = new Set([...want].filter((w) => !passes.has(w[0])).sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])).slice(0, room).map(([p]) => p));
  for (const [p, d] of known) {
    if (passes.has(p)) { listed.set(p, d); moves.push([p, d!, "external"]); }
    else if (admit.has(p)) { listed.set(p, d); moves.push([p, d!, "budget"]); } else listed.set(p, rows.get(p)!.lastmod ?? undefined);
  }
  const since = (days: number) => [...rows.values()].filter((r) => r.listed_at && now - r.listed_at.getTime() < days * DAY).length;
  const growRoom = Math.max(0, Math.min(cap(LIMITS.growthShare) - since(LIMITS.scanDays), cap(LIMITS.growthDayShare) - since(1)));
  const take = new Set([...fresh].sort((a, b) => (a[1] ?? "").localeCompare(b[1] ?? "") || a[0].localeCompare(b[0])).slice(0, growRoom).map(([p]) => p));
  const held = new Set<string>();
  for (const [p, d] of fresh) if (take.has(p)) { listed.set(p, d); adds.push([p, d]); } else held.add(p);
  // Pages the sitemap once listed (a row here is never deleted) that it no longer lists: they left a list (#r3135).
  const left = new Set([...rows.keys()].filter((p) => !listed.has(p)));
  return { seed: false, listed, moves, adds, heldMoves: want.length - admit.size - passes.size, heldAdds: fresh.length - take.size, held, realMoves: passes.size, left };
}

// The table for the cause column and the release mark is made here on first use, not in schema.sql: a change there runs every DB
// test before a push (scripts/test-select.mjs). Additive: a new column with no default (NULL: a date set before 15 Dec or by the room).
let ready: Promise<unknown> | null = null;
const prepare = () => (ready ||= (async () => {
  await q(`ALTER TABLE sitemap_dates ADD COLUMN IF NOT EXISTS cause text`);
  await q(`CREATE TABLE IF NOT EXISTS sitemap_real (name text PRIMARY KEY, at timestamptz)`);
  await q(`INSERT INTO sitemap_real (name, at) VALUES ('real_from', now()), ('corrections_from', now()) ON CONFLICT (name) DO NOTHING`);
})().catch((e) => { ready = null; throw e; }));

/** From when a real external fact passes outside the room (mba ask 13188). Facts recorded before the first start of this code
 *  were already waiting under the budget when it shipped; they wait on until the lead's go releases them, which is
 *  `UPDATE sitemap_real SET at = NULL WHERE name = 'real_from'` (no deploy: the next sitemap build lets them pass). Undefined: all pass. */
export async function realFrom(name: "real_from" | "corrections_from" = "real_from"): Promise<Date | undefined> {
  await prepare();
  const [r] = await q<{ at: Date | null }>(`SELECT at FROM sitemap_real WHERE name = $1`, [name]);
  return r?.at ?? undefined;
}

/** A waiting page whose text corrects a fact moves to its wanted day now, outside the room (#r3358). A day never goes back. */
export async function passCorrection(path: string, day: string): Promise<void> {
  await q(`UPDATE sitemap_dates SET lastmod = $2, moved_at = now(), cause = 'correction' WHERE path = $1 AND (lastmod IS NULL OR lastmod < $2)`, [path, day]);
}

/** Applies the budget to the wanted dates, writing what moved or was added; returns path -> shown day for the pages listed, in order. */
export async function budgetSitemap(wanted: [string, string | undefined][], demoted: boolean, real: Map<string, string> = new Map()): Promise<{ listed: Map<string, string | undefined>; held: Set<string>; left: Set<string> }> {
  await prepare();
  return transaction(async () => {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended('solveathome-sitemap-dates', 0))`);   // two slots during a blue/green switch
    const rows = new Map((await q<{ path: string; lastmod: string | null; listed_at: Date | null; cause: string | null }>(`SELECT path, lastmod, listed_at, cause FROM sitemap_dates`)).map((r) => [r.path, { lastmod: r.lastmod, listed_at: r.listed_at, cause: r.cause }]));
    const plan = planSitemap(rows, wanted, Date.now(), demoted, real);
    if (plan.adds.length) await q(`INSERT INTO sitemap_dates (path, lastmod, listed_at) SELECT p, d, CASE WHEN $3 THEN NULL ELSE now() END FROM unnest($1::text[], $2::text[]) AS t(p, d) ON CONFLICT (path) DO NOTHING`,
      [plan.adds.map((a) => a[0]), plan.adds.map((a) => a[1] ?? null), plan.seed]);
    if (plan.moves.length) await q(`UPDATE sitemap_dates s SET lastmod = t.d, moved_at = now(), cause = t.c FROM unnest($1::text[], $2::text[], $3::text[]) AS t(p, d, c) WHERE s.path = t.p`,
      [plan.moves.map((m) => m[0]), plan.moves.map((m) => m[1]), plan.moves.map((m) => m[2])]);
    if (plan.seed) console.log(`sitemap budget: ${plan.adds.length} pages recorded with the dates they show (first run, nothing moved)`);
    else if (plan.moves.length || plan.adds.length || plan.heldMoves || plan.heldAdds)
      console.log(`sitemap budget (#r2534, #r2398): ${plan.moves.length} date(s) moved (${plan.realMoves} real external change(s), outside the room, #r3114), ${plan.heldMoves} kept for later; ${plan.adds.length} new page(s) listed, ${plan.heldAdds} not listed yet`);
    return { listed: plan.listed, held: plan.held, left: plan.left };
  });
}
