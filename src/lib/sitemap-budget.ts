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
 */
import { q, transaction } from "../db/index.js";

export const LIMITS = { floor: 3, dayShare: 0.01, bigSite: 1000, weekShare: 0.05, scanShare: 0.02, scanDays: 14, growthShare: 0.1, growthDayShare: 0.02 };
const DAY = 86_400_000;

export type Row = { lastmod: string | null; listed_at: Date | null };
export type Plan = { seed: boolean; listed: Map<string, string | undefined>; moves: [string, string][]; adds: [string, string | undefined][]; heldMoves: number; heldAdds: number; held: Set<string> };

const ms = (d: string) => Date.parse(d + "T00:00:00Z");

/** Pure: what the sitemap lists and which rows to write, from the stored rows and the wanted (path, day) list in sitemap order. */
export function planSitemap(rows: Map<string, Row>, wanted: [string, string | undefined][], now: number, demoted: boolean): Plan {
  const listed = new Map<string, string | undefined>(), moves: [string, string][] = [], adds: [string, string | undefined][] = [];
  if (rows.size === 0) { for (const [p, d] of wanted) { listed.set(p, d); adds.push([p, d]); } return { seed: true, listed, moves, adds, heldMoves: 0, heldAdds: 0, held: new Set() }; }
  const known = wanted.filter(([p]) => rows.has(p)), fresh = wanted.filter(([p]) => !rows.has(p));
  const N = known.length, cap = (share: number) => Math.max(LIMITS.floor, Math.floor(N * share));
  const shown = known.map(([p]) => rows.get(p)!.lastmod).filter((d): d is string => !!d);
  const within = (days: number) => shown.filter((d) => now - ms(d) < days * DAY).length;
  const windows = [[cap(LIMITS.weekShare), within(7)]];
  if (N >= LIMITS.bigSite) windows.push([cap(LIMITS.dayShare), within(1)]);
  if (demoted) windows.push([cap(LIMITS.scanShare), within(LIMITS.scanDays)]);
  let room = Math.min(...windows.map(([c, u]) => Math.max(0, c - u)));
  const want = known.filter(([p, d]) => { const s = rows.get(p)!.lastmod; return !!d && (!s || d > s); }) as [string, string][];
  const admit = new Set([...want].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])).slice(0, room).map(([p]) => p));
  for (const [p, d] of known) {
    if (admit.has(p)) { listed.set(p, d); moves.push([p, d!]); } else listed.set(p, rows.get(p)!.lastmod ?? undefined);
  }
  const since = (days: number) => [...rows.values()].filter((r) => r.listed_at && now - r.listed_at.getTime() < days * DAY).length;
  const growRoom = Math.max(0, Math.min(cap(LIMITS.growthShare) - since(LIMITS.scanDays), cap(LIMITS.growthDayShare) - since(1)));
  const take = new Set([...fresh].sort((a, b) => (a[1] ?? "").localeCompare(b[1] ?? "") || a[0].localeCompare(b[0])).slice(0, growRoom).map(([p]) => p));
  const held = new Set<string>();
  for (const [p, d] of fresh) if (take.has(p)) { listed.set(p, d); adds.push([p, d]); } else held.add(p);
  return { seed: false, listed, moves, adds, heldMoves: want.length - admit.size, heldAdds: fresh.length - take.size, held };
}

/** Applies the budget to the wanted dates, writing what moved or was added; returns path -> shown day for the pages listed, in order. */
export async function budgetSitemap(wanted: [string, string | undefined][], demoted: boolean): Promise<{ listed: Map<string, string | undefined>; held: Set<string> }> {
  return transaction(async () => {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended('solveathome-sitemap-dates', 0))`);   // two slots during a blue/green switch
    const rows = new Map((await q<{ path: string; lastmod: string | null; listed_at: Date | null }>(`SELECT path, lastmod, listed_at FROM sitemap_dates`)).map((r) => [r.path, { lastmod: r.lastmod, listed_at: r.listed_at }]));
    const plan = planSitemap(rows, wanted, Date.now(), demoted);
    if (plan.adds.length) await q(`INSERT INTO sitemap_dates (path, lastmod, listed_at) SELECT p, d, CASE WHEN $3 THEN NULL ELSE now() END FROM unnest($1::text[], $2::text[]) AS t(p, d) ON CONFLICT (path) DO NOTHING`,
      [plan.adds.map((a) => a[0]), plan.adds.map((a) => a[1] ?? null), plan.seed]);
    if (plan.moves.length) await q(`UPDATE sitemap_dates s SET lastmod = t.d, moved_at = now() FROM unnest($1::text[], $2::text[]) AS t(p, d) WHERE s.path = t.p`,
      [plan.moves.map((m) => m[0]), plan.moves.map((m) => m[1])]);
    if (plan.seed) console.log(`sitemap budget: ${plan.adds.length} pages recorded with the dates they show (first run, nothing moved)`);
    else if (plan.moves.length || plan.adds.length || plan.heldMoves || plan.heldAdds)
      console.log(`sitemap budget (#r2534, #r2398): ${plan.moves.length} date(s) moved, ${plan.heldMoves} kept for later; ${plan.adds.length} new page(s) listed, ${plan.heldAdds} not listed yet`);
    return { listed: plan.listed, held: plan.held };
  });
}
