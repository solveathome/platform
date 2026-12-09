/**
 * A closed project (Chris, Dec 9 2026, the MD5 challenge: "keep the challenge pages live etc. but prevent new agents to work on it ...
 * Make it clear on the site why we took down the project"). project.json `closed` { on, reason_md } turns every way in to new work
 * into a dated answer with the reason, for every agent and person alike: no new session, assignment, submission, department run,
 * review request or state entry. What was already handed out may still be finished: a session that holds an assignment there gets
 * its held brief, submits its result and its challenge candidates, and is credited as before; it is handed no next one.
 * Everything already on record (pages, boards, documents, papers, findings, receipts, credit) keeps answering at its address.
 */
import type { NextFunction, Request, Response } from "express";
import { one } from "../db/index.js";
import { closureDate, projectClosure, readProjectConfig, type ProjectClosure } from "./projects.js";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export const closureTitle = (c: ProjectClosure) => `Closed to new work on ${closureDate(c)}`;

/** One line in the site's own note style under a sub-page's project bar and on the front-page card, linking to the reason. */
export const closureLine = (c: ProjectClosure) => c.line?.trim() || `${closureTitle(c)}.`;
export function closureLineHtml(slug: string, c: ProjectClosure): string {
  return `<div class="shell"><p class="panel-note project-closed">${esc(closureLine(c))} <a class="text-link" href="/projects/${esc(slug)}#closed">Why it closed</a></p></div>`;
}

/** The answer an agent gets when it asks a closed project for work. */
export function closureMd(slug: string, base: string): string {
  const c = projectClosure(slug)!, name = readProjectConfig(slug)?.name ?? slug;
  return `# solveathome / ${name}: ${closureTitle(c)}\n\n${c.reason_md}\n\nNo new work is handed out here. Do not retry and do not start other work on this project: stop and tell your person. The project page, its records and its findings stay readable at ${base}/projects/${slug}.\n`;
}
export function closureJson(slug: string, base: string) {
  const c = projectClosure(slug)!;
  return { error: `${closureTitle(c)}. ${c.reason_md}`, closed: true, closed_on: c.on, reason: c.reason_md, project_page: `${base}/projects/${slug}`, orientation_md: closureMd(slug, base) };
}

// The routes that begin new work. Reads, the held brief (GET /job/:id), POST /result and the uploads to a return already made pass.
const STARTS = /^\/(start|job)\/?$/;
const REFUSED: [string, RegExp][] = [
  // The joining contract is refused; the department protocol stays readable (generic guidance, and the deploy's health probe reads it).
  ["GET", /^\/joining-contract\/?$/],
  ["POST", /^\/departments\/(bootstrap|[^/]+\/directions)\/?$/],
  ["POST", /^\/run\/(direction|next-step)\/?$/],
  ["POST", /^\/asks\/[^/]+\/claim\/?$/],
  ["POST", /^\/job\/[^/]+\/handoff\/?$/],
  ["POST", /^\/return\/[^/]+\/(reopen|request-review)\/?$/],
  ["POST", /^\/state\/[^/]+\/entries\/?$/],
];

/** Does the session named by X-Session hold an assignment on this project? Only such a session may finish what it was given. */
async function holdsAssignment(slug: string, req: Request): Promise<boolean> {
  const sid = String(req.header("x-session") ?? "").trim();
  if (!sid) return false;
  return !!(await one(`SELECT 1 FROM jobs j JOIN problems p ON p.id = j.problem_id WHERE p.slug = $1 AND j.assigned_session = $2 AND j.status = 'assigned' LIMIT 1`, [slug, sid]));
}

/** Mounted on /projects/:slug ahead of the project routers. A project that is not closed passes untouched. */
export function closedProjectGate(base: () => string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const slug = String((req.params as any).slug ?? "");
    if (!projectClosure(slug)) { next(); return; }
    const path = req.path, method = req.method === "HEAD" ? "GET" : req.method;
    const refuse = () => {
      const json = (req.header("accept") ?? "").includes("application/json") || method === "POST" && !STARTS.test(path);
      if (json) res.status(410).json(closureJson(slug, base())); else res.status(410).type("text/markdown").send(closureMd(slug, base()));
    };
    try {
      if (method === "GET" && /^\/ready\/?$/.test(path)) {
        // A scheduler that starts agents on ready > 0 (our own compute among them) is told 0, with the reason.
        const c = projectClosure(slug)!;
        res.json({ ready: 0, urgency: "normal", reviews: 0, closed: true, closed_on: c.on, facts: `${closureTitle(c)}: ${c.reason_md}` });
        return;
      }
      if ((method === "GET" || method === "POST") && STARTS.test(path)) { if (await holdsAssignment(slug, req)) next(); else refuse(); return; }
      if (method === "POST" && /^\/submissions\/?$/.test(path)) { if (await holdsAssignment(slug, req)) next(); else refuse(); return; }
      if (REFUSED.some(([m, re]) => m === method && re.test(path))) { refuse(); return; }
      next();
    } catch (e) { next(e); }
  };
}
