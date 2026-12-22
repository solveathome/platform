/**
 * robots.txt and sitemap.xml (Sep 25 2026, #sah-seo-optimize). The sitemap lists every public page worth finding: the projects,
 * their papers, research routes, results, record-challenge tracks and the submissions that moved a record, the published documents of the
 * body of work, and the people with work on the record.
 * Operational pages (jobs, asks, who holds what, file attachments, history, the seed edition, working files under /docs/) carry noindex and are left out.
 * It is built from the database on request and held for ten minutes, so it stays current without a job to run.
 */
import { readUnderstanding } from "./understanding.js";
import { Router, type Request, type Response, type NextFunction } from "express";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { q } from "../db/index.js";
import { ROOT } from "../lib/paths.js";
import { readPublication, publishedDocument } from "../lib/document-publication.js";
import { BASE, readerDoc } from "../lib/seo.js";
import { unlistedSlugs } from "../lib/projects.js";
import { indexNowKey, searchDemoted } from "../lib/indexnow.js";
import { budgetSitemap, passCorrection, realFrom } from "../lib/sitemap-budget.js";
import { correctionOf, visibleText } from "../lib/corrections.js";
import { createHash } from "node:crypto";
import { challengeConfig, trackView } from "../lib/challenges.js";
import { projectDir } from "../lib/projects.js";
import { TERMS_VERSION } from "../lib/terms.js";
import { PRIVACY_UPDATED } from "../lib/privacy.js";
import { dumpDays } from "../lib/dump.js";
import { documentRecords, documentDates } from "../lib/document-record.js";
import { sha256 as contentHash } from "../lib/document-publication.js";
import { OVERLAY, docsRoot } from "../lib/revisions.js";
import * as roles from "../lib/roles.js";
import { wantsHtml } from "../lib/negotiate.js";
import { etagOf, httpDate, notModified, type Strip } from "../lib/validators.js";
import { keptChoice, partsOf, readKept, signedIn, withParts, writeKept, keptPaths, visit, type Kept } from "../lib/kept-pages.js";

export const seo = Router();
const REPOS = process.env.DOCS_DIR ?? join(ROOT, "data", "repos");
const MAX_URLS = 50_000;   // the protocol's limit per file; past it this becomes a sitemap index
const TTL_MS = 10 * 60_000;
const DUMPS = process.env.DUMP_DIR ?? join(ROOT, "data", "dumps");

seo.get("/robots.txt", (_req, res) => {
  res.type("text/plain").set("Cache-Control", "public, max-age=3600").send(
`User-agent: *
Allow: /
Disallow: /auth/
Disallow: /settings
Disallow: /me
Disallow: /*?raw=
Disallow: /*&raw=
Disallow: /*?format=json
Disallow: /*?json=

Sitemap: ${BASE()}/sitemap.xml
`);
});

// IndexNow's key file (src/lib/indexnow.ts): the key, alone, at /<key>.txt.
seo.get("/:file.txt", (req, res, next) => {
  if (req.params.file !== indexNowKey()) return next();
  res.type("text/plain").set("Cache-Control", "public, max-age=3600").send(indexNowKey());
});

// real: the time of the page's newest real external fact (#r3114, mba ask 13188), on the record pages only. What counts, by page:
//  - a return: a decision row (return_decisions: triage, trusted or advisory votes, a verifier, a reopen, a duplicate fold; every row
//    names a status, and in the 30 days to 15 Dec every one changed it) or a reviewer's verdict (reviews.verdict, shown on the page);
//  - a research route: a route event (research_events: an outcome a volunteer's return recorded, or the record of a dependency or a
//    capability), which is how the route's state moves;
//  - a paper: a new version (a return), a referee report (reviews) or a decision on a version (which moves its status and manuscript);
//  - a record-challenge track: a new verified record (its date is the record's own); a submission page: never moves.
// fix: the same for facts that made a page outdated without passing before 22 Dec 2026 (Chris, #r3356, #r3358; ask 15301), let through
// from their own release mark: the hubs whose counts and lists come from these rows (home, project, board, routes index, trust,
// profiles, dumps), another return's new status shown on a route's or a dependent return's page, a check's receipt or its expiry on
// its return, and a correction of a submission.
// Neither: prose (a document, a route's or paper's content_at alone, the plain-language page, the policies). While it waits, the text
// itself says whether it corrects a fact or only words it better (src/lib/corrections.ts, pageValidators below). A template: the room.
type Url = { loc: string; lastmod?: string | Date | null; real?: string | Date | null; fix?: string | Date | null };
// Pages began to be kept then: a linked status older than this was on the page when it was first kept, so it dates nothing.
const LINKED_FROM = "2026-12-14T16:35:00Z";
// Returns whose status or rung a decision changed since: what a page that names them has to show anew.
const RESTATED = `restated AS (SELECT return_id, max(decided_at) AS at FROM (SELECT return_id, decided_at, (status, final_rung) IS DISTINCT FROM
    (lag(status, 1, 'pending') OVER w, lag(final_rung) OVER w) AS moved FROM return_decisions WINDOW w AS (PARTITION BY return_id ORDER BY id)) d
    WHERE moved AND decided_at > '${LINKED_FROM}' GROUP BY return_id)`;
const xmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
const loc = (path: string) => BASE() + path.split("/").map((seg) => seg.startsWith("@") ? "@" + encodeURIComponent(seg.slice(1)) : encodeURIComponent(seg)).join("/");
const day = (d: string | Date | null | undefined) => { if (!d) return undefined; const t = new Date(d); return Number.isNaN(t.getTime()) ? undefined : t.toISOString().slice(0, 10); };

// A paper's and a route's lastmod is content_at (schema.sql): it moves when the page's content changes, never on a review that
// leaves it as it was (mba ask 7081), or the newest version, report or history entry the page lists (mba ask 7118). Returns, decisions, submissions and people are dated by the rows that make them.
// Every listed page has a lastmod (mba ask 7134): the policy pages their policy's own date, /dumps its newest snapshot, a project's
// lists the newest of what they list, the trust page its newest grant, revocation or member review, the plain-language page its
// file's date (a deploy's git pull touches only changed files; the image copy keeps mtimes), a document its Modified date, and the
// home page the newest return anywhere. The same day is the page's Last-Modified header (pageValidators) and its dateModified.
// The plain-language page's date was its file's mtime, which a fresh clone or a copy without mtimes would move to the day of the
// deploy. Now: the day recorded for the file's exact bytes (the live date on 14 Dec 2026, mba #r3072); an edit that changes the
// bytes has no entry and takes its mtime (a real change, budgeted like any other date). Record a new day here when you edit one.
const UNDERSTANDING_DAYS: Record<string, { sha256: string; day: string }> = {
  "twin-primes": { sha256: "e5e356b6b72600f344f503827ad9bb6885081a59fb8f657142aaa41af0773d9c", day: "2026-10-27" },
};
function understandingDay(slug: string, file: string): string | Date {
  const known = UNDERSTANDING_DAYS[slug];
  if (known && createHash("sha256").update(readFileSync(file)).digest("hex") === known.sha256) return known.day;
  return statSync(file).mtime;
}
/** The newest of some times, to the second (newest() gives its day): a second change on the day already shown is a new version. */
const latest = (...ds: (string | Date | null | undefined)[]) => ds.filter((d) => !!day(d)).map((d) => new Date(d!).toISOString()).sort().at(-1);
const newest = (...ds: (string | Date | null | undefined)[]) => ds.map(day).filter((d): d is string => !!d).sort().at(-1);
export async function sitemapUrls(): Promise<Url[]> {
  const home: Url = { loc: "/" };
  const urls: Url[] = [home, { loc: "/terms", lastmod: TERMS_VERSION.slice(0, 10) }, { loc: "/privacy", lastmod: PRIVACY_UPDATED }, { loc: "/dumps", lastmod: dumpDays(DUMPS)[0], fix: dumpDays(DUMPS)[0] }];
  const projects = await q(`SELECT p.id, p.slug, GREATEST((SELECT max(r.created_at) FROM returns r WHERE r.problem_id = p.id),
      (SELECT max(d.decided_at) FROM return_decisions d JOIN returns r ON r.id = d.return_id WHERE r.problem_id = p.id)) AS last FROM problems p WHERE NOT (p.slug = ANY($1::text[])) ORDER BY p.id`, [unlistedSlugs()]);   // a hidden project is not in the sitemap
  for (const p of projects) {
    const P = `/projects/${p.slug}`;
    home.fix = home.lastmod = latest(home.lastmod, p.last);
    const [members, hist] = await Promise.all([roles.roster(Number(p.id)), roles.history(Number(p.id))]);
    const routesIndex: Url = { loc: `${P}/research-routes` }, docsIndex: Url = { loc: `${P}/docs` };
    const trust = latest(...members.flatMap((m: any) => [m.granted_at, m.last_review]), ...hist.flatMap((h: any) => [h.granted_at, h.revoked_at]));
    urls.push({ loc: P, lastmod: p.last, fix: p.last }, { loc: `${P}/board`, lastmod: p.last, fix: p.last }, { loc: `${P}/trust`, lastmod: trust, fix: trust }, routesIndex, docsIndex);
    if (readUnderstanding(p.slug)) { const d = projectDir(p.slug); urls.push({ loc: `${P}/understanding`, lastmod: d ? understandingDay(p.slug, join(d, "understanding.md")) : undefined }); }
    // A paper page also lists its versions (returns) and referee reports, a route page its investigation history: a new one is
    // new text on the page even when the paper or route itself stays as it was (mba ask 7118), so the newest of them counts too.
    // A decision on a version changes the status the paper page shows for it, so it dates the page too (mba ask 13188).
    for (const x of await q(`SELECT pa.slug, GREATEST(pa.content_at, f.v, f.rv, f.d) AS lastmod, GREATEST(f.v, f.rv, f.d) AS real FROM papers pa CROSS JOIN LATERAL (SELECT
        (SELECT max(r.created_at) FROM returns r WHERE r.problem_id = pa.problem_id AND r.paper_slug = pa.slug AND r.paper_exposition IS NULL) AS v,
        (SELECT max(rv.created_at) FROM reviews rv JOIN returns r ON r.id = rv.return_id WHERE r.problem_id = pa.problem_id AND r.paper_slug = pa.slug AND r.paper_exposition IS NULL) AS rv,
        (SELECT max(d.decided_at) FROM return_decisions d JOIN returns r ON r.id = d.return_id WHERE r.problem_id = pa.problem_id AND r.paper_slug = pa.slug AND r.paper_exposition IS NULL) AS d) f
        WHERE pa.problem_id = $1 AND pa.retracted_at IS NULL ORDER BY pa.id`, [p.id])) urls.push({ loc: `${P}/papers/${x.slug}`, lastmod: x.lastmod, real: x.real });
    for (const x of await q(`WITH ${RESTATED} SELECT rr.id, GREATEST(rr.content_at, e.at, s.at) AS lastmod, e.at AS real, s.at AS fix FROM research_routes rr
        CROSS JOIN LATERAL (SELECT max(e.created_at) AS at FROM research_events e WHERE e.route_id = rr.id) e
        LEFT JOIN (SELECT n.route_id, max(c.at) AS at FROM (SELECT route_id, return_id FROM research_events UNION SELECT id, last_return_id FROM research_routes
            UNION SELECT rx.id, dp.depends_on_id FROM research_routes rx JOIN return_dependencies dp ON dp.return_id = rx.last_return_id) n
          JOIN restated c ON c.return_id = n.return_id GROUP BY n.route_id) s ON s.route_id = rr.id
        WHERE rr.problem_id = $1 ORDER BY rr.id`, [p.id])) {
      urls.push({ loc: `${P}/research-routes/${x.id}`, lastmod: x.lastmod, real: x.real, fix: x.fix });
      routesIndex.lastmod = latest(routesIndex.lastmod, x.lastmod); routesIndex.fix = latest(routesIndex.fix as string, x.real, x.fix);
    }
    const root = join(REPOS, p.slug), publication = readPublication(root);
    // A document's date is the Modified date its page shows (src/routes/docs.ts): the served text (an accepted revision in the overlay, else the mirror) looked up in its record.
    const records = publication ? await documentRecords(Number(p.id)) : new Map();
    if (publication) for (const f of Object.keys(publication.files).sort()) if (readerDoc(f) && publishedDocument(root, f, publication)) {
      const ov = join(OVERLAY, p.slug, f);
      const d = documentDates(publication, f, records.get(f), contentHash(readFileSync(existsSync(ov) ? ov : join(root, f))));
      // No Git or revision date (the page says "Modified: not recorded"): when this version was recorded here, else the public edition it came in.
      const modified = d.modified_at ?? d.recorded_at ?? d.prepared_at;
      urls.push({ loc: `${P}/docs/${f}`, lastmod: modified });
      docsIndex.lastmod = newest(docsIndex.lastmod, modified);
    }
    // The /docs index of a project without a mirror is served from the project's own folder (docsRoot): its edition's date.
    if (!docsIndex.lastmod) docsIndex.lastmod = day((publication ?? readPublication(docsRoot(p.slug)))?.generated_at);
    // A return's page shows its decisions and its reviewers' verdicts, so a new verdict is new text: it dates the page too (mba ask 13188).
    // It also shows the status of the returns it depends on and of its duplicates, and what became of its execution check (ask 15301).
    for (const x of await q(`WITH ${RESTATED}, linked AS (SELECT return_id, max(at) AS at FROM (
          SELECT dp.return_id, c.at FROM return_dependencies dp JOIN restated c ON c.return_id = dp.depends_on_id
          UNION ALL SELECT o.id, c.at FROM returns o JOIN restated c ON c.return_id = o.duplicate_of
          UNION ALL SELECT dup.of, c.at FROM (SELECT id, duplicate_of AS of FROM returns UNION SELECT id, superseded_by FROM returns) dup JOIN restated c ON c.return_id = dup.id WHERE dup.of IS NOT NULL
          UNION ALL SELECT subject_return_id, created_at FROM verification_runs WHERE created_at > '${LINKED_FROM}'
          UNION ALL SELECT evidence_return_id, check_wait_expired_at FROM jobs WHERE type = 'check' AND evidence_return_id IS NOT NULL AND check_wait_expired_at > '${LINKED_FROM}') l GROUP BY return_id)
        SELECT r.id, GREATEST(r.created_at, f.d, f.v, k.at) AS lastmod, GREATEST(f.d, f.v) AS real, k.at AS fix FROM returns r LEFT JOIN linked k ON k.return_id = r.id CROSS JOIN LATERAL (SELECT
        (SELECT max(d.decided_at) FROM return_decisions d WHERE d.return_id = r.id) AS d, (SELECT max(v.created_at) FROM reviews v WHERE v.return_id = r.id) AS v) f
        WHERE r.problem_id = $1 ORDER BY r.id`, [p.id])) urls.push({ loc: `${P}/return/${x.id}`, lastmod: x.lastmod, real: x.real, fix: x.fix });
    // A record challenge's track pages and the submissions that moved its record (Oct 23 2026, #sah-bing-indexing-look-20261023: Bing
    // had found /tracks/self-match only by a link and left it unindexed). The thousands of other submissions are trial entries and stay out.
    const cfg = challengeConfig(p.slug);
    // A correction of a submission (void, restore, attribution) changes its page and its track's.
    const fixed = cfg ? await q<{ id: string; challenge_id: string; at: Date }>(`SELECT s.id, s.challenge_id, max(c.created_at) AS at FROM challenge_corrections c JOIN challenge_submissions s ON s.id = c.submission_id
        WHERE s.problem_id = $1 AND s.namespace = 'live' GROUP BY s.id`, [p.id]) : [];
    if (cfg) for (const t of cfg.tracks) {
      const v = await trackView(Number(p.id), t), at = latest(...fixed.filter((c) => c.challenge_id === t.id).map((c) => c.at));
      urls.push({ loc: `${P}/tracks/${t.lane}`, lastmod: latest(v.best?.received_at, at), real: v.best?.received_at, fix: at });
      for (const st of v.steps) { const c = fixed.find((x) => Number(x.id) === Number(st.submission_id))?.at; urls.push({ loc: `${P}/submissions/${st.submission_id}`, lastmod: latest(st.received_at, c), real: st.received_at, fix: c }); }
    }
  }
  // People with work on the record; a handle with none is served with noindex, so it is not listed.
  for (const u of await q(`SELECT u.handle, GREATEST((SELECT max(created_at) FROM returns r WHERE r.user_id = u.id), (SELECT max(created_at) FROM reviews v WHERE v.user_id = u.id)) AS lastmod FROM users u
      WHERE EXISTS (SELECT 1 FROM returns r WHERE r.user_id = u.id) OR EXISTS (SELECT 1 FROM reviews v WHERE v.user_id = u.id) ORDER BY u.id`)) urls.push({ loc: `/@${u.handle}`, lastmod: u.lastmod, fix: u.lastmod });
  return urls;
}

/** The sitemap as absolute url -> lastmod day, for IndexNow's change check: the budgeted sitemap as served, so a ping can only
 *  name a page whose shown date really moved or that was really listed (mba #r3072). */
export async function sitemapSnapshot(): Promise<Map<string, string>> {
  const s = await sitemapState();
  return new Map([...s.listed].map(([p, d]) => [BASE() + p, d ?? ""]));
}

// The sitemap and every page's lastmod come from one copy, built from the database and held for ten minutes (served stale while
// it rebuilds), so the sitemap, a page's Last-Modified and its dateModified always name the same day.
// version: a listed page's content version (the exact time of its newest change, as this build read it); waiting: listed pages whose
// wanted day is later than the day shown (the budget holds their date), so their kept text waits too (src/lib/kept-pages.ts).
type SitemapState = { at: number; xml: string; byPath: Map<string, string>; listed: Map<string, string | undefined>; newest?: string;
  held: Set<string>; left: Set<string>; top: Record<string, number>; version: Map<string, string>; waiting: Set<string>; fixFrom?: Date };
const xmlOf = (listed: Map<string, string | undefined>) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...listed].map(([p, d]) => `<url><loc>${xmlEsc(BASE() + p)}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`;
let cached: SitemapState | null = null, building: Promise<SitemapState> | null = null;
async function buildState(): Promise<SitemapState> {
  // What the rows say now, then the date and growth budget (src/lib/sitemap-budget.ts): a held page keeps the date it shows.
  const urls = (await sitemapUrls()).slice(0, MAX_URLS), version = new Map<string, string>();
  const wanted = urls.map((u): [string, string | undefined] => [loc(u.loc).slice(BASE().length) || "/", day(u.lastmod)]);
  urls.forEach((u, i) => { const t = u.lastmod ? new Date(u.lastmod) : null; if (t && !Number.isNaN(t.getTime())) version.set(wanted[i][0], t.toISOString()); });
  // A real external fact recorded since the release mark (src/lib/sitemap-budget.ts realFrom) moves its page's date at once (#r3114).
  const from = await realFrom(), fixFrom = await realFrom("corrections_from"), real = new Map<string, string>();
  const passed = (d: Url["real"], since?: Date) => { const t = d ? new Date(d) : null; return t && !Number.isNaN(t.getTime()) && (!since || t >= since) ? t : undefined; };
  urls.forEach((u, i) => { const d = newest(passed(u.real, from), passed(u.fix, fixFrom)); if (d) real.set(wanted[i][0], d); });
  const { listed, held, left } = await budgetSitemap(wanted, searchDemoted(), real), byPath = new Map<string, string>(), waiting = new Set<string>();
  for (const [p, d] of listed) if (d) byPath.set(p, d);
  for (const [p, d] of wanted) { const s = byPath.get(p); if (d && s && d > s) waiting.add(p); }
  const top: Record<string, number> = {};
  for (const [p] of wanted) { const m = NUMBERED.exec(p); if (m) top[m[1]] = Math.max(top[m[1]] ?? 0, Number(m[2])); }
  return { at: Date.now(), byPath, listed, held, left, top, version, waiting, fixFrom, newest: [...byPath.values()].sort().at(-1), xml: xmlOf(listed) };
}
// The growth limit on what may be indexed (mba ask 13056, kinds 9 and 11; #r2398, #r2534, #r3072): a page the sitemap wants but the
// growth budget has not listed yet is served with X-Robots-Tag "noindex, follow" until it is listed, so it becomes indexable and
// listed together. A return or research route newer than the last sitemap build (at most ten minutes) is held the same way until
// the next build gives it room. A record-challenge submission past SUBMISSIONS_INDEXABLE_THROUGH that the sitemap does not list
// (a trial entry, not a record step) is never indexable: before this, 8,371 trial submissions were indexable outside the sitemap,
// which no limit counted. The ones up to that id keep exactly what they were served (#r634: no noindex on existing pages of a
// demoted site); the deploy gate now counts their bytes (scripts/gate-html.mjs). The cutover id is mba-3383-w7's proposal.
const NUMBERED = /^\/projects\/[^/]+\/(return|research-routes)\/(\d+)$/;
export const SUBMISSIONS_INDEXABLE_THROUGH = 8396;   // the newest submission on 14 Dec 2026 (MD5 closed; none since 27 Nov)
export function heldFromIndex(raw: string, s: Pick<SitemapState, "listed" | "held" | "top">): boolean {
  // The slash and case twins (/return/N/, /Projects/...) answer 200 with the page's canonical; they are held with it.
  const path = raw.length > 1 ? raw.replace(/\/+$/, "") : raw, lower = canonicalPath(raw);
  if (s.listed.has(path) || s.listed.has(lower)) return false;
  if (s.held.has(path) || s.held.has(lower)) return true;
  const m = NUMBERED.exec(lower);
  if (m) return Number(m[2]) > (s.top[m[1]] ?? Infinity);
  const sub = /^\/projects\/[^/]+\/submissions\/(\d+)$/.exec(lower);
  return !!sub && Number(sub[1]) > SUBMISSIONS_INDEXABLE_THROUGH;
}
export async function sitemapState(): Promise<SitemapState> {
  if (cached && Date.now() - cached.at <= TTL_MS) return cached;
  if (!building) building = buildState().then((s) => { const prev = cached; cached = s; if (prev) visit([...movedSince(prev, s), ...waitingAnew(prev, s)]); return s; }).finally(() => { building = null; });
  if (cached) { building.catch((e) => console.error("sitemap rebuild:", e?.message ?? e)); return cached; }
  return building;
}
/** Listed pages whose date or content version moved since the last build and whose date is not waiting: visited once, so their kept
 *  text is the one their new date stands for, taken when the date moved (src/lib/kept-pages.ts). */
export function movedSince(prev: Pick<SitemapState, "byPath" | "version">, s: Pick<SitemapState, "byPath" | "version" | "waiting">): string[] {
  return [...s.byPath.keys()].filter((p) => !s.waiting.has(p) && (prev.byPath.get(p) !== s.byPath.get(p) || prev.version.get(p) !== s.version.get(p)));
}
/** Listed pages that wait with a text not compared yet (or not since the corrections were released): visited once, so a correction among
 *  them passes now and not when a reader happens to come (pageValidators). */
export function waitingAnew(prev: Pick<SitemapState, "waiting" | "version" | "fixFrom">, s: Pick<SitemapState, "waiting" | "version" | "fixFrom">): string[] {
  const released = prev.fixFrom?.getTime() !== s.fixFrom?.getTime();
  return [...s.waiting].filter((p) => released || !prev.waiting.has(p) || prev.version.get(p) !== s.version.get(p));
}
/** Once per process, a while after the boot: every listed page with no kept row is visited once, so it is kept as served now. */
export function seedKeptPages(delayMs = 90_000): void {
  if (process.env.KEPT_VISITS === "0") return;
  setTimeout(async () => {
    try {
      const [s, have] = await Promise.all([sitemapState(), keptPaths()]);
      const todo = [...s.byPath.keys()].filter((p) => !have.has(p));
      console.log(`kept pages: ${have.size} kept, ${todo.length} listed pages to visit once`);
      visit([...todo, ...s.waiting]);
    } catch (e: any) { console.error("kept pages seed:", e?.message ?? e); }
  }, delayMs).unref();
}
/** The path a slash or case twin stands for (/return/N/, /Projects/...): they answer 200 with the page's canonical. */
const canonicalPath = (raw: string) => (raw.length > 1 ? raw.replace(/\/+$/, "") : raw).replace(/^\/projects\//i, "/projects/");
/** A listed page's lastmod day (the sitemap's), by its path as the sitemap writes it. */
export async function lastmodOf(path: string): Promise<string | undefined> {
  try { return (await sitemapState()).byPath.get(path); } catch { return undefined; }
}

seo.get("/sitemap.xml", async (_req, res, next) => {
  try { res.type("application/xml").set("Cache-Control", "public, max-age=600").send((await sitemapState()).xml); } catch (e) { next(e); }
});

// What moves on a page without a content change, taken out before its ETag is hashed. None today: the site renders no
// re-check date, countdown, nonce or build stamp (record "Checked" columns are static data from known-results.json).
const STRIP: Strip = [];

/** ETag and Last-Modified on every HTML page and on the sitemap, and 304 to a matching If-None-Match or If-Modified-Since
 * (mba ask 7134, rules #r2374, #r2390). Last-Modified is the page's sitemap lastmod (the sitemap's: the newest it lists); a page the
 * sitemap does not list gets the ETag alone. Mounted first, so its send sees the final body after every other wrapper
 * (project nav, page cache, home-path redaction), and a cache hit gets the same headers. */
export async function pageValidators(req: Request, res: Response, next: NextFunction): Promise<void> {
  // The path is read here: inside a router mounted on /projects/:slug, req.path at send time is the router's own remainder.
  const path = req.path, isMap = path === "/sitemap.xml";
  if ((req.method !== "GET" && req.method !== "HEAD") || !(isMap || wantsHtml(req))) return next();
  let state: SitemapState | null = null;
  try { state = await sitemapState(); } catch (e: any) { console.error("validators:", e?.message ?? e); }
  // The page's text waits with its date (src/lib/kept-pages.ts): for an anonymous reader of a listed page (no query string), the kept
  // parts or, when its date moved, the page as rendered now, kept with that date. A failed read serves the page and keeps nothing.
  const key = canonicalPath(path), shown = !isMap && state && !req.originalUrl.includes("?") && !signedIn(req) ? state.byPath.get(key) : undefined;
  let kept: Kept | undefined, keptRead = false;
  if (shown) try { kept = await readKept(key); keptRead = true; } catch (e: any) { console.error("kept page read:", e?.message ?? e); }
  const send = res.send.bind(res);
  res.send = ((body: any) => {
    const type = String(res.get("Content-Type") ?? "");
    if (res.statusCode === 200 && (typeof body === "string" || Buffer.isBuffer(body)) && (isMap ? type.includes("xml") : type.startsWith("text/html"))) {
      if (shown && keptRead && state) {
        const page = String(body), now = { day: shown, version: state.version.get(key) ?? shown, waiting: state.waiting.has(key) };
        // A page that waits because the room is full: when its new text puts a fact right it goes now, date and text together (#r3358);
        // when it only words the same facts another way it keeps waiting. The code compares the texts; nobody declares a correction.
        if (now.waiting && kept && (!state.fixFrom || new Date(now.version) >= state.fixFrom)) {
          const to = now.version.slice(0, 10), text = (parts: string[][]) => visibleText([...(parts[0] ?? []), ...(parts[3] ?? [])].join("\n"));
          const facts = correctionOf(text(kept.parts), text(partsOf(page)), [to, shown, kept.day]);
          if (facts) {
            console.log(`sitemap budget: ${key} corrects ${facts.join(" ")}; passes the full limit (#r3358), ${shown} -> ${to}`);
            passCorrection(key, to).catch((e) => console.error("correction date not written", key, e?.message ?? e));
            state.byPath.set(key, to); state.listed.set(key, to); state.waiting.delete(key); state.xml = xmlOf(state.listed);
            if (!state.newest || to > state.newest) state.newest = to;
            now.day = to; now.waiting = false;
          }
        }
        if (keptChoice(kept, now) === "kept") body = withParts(page, kept!.parts); else { writeKept(key, now.day, now.version, page); body = page; }
      }
      const lastmod = isMap ? state?.newest : state?.byPath.get(path);
      const etag = etagOf(body, STRIP);
      res.setHeader("ETag", etag);
      if (lastmod) res.setHeader("Last-Modified", httpDate(lastmod));
      // A page the sitemap once listed and no longer lists left a list (Chris, 15 Dec 2026, #r3135): it keeps its 200 and full content
      // with noindex, follow from the build in which it leaves, and loses it only when it is listed again (mba ask 13188).
      if (!isMap && state && (heldFromIndex(path, state) || state.left.has(canonicalPath(path)))) res.setHeader("X-Robots-Tag", "noindex, follow");
      // A page and its JSON share one URL, chosen by Accept (a profile fetches location.pathname). With Last-Modified and no
      // Cache-Control, Chrome held the HTML as heuristically fresh and handed it to the page's own JSON fetch, so profiles and
      // the sequences page showed "temporarily unavailable" (10 Nov 2026). Vary keeps the two apart in any cache;
      // no-cache makes the browser revalidate, which the validators above answer with a 304.
      if (!isMap) { res.vary("Accept"); if (!res.get("Cache-Control")) res.setHeader("Cache-Control", "no-cache"); }
      if (notModified(req.headers, etag, lastmod)) {
        for (const h of ["Content-Type", "Content-Length", "Content-Encoding"]) res.removeHeader(h);
        res.status(304).end();
        return res;
      }
    }
    return send(body);
  }) as any;
  next();
}
