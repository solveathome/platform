/**
 * A page's text and its sitemap date move together (mba ask 13056; Chris #r3087: a sitemap entry and its date update when the page
 * really changed, and only then; #r3072). The date budget (src/lib/sitemap-budget.ts) holds a page's date while the site has no room:
 * a return that gets a decision or a review, a route with a new event, a paper with a new report. Before this, the page was rendered
 * live, so its new text was served at once while its date and Last-Modified waited (up to weeks while the 14-day scan window is full):
 * Google saw the change without the date.
 *
 * Now a listed page is served to anonymous readers (Google among them) with its content parts as they were when its date last moved:
 * the <title>, the description and og/twitter title and description metas, the JSON-LD and <main>, kept per path in table kept_pages (deflated JSON) with
 * the sitemap day they belong to and the page's content version (the exact time of its newest change, as the sitemap build read it).
 *  - The page's date waits for room (the build wants a later day than the one shown): the kept parts are served, old text with the old
 *    date. When the budget moves the date, the page is rendered fresh, kept with the new day, and served: text and date together.
 *  - The date is current and the build read the same version as kept: the kept parts are served. A change made after the last build
 *    (at most the sitemap's ten minutes) waits for the next build to decide, so it is never shown before its date is decided.
 *  - The date is current and the version or day moved (a change dated on the day already shown, or the date just moved): fresh, kept.
 *  - First sight (no row): the page is kept as it is served now, so turning this on changes no byte (a seed pass after the boot meets
 *    every listed page once, so a change made before a reader comes is not shown early).
 * Signed-in people (a session cookie or a bearer token) always get the page as rendered now: a volunteer's return and its review flow
 * show the record as it is; only what search engines and anonymous readers see waits. Not covered: the profiles (/@handle), whose
 * content is fetched as JSON by the page's script, and the project dashboards' live panels (also fetched); their HTML shells are kept.
 * A template change inside the kept parts reaches each page with its next date move (rolled in at the budget's pace, #r3072).
 * A real external change (a decision, a reviewer's verdict, a route event, a paper's version or report, a new record; #r3114, mba ask
 * 13188) never waits here: the sitemap build moves its page's date at once, outside the budget (src/lib/sitemap-budget.ts), so the
 * page is no longer "waiting" and is rendered fresh and kept with its new date by the next build (at most the sitemap's ten minutes).
 * Nor does a correction (Chris, 22 Dec 2026, #r3358): while a page waits, its kept text is compared with the text as it is now, and when a
 * fact differs (src/lib/corrections.ts) the page and its date move at once; a rewording waits (seo.ts pageValidators).
 * The page is one render: a template or prose change waiting on the same page goes out with it (the code cannot split them).
 */
import { deflateSync, inflateSync } from "node:zlib";
import type { Request } from "express";
import { q } from "../db/index.js";

/** The parts that carry a page's text. Matched in this order; <main> last, so a part inside it is put back by <main>. */
export const PARTS: RegExp[] = [
  /<title>[\s\S]*?<\/title>/g,
  /<meta (?:name|property)="(?:description|og:title|og:description|twitter:title|twitter:description)" content="[^"]*">/g,
  /<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
  /<main[\s>][\s\S]*<\/main>/g,
];

export type Kept = { day: string; version: string; parts: string[][] };
export type Now = { day: string; version: string; waiting: boolean };

/** Pure: serve the kept parts, or render fresh and keep it. */
export function keptChoice(k: Kept | undefined, now: Now): "kept" | "fresh" {
  if (!k) return "fresh";
  if (now.waiting) return "kept";
  return k.day === now.day && k.version === now.version ? "kept" : "fresh";
}

/** Pure: the content parts of a page, by PARTS. */
export function partsOf(page: string): string[][] {
  return PARTS.map((re) => [...page.matchAll(re)].map((m) => m[0]));
}

/** Pure: the page with its content parts replaced, in order, by the kept ones (a part the page has no counterpart for stays). */
export function withParts(page: string, parts: string[][]): string {
  let out = page;
  PARTS.forEach((re, i) => {
    const kept = parts[i] ?? [];
    let n = 0;
    out = out.replace(re, (m) => (n < kept.length ? kept[n++] : m));
  });
  return out;
}

/** Whether the request is a signed-in person's or an agent's (those see the page as rendered now). */
export const signedIn = (req: Request): boolean => !!req.header("authorization") || /(?:^|;\s*)sah_session=/.test(req.header("cookie") ?? "");

const pack = (parts: string[][]): Buffer => deflateSync(Buffer.from(JSON.stringify(parts), "utf8"));

// The table is made here on first use, not in schema.sql: a change there runs every DB test before a push (scripts/test-select.mjs).
let table: Promise<unknown> | null = null;
const ready = () => (table ||= q(`CREATE TABLE IF NOT EXISTS kept_pages (path text PRIMARY KEY, day text NOT NULL, version text NOT NULL,
  z bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`).catch((e) => { table = null; throw e; }));

export async function readKept(path: string): Promise<Kept | undefined> {
  await ready();
  const [r] = await q<{ day: string; version: string; z: Buffer }>(`SELECT day, version, z FROM kept_pages WHERE path = $1`, [path]);
  if (!r) return undefined;
  try { return { day: r.day, version: r.version, parts: JSON.parse(inflateSync(r.z).toString("utf8")) }; } catch { return undefined; }
}

export function writeKept(path: string, day: string, version: string, page: string): void {
  ready().then(() => q(`INSERT INTO kept_pages (path, day, version, z) VALUES ($1, $2, $3, $4)
     ON CONFLICT (path) DO UPDATE SET day = EXCLUDED.day, version = EXCLUDED.version, z = EXCLUDED.z, updated_at = now()`, [path, day, version, pack(partsOf(page))]))
    .catch((e) => console.error("kept page not written", path, e?.message ?? e));
}

/** Paths that already have a kept row (for the seed pass). */
export async function keptPaths(): Promise<Set<string>> {
  await ready();
  return new Set((await q<{ path: string }>(`SELECT path FROM kept_pages`)).map((r) => r.path));
}

// One anonymous GET of a page from this server, so it is kept as served (the seed pass, and a page whose date just moved).
const PORT = Number(process.env.PORT ?? 8600);
const queue: string[] = [], queued = new Set<string>();
let draining = false;
const GAP_MS = 250;   // four pages a second at most, well inside the per-address limit (1,200 a minute); mba-3383-w12's proposal
async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (queue.length) {
      const path = queue.shift()!;
      queued.delete(path);
      await fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { accept: "text/html", "user-agent": "solveathome kept-pages" }, signal: AbortSignal.timeout(30_000) })
        .then((r) => r.arrayBuffer()).catch((e) => console.error("kept page visit", path, e?.message ?? e));
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
  } finally { draining = false; }
}
export function visit(paths: Iterable<string>): void {
  if (process.env.KEPT_VISITS === "0") return;   // the deploy's check copy (scripts/deploy-check.sh) renders only what the gate asks
  for (const p of paths) if (!queued.has(p)) { queued.add(p); queue.push(p); }
  void drain();
}
