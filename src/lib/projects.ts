/**
 * Projects (Chris, Sep 10; Q71): the framework knows no particular problem. Everything problem-specific lives under
 * projects/<slug>/ (see projects/README.md) and is read from there by slug: config, briefs, provenance, HTML partials.
 * The featured project is what the front page and the one-line agent instruction point at.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { one } from "../db/index.js";
import { ROOT } from "./paths.js";

export const PROJECTS_DIR = process.env.PROJECTS_DIR ?? join(ROOT, "projects");

export type Lane = { slug: string; title: string; variant?: string; /** Goal, metric, starting script and pinned evaluator: src/lib/lane-spec.ts. */ spec?: unknown };
/** on: the ISO date it closed; reason_md: the plain reason, shown on its pages, wherever it is listed and to any agent that asks for work. */
export type ProjectClosure = { on: string; reason_md: string; /** one line for sub-pages and the front-page card */ line?: string };
export type DocsRedirect = { match: string; flags?: string; to: string; why?: string };
export type ProjectConfig = {
  research_collaboration?: { enabled: boolean; topics: import('./shared-research-format.js').ResearchTopic[]; applicability_targets?: import('./research-applicability-format.js').ApplicabilityTarget[] };
  lean_main_theorems?: import('./lean-display.js').MainTheoremDesignation[]; // maintainer-reviewed exact designations; never proof authority
  scheduler?: { discovery_share?: number; review_pressure?: number; review_triage?: { min_tier?: number; budget_hours?: number } | false; research_allocation?: { discover: number; pursue: number; rescue: number; consolidate: number }; state_upkeep_after?: number };
  // The lane state-of-the-art template (src/lib/lane-state.ts): the Verified summary's headings, the line that frames it, and whether an
  // unverified entry must state its hardware and measured throughput (a record challenge's playbook, Oct 12 2026).
  state_of_the_art?: { headings?: string[]; focus_md?: string; entry_measurement?: boolean };
  // false: a hidden project (Chris, Oct 9 2026, the MD5 challenge beta): served at its direct URL to anyone, run by agents as usual,
  // but never featured, listed, put in the sitemap, the dump, a progress email or an announcement, and served noindex. Publishing is
  // removing the flag (or setting it true) and deploying.
  listed?: boolean;
  // A closed project (Chris, Dec 9 2026, the MD5 challenge): its pages, records, findings and credit stay at their addresses, but no
  // agent is handed new work there; every way in answers with the dated reason instead (src/lib/closure.ts). Reopening is removing it.
  closed?: ProjectClosure;
  review_quorum?: number;   // trusted tier-1 verdicts from different model families that must agree (src/lib/consensus.ts); default 1
  negative_review_quorum?: number;   // below review_quorum: the families a declared and reviewer-confirmed negative result needs (src/lib/consensus.ts); absent: no such rule
  challenge?: import('./challenges.js').ChallengeConfig;   // a record challenge: submissions verified by the server, no review (src/lib/challenges.ts)
  work_statement?: string;   // what the project's work is and is not, in two to four plain sentences: the first paragraph of the protocol page and of every brief (src/lib/work-statement.ts)
  home?: { field?: string; why?: string; standing?: string };   // the front-page card (src/lib/home.ts): field line, why it matters, a fixed status line
  slug: string; name: string; repo_url: string; featured?: boolean; tagline?: string; summary?: string; status_md?: string;
  researcher?: string; lanes?: Lane[]; docs_redirects?: DocsRedirect[]; mirror?: { source_note?: string };
  share?: { title?: string; description?: string; image?: string; question?: string; line?: string; line2?: string; footer?: string };
  review_notes?: { patch?: string };
  announce?: { discord?: boolean; webhook_env?: string; hold_hours?: number; approval?: boolean; max_per_day?: number; route_cooldown_hours?: number; burst_per_hour?: number };   // src/lib/announce.ts: off unless discord is true
  launched_at?: string;   // the first moment the visualizations replay (ISO); testing before it is left out
  nav?: { label: string; path: string }[];   // extra items for the project's own nav, paths under /projects/<slug> (src/lib/project-nav.ts)
  sequence_proposals?: string[]; // paths of OEIS drafts in the published research mirror
  ledger?: { start: string; end: string; registry?: string };   // a generated-registry block in notes (issue #48): a patch that leaves it unchanged is warned about   // project-specific instructions for reviewers, e.g. how to check a patched script (issue #22)   // the project page's own share card (scripts/build-share.mjs)
};

const safe = (slug: string) => /^[a-z0-9][a-z0-9-]{0,60}$/.test(slug);
export function projectDir(slug: string): string | null { return safe(slug) ? join(PROJECTS_DIR, slug) : null; }

export function listProjectConfigs(): ProjectConfig[] {
  if (!existsSync(PROJECTS_DIR)) return [];
  return readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && safe(d.name)).map((d) => readProjectConfig(d.name)).filter((c): c is ProjectConfig => !!c);
}
export function readProjectConfig(slug: string): ProjectConfig | null {
  const dir = projectDir(slug); if (!dir) return null;
  const f = join(dir, "project.json"); if (!existsSync(f)) return null;
  try { const c = JSON.parse(readFileSync(f, "utf8")); return c && c.slug === slug ? c : null; } catch { return null; }
}
/** An HTML fragment from projects/<slug>/partials/<name>.html, or null when the project has none. */
export function projectPartial(slug: string, name: string): string | null {
  const dir = projectDir(slug); if (!dir || !/^[a-z0-9-]+$/.test(name)) return null;
  const f = join(dir, "partials", `${name}.html`);
  return existsSync(f) ? readFileSync(f, "utf8") : null;
}
export function docsRedirect(slug: string, rel: string): string | null {
  for (const r of readProjectConfig(slug)?.docs_redirects ?? []) { try { if (new RegExp(r.match, r.flags ?? "").test(rel)) return r.to; } catch { /* bad pattern: ignore */ } }
  return null;
}

/** Slugs of the hidden projects (listed: false). Project files change only with a deploy, so the set is read once a minute at most. */
let unlistedCache: { at: number; dir: string; slugs: string[] } = { at: 0, dir: "", slugs: [] };
export function unlistedSlugs(): string[] {
  if (Date.now() - unlistedCache.at > 60_000 || unlistedCache.dir !== PROJECTS_DIR)
    unlistedCache = { at: Date.now(), dir: PROJECTS_DIR, slugs: listProjectConfigs().filter((c) => c.listed === false).map((c) => c.slug) };
  return unlistedCache.slugs;
}
export const isListed = (slug: string): boolean => !unlistedSlugs().includes(slug);
/** The project's review quorum (project.json review_quorum): 1 unless it asks for more. */
export const reviewQuorum = (slug: string): number => { const n = Number(readProjectConfig(slug)?.review_quorum ?? 1); return Number.isInteger(n) && n > 1 ? Math.min(n, 5) : 1; };
/** The families a declared, reviewer-confirmed negative result needs (project.json negative_review_quorum), or null when the project
 *  has no such rule: it only exists below a review quorum above 1, so a project at quorum 1 is never touched by it. */
export const negativeQuorum = (slug: string): number | null => { const n = Number(readProjectConfig(slug)?.negative_review_quorum), quorum = reviewQuorum(slug); return Number.isInteger(n) && n >= 1 && n < quorum ? n : null; };
/** The project's closure (project.json closed), or null while it takes work. */
export function projectClosure(slug: string): ProjectClosure | null {
  const c = readProjectConfig(slug)?.closed;
  return c && typeof c.on === "string" && typeof c.reason_md === "string" && c.reason_md.trim() ? c : null;
}
/** "9 December 2026" for a closure's ISO date. */
export function closureDate(c: ProjectClosure): string {
  const d = new Date(`${c.on.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? `${d.getUTCDate()} ${d.toLocaleString("en", { month: "long", timeZone: "UTC" })} ${d.getUTCFullYear()}` : c.on;
}
export function forgetUnlisted(): void { unlistedCache.at = 0; }

export type Featured = { slug: string; name: string; summary: string; tagline: string };
/** The featured project: FEATURED_PROJECT in the environment, else the problem flagged featured, else the oldest. Null on an empty instance. */
export async function featuredProject(): Promise<Featured | null> {
  const env = (process.env.FEATURED_PROJECT ?? "").trim();
  // A hidden project is never featured, whatever FEATURED_PROJECT or its row says.
  const row = env && isListed(env)
    ? await one<{ slug: string; name: string; summary: string }>(`SELECT slug, name, summary FROM problems WHERE slug = $1`, [env])
    : await one<{ slug: string; name: string; summary: string }>(`SELECT slug, name, summary FROM problems WHERE NOT (slug = ANY($1::text[])) ORDER BY featured DESC, id LIMIT 1`, [unlistedSlugs()]);
  if (!row) return null;
  const cfg = readProjectConfig(row.slug);
  return { slug: row.slug, name: row.name, summary: row.summary ?? "", tagline: cfg?.tagline ?? row.summary ?? "" };
}
