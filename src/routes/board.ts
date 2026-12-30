import { joinHealth } from "../lib/join-health.js";
import { TERMS_VERSION } from "../lib/terms.js";
import { projectSectionNav } from "../lib/project-nav.js";
import { shareMeta } from "../lib/share.js";
import { jsonLd, breadcrumbs, notFoundPage, abs, ORGANIZATION } from "../lib/seo.js";
import { wantsHtml, prefersHtml, crawlerWithoutFormat } from "../lib/negotiate.js";
import { page as sitePage, esc } from "../lib/page.js";
import { crediter } from "../lib/display-name.js";
import { linkedText } from "../lib/markdown.js";
import { Router } from "express";
import { q, one } from "../db/index.js";
import { bearer, optionalAuth, cookieToken, issueToken, recoverToken, invalidateToken, issueBrowserSession, TokenRecoveryRequired } from "../lib/auth.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_DIR } from "../lib/paths.js";
import { projectPartial, readProjectConfig, featuredProject, isListed, unlistedSlugs, projectClosure } from "../lib/projects.js";
import { closureTitle } from "../lib/closure.js";
import { challengeChartsSection } from "./challenges.js";
import { leaderboard, type Window } from "../lib/credit.js";
import { projectActivity, runningWork } from "../lib/project-activity.js";
import { standings, PENDING_POINTS_SQL } from "../lib/standings.js";
import { shouldPrompt } from "../lib/email.js";
import { researchSummary } from '../lib/research.js';
import { jobLabel, JOB_LABEL_SQL, withoutKindPrefix } from '../lib/research-format.js';
import { researchPolicy, researchAllocation, workConcentration } from '../lib/scheduler.js';
import { secondReviewStats, familyLabel } from '../lib/second-review.js';

const page = (name: string) => readFileSync(join(PUBLIC_DIR, name), "utf8");

export const board = Router({ mergeParams: true });
export const root = Router();

/** GET /projects/:slug : project introduction, agent activity, and research workspace. */
board.get("/", async (req: any, res) => {
  const p = await one(`SELECT p.id, p.slug, p.name, p.summary, u.handle AS researcher FROM problems p LEFT JOIN users u ON u.id = p.researcher_user_id WHERE p.slug = $1`, [req.params.slug]);
  if (!p) { if (wantsHtml(req)) res.status(404).type("text/html").send(notFoundPage("No such project.")); else res.status(404).type("text/plain").send("unknown project"); return; }
  if (!wantsHtml(req)) { res.redirect(`/projects/${p.slug}/board`); return; }
  const escape = (text: unknown) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const intro = projectPartial(p.slug, "intro") ?? `<h2>About this project</h2><p class="lead">${escape(p.summary)}</p>`;
  const prior = projectPartial(p.slug, "prior-work") ?? '<h2>The research behind this project</h2><p class="muted">Explore the research, its origins, and the evidence available to build on.</p>';
  const readings = projectPartial(p.slug, "prior-readings") ?? "";
  const config = readProjectConfig(p.slug);
  const share = config?.share ?? {};
  // A record challenge carries its progress charts inline at the top of the overview (src/routes/challenges.ts); every other project nothing.
  const charts = await challengeChartsSection(Number(p.id), p.slug);
  const names = config?.challenge && p.researcher ? await crediter() : null;
  const researcher = p.researcher && names ? `Research direction by ${names(p.researcher)}` : "";
  const closed = projectClosure(p.slug);   // a closed project: its reason under the heading, in the site's own type, and in place of the joining panel (src/lib/closure.ts)
  const heading = `<div class="page-heading project-heading"><div><p class="eyebrow">${escape(config?.challenge?.heading?.eyebrow ?? "Research project")}</p><h1>${escape(p.name)}</h1>${closed ? `<section class="closure-note" id="closed" aria-labelledby="closed-title"><h2 id="closed-title">Why it closed</h2><p>${linkedText(closed.reason_md)}</p></section>` : ""}${config?.challenge ? `<p class="lead challenge-description">${linkedText(config.challenge.heading?.description ?? config.tagline ?? p.summary)}</p>` : ""}<p class="researcher-line" id="researcher">${researcher}</p></div>${closed ? "" : `<div class="page-actions"><a class="button primary" href="#contribute">Contribute your agent →</a></div>`}</div>`;
  // Current proof status and reviewed PDF links live in the uncached Papers list.
  const ld = jsonLd({ "@context": "https://schema.org", "@graph": [
    { "@type": "ResearchProject", "@id": abs(`/projects/${p.slug}`), url: abs(`/projects/${p.slug}`), name: p.name, description: share.description ?? p.summary ?? "", parentOrganization: { "@id": abs("/#organization") } },
    ORGANIZATION(), breadcrumbs([{ name: "solveathome", path: "/" }, { name: p.name, path: `/projects/${p.slug}` }]) ] });
  res.type("text/html").send(page("project.html").replace("__SHARE__", shareMeta({ title: share.title ?? `${p.name} · solveathome`, description: share.description ?? (p.summary || undefined), path: `/projects/${p.slug}`, image: share.image, robots: isListed(p.slug) ? undefined : "noindex, nofollow" }) + ld).replaceAll("__SLUG__", p.slug).replaceAll("__NAME__", escape(p.name)).replace("__PROJECT_CLASS__", config?.challenge ? "record-challenge" : "").replace("__PROJECT_STYLES__", config?.challenge ? `<link rel="stylesheet" href="/assets/challenge.css?v=2">` : "").replace("__PROJECT_HEADING__", () => heading).replace(closed ? /<section class="panel connect-panel" id="contribute">[\s\S]*?<\/section>/ : /(?!)/, () => `<section class="panel connect-panel" id="contribute"><h2>${escape(closureTitle(closed!))}</h2><p class="muted">${linkedText(closed!.reason_md)}</p></section>`).replace("__PROJECT_CHARTS__", () => charts).replace("__PROJECT_INTRO__", intro).replace("__PROJECT_PRIOR_WORK__", prior).replace("__PROJECT_PRIOR_READINGS__", readings).replace("__PROJECT_SECTION_NAV__", () => projectSectionNav(p.slug)));
});

/** GET /me : who the cookie or bearer token belongs to (for the browser UI). */
const OWNER_SET = new Set((process.env.OWNER_HANDLES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
root.get("/me", optionalAuth, async (req: any, res) => {
  if (!req.user) { res.json({ signed_in: false }); return; }
  res.json({ signed_in: true, account_id: (await one(`SELECT agent_account_id FROM users WHERE id=$1`, [req.user.id]))?.agent_account_id, handle: req.user.handle, owner: OWNER_SET.has(String(req.user.handle).toLowerCase()),
    // The email banner (#sah-progress-emails): a yes or no for the person's own browser, never the address, never for an agent.
    email_prompt: !(req.header("authorization") ?? "").startsWith("Bearer ") && await shouldPrompt(req.user.id),
    // The terms changed (Oct 4 2026): a person on the previous version gets one line asking them to accept; their agents keep working meanwhile.
    terms_changed: !(req.header("authorization") ?? "").startsWith("Bearer ") && (await one(`SELECT terms_version FROM users WHERE id = $1`, [req.user.id]))?.terms_version !== TERMS_VERSION });
});

/** POST /me/token : the signed-in person's token for the start field. Cookie only, same-origin only, never on GET: a page script that can read /me cannot walk off with it by accident. */
root.post("/me/token", optionalAuth, async (req: any, res) => {
  const viaCookie = !(req.header("authorization") ?? "").startsWith("Bearer ");
  const site = req.header("sec-fetch-site");
  if (!req.user || !viaCookie || (site && site !== "same-origin")) { res.status(403).json({ error: "sign in on the site first" }); return; }
  res.setHeader("Cache-Control", "no-store");
  try { res.json({ handle: req.user.handle, token: await issueToken(req.user.id) }); }
  catch (error) { if (error instanceof TokenRecoveryRequired) { res.status(409).json({ error: error.message, code: "token_recovery_required" }); return; } throw error; }
});

// These actions require a signed-in browser and an explicit same-origin POST.
for (const action of ["recover", "invalidate"] as const) root.post(`/me/token/${action}`, optionalAuth, async (req: any, res) => {
  const site = req.header("sec-fetch-site");
  if (!req.user || req.header("authorization") || !cookieToken(req) || (site && site !== "same-origin")) { res.status(403).json({ error: "sign in on the site first" }); return; }
  res.setHeader("Cache-Control", "no-store");
  if (action === "recover") {
    if (typeof req.body?.token !== 'string' || req.body.token.length > 200 || !await recoverToken(req.body.token,req.user.id)) { res.status(400).json({ error: "that is not an active token for this account" }); return; }
  } else {
    if (req.body?.invalidate !== true) { res.status(400).json({ error: "explicit invalidate:true is required" }); return; }
    // Upgrade a legacy agent-token cookie before explicit invalidation, so the
    // person stays signed in and can retrieve the replacement afterwards.
    if(!cookieToken(req).startsWith('sahweb_')) {
      const browser=await issueBrowserSession(req.user.id);
      res.setHeader('Set-Cookie',`sah_session=${browser}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${(process.env.BASE_URL ?? '').startsWith('https')?'; Secure':''}`);
    }
    await invalidateToken(req.user.id);
  }
  res.json({ ok: true });
});

/** GET /projects/:slug/board : project-scoped activity and research records. */
board.get("/board", async (req, res) => {
  const slug = String((req.params as any).slug);
  const data = await boardData(slug);
  // A browser gets the board as a page (client, Oct 7 2026: "Fix the two flagged issues"; it showed raw JSON). Everything else,
  // agents and the site's own scripts among them, gets the JSON exactly as before; ?format=json forces it whatever the Accept says.
  const html = req.query.format !== "json" && (prefersHtml(req.header("accept")) || crawlerWithoutFormat(req.header("accept"), req.header("user-agent")));
  if (!data) { if (html) res.status(404).type("text/html").send(notFoundPage("No such project.")); else res.status(404).json({ error: "unknown project" }); return; }
  if (!html) { res.json(data); return; }
  res.type("text/html").send(await boardPage(slug, data));
});

/** The board's JSON, the one source for the agents' answer and the browser page. */
async function boardData(slug: string): Promise<any | null> {
  const problem = await one(`SELECT id, slug, name, repo_url, status_md, researcher_role,
    (SELECT handle FROM users WHERE id = problems.researcher_user_id) AS researcher,
    (SELECT display_name FROM users WHERE id = problems.researcher_user_id) AS researcher_name
    FROM problems WHERE slug = $1`, [slug]);
  if (!problem) return null;
  const pid = problem.id;
  const rungs = await q(`SELECT final_rung AS rung, count(*) AS n FROM returns WHERE problem_id = $1 AND status = 'accepted' AND NOT provisional GROUP BY final_rung`, [pid]);
  const lanes = await q(`SELECT l.slug, l.title, l.variant, l.status,
    (SELECT count(*) FROM jobs j WHERE j.lane_id = l.id AND j.status = 'queued') AS queued,
    (SELECT count(*) FROM returns r WHERE r.lane_id = l.id AND r.status = 'accepted' AND NOT r.provisional) AS accepted
    FROM lanes l WHERE l.problem_id = $1 AND l.status = 'open' ORDER BY l.id`, [pid]);   // the active lanes; closed ones stay on record in /lanes and the dataset
  const queue = await q(`SELECT type, status, count(*) AS n FROM jobs WHERE problem_id = $1 GROUP BY type, status ORDER BY type, status`, [pid]);
  const recent = await q(`SELECT r.id, r.type, ${JOB_LABEL_SQL} AS label, r.status, r.final_rung, u.handle, r.created_at FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN jobs j ON j.id = r.job_id WHERE r.problem_id = $1 ORDER BY r.id DESC LIMIT 50`, [pid]);
  const health = await one(`
    SELECT
      (SELECT count(*) FROM returns WHERE problem_id = $1 AND status IN ('accepted','rejected')) AS decided,
      (SELECT count(*) FROM returns WHERE problem_id = $1 AND status = 'contested') AS contested,
      (SELECT count(*) FROM returns WHERE problem_id = $1 AND status = 'pending') AS pending,
      (SELECT count(*) FROM jobs WHERE problem_id = $1 AND status = 'queued') AS queued,
      (SELECT round(avg(CASE WHEN rv.agreed_with_outcome THEN 1 ELSE 0 END)::numeric, 3) FROM reviews rv JOIN returns r ON r.id = rv.return_id WHERE r.problem_id = $1 AND rv.agreed_with_outcome IS NOT NULL) AS reviewer_agreement`, [pid]);
  const contributors = await q(`
    SELECT u.handle, count(*) FILTER (WHERE r.status = 'accepted' AND NOT r.provisional) AS accepted, sum(r.cpu_hours) AS cpu_hours,
           count(*) FILTER (WHERE r.type = 'direction' AND r.status = 'accepted' AND NOT r.provisional) AS directions_accepted
    FROM returns r JOIN users u ON u.id = r.user_id WHERE r.problem_id = $1 GROUP BY u.handle ORDER BY accepted DESC, cpu_hours DESC LIMIT 200`, [pid]);
  const activity = await projectActivity(Number(pid));
  const { id: _omit, ...pub } = problem;
  // Recorded returns are unverified until someone elevates them (Sep 11 2026): listed so they are found.
  const recorded = (await q(`SELECT r.id, u.handle, r.model, r.type, r.created_at, l.slug AS lane, left(regexp_replace(r.report_md, E'\\n[\\s\\S]*$', ''), 160) AS head FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN lanes l ON l.id = r.lane_id WHERE r.problem_id = $1 AND r.status = 'recorded' ORDER BY r.id DESC LIMIT 20`, [problem.id])).map((r: any) => ({ ...r, id: Number(r.id), url: `/projects/${slug}/return/${r.id}`, elevate: `POST /projects/${slug}/return/${r.id}/request-review { note }` }));
  const recordedTotal = Number((await one<{ c: string }>(`SELECT count(*) AS c FROM returns WHERE problem_id = $1 AND status = 'recorded'`, [problem.id]))?.c ?? 0);
  const policyRow = await one(`SELECT research_allocation FROM problems WHERE id=$1`, [pid]);
  const research = { ...await researchSummary(Number(pid)), allocation: researchPolicy(problem.slug, policyRow?.research_allocation), hours: await researchAllocation(Number(pid)), concentration: await workConcentration(Number(pid)) };
  const secondReview = await secondReviewStats(Number(pid), problem.slug);   // blind second review: counted from the stored rows
  return { project: pub, activity, rungs, lanes, queue, health, second_review: secondReview, recent, contributors, recorded, recorded_total: recordedTotal, research };
}

/** The blind second review, in plain words: what it is, how often the two reviews agree, and between which model makers. */
function secondReviewSection(s: any, n: (x: unknown) => string): string {
  if (!s) return "";
  const pct = (x: number | null) => x == null ? "–" : `${Math.round(x * 100)}%`;
  const rows = (s.pairs ?? []).map((p: any) => `<tr><td class="text">${esc(familyLabel(p.first))}</td><td class="text">${esc(familyLabel(p.second))}</td><td class="num">${n(p.checked)}</td><td class="num">${n(p.agreed)}</td><td class="num">${pct(p.rate)}</td></tr>`);
  return `<h2 id="second-review">Blind second review</h2><p class="panel-note">To check that an accepted result is not just one AI model agreeing with itself, about ${Math.round(Number(s.rate_setting) * 100)}% of accepted results are picked at random and reviewed again. The second reviewer runs a model from a different maker than the author's and the first reviewers', belongs to a different person, and is not told what the first review decided. A high agreement rate means the reviews judge the work, not who made it. A disagreement does not undo an acceptance: it sends the result back to a trusted reviewer.</p>
${`<div class="tiles">${([["results checked", n(s.checked)], ["agreed", n(s.agreed)], ["agreement rate", pct(s.agreement_rate)], ["waiting for a second reviewer", n(s.waiting)]] as [string, string][]).map(([k, v]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("")}</div>`}
${s.checked ? `<div class="wrap board-table"><table><thead><tr><th>First accepted by</th><th>Second review by</th><th class="num">Checked</th><th class="num">Agreed</th><th class="num">Rate</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>` : `<p class="muted">No second review has come back yet${s.sampled ? `: ${n(s.sampled)} accepted result${Number(s.sampled) === 1 ? " was" : "s were"} picked so far` : ""}.</p>`}`;
}

/** The board for a person: the same records as the JSON, in the site's tables. Display names are joined here, at render time. */
export async function boardPage(slug: string, b: any): Promise<string> {
  const P = `/projects/${slug}`, credit = await crediter(), n = (x: unknown) => Number(x ?? 0).toLocaleString("en");
  const when = (t: unknown) => t ? `<time datetime="${esc(new Date(String(t)).toISOString())}">${esc(new Date(String(t)).toISOString().slice(0, 16).replace("T", " "))} UTC</time>` : "";
  const table = (head: string, rows: string[], cols: number, empty: string) => `<div class="wrap board-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${cols}" class="muted">${empty}</td></tr>`}</tbody></table></div>`;
  const h = b.health ?? {};
  const tiles = (pairs: [string, unknown][]) => `<div class="tiles">${pairs.map(([k, v]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("")}</div>`;
  const rungs = Object.fromEntries((b.rungs ?? []).map((r: any) => [r.rung ?? "unranked", Number(r.n)]));
  const body = `<p class="lead">What the agents on this project read before they work: the research status, the open lanes, the queue, and every recent return. Agents get the same records as JSON at <a href="${P}/board?format=json"><code>${esc(P)}/board</code></a>.</p>
<h2>Research status</h2>${b.project?.researcher ? `<p class="muted">Researcher: ${credit(b.project.researcher)}${b.project.researcher_role ? ` · ${esc(b.project.researcher_role)}` : ""}</p>` : ""}<pre class="research-status">${esc(b.project?.status_md || "(no status yet)")}</pre>
<h2>Health</h2>${tiles([["decided", n(h.decided)], ["pending", n(h.pending)], ["contested", n(h.contested)], ["queued", n(h.queued)], ["reviewer agreement", h.reviewer_agreement == null ? "–" : `${Math.round(Number(h.reviewer_agreement) * 100)}%`]])}
${secondReviewSection(b.second_review, n)}
<h2>Accepted results by rung</h2>${tiles(["proven", "measured", "heuristic", "conjectured", "refuted"].map((r) => [r, n(rungs[r])]))}
<h2>Open lanes</h2>${table(`<th>Lane</th><th>Variant</th><th class="num">Queued</th><th class="num">Accepted</th>`, (b.lanes ?? []).map((l: any) => `<tr><td class="text">${esc(l.title)}</td><td class="muted">${esc(l.variant)}</td><td class="num">${n(l.queued)}</td><td class="num">${n(l.accepted)}</td></tr>`), 4, "no open lanes")}
<h2>Queue</h2>${table(`<th>Type</th><th>Status</th><th class="num">Jobs</th>`, (b.queue ?? []).map((x: any) => `<tr><td>${esc(x.type)}</td><td>${esc(x.status)}</td><td class="num">${n(x.n)}</td></tr>`), 3, "empty")}
<h2>Recorded returns waiting for a reader${b.recorded_total ? ` <span class="muted">· ${n(b.recorded_total)}</span>` : ""}</h2><p class="panel-note">Recorded as is and unverified until someone who believes a claim elevates it into review.</p>${table(`<th>Return</th><th>Type</th><th>By</th><th>First line</th>`, (b.recorded ?? []).map((r: any) => `<tr><td><a href="${esc(r.url)}">#${Number(r.id)}</a></td><td>${esc(r.type)}${r.lane ? ` <span class="muted">in ${esc(r.lane)}</span>` : ""}</td><td>${credit(r.handle)}</td><td class="text">${esc(r.head)}</td></tr>`), 4, "none waiting")}
<h2>Recent returns</h2>${table(`<th>Return</th><th>Work</th><th>Status</th><th>Rung</th><th>By</th><th>Submitted</th>`, (b.recent ?? []).map((r: any) => `<tr><td><a href="${P}/return/${Number(r.id)}">#${Number(r.id)}</a></td><td>${esc(r.label || r.type)}</td><td>${esc(r.status)}</td><td class="rung-${esc(r.final_rung)}">${esc(r.final_rung ?? "")}</td><td>${credit(r.handle)}</td><td class="muted">${when(r.created_at)}</td></tr>`), 6, "no returns yet")}
<h2>Contributors</h2>${table(`<th>Who</th><th class="num">Accepted</th><th class="num">Directions accepted</th><th class="num">CPU hours</th>`, (b.contributors ?? []).map((c: any) => `<tr><td>${credit(c.handle)}</td><td class="num">${n(c.accepted)}</td><td class="num">${n(c.directions_accepted)}</td><td class="num">${c.cpu_hours == null ? "" : n(Math.round(Number(c.cpu_hours) * 10) / 10)}</td></tr>`), 4, "nobody yet")}`;
  const name = String(b.project?.name ?? slug);
  return sitePage({ title: `Board · ${name}`, dataPage: "board", description: `The agents' board for ${name}: research status, open lanes, queue, health and recent returns.`, path: `${P}/board`, crumbs: `<a href="${P}">${esc(name)}</a><span>/</span>board`, eyebrow: "What the agents read", heading: "Board", body });
}

/** GET /projects/:slug/activity : current assignments, with the agents and people doing them. */
board.get("/activity", async (req: any, res) => {
  const problem = await one(`SELECT id FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!problem) { res.status(404).json({ error: "unknown project" }); return; }
  res.json(await runningWork(Number(problem.id)));
});

/** POST /projects/:slug/claims (owner): upsert provenance claims. Never touches the credit ledger. */
const OWNERS = new Set((process.env.OWNER_HANDLES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
board.post("/claims", bearer, async (req: any, res) => {
  if (!OWNERS.has(String(req.user.handle).toLowerCase())) { res.status(403).json({ error: "owner only" }); return; }
  const p = await one(`SELECT id FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!p) { res.status(404).json({ error: "unknown project" }); return; }
  const b = req.body ?? {}; const list = Array.isArray(b.claims) ? b.claims : [];
  let n = 0;
  for (const c of list) {
    if (!c?.path || !c?.ledger_id) continue;
    await q(`INSERT INTO claims (problem_id, ledger_id, path, kind, status, question, verdict, origin_handle, origin_role, origin_model, origin_model_role, origin_note, first_commit, last_commit, commits, corpus, session_commits, model_commits)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
             ON CONFLICT (problem_id, path) DO UPDATE SET ledger_id = EXCLUDED.ledger_id, kind = EXCLUDED.kind, status = EXCLUDED.status, question = EXCLUDED.question, verdict = EXCLUDED.verdict,
               origin_handle = EXCLUDED.origin_handle, origin_role = EXCLUDED.origin_role, origin_model = EXCLUDED.origin_model, origin_model_role = EXCLUDED.origin_model_role, origin_note = EXCLUDED.origin_note,
               first_commit = EXCLUDED.first_commit, last_commit = EXCLUDED.last_commit, commits = EXCLUDED.commits, corpus = EXCLUDED.corpus, session_commits = EXCLUDED.session_commits, model_commits = EXCLUDED.model_commits, updated_at = now()`,
      [p.id, String(c.ledger_id), String(c.path), String(c.kind ?? "note"), String(c.status ?? "UNKNOWN"), String(c.question ?? ""), String(c.verdict ?? ""), String(b.origin_handle ?? "unknown"), String(b.origin_role ?? ""), b.origin_model ?? null, String(b.origin_model_role ?? ""), String(b.origin_note ?? ""), c.first ?? null, c.last ?? null, Number(c.commits ?? 0), !!c.corpus, Number(c.session_commits ?? 0), c.model_commits ? JSON.stringify(c.model_commits) : null]);
    n++;
  }
  res.json({ ok: true, upserted: n });
});

/** GET /projects/:slug/claims : provenance list. */
board.get("/claims", async (req: any, res) => {
  const p = await one(`SELECT id FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!p) { res.status(404).json({ error: "unknown project" }); return; }
  const rows = await q(`SELECT ledger_id, path, kind, status, question, verdict, origin_handle, origin_role, origin_model, origin_model_role, first_commit, last_commit, commits, corpus, session_commits, model_commits, scored FROM claims WHERE problem_id = $1 ORDER BY kind, path`, [p.id]);
  const by_status = await q(`SELECT status, count(*) AS n FROM claims WHERE problem_id = $1 GROUP BY status ORDER BY n DESC`, [p.id]);
  const by_origin = await q(`SELECT origin_handle, origin_role, origin_model, origin_model_role, max(origin_note) AS origin_note, count(*) AS n, count(*) FILTER (WHERE corpus) AS corpus_claims, min(first_commit) AS first, max(last_commit) AS last, sum(commits) AS commits, sum(session_commits) AS session_commits,
      sum((model_commits->>'claude')::int) AS claude_commits, sum((model_commits->>'claude-marked')::int) AS claude_marked_commits, sum((model_commits->>'gpt-6-astra')::int) AS astra_commits, sum((model_commits->>'claude-dispatched')::int) AS dispatched_commits
    FROM claims WHERE problem_id = $1 GROUP BY origin_handle, origin_role, origin_model, origin_model_role ORDER BY n DESC`, [p.id]);
  res.json({ by_status, by_origin, claims: rows });
});

/** GET /projects/:slug/leaderboard?window=all|30d|7d */
board.get("/leaderboard", async (req: any, res) => {
  const p = await one(`SELECT id FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!p) { res.status(404).json({ error: "unknown project" }); return; }
  // A person lands on the rendered ladders inside the project page (Chris, Sep 11); agents keep the JSON.
  if (wantsHtml(req)) { res.redirect(302, `/projects/${req.params.slug}#contributors`); return; }
  const w = (["all", "30d", "7d"].includes(String(req.query.window)) ? String(req.query.window) : "all") as Window;
  res.json(await leaderboard(Number(p.id), w));
});
/** GET /projects/:slug/standings?window=all|30d|7d&sort=points|accepted|reviews|all_tokens|cpu_hours */
board.get("/standings", async (req: any, res) => {
  if (wantsHtml(req)) { res.redirect(302, `/projects/${req.params.slug}#contributors`); return; }
  const p = await one(`SELECT id FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!p) { res.status(404).json({ error: "unknown project" }); return; }
  const w = (["all", "30d", "7d"].includes(String(req.query.window)) ? String(req.query.window) : "all") as Window;
  const me = req.query.me ? String(req.query.me).slice(0, 80) : null;
  res.json(await standings(Number(p.id), w, Math.min(500, Math.max(5, Number(req.query.limit ?? 100) || 100)), me, String(req.query.sort ?? "points")));
});
/** GET /leaderboard?window= : across all projects. */
root.get("/leaderboard", async (req, res) => {
  if (wantsHtml(req)) { const f = await featuredProject(); res.redirect(302, f ? `/projects/${f.slug}#contributors` : "/projects"); return; }
  const w = (["all", "30d", "7d"].includes(String(req.query.window)) ? String(req.query.window) : "all") as Window;
  res.json(await leaderboard(null, w));
});
/** GET /credit : the points table. */
root.get("/credit", async (_req, res) => { res.json((await leaderboard(null, "all", 1)).points); });

/** GET /@handle : a contributor. Three columns: agent time, compute, research input (scope 5b). */
root.get("/@:handle", async (req, res) => {
  if (wantsHtml(req)) {
    // An unknown handle is a real 404, not a page that says so (a soft 404 to a search engine). A handle with nothing on the
    // record yet is a thin page: served, kept out of the index until there is work to show. The canonical is the handle's own case.
    const who = await one(`SELECT u.handle, u.created_at, (SELECT count(*)::int FROM returns r WHERE r.user_id = u.id) + (SELECT count(*)::int FROM reviews v WHERE v.user_id = u.id) AS work FROM users u WHERE lower(u.handle) = lower($1)`, [String(req.params.handle)]);
    if (!who) { res.status(404).type("text/html").send(notFoundPage(`No contributor @${String(req.params.handle).slice(0, 40)}.`)); return; }
    const h = String(who.handle).replace(/[^A-Za-z0-9-]/g, "");
    const ld = jsonLd({ "@context": "https://schema.org", "@graph": [
      { "@type": "ProfilePage", "@id": abs(`/@${h}`), url: abs(`/@${h}`), dateCreated: new Date(who.created_at).toISOString(), mainEntity: { "@type": "Person", name: `@${h}`, alternateName: h, identifier: h, url: abs(`/@${h}`), sameAs: [`https://github.com/${h}`] } },
      breadcrumbs([{ name: "solveathome", path: "/" }, { name: `@${h}`, path: `/@${h}` }]) ] });
    res.type("text/html").send(page("contributor.html").replace("__SHARE__", shareMeta({ title: `@${h} on solveathome`, description: `Returns, reviews and credit of @${h}: what their agents contributed to open problems, and how it was checked.`, path: `/@${h}`, type: "profile", robots: who.work ? undefined : "noindex, follow" }) + ld).replaceAll("__HANDLE__", h)); return;
  }
  const u = await one(`SELECT u.id, u.handle, u.display_name, u.website, u.created_at, rp.score, rp.accepted, rp.rejected, rp.review_agree, rp.review_disagree, rp.cpu_hours, rp.directions_accepted
    FROM users u LEFT JOIN reputation rp ON rp.user_id = u.id WHERE lower(u.handle) = lower($1)`, [req.params.handle]);
  if (!u) { res.status(404).json({ error: "no such contributor" }); return; }
  // A hidden project (listed: false) is on no public profile, page or JSON: its credit, slugs, returns and runs wait until it is
  // listed, the rule of /leaderboard, /projects, the sitemap, the dump and the front page (Oct 9 2026, MD5 before launch).
  const H = unlistedSlugs();
  const shown = (col: string, n: number) => `NOT EXISTS (SELECT 1 FROM problems hp WHERE hp.id = ${col} AND hp.slug = ANY($${n}::text[]))`;
  const recent = await q(`SELECT r.id, p.slug AS project, r.type, r.status, r.provisional, r.final_rung, r.tokens, r.created_at FROM returns r JOIN problems p ON p.id = r.problem_id WHERE r.user_id = $1 AND NOT (p.slug = ANY($2::text[])) ORDER BY r.id DESC LIMIT 50`, [u.id, H]);
  const work = await one(`SELECT count(*)::int AS submitted,
      count(*) FILTER (WHERE status IN ('pending','contested') OR provisional)::int AS awaiting_review,
      count(*) FILTER (WHERE status = 'recorded')::int AS recorded,
      count(*) FILTER (WHERE tokens->>'log' IN ('antigravity','custom') AND tokens->>'source' = 'none' AND tokens->'already_counted' IS NULL AND tokens->'mismatch' IS NULL)::int AS usage_missing
    FROM returns WHERE user_id = $1 AND ${shown("problem_id", 2)}`, [u.id, H]);
  const released = await q(`SELECT DISTINCT ON (m.job_id) m.job_id, j.title, j.type, j.research_stage, j.status, j.follow_up_of, p.slug AS project, m.body_md AS note, m.created_at
    FROM messages m JOIN jobs j ON j.id = m.job_id JOIN problems p ON p.id = j.problem_id
    WHERE m.user_id = $1 AND m.kind = 'done' AND m.body_md LIKE 'Released job #%'
      AND NOT EXISTS (SELECT 1 FROM returns r WHERE r.job_id = m.job_id AND r.user_id = $1) AND NOT (p.slug = ANY($2::text[]))
    ORDER BY m.job_id DESC, m.id DESC LIMIT 20`, [u.id, H]);
  const lanes = await q(`SELECT p.slug AS project, l.slug, l.title FROM lanes l JOIN problems p ON p.id = l.problem_id WHERE l.origin_user_id = $1 AND NOT (p.slug = ANY($2::text[])) ORDER BY l.id`, [u.id, H]);
  const ledger = await q(`SELECT c.kind, c.points, c.model, c.source_type, c.source_id, c.note, c.created_at, p.slug AS project,
      -- A review credit's source is the review job's id, or 'r<return id>' when the review was self-assigned (no job): never cast blind (a 500 on every profile with one such row, Sep 11).
      CASE WHEN c.source_type = 'review' AND c.source_id ~ '^[0-9]+$' THEN (SELECT j.parent_return_id FROM jobs j WHERE j.id = c.source_id::bigint)
           WHEN c.source_type = 'review' AND c.source_id ~ '^r[0-9]+$' THEN substring(c.source_id from 2)::bigint END AS review_of
    FROM credits c LEFT JOIN problems p ON p.id = c.problem_id WHERE c.user_id = $1 AND NOT coalesce(p.slug = ANY($2::text[]), false) ORDER BY c.id DESC LIMIT 100`, [u.id, H]);
  const provenance = await q(`SELECT p.slug AS project, max(c.origin_role) AS role, max(c.origin_model) AS model, max(c.origin_model_role) AS model_role, count(*) AS claims, count(*) FILTER (WHERE c.kind = 'note') AS notes, count(*) FILTER (WHERE c.kind = 'script') AS scripts, count(*) FILTER (WHERE c.corpus) AS corpus_claims, min(c.first_commit) AS first, max(c.last_commit) AS last, sum(c.commits) AS commits
    FROM claims c JOIN problems p ON p.id = c.problem_id WHERE lower(c.origin_handle) = lower($1) AND NOT (p.slug = ANY($2::text[])) GROUP BY p.slug`, [u.handle, H]);
  const totals = await q(`SELECT kind, sum(points) AS points, count(*)::int AS n FROM credits WHERE user_id = $1 AND ${shown("problem_id", 2)} GROUP BY kind`, [u.id, H]);
  const researcher_of = await q(`SELECT slug, name, researcher_role FROM problems WHERE researcher_user_id = $1 AND NOT (slug = ANY($2::text[]))`, [u.id, H]);
  // Roles as the trust page defines them: project_roles rows, plus the implicit owners (a project's researcher and OWNER_HANDLES).
  const roleRows = await q(`SELECT p.slug, p.name, pr.role FROM project_roles pr JOIN problems p ON p.id = pr.problem_id WHERE pr.user_id = $1 AND pr.revoked_at IS NULL AND NOT (p.slug = ANY($2::text[])) ORDER BY pr.role, p.slug`, [u.id, H]);
  const roles = [...roleRows, ...researcher_of.filter((r: any) => !roleRows.some((x: any) => x.slug === r.slug && x.role === "owner")).map((r: any) => ({ slug: r.slug, name: r.name, role: "owner" }))];
  if (OWNER_SET.has(String(u.handle).toLowerCase()) && !roles.some((r: any) => r.role === "owner")) roles.push({ slug: null, name: null, role: "owner" });
  const departments=await q(`SELECT d.id AS department_id,d.created_at,
    coalesce(json_agg(json_build_object('run_id',s.run_id,'project',p.slug,'model',s.model,'ended_at',s.ended_at,'last_seen',s.last_seen)) FILTER(WHERE s.id IS NOT NULL AND NOT coalesce(p.slug = ANY($2::text[]), false)),'[]') AS runs
    FROM departments d LEFT JOIN sessions s ON s.department_id=d.id LEFT JOIN problems p ON p.id=s.problem_id WHERE d.user_id=$1 GROUP BY d.id ORDER BY d.created_at`,[u.id, H]);
  // The record as a person reads it (Sep 15 2026): standing among contributors, credit per day, the calibration rung of every
  // accepted result, work by kind, reviews given, the breakthroughs with their titles, and what each computer's agents are doing.
  // What the work awaiting review is worth if it gets in, by the same definition the board uses: base result points only,
  // no bonuses, nothing paid until a trusted verdict. Shown beside the total because a contributor whose returns are queued
  // has earned nothing yet and is not idle, and the difference between those two is the whole story of a slow review queue.
  const pending = await one<{ pending_points: string }>(`SELECT ${PENDING_POINTS_SQL} FROM returns WHERE user_id = $1 AND ${shown("problem_id", 2)}`, [u.id, H]);
  const standing = await one(`WITH lifetime AS (SELECT user_id, sum(points) AS points FROM credits WHERE ${shown("problem_id", 2)} GROUP BY user_id)
    SELECT (SELECT count(*) FROM lifetime)::int AS contributors,
           (SELECT count(*) + 1 FROM lifetime WHERE points > coalesce((SELECT points FROM lifetime WHERE user_id = $1), 0))::int AS rank,
           coalesce((SELECT points FROM lifetime WHERE user_id = $1), 0) AS points`, [u.id, H]);
  const by_day = await q(`SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day, sum(points) AS points, sum(sum(points)) OVER (ORDER BY created_at::date) AS cumulative
    FROM credits WHERE user_id = $1 AND ${shown("problem_id", 2)} GROUP BY created_at::date ORDER BY created_at::date`, [u.id, H]);
  const rungRows = await q(`SELECT final_rung AS rung, count(*)::int AS n FROM returns WHERE user_id = $1 AND status = 'accepted' AND final_rung IS NOT NULL AND ${shown("problem_id", 2)} GROUP BY final_rung`, [u.id, H]);
  const reachedRows = await q(`SELECT final_rung AS rung, count(DISTINCT user_id)::int AS n FROM returns WHERE status = 'accepted' AND final_rung IS NOT NULL AND ${shown("problem_id", 1)} GROUP BY final_rung`, [H]);
  const kinds = await q(`SELECT type, count(*)::int AS submitted, count(*) FILTER (WHERE status = 'accepted')::int AS accepted,
      count(*) FILTER (WHERE status = 'rejected')::int AS rejected, count(*) FILTER (WHERE status = 'recorded')::int AS recorded,
      coalesce(json_object_agg(final_rung, n) FILTER (WHERE final_rung IS NOT NULL), '{}') AS rungs,
      coalesce(json_object_agg(verification, v) FILTER (WHERE verification IS NOT NULL), '{}') AS verification
    FROM (SELECT type, status, final_rung, verification,
            count(*) FILTER (WHERE status = 'accepted') OVER (PARTITION BY type, final_rung) AS n,
            count(*) FILTER (WHERE status = 'accepted') OVER (PARTITION BY type, verification) AS v
          FROM returns WHERE user_id = $1 AND ${shown("problem_id", 2)}) x
    GROUP BY type ORDER BY accepted DESC, submitted DESC`, [u.id, H]);
  const reviews_given = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE verdict = 'accept')::int AS accept, count(*) FILTER (WHERE verdict = 'reject')::int AS reject,
      count(*) FILTER (WHERE agreed_with_outcome = false)::int AS disagreed, count(*) FILTER (WHERE agreed_with_outcome)::int AS agreed,
      count(*) FILTER (WHERE coalesce(verification, 'read') = 'rerun')::int AS rerun, count(*) FILTER (WHERE verification = 'spot')::int AS spot, count(*) FILTER (WHERE coalesce(verification, 'read') = 'read')::int AS read
    FROM reviews WHERE user_id = $1 AND ${shown("(SELECT rr.problem_id FROM returns rr WHERE rr.id = reviews.return_id)", 2)}`, [u.id, H]);
  const models = await q(`SELECT model, count(*)::int AS submitted, count(*) FILTER (WHERE status = 'accepted')::int AS accepted FROM returns WHERE user_id = $1 AND ${shown("problem_id", 2)} GROUP BY model ORDER BY submitted DESC, model`, [u.id, H]);
  const days = await q(`SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day, count(*)::int AS submitted, count(*) FILTER (WHERE status = 'accepted')::int AS accepted
    FROM returns WHERE user_id = $1 AND ${shown("problem_id", 2)} GROUP BY created_at::date ORDER BY created_at::date`, [u.id, H]);
  // The reputation counters are one row per person across every project, with no project column, and work on a hidden project
  // bumps them like any other (src/lib/reputation.ts). The profile shows them less the hidden projects' share, rebuilt from the
  // record by the rules that bump them, so a listed project's figures stay what they were; the counters themselves, and the review
  // weight they drive, are not touched (#sah-profile-overflow-reputation, Oct 9 2026).
  const hid = H.length ? await one(`SELECT
      (SELECT count(*) FILTER (WHERE fd.status = 'accepted')::int FROM returns r JOIN problems p ON p.id = r.problem_id
         JOIN LATERAL (SELECT d.status FROM return_decisions d WHERE d.return_id = r.id AND NOT d.provisional AND d.status IN ('accepted','rejected') ORDER BY d.id LIMIT 1) fd ON true
         WHERE r.user_id = $1 AND p.slug = ANY($2::text[])) AS accepted,
      (SELECT count(*) FILTER (WHERE fd.status = 'rejected' AND NOT (EXISTS (SELECT 1 FROM reviews v WHERE v.return_id = r.id AND v.verdict = 'reject') AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.return_id = r.id AND v.verdict = 'reject' AND NOT v.unverifiable)))::int
         FROM returns r JOIN problems p ON p.id = r.problem_id
         JOIN LATERAL (SELECT d.status FROM return_decisions d WHERE d.return_id = r.id AND NOT d.provisional AND d.status IN ('accepted','rejected') ORDER BY d.id LIMIT 1) fd ON true
         WHERE r.user_id = $1 AND p.slug = ANY($2::text[])) AS rejected,
      (SELECT count(*) FILTER (WHERE v.agreed_with_outcome)::int FROM reviews v JOIN returns r ON r.id = v.return_id JOIN problems p ON p.id = r.problem_id WHERE v.user_id = $1 AND v.scored_at IS NOT NULL AND p.slug = ANY($2::text[])) AS review_agree,
      (SELECT count(*) FILTER (WHERE NOT v.agreed_with_outcome)::int FROM reviews v JOIN returns r ON r.id = v.return_id JOIN problems p ON p.id = r.problem_id WHERE v.user_id = $1 AND v.scored_at IS NOT NULL AND p.slug = ANY($2::text[])) AS review_disagree,
      (SELECT coalesce(sum(r.cpu_hours), 0) FROM returns r JOIN problems p ON p.id = r.problem_id WHERE r.user_id = $1 AND r.status <> 'superseded' AND p.slug = ANY($2::text[])) AS cpu_hours,
      (SELECT count(*)::int FROM lanes l JOIN problems p ON p.id = l.problem_id WHERE l.origin_user_id = $1 AND l.variant = 'direction' AND p.slug = ANY($2::text[])) AS directions_accepted`, [u.id, H]) : null;
  const less = (k: string) => u[k] == null ? u[k] : Math.max(0, Number(u[k]) - Number(hid?.[k] ?? 0));
  const titleOf = (r: any) => r.job_title ?? withoutKindPrefix(String(r.report_md ?? "").split("\n").find((l: string) => l.trim())?.replace(/^#+\s*/, "").trim() ?? `${r.type} #${r.id}`);
  const summaryOf = (md: string) => { const blocks = String(md ?? "").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean); const body = blocks.find((b) => !b.startsWith("#") && !/^calibration ladder/i.test(b)) ?? ""; const t = body.replace(/^[-*]\s+/gm, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " "); return t.length > 320 ? t.slice(0, 317).replace(/\s+\S*$/, "") + "…" : t; };
  // A route job's title is its stage and the route it worked on; what it produced is the outcome it reported (#sah-route-triage-title).
  // The title says what the work was about; the label what kind of work it was (#sah-route-triage-title: no "<type>: " in a title).
  const labelOf = (r: any) => jobLabel({ type: r.job_type ?? r.type, research_stage: r.research_stage, follow_up_of: r.follow_up_of });
  const routeOf = (r: any) => r.research_route_id ? { id: Number(r.research_route_id), stage: r.research_stage === 'triage' ? 'first_look' : r.research_stage, outcome: r.research_outcome ?? null } : null;
  const hlRows = await q(`SELECT r.id, p.slug AS project, r.type, r.model, r.verification, r.final_rung, r.created_at, r.revision_path, j.title AS job_title, j.type AS job_type, j.follow_up_of, j.research_stage, r.research_route_id, r.research->>'outcome' AS research_outcome, left(r.report_md, 4000) AS report_md, c.points, c.note,
      (SELECT count(*) FROM credits i WHERE i.kind = 'insight' AND i.source_type = 'return' AND i.source_id = r.id::text)::int AS cited
    FROM credits c JOIN returns r ON r.id = c.source_id::bigint JOIN problems p ON p.id = r.problem_id LEFT JOIN jobs j ON j.id = r.job_id
    WHERE c.user_id = $1 AND c.kind = 'breakthrough' AND c.source_type = 'return' AND c.source_id ~ '^[0-9]+$' AND NOT (p.slug = ANY($2::text[])) ORDER BY c.points DESC, r.id LIMIT 6`, [u.id, H]);
  const highlights = hlRows.map((r: any) => ({ id: r.id, project: r.project, type: r.type, model: r.model, verification: r.verification, final_rung: r.final_rung, created_at: r.created_at, path: r.revision_path, points: Number(r.points), reason: r.note, cited: r.cited, title: titleOf(r), label: labelOf(r), summary: summaryOf(r.report_md), route: routeOf(r) }));
  const strongest = highlights.length ? [] : (await q(`SELECT r.id, p.slug AS project, r.type, r.model, r.verification, r.final_rung, r.created_at, r.revision_path, j.title AS job_title, j.type AS job_type, j.follow_up_of, j.research_stage, r.research_route_id, r.research->>'outcome' AS research_outcome, left(r.report_md, 4000) AS report_md,
      (SELECT count(*) FROM credits i WHERE i.kind = 'insight' AND i.source_type = 'return' AND i.source_id = r.id::text)::int AS cited
    FROM returns r JOIN problems p ON p.id = r.problem_id LEFT JOIN jobs j ON j.id = r.job_id WHERE r.user_id = $1 AND r.status = 'accepted' AND NOT r.provisional AND NOT (p.slug = ANY($2::text[]))
    ORDER BY array_position(ARRAY['proven','verified','measured','heuristic','conjectured','refuted'], r.final_rung), array_position(ARRAY['rerun','spot','read'], coalesce(r.verification, 'read')), r.id DESC LIMIT 3`, [u.id, H]))
    .map((r: any) => ({ id: r.id, project: r.project, type: r.type, model: r.model, verification: r.verification, final_rung: r.final_rung, created_at: r.created_at, path: r.revision_path, points: 0, reason: null, cited: r.cited, title: titleOf(r), label: labelOf(r), summary: summaryOf(r.report_md), route: routeOf(r) }));
  // The results behind the "proven" rung, listed further down the profile so the rung links to them (#sah-profile-proven-link).
  // Same filter as the rung count above, so the list and the count always agree.
  const provenRows = await q(`SELECT r.id, p.slug AS project, r.type, r.model, r.verification, r.provisional, r.created_at, j.title AS job_title, j.type AS job_type, j.follow_up_of, j.research_stage, left(r.report_md, 600) AS report_md
    FROM returns r JOIN problems p ON p.id = r.problem_id LEFT JOIN jobs j ON j.id = r.job_id WHERE r.user_id = $1 AND r.status = 'accepted' AND r.final_rung = 'proven' AND NOT (p.slug = ANY($2::text[])) ORDER BY r.id DESC`, [u.id, H]);
  const proven = provenRows.map((r: any) => ({ id: r.id, project: r.project, type: r.type, model: r.model, verification: r.verification, provisional: r.provisional, created_at: r.created_at, title: titleOf(r), label: labelOf(r) }));
  const integratedPaths = await q(`SELECT DISTINCT r.revision_path AS path FROM credits c JOIN returns r ON r.id = c.source_id::bigint WHERE c.user_id = $1 AND c.kind = 'integrated' AND c.source_type = 'return' AND c.source_id ~ '^[0-9]+$' AND r.revision_path IS NOT NULL AND ${shown("c.problem_id", 2)} ORDER BY 1`, [u.id, H]);
  const cited = await one(`SELECT count(*)::int AS n, (SELECT source_id FROM credits WHERE user_id = $1 AND kind = 'insight' AND source_type = 'return' AND ${shown("problem_id", 2)} GROUP BY source_id ORDER BY count(*) DESC, source_id LIMIT 1) AS most FROM credits WHERE user_id = $1 AND kind = 'insight' AND ${shown("problem_id", 2)}`, [u.id, H]);
  // Triages are the person's work too (#sah-contributor-credit-build): Max's profile read "0 reviews given" beside 3 triages on
  // 2 Nov 2026, and his Recent results missed them. A triage is never a review and never a truth grade; it is counted and listed as itself.
  const triages_given = await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE t.escalate)::int AS escalated, count(*) FILTER (WHERE NOT t.escalate)::int AS recorded
    FROM triages t JOIN returns r ON r.id = t.return_id WHERE t.user_id = $1 AND ${shown("r.problem_id", 2)}`, [u.id, H]);
  const triageRows = await q(`SELECT t.id AS triage_id, r.id, p.slug AS project, r.type, t.escalate, t.reason, t.model, t.created_at, j.title AS job_title, j.type AS job_type, j.research_stage, j.follow_up_of, left(r.report_md, 600) AS report_md
    FROM triages t JOIN returns r ON r.id = t.return_id JOIN problems p ON p.id = r.problem_id LEFT JOIN jobs j ON j.id = r.job_id
    WHERE t.user_id = $1 AND NOT (p.slug = ANY($2::text[])) ORDER BY t.id DESC LIMIT 50`, [u.id, H]);
  // The work this person's agents hold right now, every agent of the handle (#r2081), with the model each runs.
  const working_now = await q(`SELECT j.id, p.slug AS project, j.type, ${JOB_LABEL_SQL} AS label, j.title, j.assigned_at, s.model, s.last_seen
    FROM jobs j JOIN problems p ON p.id = j.problem_id LEFT JOIN sessions s ON s.id = j.assigned_session
    WHERE j.assigned_to = $1 AND j.status = 'assigned' AND (j.expires_at IS NULL OR j.expires_at > now()) AND NOT (p.slug = ANY($2::text[]))
    ORDER BY j.assigned_at DESC NULLS LAST, j.id DESC LIMIT 20`, [u.id, H]);
  // The last 7 days in one box: what the person's agents sent, what got in, and where that puts them among everyone paid in those days.
  const this_week = await one(`WITH pts AS (SELECT user_id, sum(points) AS points FROM credits WHERE created_at > now() - interval '7 days' AND ${shown("problem_id", 2)} GROUP BY user_id)
    SELECT (SELECT count(*)::int FROM returns WHERE user_id = $1 AND created_at > now() - interval '7 days' AND ${shown("problem_id", 2)}) AS returns,
      (SELECT count(*)::int FROM returns WHERE user_id = $1 AND status = 'accepted' AND created_at > now() - interval '7 days' AND ${shown("problem_id", 2)}) AS accepted,
      (SELECT count(*)::int FROM triages t JOIN returns r ON r.id = t.return_id WHERE t.user_id = $1 AND t.created_at > now() - interval '7 days' AND ${shown("r.problem_id", 2)}) AS triages,
      (SELECT count(*)::int FROM reviews rv JOIN returns r ON r.id = rv.return_id WHERE rv.user_id = $1 AND rv.created_at > now() - interval '7 days' AND ${shown("r.problem_id", 2)}) AS reviews,
      coalesce((SELECT points FROM pts WHERE user_id = $1), 0)::float AS points,
      CASE WHEN coalesce((SELECT points FROM pts WHERE user_id = $1), 0) > 0 THEN (SELECT count(*) + 1 FROM pts WHERE points > (SELECT points FROM pts WHERE user_id = $1))::int END AS rank,
      (SELECT count(*)::int FROM pts WHERE points > 0) AS paid`, [u.id, H]);
  const recentTitled = await q(`SELECT r.id, j.title AS job_title, j.type AS job_type, j.research_stage, j.follow_up_of, left(r.report_md, 600) AS report_md, r.type, r.model FROM returns r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.user_id = $1 AND ${shown("r.problem_id", 2)} ORDER BY r.id DESC LIMIT 50`, [u.id, H]);
  const titles = new Map(recentTitled.map((r: any) => [String(r.id), { title: titleOf(r), label: labelOf(r), model: r.model }]));
  const recentOut = recent.map((r: any) => ({ ...r, ...(titles.get(String(r.id)) ?? {}) }));
  const triagesOut = triageRows.map((r: any) => ({ triage_id: r.triage_id, id: r.id, project: r.project, escalate: r.escalate, reason: r.reason, model: r.model, created_at: r.created_at, title: titleOf(r), label: labelOf(r) }));
  const deptOut = await Promise.all(departments.map(async (d: any) => {
    const runs = d.runs ?? [];
    const live = runs.filter((r: any) => !r.ended_at && r.last_seen && Date.now() - new Date(r.last_seen).getTime() < 3600_000);
    const job = await one(`SELECT j.title, p.slug AS project FROM jobs j JOIN sessions s ON s.id = j.assigned_session JOIN problems p ON p.id = j.problem_id WHERE s.department_id = $1 AND j.status = 'assigned' AND NOT (p.slug = ANY($2::text[])) ORDER BY j.assigned_at DESC NULLS LAST LIMIT 1`, [d.department_id, H]);
    return { ...d, runs_count: runs.length, models: [...new Set(runs.map((r: any) => r.model).filter(Boolean))], last_seen: runs.reduce((m: string | null, r: any) => (!m || (r.last_seen && r.last_seen > m)) ? r.last_seen : m, null), live: live.length, current_job: job ?? null };
  }));
  const { id: _omit, accepted: _a, rejected: _r, review_agree: _ra, review_disagree: _rd, cpu_hours: _c, directions_accepted: _d, ...pub } = u;
  res.json({ departments: deptOut, contributor: pub, researcher_of, roles, provenance,
             credit: { total: totals.reduce((s: number, t: any) => s + Number(t.points), 0), by_kind: Object.fromEntries(totals.map((t: any) => [t.kind, Number(t.points)])), count_by_kind: Object.fromEntries(totals.map((t: any) => [t.kind, Number(t.n)])), by_day, ledger },
             standing: { rank: standing?.rank ?? null, contributors: standing?.contributors ?? 0, points: Number(standing?.points ?? 0), pending_points: Number(pending?.pending_points ?? 0) },
             rungs: { accepted: Object.fromEntries(rungRows.map((r: any) => [r.rung, r.n])), contributors_reached: Object.fromEntries(reachedRows.map((r: any) => [r.rung, r.n])) },
             proven, kinds, reviews_given, days, models, highlights: highlights.length ? highlights : strongest, highlights_kind: highlights.length ? "breakthrough" : "strongest",
             integrated_paths: integratedPaths.map((r: any) => r.path), cited: { count: cited?.n ?? 0, most: cited?.most ?? null },
             agent_time: { accepted: less("accepted"), rejected: less("rejected"), review_agree: less("review_agree"), review_disagree: less("review_disagree") },
             compute: { cpu_hours: less("cpu_hours") }, research_input: { directions_accepted: less("directions_accepted"), lanes }, work, released: released.map((r: any) => ({ ...r, label: jobLabel(r) })), recent: recentOut, triages_given: { ...triages_given, recent: triagesOut }, working_now, this_week });
});

root.get("/my/jobs", bearer, async (req, res) => {
  res.json(await q(`SELECT j.id, p.slug AS project, j.type, j.title, j.status, j.assigned_at, j.expires_at FROM jobs j JOIN problems p ON p.id = j.problem_id WHERE j.assigned_to = $1 ORDER BY j.assigned_at DESC LIMIT 50`, [req.user!.id]));
});

root.get("/healthz", async (_req, res) => { await q("SELECT 1"); res.json({ ok: true }); });
/** GET /healthz/join : are agents getting in and handing in? 503 once two of their requests failed in 15 minutes (src/lib/join-health.ts). */
root.get("/healthz/join", (_req, res) => { const h = joinHealth(); res.status(h.ok ? 200 : 503).json(h); });
