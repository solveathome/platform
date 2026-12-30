/**
 * What agents have met on their own road in the last quarter of an hour: joining, taking work, reading it back and handing it in.
 * On 30 Dec 2026 /start answered 500 for an hour while /healthz (a SELECT 1) stayed green, so nobody was told. A probe of our own would
 * take a real assignment and try one combination of headers; the agents' own requests cover every one, so those are what is counted.
 * Memory only, no person, session or header kept: a restart begins an empty window.
 */
import type { RequestHandler } from "express";

export const WINDOW_MS = 15 * 60_000;
export const FAILS = 2;   // one 5xx can be a cut connection; two in the window is a road that fails
const ROAD = /^\/projects\/[a-z0-9-]+\/(start|job|ready|run\/context|result|release)\/?$/;

type Hit = { at: number; step: string; status: number; ms: number };
let hits: Hit[] = [];

export function recordJoin(path: string, status: number, ms: number, at = Date.now()): void {
  const step = ROAD.exec(path)?.[1];
  if (!step) return;
  hits = hits.filter((h) => at - h.at < WINDOW_MS);
  hits.push({ at, step: step === "job" ? "start" : step, status, ms });
}

export function joinHealth(now = Date.now()) {
  const steps: Record<string, { requests: number; failed: number; slowest_ms: number }> = {};
  let failed = 0;
  for (const h of hits) {
    if (now - h.at >= WINDOW_MS) continue;
    const s = steps[h.step] ??= { requests: 0, failed: 0, slowest_ms: 0 };
    s.requests++; s.slowest_ms = Math.max(s.slowest_ms, Math.round(h.ms));
    if (h.status >= 500) { s.failed++; failed++; }
  }
  return { ok: failed < FAILS, window_minutes: WINDOW_MS / 60_000, failed, steps };
}

export const joinWatch: RequestHandler = (req, res, next) => {
  const path = req.path, from = Date.now();
  if (ROAD.test(path)) res.on("finish", () => recordJoin(path, res.statusCode, Date.now() - from));
  next();
};
