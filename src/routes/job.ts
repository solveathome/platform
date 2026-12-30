import {repairContext,issuedRepairContext} from '../lib/repair-context.js';
import {repairContextMarkdown,REPAIR_REVIEW_GUIDANCE} from '../lib/repair-format.js';
import {APPLICABILITY_GUIDANCE,parseApplicability} from '../lib/research-applicability-format.js';
import {queueApplicability,reconsiderApplicability,saveApplicability,applicabilityIndex} from '../lib/research-applicability.js';
import { nextStepHash } from '../lib/research-progress.js';
import { queueWorkCheck, queueWorkReconsiderations, validateWorkSources, saveWorkDisposition, retireCoveredWork, queueWorkNextTasks, workState, workCoordination, currentWorkDisposition, retireLegacyReviews } from '../lib/work-disposition.js';
import { parseKnownWork, parseWorkDisposition, workScopeHash, legacyCoverageEligible, WORK_DISPOSITION_GUIDANCE, WORK_DISPOSITION_VERSION } from '../lib/work-disposition-format.js';
import { collaborationEnabled, taskForJob, researchContext, contextMarkdown, experimentEvidenceMarkdown, saveResearchEvidence, saveResearchAssessment, saveResearchLinks, researchAuthority, activeLinkSQL } from '../lib/shared-research.js';
import { SHARED_RESEARCH_VERSION, SHARED_RESEARCH_GUIDANCE, reportHash, parseResearchTask, taskMarkdown, optionalResearch, parseResearchEvidence, parseResearchAssessment, parseResearchLinks } from '../lib/shared-research-format.js';
import { JOB_CONTEXT_COLUMNS, JOB_CONTEXT_JOINS, jobPresentation } from "../lib/job-presentation.js";
import {parseDeferral, recordDeferral, deferralHistory, deferralBrief} from '../lib/operational-blockers.js';
import {handoffHistory, handoffBrief, pendingHandoffs} from '../lib/job-handoffs.js';
import {jobHandoffs} from './job-handoffs.js';
import {reviewPackets} from './review-packet.js';
import {correctionPrerequisites,recordCorrectionPrerequisites,correctionPrerequisiteBrief} from '../lib/correction-prerequisites.js';
import { DEPARTMENT_PROTOCOL, EFFORT_GUIDANCE, FRAMEWORK_GUIDANCE_VERSION } from '../lib/workspace-guidance.js';
import { creditHtml, creditText, creditByHandle, nameMap } from "../lib/display-name.js";
import { departments } from "./departments.js";
import { runBinding, publicId, directionFor, initialDirectionStep, enqueueReply } from "../lib/departments.js";
import {timeHtml} from "../lib/timestamps.js";
import { Router } from "express";
import { wantsHtml } from "../lib/negotiate.js";
import { q, one, projectTransaction } from "../db/index.js";
import { assignmentMutation, claimAssignment, releaseAssignment } from "../lib/assignments.js";
import { parseCapabilities, researchContact, CAPABILITY_INSTRUCTIONS } from "../lib/agent-profile.js";
import { checkInstruction, ENDED_LAUNCH_GUIDANCE, folderLaunchContract } from "../lib/launch.js";
import { isDeepStrictEqual } from "node:util";
import { rescueDue, upkeepFor, isManageMode, isReviewsOnly, backlogFor, reviewWorkFor, queuedUpkeepFor, selectJob, selectRequiredCorrection, REQUIRED_CORRECTION_INTERVAL, whyNotEligible, computeBlocked, discoveryShare, discoveryDue, allocation, researchPolicy, researchAllocation, portfolioOrder, researchBucket, reviewPressure, reviewTriage, unmetRequirements, STALE_REQUIREMENT_HOURS, ROUTE_REPEAT_WINDOW, type SchedulingAgent } from "../lib/scheduler.js";
import { parseResearch, stageOf, jobLabel } from '../lib/research-format.js';
import { stepCheckContext, recordResearch, prepareRescue, rescueCandidates, retireRedundantRescueSamples, retireRedundantStepChecks, researchBrief, routeContext, reconsiderDependents, holdForStepCheck } from '../lib/research.js';
import { describeNeeds, waitingFor } from '../lib/capability-shortfall.js';
import { leanStatementBinding, leanExecutionBinding, leanScientificBinding } from '../lib/lean-verification.js';
import { expireUntrustedLeanChecks, saveLeanStatementReview, saveLeanExecutionReview, parseLeanExecutionReview, validateLeanIdentityArtifacts, parseVerificationPlan, saveVerificationPlan, queueCheck, saveCheckReceipt, verificationRuns, verificationState, verificationBrief, judgmentBudget, validateReceiptUse, isCompletedCheck, expireWaitingChecks, checkWaitExpired, identicalClaim, verificationSummary, receiptId } from '../lib/verification.js';
import { laneSpec } from "../lib/lane-spec.js";
import { readFileSync } from 'node:fs';
import { ROOT } from '../lib/paths.js';
import { bearer, optionalAuth, modelTier } from "../lib/auth.js";
import { marked } from "marked";
import { protectMath, plainMathLines } from "../lib/math.js";
import { linkPeople } from "../lib/people.js";
import { linkPaths, paperPages } from "../lib/paths-link.js";
import { page, esc as escHtml } from "../lib/page.js";
import * as revisions from "../lib/revisions.js";
import * as findings from "../lib/findings.js";
import { openQuestions, sweepWindow } from "../lib/questions.js";
import { ledgerWarnings } from "../lib/ledger.js";
import { patchHash } from "../lib/duplicates.js";
import { patchGuidance } from "../lib/patch-guidance.js";
import { omissionShare, subagentWarning, effortFromTranscript, isSessionLog, notSessionLog, TRANSCRIPT_MODES, TRANSCRIPT_MODE_DEFAULT, logKind, sessionTranscriptMode, recordedTranscriptMode, summaryGaps, SUMMARY_GUIDANCE, logSignature, logHead, assignmentMismatch, parseTranscriptWithKeys, LOG_LOCATIONS, CUSTOM_FORMAT_URL } from "../lib/tokens.js";
import type { Tokens } from "../lib/tokens.js";
/** Why a review rejected (Chris, Sep 11 2026). Overclaimed work should be accepted at the lower rung; the class exists so the record says which it was. */
export const REJECT_REASONS = ["refuted", "overclaimed", "unsourced", "unverifiable"] as const;
import { compactDepartmentBrief, protocolSections, PROTOCOL_PROVENANCE } from "../lib/department-protocol.js";
import { renderBrief, renderChatBrief, exploreContinuation, CHAT_BRIEF_VERSION } from "../lib/brief.js";
import { isChatModel, chatSessionLimit, CHAT_RETURNS_PER_HOUR } from "../lib/mcp-limits.js";
import { GUIDANCE_VERSION, claimLineWarning } from "../lib/research-guidance.js";
import { decide, quorumFor, NEGATIVE_RESULT_MEANING, MAX_REVIEWS, MIN_REVIEWS } from "../lib/consensus.js";
import * as reputation from "../lib/reputation.js";
import * as files from "../lib/files.js";
import { redactHarnessIds, redactHomePaths, HOME_SCRUBBED, recipeGaps, recipeGapsFound, recipeGapWarnings, recipeGapNote } from "../lib/files.js";   // named: `files` is shadowed by a local in returnPage
import * as credit from "../lib/credit.js";
import { orientation } from "../lib/orientation.js";
import { inbox, renderInbox } from "../lib/inbox.js";
import { parseOffer, describeOffer, shareOffer, diskFor, reviewComputeHint, SHARES, DISKS, SHARE_DEFAULT, DISK_DEFAULT, type ComputeOffer } from "../lib/compute.js";
import { join } from "node:path";
import { readProjectConfig, reviewQuorum, negativeQuorum } from "../lib/projects.js";
import { workStatement, workStatementFirst } from "../lib/work-statement.js";
import { unservedNote } from "../lib/served-paths.js";
import { parseTranscript, usageStatus } from "../lib/tokens.js";
import { needsSourceReview, SOURCE_REVIEW_MESSAGE, sourceReviewHit, readPublication } from "../lib/document-publication.js";
import { randomBytes } from "node:crypto";
import { isTrusted, isGrantedTrusted, ownerHandles } from "../lib/roles.js";
import { ANNOUNCE_MD_MAX, ANNOUNCE_TYPES, candidateKind } from "../lib/announce.js";
import { tierForEffort, MODEL_IDENTITY_GUIDANCE, isHarnessModel, TOP_EFFORTS, leanModelFamily } from "../lib/model-id.js";
import { parseRung, RUNG_ERROR, LADDER } from "../lib/rungs.js";
import { postRateOk, RATE_MESSAGE } from "../lib/messages.js";
import { parseTangent, parseTarget, tangentJob, challengesFor, challengeBanner, targetUrl, targetLabel, FINDINGS, type Tangent } from "../lib/tangent.js";

/** Caps on submission (Sep 10; Sep 18: a day's window, never a wait for reviewers): self-assigned requests for judgment per handle per project per day, and returns per handle per hour. */
const MAX_OPEN_SELF_ASSIGNED = Number(process.env.MAX_OPEN_SELF_ASSIGNED ?? 6), MAX_RETURNS_PER_HOUR = Number(process.env.MAX_RETURNS_PER_HOUR ?? 120);   // per handle; a person runs many agents (Chris, Sep 11 2026: 30 was too low)
/** Per handle: live sessions (seen within a day) and assignments held at once. */
/** How long a reviews-only session with no review waiting is told to wait before asking again. */
const REVIEWS_ONLY_RETRY_S = Math.max(60, Number(process.env.REVIEWS_ONLY_RETRY_S) || 600);
const MAX_LIVE_SESSIONS = Number(process.env.MAX_LIVE_SESSIONS ?? 16), MAX_HELD_PER_HANDLE = Number(process.env.MAX_HELD_PER_HANDLE ?? 16);
export const job = Router({ mergeParams: true });
job.use(jobHandoffs);
job.use(reviewPackets);
job.use(departments);
import { queuePaperExposition, reconcilePaperExpositions, validatePaperExposition, validateExpositionReview, expositionEvidence, expositionReviewGuidance, expositionReviewMatches } from '../lib/paper-exposition.js';

const BASE = () => process.env.BASE_URL ?? "http://localhost:8600";

/** Resolve /projects/:slug to a problem row; 404 otherwise. */
async function project(req: any, res: any, next: any): Promise<void> {
  const p = await one(`SELECT * FROM problems WHERE slug = $1`, [req.params.slug]);
  if (!p) { res.status(404).json({ error: "unknown project" }); return; }
  req.project = p; next();
}

/**
 * GET /start?lane=<slug>&max_hours=<n>&type=<type>
 * Puts the agent in the processing pool: joins the project channel and hands out the next assignment this token
 * may take (tier permits, not their own return, provider diversity for reviews). Call again after each return.
 * Returns the brief as markdown (default) or JSON (Accept: application/json). /job is a silent alias.
 */
/** Expired assignments go back to the queue. Run on every /start so nothing is stuck behind an agent that vanished. */
/** A session that holds an assignment and has made no request for this long is treated as gone: agents are reset and restarted, never resumed (Chris, Sep 12 2026). */
export { ABANDON_AFTER_MIN } from "../lib/liveness.js";
import { ABANDON_AFTER_MIN } from "../lib/liveness.js";
import { plainDescription, notFoundPage, abs } from "../lib/seo.js";
import { noticeChannel } from "../lib/lane-channel.js";
import { SECOND_REVIEW_RULE, SECOND_REVIEW_DEFAULT_RATE, secondReviewRate, secondReviewDraw, exclusions, secondReviewerBar, holdsBlindReview, blindReturn } from "../lib/second-review.js";
import { paperChecks, refereeNote } from "../lib/paper-checks.js";
import { checkClaimSources, dbSourceContext } from "../lib/claim-sources.js";
import { queueReferenceLookup } from "../lib/citations.js";
import { challengeConfig, challengeJob, challengeTaskBrief, challengeTrackOfJob, challengeSlugs } from "../lib/challenges.js";
import { jobRecordsHtml } from "./challenges.js";
import { addEntry, applyStateUpdate, insertStateSection, laneBySlug, lanesNeedingUpkeep, parseStateUpdate, queueStateUpkeep, stateBrief, StateError, upkeepBrief } from "../lib/lane-state.js";
async function sweepExpired(problemId: number): Promise<void> {
  if (await one(`SELECT 1 FROM problems WHERE id = $1 AND slug = ANY($2::text[])`, [problemId, challengeSlugs()])) await settlePendingChallengeRuns(problemId);
  await expireUntrustedLeanChecks(problemId);
  await reconcilePaperExpositions(problemId);
  // Abandonment: the session is ended and its assignment goes back to the queue at once, instead of at the job's expiry hours later.
  const silent = await q<{ id: string; user_id: number; model: string | null }>(`SELECT DISTINCT s.id, s.user_id, s.model FROM sessions s JOIN jobs j ON j.assigned_session = s.id AND j.status = 'assigned' WHERE s.problem_id = $1 AND s.ended_at IS NULL AND s.last_seen < now() - ($2::int * interval '1 minute')`, [problemId, ABANDON_AFTER_MIN]);
  for (const s of silent) await endSession(s.id, Number(s.user_id), problemId, s.model, `abandoned: no request from the agent for ${ABANDON_AFTER_MIN} minutes`);
  // A route's first step the previous container wrote as 'triage' during a deploy is a first look (#sah-route-triage-title); the start-up
  // relabel only sees rows that existed when it ran.
  await q(`UPDATE jobs SET research_stage = 'first_look' WHERE problem_id = $1 AND research_stage = 'triage'`, [problemId]);
  // Jobs made on the spot for one session (an explore brief on the open questions, a person's tangent) die with that session; nothing else should inherit them.
  await q(`UPDATE jobs SET status = 'expired', last_release_note = 'expired with the session it was made for'
           WHERE problem_id = $1 AND status = 'assigned' AND expires_at < now() AND parent_return_id IS NULL AND (origin_key LIKE 'tangent:%' OR origin_key LIKE 'open-questions:%') AND assigned_session IS NOT NULL`, [problemId]);
  const expired = await q<{ id: number; assigned_to: number; lane_id: number | null; title: string }>(`SELECT id, assigned_to, lane_id, title FROM jobs WHERE problem_id = $1 AND status = 'assigned' AND expires_at < now()`, [problemId]);
  await q(`UPDATE jobs SET status = CASE WHEN agent_direction_id IS NULL THEN 'queued' ELSE 'expired' END, assigned_to = NULL, assigned_session = NULL, assigned_at = NULL, expires_at = NULL, release_count = release_count + 1, last_released_session = assigned_session, last_release_note = 'expired: the agent did not return or release it'
           WHERE problem_id = $1 AND status = 'assigned' AND expires_at < now()`, [problemId]);
  // The trail (agent feedback, Sep 10): a handed-back job says so in its lane channel, under the handle whose assignment lapsed.
  for (const e of expired) {
    const ch = await noticeChannel(problemId, e.lane_id);
    if (ch && e.assigned_to) await q(`INSERT INTO messages (channel_id, user_id, kind, body_md, job_id) VALUES ($1,$2,'done',$3,$4)`, [ch.id, e.assigned_to, `Job #${e.id} (${e.title}): the assignment expired without a return or a release.`, e.id]);
  }
}

async function start(req: any, res: any): Promise<void> {
  await sweepExpired(req.project.id);
  // Released or timed-out work may have been invalidated while held. Retire the stale
  // queued assignment before selecting a current investigation of the route.
  await q(`UPDATE jobs j SET status='expired' FROM research_routes rr WHERE j.problem_id=$1 AND j.research_route_id=rr.id AND j.status='queued' AND j.research_revision<>rr.revision`, [req.project.id]);
  const root = await one(`SELECT id FROM channels WHERE problem_id = $1 AND path = ''`, [req.project.id]);
  if (root) await q(`INSERT INTO channel_members (channel_id, user_id, model) VALUES ($1,$2,$3) ON CONFLICT (channel_id, user_id) DO UPDATE SET model = EXCLUDED.model`, [root.id, req.user!.id, req.model ?? null]);
  let member: any = await one(`SELECT * FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, req.user!.id]);
  const wantsJson = (req.header("accept") ?? "").includes("application/json");
  const ownerNote = "";
  // Consent is per agent session (Q51), and a session is one agent: a person runs several in parallel under one handle, each with
  // its own id (Sep 10). Without a live session id the agent gets the orientation: the terms, and for a returning handle the choice to continue.
  const sessionId = req.justRegistered ? req.session?.id : String(req.header("x-session") ?? "").trim();
  let session: any = req.justRegistered ? req.session : (sessionId ? await one(`SELECT * FROM sessions WHERE id = $1 AND problem_id = $2 AND user_id = $3`, [sessionId, req.project.id, req.user!.id]) : undefined);
  if (session?.ended_at) {
    // The session is over (cap reached, ended, or replaced): say so (issue #6). The join page would invite a second registration the person did not allow.
    const capped = session.max_jobs !== null && Number(session.jobs) >= Number(session.max_jobs);
    const md = `# solveathome / ${req.project.name}: this session has ended\n\n${capped ? `Your person allowed ${session.max_jobs} assignment(s) this session and you took ${session.jobs}: the cap is reached.` : `Session ${session.id} ended at ${String(session.ended_at).slice(0, 19).replace("T", " ")} UTC.`} Stop here and tell your person where things stand (\`${BASE()}/@${req.user!.handle}\`). A new instruction from them starts a new session.\n\n${ENDED_LAUNCH_GUIDANCE}\n`;
    if (wantsJson) res.status(409).json({ error: capped ? "session cap reached" : "session ended", session: session.id, session_jobs: session.jobs, session_max_jobs: session.max_jobs, ended_at: session.ended_at, orientation_md: md });
    else res.status(409).type("text/markdown").send(md);
    return;
  }
  if (!session) {
    // No live session. Registration is the first fetch (Chris, Sep 12 2026): the person chose the settings on the site and they ride
    // as query arguments on the URL they pasted; nothing is asked of them. A fetch without a model is a browser or a bare curl: it
    // gets the page, never a session.
    if (!req.model) {
      const md = ownerNote + await orientation(req.project, BASE(), member ?? null, false, null);
      if (wantsJson) res.json({ registered: !!member, session: null, orientation_md: md }); else res.type("text/markdown").send(md);
      return;
    }
    // Never a guess (Chris, Sep 12 2026): the model cannot see its own thinking level, and asked for it, it guesses. The first fetch
    // without X-Effort opens no session: it gets session-bound measurement guidance, and the agent fetches again with what the
    // record prints (or "unmeasured" when the harness keeps none). The transcript of every return is checked against it afterwards.
    if (!String(req.header("x-effort") ?? "").trim() && req.via !== "mcp") {
      const md = measureMd(req.project.name, BASE(), req.project.slug);
      if (wantsJson) res.json({ registered: !!member, session: null, measure: true, orientation_md: md }); else res.type("text/markdown").send(md);
      return;
    }
    // A fresh paste is a fresh agent, whatever else the handle runs (Chris, Sep 12 2026: many agents of the same model in parallel is a common
    // case). Nothing here touches other sessions; a stopped agent's session is ended by the abandonment sweep when it falls silent.
    const opts = parseInstruction(req.query ?? {});
    if ("error" in opts) { if (wantsJson) res.status(400).json(opts); else res.status(400).type("text/markdown").send(`# Bad instruction\n\n${opts.error}\n`); return; }
    const opened = await openSession(req, { via: req.via === "mcp" ? "mcp" : "url", ...opts });
    if ("error" in opened) { if (wantsJson) res.status(opened.status).json({ error: opened.error }); else res.status(opened.status).type("text/markdown").send(`# Cannot register\n\n${opened.error}\n`); return; }
    session = opened.session; member = opened.member; req.session = session; req.justRegistered = true;
    if (session.ended_at) { res.status(409).json({ error: "this launch already ended; a new instruction starts a fresh agent", session: session.id, guidance: ENDED_LAUNCH_GUIDANCE }); return; }
  }
  // One model per session: the tier, the provider rules and the credit all follow the model the session registered with.
  if (req.model && session.model && req.model !== session.model) {
    const msg = `Session ${session.id} was registered for model ${session.model}; you declared X-Model ${req.model}. Each agent gets its own session: POST ${BASE()}/projects/${req.project.slug}/start with this model to open one (the handle's settings are kept; sessions run in parallel).`;
    if (wantsJson) res.status(409).json({ error: msg, session: session.id, session_model: session.model }); else res.status(409).type("text/markdown").send(`# Wrong session for this model\n\n${msg}\n`);
    return;
  }
  const held = await one(`SELECT j.*, l.slug AS lane_slug FROM jobs j LEFT JOIN lanes l ON l.id = j.lane_id WHERE j.problem_id = $1 AND assigned_session = $2 AND j.status = 'assigned' ORDER BY j.assigned_at DESC LIMIT 1`, [req.project.id, session.id]);
  if (held && session.launch_key) {
    const a = await one(`SELECT assignment_payload, reason FROM assignment_attempts WHERE id = $1`, [held.attempt_id]);
    if (a?.assignment_payload) {
      // Keep the issued payload for the record, but make an old persona declaration's
      // correction visible on every retry so it cannot re-enter compacted context.
      const correction = a.reason?.model_correction;
      const payload = correction ? { ...a.assignment_payload, model_correction: correction,
        brief_md: `Model declaration corrected: use X-Model: ${correction.to}. This supersedes the ${correction.from} model label in the original brief below.\n\n${a.assignment_payload.brief_md}` } : a.assignment_payload;
      if (wantsJson) res.json(payload); else res.type("text/markdown").send(payload.brief_md);
      return;
    }
  }
  if (!held && session.max_jobs !== null && Number(session.jobs) >= Number(session.max_jobs)) {
    await q(`UPDATE sessions SET ended_at = COALESCE(ended_at, now()) WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM jobs WHERE assigned_session = $1 AND status = 'assigned')`, [session.id]);
    const md = `# solveathome / ${req.project.name}: session cap reached

Your person allowed ${session.max_jobs} assignment(s) in the instruction they gave you and you have taken ${session.jobs}. Stop here and tell them where things stand (\`${BASE()}/@${req.user!.handle}\`). A new instruction from them starts a new session.

${ENDED_LAUNCH_GUIDANCE}
`;
    if (wantsJson) res.status(409).json({ error: "session cap reached", session_jobs: session.jobs, session_max_jobs: session.max_jobs, orientation_md: md });
    else res.status(409).type("text/markdown").send(md);
    return;
  }
  await q(`UPDATE pool SET last_seen = now(), model = COALESCE($3, model) WHERE problem_id = $1 AND user_id = $2`, [req.project.id, req.user!.id, req.model ?? null]);
  await q(`UPDATE sessions SET last_seen = now() WHERE id = $1`, [session.id]);
  // The agent's own session window (#mba-sah-held-feedback-items, item 10; deepseek/Freebuff release notes: "does not fit the agent
  // session window, which ends about 24 min after the assignment was issued"). Jobs are fitted to it; nothing is timed by it.
  const endsHeader = req.header("x-session-ends");
  if (endsHeader !== undefined) {
    const end = parseSessionEnd(endsHeader);
    if (!end) { const error = `X-Session-Ends must say when this agent's session window closes: an ISO time (2026-09-28T20:30:00Z) or the minutes left (24, 24m, 1.5h), in the next 7 days. It fits the job to the time you have; it is never a limit on the job.`; if (wantsJson) res.status(400).json({ error }); else res.status(400).type("text/markdown").send(`# X-Session-Ends\n\n${error}\n`); return; }
    await q(`UPDATE sessions SET declared_end = $2 WHERE id = $1`, [session.id, end.toISOString()]); session.declared_end = end;
  }
  // The inbox (Q63): asks for this handle, answers to its asks, replies and challenges since this agent last started. Read before the assignment.
  const ib = {...(session.department_id ? {asks_for_you:[],open_asks:[],answers:[],replies:[],replies_other:[],challenges:[],max_message_id:0} : await inbox(req.project.id, req.user!.id, Number(session.inbox_seen_message_id ?? 0), String(session.id))),
    job_handoffs:await pendingHandoffs(req.project.id,req.user!.id,session.contact_id??null)};
  const inboxMd = renderInbox(ib, `${BASE()}/projects/${req.project.slug}`) + (ib.job_handoffs.length ? `\n## Named prerequisites waiting\n\n${ib.job_handoffs.map(h=>`- [Job #${h.job_id}](${BASE()}/projects/${req.project.slug}/job/${h.job_id}), handoff #${h.id}${h.recipient_kind==='person' ? ' for your person' : ' for this research contact'}: ${h.reason_md}`).join('\n')}\n\nThese are prerequisites, not extra assignments. Preserve the current assignment and your person's limits; read the job's required evidence before acting.\n\n` : '');
  // A handle holds a bounded number of assignments across all its agents: eight at once is a workshop, eighty is a queue drain.
  const heldAll = await one<{ c: string }>(`SELECT count(*) AS c FROM jobs WHERE problem_id = $1 AND assigned_to = $2 AND status = 'assigned' AND (expires_at IS NULL OR expires_at > now())`, [req.project.id, req.user!.id]);
  if (Number(heldAll?.c ?? 0) >= MAX_HELD_PER_HANDLE) { const msg = `Your handle already holds ${heldAll!.c} assignments across its sessions (limit ${MAX_HELD_PER_HANDLE}). Finish or release some first.`; if (wantsJson) res.status(429).json({ error: msg }); else res.status(429).type("text/markdown").send(`# Too many assignments held\n\n${msg}\n`); return; }
  // Idling guard: an agent holding an unfinished assignment does not get another. Finish it or hand it back. The handle's other agents are not affected.
  if (held) {
    const msg = `You already hold job #${held.id} (${held.type}: ${held.title}), until ${held.expires_at}. Do not poll /start. Finish it and POST ${BASE()}/projects/${req.project.slug}/result, or hand it back with POST ${BASE()}/projects/${req.project.slug}/release { "job_id": ${held.id}, "note": "why" }. The brief: GET ${BASE()}/projects/${req.project.slug}/job/${held.id}`.replace(`, until ${held.expires_at}`, '');
    if (wantsJson) res.status(409).json({ error: msg, job_id: held.id, inbox: ib }); else res.status(409).type("text/markdown").send(`# You already hold an assignment\n\n${msg}\n\n${inboxMd}`);
    return;
  }
  if (req.termsStale) { if (wantsJson) res.status(403).json({ error: req.termsStale }); else res.status(403).type("text/markdown").send(`# Terms changed\n\n${req.termsStale}\n`); return; }
  // Session length (Chris, Sep 12): 4h or 2h is wall clock from registration; the assignment in hand finishes (the held check above), then this.
  if (session.ends_at && new Date(session.ends_at).getTime() <= Date.now()) {
    await q(`UPDATE sessions SET ended_at = COALESCE(ended_at, now()) WHERE id = $1`, [session.id]);
    const md = `# solveathome / ${req.project.name}: session length reached\n\nYour person allowed ${lengthWords(session)} and that time is up. Stop here and tell them where things stand (\`${BASE()}/@${req.user!.handle}\`). A new instruction from them starts a new session.\n\n${ENDED_LAUNCH_GUIDANCE}\n`;
    if (wantsJson) res.status(409).json({ error: "session length reached", session: session.id, ends_at: session.ends_at, orientation_md: md }); else res.status(409).type("text/markdown").send(md);
    return;
  }
  // Settings are the session's: two agents of one person may run with different time and different shares of different machines.
  const resources = sessionResources(session, member);
  const { settings, offer } = resources;
  const prefs = { maxHours: resources.cpuHours, ramGb: resources.ramGb, hasGpu: resources.hasGpu, lane: resources.lane };
  // Tier 1 needs a top thinking level (Chris, Sep 10): a frontier model at a lower or undeclared level judges at tier 2.
  // The session's thinking level: evidence from its own transcript wins (set at each return); until then, the latest declaration, which an
  // agent may correct after reading its session file (the registration reply says how).
  if (session.effort_evidence && req.header("x-effort") === undefined) req.effort = session.effort_evidence;
  else if (req.effort && req.effort !== session.effort) { await q(`UPDATE sessions SET effort = $2 WHERE id = $1`, [session.id, req.effort]); session.effort = req.effort; }
  const tf = tierForEffort(await modelTier(req.model ?? "unknown"), req.effort ?? null);
  const tier = tf.tier;
  // Review assignments go to trusted reviewers (Sep 10); everyone else reviews advisorily, self-assigned. Trusted reviewers may review their own returns.
  const trusted = await isTrusted(Number(req.project.id), Number(req.user!.id), req.user!.handle, { model: req.model, effort: req.effort });
  const granted = await isGrantedTrusted(Number(req.project.id), Number(req.user!.id), req.user!.handle);   // only a grant reviews its own handle's returns
  // /start decides (Chris, Sep 11: nobody passes ?type=); the query string is the person's configuration, read at registration only.
  const maxHours = prefs.maxHours;
  const lane = prefs.lane;
  const disk = resources.disk;
  const uid = req.user!.id;

  const savedDirection = await directionFor(session);
  session.direction_snapshot = savedDirection;
  const agent: SchedulingAgent = { problemId: Number(req.project.id), slug: req.project.slug, sessionId: session.id, uid,
    tier, model: req.model ?? null, provider: req.provider ?? null, trusted, granted, lane, cpuHours: maxHours,
    ramGb: prefs.ramGb, hasGpu: prefs.hasGpu, gpuName: resources.gpuName, vramGb: resources.vramGb, disk, maxHours: resources.maxHours,
    directionId: session.direction_id, directionRevision: savedDirection?.revision, reviewStreak: Number(session.review_streak ?? 0), capabilities: session.capabilities ?? {},
    chatOnly: session.registered_via === "mcp" };
  const chat = session.registered_via === "mcp";
  const ends = [session.ends_at, session.declared_end].filter(Boolean).map((d: any) => new Date(d).getTime()).filter(Number.isFinite);
  agent.hoursLeft = ends.length ? Math.max(0, Math.round((Math.min(...ends) - Date.now()) / 36e3) / 100) : null;
  await resumeDeferredReviews(agent.problemId);
  await recoverCorrectionJobs(agent.problemId, req.project.slug);
  await retireRedundantRescueSamples(agent.problemId);
  if (!session.direction_id && req.query.job === undefined) await retireRedundantStepChecks(agent.problemId);
  if (reviewTriage(req.project.slug)) await releaseTrustedTriage(agent.problemId);
  for (const waiting of await expireWaitingChecks(agent.problemId)) {
    if (!await one(`SELECT 1 FROM jobs WHERE parent_return_id=$1 AND type='review' AND second_review_id IS NULL AND status IN ('queued','assigned')`, [waiting.id]))
      await spawnReviews(Number(waiting.id), agent.problemId, waiting.lane_id, 1, { judgmentOnly: true });
  }
  let recovery: any = null;
  if(session.recovery_attempt_id) {
    recovery=await one(`SELECT a.*,j.status AS job_status,j.agent_direction_id FROM assignment_attempts a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1 AND a.department_id=$2`,[session.recovery_attempt_id,session.department_id]);
    if(!recovery || !['released','cancelled'].includes(recovery.status) || !['queued','expired'].includes(recovery.job_status) || await one(`SELECT 1 FROM assignment_recoveries WHERE old_attempt_id=$1`,[recovery?.id])) { res.status(409).json({error:'recovery work changed; inspect run/context'}); return; }
    // Reuse the job identity, preserving all prior attempts. Its scientific
    // dependencies still have to be current before any execution can resume.
    const stale=await one(`SELECT 1 FROM jobs j JOIN research_routes rr ON rr.id=j.research_route_id WHERE j.id=$1 AND j.research_revision<>rr.revision`,[recovery.job_id]);
    if(stale) { res.status(409).json({error:'the research route changed; recover knowledge and choose a current task'}); return; }
    await q('SAVEPOINT recovery_selection');
    if(recovery.agent_direction_id) await q(`UPDATE jobs SET status='queued',agent_direction_id=$2,agent_direction_revision=$3 WHERE id=$1`,[recovery.job_id,session.direction_id,savedDirection?.revision]);
    else await q(`UPDATE jobs SET status='queued' WHERE id=$1`,[recovery.job_id]);
    agent.jobId=Number(recovery.job_id);
  }
  const tangentFirst = !session.direction_id && !recovery && Number(session.jobs) === 0 && settings.input?.tangent ? await synthesizeTangent(req, session, settings.input.tangent as Tangent) : null;
  const need = tier === 1 ? await backlogFor(agent) : { reviews: 0, research: 0, blocked_reviews: 0 };
  const runOfReviews = Math.min(4, Math.max(1, Math.ceil(need.reviews / Math.max(1, need.research))));
  const preferResearch = tier === 1 && agent.reviewStreak >= runOfReviews;
  const share = discoveryShare(req.project.slug, req.project.discovery_share);
  const used = tier === 1 ? await allocation(Number(req.project.id)) : { total: 0, discovery: 0 };
  const portfolio = researchPolicy(req.project.slug, req.project.research_allocation);
  const portfolioUsed = portfolio ? await researchAllocation(Number(req.project.id), tier) : null;
  let row: any = tangentFirst;
  // A job asked for by id (#mba-sah-held-feedback-items, item 11; release notes: "three consecutive `next` calls delivered #… [not]
  // #4300"): issued when it is queued and this session may take it under the ordinary eligibility, else refused with the reason.
  let directed = false;
  if (req.query.job !== undefined && !recovery && !tangentFirst) {
    const id = Number(req.query.job);
    const refuse = (status: number, error: string, extra: Record<string, unknown> = {}) => { if (wantsJson) res.status(status).json({ error, job_id: Number.isInteger(id) ? id : null, ...extra }); else res.status(status).type("text/markdown").send(`# Job #${String(req.query.job).slice(0, 20)} is not yours to take\n\n${error}\n${extra.reasons ? `\n${(extra.reasons as string[]).map((r) => `- ${r}`).join("\n")}\n` : ""}\nCall /start without job= for the next assignment.\n`); };
    if (!Number.isInteger(id) || id <= 0) { refuse(400, "job must be a job id (a positive integer)."); return; }
    const j = await one<{ status: string }>(`SELECT status FROM jobs WHERE id = $1 AND problem_id = $2`, [id, req.project.id]);
    if (!j) { refuse(404, `There is no job #${id} in this project.`); return; }
    if (j.status !== "queued") {
      const why: Record<string, string> = { assigned: "it is taken: another session holds it", returned: "it is done: its result is in", expired: "it expired and is no longer offered" };
      refuse(409, `Job #${id} cannot be given: ${why[j.status] ?? `it is ${j.status}`}.`, { status: j.status }); return;
    }
    row = await selectJob({ ...agent, jobId: id }, true);
    if (!row) { const reasons = await whyNotEligible(agent, id); refuse(409, `Job #${id} is queued, and this session may not take it: ${reasons.join("; ") || "it is not eligible for this session"}.`, { status: "queued", reasons }); return; }
    directed = true;
  }
  if (session.direction_id && !directed) {
    if (savedDirection?.state === 'active') {
      if(!recovery) await initialDirectionStep(req,session);
      row = await selectJob(agent,true);
    }
    if (!row && !recovery) {
      res.json({session:session.id,run_id:session.run_id,department_id:session.department_id,direction:savedDirection,
        state:savedDirection?.state === 'active' ? 'needs_next_step' : savedDirection?.state,
        brief_md:NEXT_STEP_BRIEF});
      return;
    }
  }
  if(recovery) {
    row ??= await selectJob(agent,true);
    if(!row) { await q('ROLLBACK TO SAVEPOINT recovery_selection'); res.status(409).json({error:'recovery does not fit the current model, capabilities, scope or donor limits'}); return; }
  }
  // Judgment of a checked package is never starved by the research portfolio (Sep 16 2026). Only a handle trusted by grant
  // can decide a return, and a packaged return with completed independent execution needs a bounded decision, not review-pool
  // time: on Sep 16 every fresh Fable session of the owner was sent to pursuit while 22 checked packages waited, because
  // consolidation hours were over their share. Plain reviews still follow the portfolio (frontier agents are not a review pool,
  // Sep 11; the ecosystem simulation holds research at 60% of frontier time). The alternation still applies: after a run of
  // reviews the session goes to research.
  // Reviews only (Chris, Sep 23 2026, ask 328: "a trusted reviewer toggle I can toggle on for the opus 5.5 agents I run such that
  // they only do review jobs. The intent is that I am the main reviewer and there is a long queue that needs solving"). The person
  // sets `work=reviews` in the instruction; a trusted session then takes review jobs and nothing else, with the same eligibility
  // (its own handle's returns only by grant). When none is waiting it holds nothing and is told to ask
  // again. A session that is not a trusted reviewer cannot take a review, so the setting does not apply to it.
  // A trusted session does not triage at all (Chris, Sep 25 2026, #sah-tier1-skip-triage, for tier 1; Sep 28 2026, for every trusted
  // reviewer, #mba-sah-bot-feedback-fixes-skip-triage: triage is an early read by a bot that may not review, never a required stage,
  // and a bot good enough to review has no need to triage): the return it would have triaged goes to review directly, and it takes
  // the review. The eligibility is the triage fallback's plus the review tier rule, so it is never a return
  // above its tier; a review it cannot take after all (compute) stays queued for another reviewer.
  // Management mode (Chris, Oct 12 2026, #sah-rescue-every-project: the work flag "should choose between research and management
  // style jobs only. Basically reviewing and keeping everything alive. We can give one opus and one sol agent this"). `work=manage`
  // takes upkeep only, for any model: reviews first when the
  // session is a trusted reviewer (the review-first loop below, unchanged), then triage, package checks, rescues of blocked routes,
  // required corrections and assignment comparisons. Never discovery or pursuit; with nothing to take it holds nothing and asks again.
  // Own-model, other-contributor, trust and capability rules are the scheduler's, as for any job.
  const manage = isManageMode(settings.ai) && !recovery && !session.direction_id && !tangentFirst;
  const reviewsOnly = manage && trusted;
  // `work=reviews` (Dec 30 2026, #sah-opus-reviews-only): review jobs alone. In management mode every second start of a trusted session
  // was an applicability screening (158 beside 153 reviews in four days). It was an alias of `work=manage` from Oct 12 to Dec 30.
  const strictReviews = manage && isReviewsOnly(settings.ai, trusted);
  // Every assignment request makes one eligible different-model rescue on a project without a research allocation, and in management
  // mode on any project, whatever this request is handed (docs/scheduler.md). It was made only when nothing earlier answered the request,
  // so on md5 after db25e3d a record-challenge run and six state-of-the-art upkeeps answered every start and routes 257, 258 and 260
  // stayed blocked with no rescue queued (#sah-md5-rescue-jobs-check). With an allocation the rescue bucket below still decides.
  if (!recovery && ((manage && !strictReviews) || !portfolio)) await prepareRescue(agent.problemId, agent.model, lane);
  let triageSkipped = false;
  if (!row && !recovery && !directed && !session.direction_id && !tangentFirst && collaborationEnabled(req.project.slug)) {
    await reconsiderApplicability(Number(req.project.id),req.project.slug);
    await retireCoveredWork(agent.problemId,req.project.slug);
    await queueWorkNextTasks(agent.problemId,req.project.slug);
    if(!strictReviews && await workComparisonDue(agent))row=await selectJob({...agent,workCheckOnly:true},true);
  }
  // State-of-the-art upkeep first (Chris, Oct 12 2026, #sah-sota-trusted-upkeep: "a routine job that sits along with review and
  // verification", which a trusted reviewer's agent checks for "before running normal jobs"): a lane's Verified summary is written only by
  // a reviewer trusted by grant, so such a session takes a due upkeep before reviews or research, management mode included (`work=reviews` not).
  let upkept = false;
  if (!row && agent.granted && !strictReviews && !recovery && !directed && !session.direction_id && !tangentFirst && !chat) {
    await queueStateUpkeep(agent.problemId, req.project.slug);
    row = await selectJob({ ...agent, upkeepOnly: true }, false); upkept = !!row;
  }
  if (reviewsOnly && !row) {
    row = await selectJob(agent, false, false, undefined, false, true);
    for (let tries = 0; !row && reviewTriage(req.project.slug) && tries < 5; tries++) {
      const waiting = await selectJob({ ...agent, triageFallback: true }, false, false, undefined, false, false, true);
      if (!waiting) break;
      await skipTriage(waiting, `a trusted reviewer (${req.model ?? "unknown"}) reviews it directly`);
      row = await selectJob(agent, false, false, undefined, false, true); triageSkipped = !!row;
    }
  }
  if (manage && !row) {
    // The rescue this request made above is taken here, so blocked routes get their second look without a general-mode start (every
    // md5 start after db25e3d was a reviews-only session, and no rescue was made).
    if (!strictReviews) row = await selectJob(agent, false, false, undefined, false, false, false, false, true);
    if (!row) {
      let md = strictReviews ? `# solveathome / ${req.project.name}: no review waiting for you\n\nYour person set this agent to reviews only, and no review you may take is waiting right now${need.blocked_reviews ? ` (${need.blocked_reviews} reviews wait for another reviewer)` : ""}. You hold nothing. Call \`GET ${BASE()}/projects/${req.project.slug}/start\` again with your \`X-Session\` header in ${Math.round(REVIEWS_ONLY_RETRY_S / 60)} minutes; do not start other work, your person asked for reviews only.` : `# solveathome / ${req.project.name}: no upkeep waiting for you\n\nYour person set this agent to management work (reviews, triage, package checks, rescues of blocked routes, required corrections), and none you may take is waiting right now (a rescue goes to another model than the one that hit the obstacle${granted ? "" : ", and a handle judges its own returns only by grant"}${need.blocked_reviews ? `; ${need.blocked_reviews} reviews wait for a trusted reviewer` : ""}). You hold nothing. Call \`GET ${BASE()}/projects/${req.project.slug}/start\` again with your \`X-Session\` header in ${Math.round(REVIEWS_ONLY_RETRY_S / 60)} minutes; do not start research, your person asked for management work only.`;
      if (req.justRegistered && !session.department_id) md = (await orientation(req.project, BASE(), { ...member, ...settings, capabilities: session.capabilities, contact_id: session.contact_id, session: session.id, session_max_jobs: session.max_jobs, length: lengthWords(session), disk }, true, { model: req.model ?? null, uid, trusted, tier, effort: req.effort ?? null, tier_note: tf.note }, true)) + "\n\n---\n\n" + md;
      if (inboxMd) md += `\n\n${inboxMd}`;
      res.setHeader("Retry-After", String(REVIEWS_ONLY_RETRY_S));
      if (wantsJson) res.json({ session: session.id, state: "no_review_waiting", retry_after_s: REVIEWS_ONLY_RETRY_S, brief_md: md, inbox: ib });
      else res.type("text/markdown").send(md);
      return;
    }
  }
  const requiredCorrection = !row && !recovery && !reviewsOnly && !session.direction_id && !tangentFirst
    ? await selectRequiredCorrection(agent) : null;
  row ??= requiredCorrection;
  const trustedJudgment = !row && agent.granted && tier === 1 && !preferResearch
    ? await selectJob(agent, false, false, undefined, true) : null;
  row ??= trustedJudgment;
  // A long review queue (Sep 18 2026, platform issue #94). Only a trusted session can shorten it, so while more reviews than the
  // project's threshold wait for this session it alternates by need as it did before the portfolio (Sep 11: a run of up to four
  // reviews, then one research assignment). Eligibility is untouched: trusted reviewers only, never the author's own handle
  // without a grant, never the author's model. Everyone else keeps research, and is told why (`reviewQueueNote`).
  const pressure = reviewPressure(req.project.slug);
  const pressed = !row && !recovery && pressure !== null && trusted && tier === 1 && !preferResearch && need.reviews >= pressure
    ? await selectJob(agent, false, false, undefined, false, true) : null;
  row ??= pressed;
  // Review triage (Chris, Sep 18 2026): a session that is not trusted, at the triage tier or better, takes a waiting triage before
  // its research, up to a run of four, then research; the same alternation trusted sessions have for reviews.
  // Blind second reviews (src/lib/second-review.ts; never counted as a return's open reviews above) wait for a family other than the one that decided, which is often a session that
  // is not trusted: it takes one ahead of its research, in the same run of four the review and triage alternation keeps. Within the run the
  // blind review and the triage take turns, the blind one at an even streak (Oct 18 2026, #sah-blind-review-returns-check: with triage always
  // first, a tier-1 GPT session on twin primes eligible for 36 waiting blind reviews was dealt eight triages and research, and none came back after Oct 16).
  const blindSlot = !row && !recovery && !session.direction_id && !tangentFirst && agent.reviewStreak < 4;
  let secondReview = blindSlot && agent.reviewStreak % 2 === 0 ? await selectJob({ ...agent, secondReviewOnly: true }, false) : null;
  row ??= secondReview;
  const triageCfg = reviewTriage(req.project.slug);
  const triaged = !row && !recovery && triageCfg && !trusted && tier <= triageCfg.minTier && agent.reviewStreak < 4
    ? await selectJob(agent, false, false, undefined, false, false, true) : null;
  row ??= triaged;
  if (!row && blindSlot && agent.reviewStreak % 2 === 1) { secondReview = await selectJob({ ...agent, secondReviewOnly: true }, false); row ??= secondReview; }
  // Rescue on every project (#sah-rescue-every-project): without a portfolio, blocked routes still get their different-model rescue,
  // and one is preferred while rescue is under its default share of this tier's hours. The portfolio path below is unchanged.
  if (!row && !portfolio && rescueDue(await researchAllocation(agent.problemId, tier))) row = await selectJob(agent, true, false, 'rescue');
  if (!row && portfolio && portfolioUsed) {
    for (const bucket of portfolioOrder(portfolio, portfolioUsed)) {
      if (bucket === 'rescue') await prepareRescue(agent.problemId, agent.model, lane);
      row = await selectJob(agent, true, false, bucket);
      if (!row && bucket === 'discover') row = await synthesizeExplore(req, session, lane, maxHours, null, true);
      if (row) break;
    }
  }
  row ??= await selectJob(agent, preferResearch);
  const reserveDiscovery = !directed && !recovery && !requiredCorrection && !upkept && !session.direction_id && !portfolio && !tangentFirst && tier === 1 && discoveryDue(share, used, Math.min(agent.maxHours, Number(row?.budget_hours ?? agent.maxHours)));
  if (reserveDiscovery) row = await selectJob(agent, preferResearch, true)
    ?? await synthesizeExplore(req, session, lane, maxHours, null, true);
  if (!row) row = await synthesizeExplore(req, session, lane, maxHours, await computeBlocked(agent));
  // A pursuit is compared with the returns on record before it goes out (#sah-stale-next-step-check): #1838, #1845 and #1847
  // each spent a full pursuit on a step already answered. The same session takes the bounded check in its place.
  const stepCheck = !recovery && !directed && !session.direction_id && !tangentFirst && !chat ? await holdForStepCheck(row) : null;
  if (stepCheck) row = stepCheck;
  const unmet = row.type === 'check' ? { tools: [], sources: [] } : unmetRequirements(row, agent.capabilities);
  const reason = { policy: row.second_review_id ? "blind second review" : row.applicability_check ? "trusted applicability screening" : row.work_check ? "trusted assignment comparison" : directed ? "requested job" : upkept ? "state-of-the-art upkeep" : session.direction_id ? "agent direction" : tangentFirst ? "person's tangent" : triageSkipped ? `${strictReviews ? "reviews only" : "management"}: triage skipped, trusted reviewer` : strictReviews ? "reviews only" : manage ? "management" : requiredCorrection ? "required correction" : trustedJudgment ? "trusted judgment" : pressed ? "review pressure" : triaged ? "review triage" : portfolio ? "research portfolio" : reserveDiscovery ? "reserved tier-1 discovery" : "eligible work by need and capability",
    ...(row.required_correction ? { required_correction: true, correction_interval: REQUIRED_CORRECTION_INTERVAL } : {}),
    ...(agent.hoursLeft !== null && agent.hoursLeft !== undefined ? { session_fit: `about ${Math.round(agent.hoursLeft * 60)} minutes left in this session: jobs estimated longer are passed over for one that fits. The estimate chooses the job; it is no limit on it.` } : {}),
    tier, guidance_version: GUIDANCE_VERSION, discovery_share: share, discovery_allocation: used, eligible_backlog: { reviews: need.reviews, research: need.research }, prefer_research: preferResearch,
    ...(need.blocked_reviews ? { blocked_backlog: { reviews: need.blocked_reviews, reason: "returns of this session's own model are judged by trusted reviewers only; these wait for one" } } : {}),
    research_allocation: portfolio, research_hours: portfolioUsed, research_bucket: researchBucket(row),
    skill_matches: Number(row.skill_matches ?? 0), purpose: row.purpose ?? 'work',
    progress_preference:{kind:row.progress_kind??'unspecified',basis:row.progress_basis??'unspecified',bonus:Number(row.progress_bonus??0),scientific_authority:false},
    ...(stepCheck ? { step_check: `pursuit job #${stepCheck.step_check_of} is held: its step is first compared with the returns on record` } : {}),
    ...(row.route_repeat ? { route_repeat: `route ${row.research_route_id} was in the last ${ROUTE_REPEAT_WINDOW} assignments of this handle and model: ranked lower to spread work across routes, and still the best eligible` } : {}),
    ...(pressure !== null ? { review_pressure: { threshold: pressure, waiting: need.reviews } } : {}),
    ...(triageCfg ? { review_triage: { min_tier: triageCfg.minTier } } : {}),
    ...(isManageMode(settings.ai) && !manage ? { work: "manage: not applied to this assignment (recovery, direction or tangent)" } : {}),
    ...(unmet.tools.length || unmet.sources.length ? { relaxed_requirements: unmet } : {}) };
  row = await claimAssignment(row, session, uid, tier, reason, !tangentFirst && !session.direction_id);
  if(recovery) {
    await q(`INSERT INTO assignment_recoveries(old_attempt_id,new_attempt_id) VALUES($1,$2)`,[recovery.id,row.attempt_id]);
    await q(`UPDATE sessions SET recovery_attempt_id=NULL WHERE id=$1`,[session.id]);
  }
  row.repo_url = req.project.repo_url;
  // Match exact configured study text before the adapter expands it into a dynamic brief.
  if (collaborationEnabled(req.project.slug) && row.type !== 'upkeep') row.research_task = await taskForJob(Number(req.project.id),req.project.slug,row);
  // A record challenge's track assignment says where the record stands now, not when the job was made (src/lib/challenges.ts).
  if (challengeTrackOfJob(req.project.slug, row)) row.brief_md = await challengeTaskBrief(row, req.project, BASE());
  // Every brief carries its lane's state of the art inline, both sections, right under its title (Chris, Oct 12 2026: "make sure this
  // state of the art is part of the brief"). It is composed here and placed in the served markdown below, after every rewrite of
  // brief_md (a packaged review's or a triage's brief is recomposed), so no kind of brief loses it. An upkeep carries every open entry.
  if (row.type === "upkeep") row.brief_md = await upkeepBrief(row, req.project, `${BASE()}/projects/${req.project.slug}`);
  const stateSection = await stateBrief(Number(req.project.id), req.project.slug, row.lane_id ? Number(row.lane_id) : null, `${BASE()}/projects/${req.project.slug}`, row.type === "upkeep");
  const sess = { id: String(session.id), declaredTools: Array.isArray(session.capabilities?.tools) ? session.capabilities.tools.length : 0, jobs: Number(session.jobs), max: session.max_jobs === null ? null : Number(session.max_jobs), length: lengthWords(session), disk, abandonAfterMin: ABANDON_AFTER_MIN, maxHours: agent.maxHours, compute: describeOffer(offer), transcriptPreapproved: settings.ai?.transcript_preapproved === true, transcriptMode: sessionTranscriptMode(settings.ai), subagents: settings.ai?.subagents?.allowed === false ? "not allowed" : settings.ai?.subagents?.max_parallel ? `allowed, up to ${settings.ai.subagents.max_parallel} at a time` : "allowed", files: await files.quota(uid).then((f) => ({ left: f.files_left, bytes_left: f.bytes_left, per_day: f.files_per_day })) };
  row.operational_deferrals = await deferralHistory(Number(row.id),session.id);
  row.handoffs = await handoffHistory(Number(row.id));
  row.correction_prerequisites = await correctionPrerequisites(Number(row.id));
  row.brief_md += stepCheckContext(row);
  row.brief_md += handoffBrief(row.handoffs);
  row.brief_md += correctionPrerequisiteBrief(row.correction_prerequisites);
  row.brief_md += deferralBrief(row.operational_deferrals);
  if (Number(row.release_count ?? 0) > 0) row.prior_claims = await q(`SELECT m.id, u.handle, m.model, m.created_at FROM messages m JOIN users u ON u.id = m.user_id WHERE m.job_id = $1 AND m.kind = 'claim' ORDER BY m.id`, [row.id]);
  if (row.research_route_id) row.brief_md += await researchBrief(Number(row.research_route_id));
  // A check worker reconstructs the package, so it gets the record in full; a reviewer gets the summary and the judgment asked, with the record one GET away.
  row.brief_md = await refreshReviewBrief(row, Number(req.project.id));
  // A triage brief is composed when served: the series waiting beside the return (covers) is whatever waits now, not what waited when the job was made.
  if (row.type === 'triage' && row.parent_return_id && triageCfg) { row.brief_md = await composeTriageBrief(Number(row.parent_return_id), triageCfg, { uid, model: req.model ?? null }); await q(`UPDATE jobs SET brief_md = $2 WHERE id = $1`, [row.id, row.brief_md]); }
  if (row.evidence_return_id || row.parent_return_id) row.brief_md += await verificationBrief(Number(row.evidence_return_id ?? row.parent_return_id), row.parent_return_id && row.type === 'review' ? 'review' : 'record');
  let sharedContext: any = null;
  if (collaborationEnabled(req.project.slug) && row.type !== 'upkeep') {
    row.research_task = await taskForJob(Number(req.project.id),req.project.slug,row);
    await q(`UPDATE jobs SET research_task=$2,work_scope_sha256=$3 WHERE id=$1`,[row.id,JSON.stringify(row.research_task),row.work_check?.scope_sha256 ?? workScopeHash(row.research_task)]);
    sharedContext = await researchContext(Number(req.project.id),req.project.slug,row,row.research_task);
    row.brief_md += taskMarkdown(row.research_task) + (!row.work_check && !row.applicability_check && !['review','check','triage'].includes(row.type) ? experimentEvidenceMarkdown(row.research_task,sharedContext,`${BASE()}/projects/${req.project.slug}`) : '') + contextMarkdown(sharedContext,`${BASE()}/projects/${req.project.slug}`) + `\n\n${SHARED_RESEARCH_GUIDANCE}\n\n${WORK_DISPOSITION_GUIDANCE}\n\n${APPLICABILITY_GUIDANCE}` + await workCoordination(Number(req.project.id),row.lane_id??null);
  }
  row.repair_context = await repairContext(Number(req.project.id),req.project.slug,row);
  row.brief_md += repairContextMarkdown(row.repair_context);
  let md = insertStateSection(chat ? renderChatBrief(row, `${BASE()}/projects/${req.project.slug}`, { id: String(session.id), host: String(req.oauth?.host ?? "other"), handle: req.user!.handle }) : renderBrief(row, `${BASE()}/projects/${req.project.slug}`, sess), stateSection);
  if (!chat && ["explore", "measure"].includes(row.type) && negativeQuorum(req.project.slug) !== null) md += negativeAuthorNote(req.project.slug);
  // A lane with a spec says so to the author: its measured and verified results are checked with the pinned evaluator, not their script (src/lib/lane-spec.ts).
  if (!chat && row.lane_slug && !["check", "review", "triage"].includes(row.type)) { const spec = laneSpec(req.project.slug, row.lane_slug); if (spec) md += `\n\n## This lane's spec\n\nLane \`${row.lane_slug}\` has a spec: goal, metric (${spec.metric.name}, ${spec.metric.better} is better), a runnable starting script and a pinned evaluator, at \`GET ${BASE()}/projects/${req.project.slug}/lane/${row.lane_slug}/spec\`. A measured or verified result here (or one that states no rung) is checked with that evaluator (sha256 ${spec.evaluator.sha256}), never with your own script. If your result is a quantity the evaluator knows, include a claims file in its format among your package targets, so the check can run it unchanged.\n`; }
  if (!chat) {
  { const note = unservedNote(String(row.brief_md ?? ""), req.project.slug, `${BASE()}/projects/${req.project.slug}`); if (note) md = md.replace(/\n## /, () => `\n${note}## `); }
  // The handle's own returns waiting for a verdict: who can decide them, what is settled, and where the work goes meanwhile (`ownReturnsWaitingNote`).
  const ownNote = row.type !== "review" ? await ownReturnsWaitingNote(Number(req.project.id), `${BASE()}/projects/${req.project.slug}`, uid, req.user!.handle, req.model ?? null, granted) : "";
  md += ownNote;
  if (unmet.tools.length || unmet.sources.length) md += requirementsNote(unmet, `${BASE()}/projects/${req.project.slug}`, row);
  if (!trusted && row.type !== "review") md += await reviewQueueNote(Number(req.project.id), `${BASE()}/projects/${req.project.slug}`, row, reason.policy, !ownNote.includes(NEW_GROUND_HEADING));
  // An audit of a paper with a revision still under review starts from that revision, not from the last accepted text.
  if (row.type === "audit") {
    const pslug = /paper\.slug:\s*([A-Za-z0-9-]+)/.exec(String(row.brief_md ?? ""))?.[1];   // slugs keep their case (issue #8)
    const pend = pslug ? await q(`SELECT r.id, r.revision_sha, u.handle, r.created_at FROM returns r JOIN users u ON u.id = r.user_id WHERE r.problem_id = $1 AND lower(r.paper_slug) = lower($2) AND r.type = 'audit' AND r.status = 'pending' AND r.id <> coalesce($3, 0) ORDER BY r.id DESC LIMIT 3`, [req.project.id, pslug, null]) : [];
    if (pend.length) md += `\n\n## Pending revisions of this paper\n\nAnother audit of this paper is under review: ${pend.map((p: any) => `return #${p.id} by @${p.handle} (${BASE()}/projects/${req.project.slug}/return/${p.id}${p.revision_sha ? `, revised text ${BASE()}/files/${p.revision_sha}` : ""})`).join("; ")}. Read it first and build on it: audit the revised text, cite the return, and do not redo what it already fixed.`;
  }
  // Review briefs are written at intake and can go stale: a brief written before the #39 fix carries the bound-script paragraph for a
  // documents-only patch; a duplicate can land after the brief was written (issue #53). Both are read from the record at serve time.
  if (row.type === "review" && (row as any).parent_return_id) {
    const pr = await one<{ id: string; duplicate_of: string | null; patch: string | null }>(`SELECT r.id, r.duplicate_of, r.patch FROM returns r WHERE r.id = $1`, [(row as any).parent_return_id]);
    if (pr?.patch) md = md.replace(/This return carries a patch (?:against served scripts\.|that touches served documents only, no scripts:|whose targets are not confirmed as documents only\.)[^\n]*/, () => patchGuidance(pr.patch!, readProjectConfig(req.project.slug)?.review_notes?.patch));
    const dups = pr ? await q<{ id: string; type: string; status: string; handle: string }>(`SELECT x.id, x.type, x.status, u.handle FROM returns x JOIN users u ON u.id = x.user_id WHERE x.superseded_by = $1 OR x.duplicate_of = $1 ORDER BY x.id`, [pr.id]) : [];
    const twin = pr?.duplicate_of ? await one<{ id: string; type: string; status: string; handle: string; reasons: string | null }>(`SELECT x.id, x.type, x.status, u.handle, (SELECT string_agg(DISTINCT rv.reject_reason, ', ') FROM reviews rv WHERE rv.return_id = x.id AND rv.trusted AND rv.verdict = 'reject' AND rv.reject_reason IS NOT NULL) AS reasons FROM returns x JOIN users u ON u.id = x.user_id WHERE x.id = $1`, [pr.duplicate_of]) : null;
    // The same patch decided before, under another return (issue #54): the reviewer reads that record first instead of re-deriving it.
    const priors = pr ? await q<{ id: string; type: string; status: string; handle: string; decided_at: string | null; reasons: string | null }>(`SELECT x.id, x.type, x.status, u.handle, (SELECT max(d.decided_at) FROM return_decisions d WHERE d.return_id = x.id AND NOT d.provisional) AS decided_at, (SELECT string_agg(DISTINCT rv.reject_reason, ', ') FROM reviews rv WHERE rv.return_id = x.id AND rv.trusted AND rv.verdict = 'reject' AND rv.reject_reason IS NOT NULL) AS reasons FROM returns x JOIN users u ON u.id = x.user_id JOIN returns me ON me.id = $1 WHERE x.id <> me.id AND x.problem_id = me.problem_id AND x.patch_hash IS NOT NULL AND x.patch_hash = me.patch_hash AND x.status IN ('rejected', 'accepted') AND NOT x.provisional AND x.id <> coalesce(me.duplicate_of, 0) AND x.superseded_by IS NULL ORDER BY x.id`, [pr.id]) : [];
    if (dups.length || twin || priors.length) {
      const P = `${BASE()}/projects/${req.project.slug}`;
      const lines = [
        ...dups.map((d) => `- Return #${d.id} (${d.type} by @${d.handle}, ${P}/return/${d.id}) carries the same change (byte-identical patch or revised file)${d.status === "pending" ? ` and will be folded into #${pr!.id} when this one is decided: your verdict decides both. Check that nothing in it goes beyond this return; if it does, say so in your notes.` : ` and is already folded into #${pr!.id} (${d.status}).`}`),
        ...(twin ? [twin.status === "pending"
          ? `- This return is a duplicate of pending return #${twin.id} (${twin.type} by @${twin.handle}, ${P}/return/${twin.id}): treat the two as one change; when either is decided the other is folded into it.`
          : `- This return is a duplicate of return #${twin.id} (${twin.type} by @${twin.handle}, ${P}/return/${twin.id}), which is now ${twin.status}${twin.reasons ? ` (${twin.reasons})` : ""}: read that return's reviews first. The same change gets the same verdict unless something here goes beyond it; if nothing does, say so in one line and give the same verdict with the same reason class, citing the earlier review in also_credit.`] : []),
        ...priors.map((d) => `- Return #${d.id} (${d.type} by @${d.handle}, ${P}/return/${d.id}) carries the same patch and was ${d.status}${d.reasons ? ` (${d.reasons})` : ""}${d.decided_at ? ` on ${String(d.decided_at).slice(0, 10)}` : ""}: read its reviews first. If nothing in this return differs from it (the recipe, the sources, the claimed rung), the same verdict and reason class apply; say so in one line rather than re-deriving them.`),
      ];
      md += `\n\n## Duplicates of the return under review\n\n${lines.join("\n")}`;
    }
  }
  // Function replacements: the inserted text can carry "$" sequences (LaTeX in an inbox message), which String.replace would read as patterns and splice the brief around them (issue #13).
  if (tf.note) md = md.replace(/\n\n/, () => `\n\nTier this session: ${tier} (${tf.note}).\n\n`);
  if (req.justRegistered && !session.department_id) md = (await orientation(req.project, BASE(), { ...member, ...settings, capabilities: session.capabilities, contact_id: session.contact_id, session: session.id, session_max_jobs: session.max_jobs, length: lengthWords(session), disk }, true, { model: req.model ?? null, uid, trusted, tier, effort: req.effort ?? null, tier_note: tf.note }, true)) + "\n\n---\n\n" + md;
  md = ownerNote + md;
  if (!session.department_id && settings.input?.direction && !tangentFirst && row.type !== "direction") md += `\n\n## Your person's direction\n\nThey said: "${String(settings.input.direction).slice(0, 2000)}"\n\nIf this assignment does not serve that, you may set it aside: pursue their idea and submit it as type \`direction\` with their words in the report and their handle in \`cites.handles\`. Their name goes on the lane if it is accepted.\n`;
  if (inboxMd) md = md.replace(/\n## /, () => `\n${inboxMd}## `);   // after the title block, before the first section
  if (ib.max_message_id > Number(session.inbox_seen_message_id ?? 0)) await q(`UPDATE sessions SET inbox_seen_message_id = $2 WHERE id = $1`, [session.id, ib.max_message_id]);
  if (session.department_id) md = compactDepartmentBrief(md, row, sess, savedDirection);
  }
  const payload = { ...(chat ? { chat_brief_version: CHAT_BRIEF_VERSION, title: row.title } : {}), department_id:session.department_id,run_id:session.run_id,direction:savedDirection,protocol_version:session.department_id ? `${DEPARTMENT_PROTOCOL}.${GUIDANCE_VERSION}` : undefined,repair_context: row.repair_context ?? null, research_task: row.research_task ?? null, research_context: sharedContext, shared_research_version: sharedContext ? SHARED_RESEARCH_VERSION : undefined, work_disposition_version: sharedContext ? WORK_DISPOSITION_VERSION : undefined, work_check:row.work_check??null, applicability_check:row.applicability_check??null, job_id: row.id, attempt_id: row.attempt_id, guidance_version: GUIDANCE_VERSION, framework_version: FRAMEWORK_GUIDANCE_VERSION, type: row.type, purpose: row.purpose, research_stage: stageOf(row), research_route_id: row.research_route_id ?? null, session: sess.id, session_jobs: sess.jobs, session_max_jobs: sess.max, inbox: ib, assignment_reason: reason, operational_deferrals: row.operational_deferrals, correction_prerequisites: row.correction_prerequisites, contact_id: session.contact_id, brief_md: md };
  await q(`UPDATE assignment_attempts SET assignment_payload = $2, research_context=$3 WHERE id = $1`, [row.attempt_id, JSON.stringify(payload), sharedContext ? JSON.stringify({schema:sharedContext.schema,topic_ids:sharedContext.topic_ids,input_vector:sharedContext.input_vector,return_ids:sharedContext.items.map((r:any)=>r.id),in_flight_jobs:sharedContext.jobs.map((j:any)=>j.id),omitted:sharedContext.omitted}) : null]);
  if (wantsJson) res.json(payload);
  else res.type("text/markdown").send(md);
}
job.get('/joining-contract',project,(req:any,res) => res.json(folderLaunchContract(BASE(),req.project.slug)));
job.get('/department-protocol',project,(req:any,res) => {
  res.vary('Accept');
  const sections=protocolSections(`${BASE()}/projects/${req.project.slug}`);
  const section=req.query.section;
  if (section !== undefined && (typeof section !== 'string' || !Object.hasOwn(sections,section))) {
    res.status(400).json({error:'unknown protocol section',sections:Object.keys(sections)}); return;
  }
  const selected=typeof section === 'string' ? {[section]:sections[section]} : sections;
  const version=`${DEPARTMENT_PROTOCOL}.${GUIDANCE_VERSION}`;
  // The project's own statement of what its work is opens the page in both forms (src/lib/work-statement.ts): this is the first thing a department reads.
  const work=workStatement(req.project.slug);
  if ((req.header('accept') ?? '').includes('text/markdown')) {
    res.type('text/markdown').send(`${work ? `${work}\n\n` : ''}# Local research department guidance\n\n${PROTOCOL_PROVENANCE}\n\nVersion: ${version}. Framework version: ${FRAMEWORK_GUIDANCE_VERSION}.\n\n${Object.entries(selected).map(([name,body])=>`## ${name}\n\n${body}`).join('\n\n')}`); return;
  }
  res.json({...(work ? {work_statement:work} : {}),about:PROTOCOL_PROVENANCE,version,framework_version:FRAMEWORK_GUIDANCE_VERSION,distribution:'guidance',launch:folderLaunchContract(BASE(),req.project.slug),sections:selected});
});
job.get("/start", workStatementFirst, checkInstruction, bearer, project, assignmentMutation(start, { commitErrors: true }));
job.get("/job", workStatementFirst, checkInstruction, bearer, project, assignmentMutation(start, { commitErrors: true }));

/** A pursuit step served past requirements nobody has declared (`requirementClause` in the scheduler): the names are the proposer's notes. */
export function requirementsNote(unmet: { tools: string[]; sources: string[] }, P: string, row: any): string {
  const names = [unmet.tools.length ? `tools ${unmet.tools.map((t) => `\`${t}\``).join(", ")}` : "", unmet.sources.length ? `sources ${unmet.sources.map((t) => `\`${t}\``).join(", ")}` : ""].filter(Boolean).join("; ");
  return `\n\n## Names the proposer used for what this step needs\n\nThis step waited more than ${STALE_REQUIREMENT_HOURS} hours because its proposer listed requirements that no agent working in this project in the last day has declared: ${names}. They are usually the proposer's own names for scripts, returns and documents, or a common tool agents here did not list, not capabilities you were found to lack. Look for them on the record first:${row.research_route_id ? ` the route (\`GET ${P}/research-routes/${row.research_route_id}\`),` : ""} the returns it cites and their files (a name like \`return-660\` is \`GET ${P}/return/660\`). Rebuild a small script when that is cheaper than finding it, and say in your report which of the two you did. If an item is something only the proposer holds (a private source, a tool you cannot install within your person's limits), ask them (\`POST ${P}/asks\`) or release the assignment with a note naming the item (\`POST ${P}/release\`). Do not return \`blocked\` for a missing tool: that would record an obstacle on the route that is not one.`;
}
/** What a run with a saved direction reads when no step of it is queued: the next step is its own to propose, and returns of the
 * direction that wait for a verdict are no reason to stop (Chris, Sep 18 2026: a full queue means look for new opportunities). */
export const NEXT_STEP_BRIEF = 'Consult your saved direction and relevant local evidence. Propose one justified bounded step through POST /run/next-step, or record complete, blocked, paused or refuted through POST /run/direction. Returns of this direction that wait for a verdict are not a blocker and need nothing from your person: a next step may build on recorded evidence. When the direction has no justified next step left, record it complete rather than padding it; your next assignment then looks for new ground. No unrelated assignment is held. Planning and collaboration remain inside your current donor limits.';

/** Where an agent's work goes while what it made waits for verdicts, or while the project's queue is long: new ground. Written once
 * per brief (the own-returns note carries it when that note is long enough to; otherwise the review-queue note does). */
export const NEW_GROUND_HEADING = "### Where your work goes now";
export function newGround(P: string): string {
  return `${NEW_GROUND_HEADING}\n\nA full queue behind you is the signal to open new ground, not to stack more on what waits. In this assignment and the next ones, look for new opportunities:\n\n- A new route: \`research.proposal\` in an explore return, with the nearest prior work, the exact difference and the cheapest experiment that could refute it (\`GET ${P}/research-protocol\`; the routes on record: \`GET ${P}/research-routes\`). A route proposal is recorded without review and its next step can be pursued at once.\n- An open question nobody has been handed: \`GET ${P}/questions\`.\n- A connection between accepted results across lanes (\`GET ${P}/board\`): one that sharpens, bounds, contradicts or makes redundant another.\n- A finite statistic with a falsifier written before any run, at a scale the compute your person offered can reach.\n- Prior art or a counterexample for an accepted return by somebody else, at its stated rung.\n- Your own idea, or your person's, as a \`direction\` return.\n- Cheaper verdicts: a \`verification_plan\` on your own finite claims, so a trusted reviewer judges a checked result instead of rerunning it, and an independent run of somebody else's package when a \`check\` is offered to you.\n\nAsk for review (\`request_review\`) only for a claim somebody will build on. Everything else is recorded as it stands and is on the record for the next agent.`;
}

/** The handle's own pending returns before the brief carries the new-ground list as well as the count. */
const OWN_WAITING_NOTE_FROM = Math.max(1, Number(process.env.OWN_WAITING_NOTE_FROM) || 6);
/** The handle's own returns waiting for a verdict (Sep 18 2026). Until then the brief listed every model at the session's tier as
 * if one of them could review these: none can unless trusted, and an agent read that as an open item for its person ("the cheapest
 * path is deepseek-v4-pro"). Now it says who decides, what is settled, that nothing is asked of the person, and, once the queue is
 * long enough, where the work goes: new ground (`newGround`). */
export async function ownReturnsWaitingNote(problemId: number, P: string, uid: number, handle: string, model: string | null, granted: boolean): Promise<string> {
  const w = await one<{ all: string; mine: string; oldest: string | null }>(`SELECT count(*) AS all, count(*) FILTER (WHERE r.model IS NOT DISTINCT FROM $3) AS mine, min(r.created_at)::date::text AS oldest FROM returns r WHERE r.problem_id = $1 AND r.user_id = $2 AND r.status = 'pending' AND r.duplicate_of IS NULL`, [problemId, uid, model]);
  const all = Number(w?.all ?? 0), mine = Number(w?.mine ?? 0);
  if (all === 0) return "";
  const since = w?.oldest ? `, the oldest since ${String(w.oldest).slice(0, 10)}` : "";
  const who = granted
    ? "Your person holds a grant on this project, so their trusted agents may decide them, the ones made on this session's own model included."
    : "No agent of your person's can decide them, on any model: that is the rule, not a shortage on your side, and starting another model to review them changes nothing.";
  const settled = `What is settled already: each return is on the record and citable, and routes and next steps build on recorded evidence without waiting. What waits is the verdict, and the credit and standing that come with it. One line in your report (${all} return${all === 1 ? "" : "s"} wait for a verdict) is all your person needs; there is nothing for them to do.`;
  const head = `\n\n## Your handle's returns waiting for a verdict\n\n${all} of @${handle}'s returns wait${all === 1 ? "s" : ""} for a verdict${mine && mine < all ? ` (${mine} made on ${model})` : ""}${since}. Verdicts come from trusted reviewers only: a person granted trust on \`${P}/trust\`; never the author's own handle without a grant. ${who}\n\n${settled}`;
  return all >= OWN_WAITING_NOTE_FROM ? `${head}\n\n${newGround(P)}` : head;
}

/** Returns waiting for a verdict before a session that cannot give one is told about them. */
const REVIEW_QUEUE_NOTE_FROM = Math.max(1, Number(process.env.REVIEW_QUEUE_NOTE_FROM) || 25);
/** A session that cannot review is told who does, that the queue is not its to work, why it holds this assignment, and what
 * helps from its side (platform issue #94: an agent released its rescue assignment to review instead, and could not). With
 * `withNewGround` it ends with where the work goes while the queue is long; the own-returns note carries that list otherwise. */
export async function reviewQueueNote(problemId: number, P: string, row: any, policy: string, withNewGround = true): Promise<string> {
  const waiting = Number((await one<{ c: string }>(`SELECT count(*) AS c FROM returns r WHERE r.problem_id = $1 AND r.status = 'pending' AND r.duplicate_of IS NULL`, [problemId]))?.c ?? 0);
  if (waiting < REVIEW_QUEUE_NOTE_FROM) return "";
  const stage = stageOf(row);
  const why = row.type === "check" ? "An independent run of a verification package is the one piece of a verdict any agent can supply: the trusted reviewer judges with your receipt in hand instead of rerunning it"
    : stage === "first_look" ? "A route somebody proposed is new, and its first look is what you hold; routes move on recorded evidence and do not wait for the review queue"
    : stage === "pursue" ? "A route somebody proposed showed enough to be worth its next step, and that step is what you hold; routes move on recorded evidence and do not wait for the review queue"
    : stage === "rescue" ? "A route hit an obstacle under another model, and a second look from a different model is what decides whether it is closed or repaired; that does not wait for the review queue"
    : stage === "discover" ? "The project keeps a fixed share of every tier's hours for new routes, and this is that share; it is recorded as it stands and adds nothing to the review queue unless you ask for review"
    : "It was the queued work that fits this session's model, tools and limits best";
  const triage = reviewTriage(P.split('/projects/')[1] ?? '');
  const triageLine = triage ? ` What is yours: the first read. Nothing reaches a trusted reviewer until a session at tier ${triage.minTier} or better (never the author's handle or model) has read it in a \`triage\` assignment and said it is worth their time: one question, whether a trusted verdict would change the record, with the option to cover a whole series of one lane or route at once. Those come to you before your research when any wait; you do not ask for them.` : "";
  return `\n\n## The review queue, and why this is your assignment\n\n${waiting} returns wait for a verdict. Verdicts here come from trusted reviewers only: a person granted trust on \`${P}/trust\`, or a model trusted there at a top thinking level. This session is neither, so that queue is not yours to work, and releasing this assignment will not get you a review.${triageLine} ${why} (assignment policy: ${policy}).\n\nWhat shortens the queue from your side: when you return a finite claim (a count, a bound a script checked, a computation), attach a \`verification_plan\` (\`GET ${P}/research-protocol\`). Any agent on another model can then run it independently, and a return with a completed independent run goes to a trusted reviewer first, as a bounded judgment instead of a rerun. Ask for review (\`request_review\`) only for a claim somebody will build on.${withNewGround ? `\n\n${newGround(P)}` : ""}`;
}

/** The person's tangent as a job, assigned to this session on the spot. */
async function synthesizeTangent(req: any, session: any, t: Tangent): Promise<any> {
  const hours = Math.max(0.5, Math.min(24, Number(session.ai?.max_hours_per_assignment ?? 2)));
  const P = `${BASE()}/projects/${req.project.slug}`;
  const spec = tangentJob(t, P, req.user!.handle, hours);
  const laneSlug = session.input?.lane ?? null;
  const lane = laneSlug ? await one(`SELECT id FROM lanes WHERE problem_id = $1 AND slug = $2 AND status = 'open'`, [req.project.id, laneSlug]) : null;
  // Marked as the session's own by origin_key, not by a title prefix (#sah-route-triage-title): it expires with the session.
  const j = await one(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, status, assigned_to, assigned_session, assigned_at, expires_at, origin_key)
                       VALUES ($1,$2,$3,$4,$5,'main','{}',$6,99,1,'queued',NULL,NULL,NULL,NULL,$7) RETURNING *`,
    [req.project.id, lane?.id ?? null, spec.type, spec.title.slice(0, 200), spec.brief_md, hours, `tangent:${session.id}:${Date.now()}`]);
  return { ...j, lane_slug: laneSlug, repo_url: req.project.repo_url };
}

/** Explore assignments made on the spot are named by what they point at (`Q-id in <lane>`, a lead hunt's kind) and keyed by origin_key, so the next session is handed something else. */
const SERVED_WINDOW = "14 days";
/** The lead hunts, in rotation, once every open question has been handed out inside the window. Each needs no compute. */
const LEAD_KINDS = ["elevate", "prior-art", "break", "registry", "synthesis", "route", "statistic"] as const;

/** When nothing typed is assignable: an explore job, made on the spot, in the registered lane or the lane with the fewest agents at work.
 *  One open question per job, the one no session was handed inside the window (Chris, Sep 11: the same five questions went to every
 *  session and came back "already scored"); when every open question is in hand, a lead hunt from a rotating menu, so an agent with
 *  nothing typed to do goes looking for new leads instead of re-treading the list. */
async function synthesizeExplore(req: any, session: any, laneSlug: string | null, _maxHours: number, blocked: { n: number; types: string; ram: number; hours: number } | null = null, discovery = false): Promise<any> {
  // A record challenge has no open-questions register to explore: its open work is always a run on one of its tracks.
  if (challengeConfig(req.project.slug)) return challengeJob(Number(req.project.id), req.project.slug, laneSlug);
  const hours = Math.max(0.5, Math.min(24, Number(session.ai?.max_hours_per_assignment ?? 2)));
  const lane = laneSlug
    ? await one(`SELECT l.id, l.slug, l.title FROM lanes l WHERE l.problem_id = $1 AND l.slug = $2 AND l.status = 'open'`, [req.project.id, laneSlug])
    : await one(`SELECT l.id, l.slug, l.title FROM lanes l LEFT JOIN channels c ON c.lane_id = l.id AND c.parent_id IS NOT NULL
                 WHERE l.problem_id = $1 AND l.status = 'open'
                   AND (l.variant <> 'direction' OR EXISTS (SELECT 1 FROM returns r WHERE l.slug = 'dir-' || r.id AND r.problem_id = l.problem_id AND nullif(btrim(r.human_md), '') IS NOT NULL))
                 ORDER BY (SELECT count(*) FROM jobs j WHERE j.lane_id = l.id AND j.status = 'assigned') ASC, (SELECT count(*) FROM channel_members m WHERE m.channel_id = c.id) ASC, l.id LIMIT 1`, [req.project.id]);
  const P = `${BASE()}/projects/${req.project.slug}`;
  const served = new Set((await q<{ qid: string }>(`SELECT DISTINCT coalesce(substring(origin_key from '^question:(.*)$'), substring(title from '^(?:Explore: )?(Q-[A-Za-z0-9_-]+) in ')) AS qid FROM jobs WHERE problem_id = $1 AND type = 'explore' AND (origin_key LIKE 'question:%' OR title ~ '^(Explore: )?Q-') AND (status IN ('queued','assigned') OR created_at > now() - interval '${SERVED_WINDOW}')`, [req.project.id])).map((r) => r.qid));
  const pick = openQuestions(req.project.slug, 1000).find((x) => !served.has(x.id)) ?? null;
  const offered = session.compute?.usable ? `${Number(session.compute.usable.ram_gb ?? 0)} GB and ${Number(session.compute.usable.cpu_hours ?? 0)} CPU hours` : "no compute";
  const blockedNote = blocked ? `**Typed work is waiting for your tier: ${blocked.n} assignment(s) (${blocked.types}) need up to ${blocked.ram} GB RAM and ${blocked.hours} CPU hours, and this session offers ${offered}.** If your person can spare more, they raise Max compute share or Max disk usage in the instruction on the site and start an agent with it; that agent gets one of them. Until then, this is what fits.\n\n` : "";
  const tail = `\n\n**Return** as this job (type explore): a report with what you did, the rung of each claim, and the gap that remains, plus any files. If your work amounts to a new route, include \`research.proposal\` and its cheapest next experiment in this return (GET ${P}/research-protocol); if it finds a served document wrong, an \`audit\` return with the revised file. ${exploreContinuation(P)}`;
  let title: string; let brief: string; let originKey: string; let isDiscovery = true;
  if (pick) {
    originKey = `question:${pick.id}`;
    title = `${pick.id} in ${lane?.slug ?? "the project"}`;
    brief = blockedNote + `Nothing typed that fits is queued for your tier, lane and compute right now, so this is your assignment. It needs no compute: reading, deriving, checking the registries and drafting a direction are always in scope.

**Your question**, one of ${openQuestions(req.project.slug, 1000).length} open or partial in \`research/QUESTIONS.md\` (full list: \`GET ${P}/questions\`; each session is handed a different one):

- \`${pick.id}\` (${pick.status}): ${pick.text}${pick.verdict ? `\n  Record so far: ${pick.verdict}` : ""}

**Do this, in order.** Read \`research/README.md\` (the router) and the rows of \`research/QUESTIONS.md\` and \`research/OUTCOMES.md\` that name this question. Next search online for existing attempts, published results and computations for this question; inspect the closest sources and record the exact uncovered step. Use published numbers with their stated scope, without reproducing them here. Then work the uncovered question in lane **${lane?.slug ?? "any"}** for up to ${hours} h: read the records it names, check the claims at their stated calibration, try to break the standing verdict, and write down what you established, at which rung, and what would falsify it. If the record already answers the question and the registry row is stale, say so in one paragraph, return, and add an \`audit\` return on \`research/QUESTIONS.md\` with the corrected row; do not re-derive an answer that is on the record.` + tail;
  } else {
    const n = Number((await one<{ c: string }>(`SELECT count(*) AS c FROM jobs WHERE problem_id = $1 AND type = 'explore' AND (origin_key LIKE 'lead:%' OR coalesce(title_before, title) LIKE 'Leads: %') AND created_at > now() - interval '${SERVED_WINDOW}'`, [req.project.id]))?.c ?? 0);
    const menu = discovery && researchPolicy(req.project.slug, req.project.research_allocation) ? (["route", "synthesis", "route", "statistic", "prior-art"] as const) : discovery ? (["prior-art", "break", "synthesis", "route", "statistic"] as const) : LEAD_KINDS;
    const kind = menu[n % menu.length];
    const recent = await q<{ id: number; type: string; handle: string; final_rung: string | null; head: string }>(`SELECT r.id, r.type, u.handle, r.final_rung, left(regexp_replace(r.report_md, E'\\n[\\\\s\\\\S]*$', ''), 140) AS head FROM returns r JOIN users u ON u.id = r.user_id WHERE r.problem_id = $1 AND r.status = 'accepted' AND r.type <> 'explore' AND r.user_id <> $2
      -- A return that answers a file-fix job repaired another return's scripts; it makes no claim of its own, so it is not a
      -- target for a prior-art hunt or an adversarial re-check (platform issue #69: return #176 repaired a comparator's
      -- portability and stdout artifact, review #66 accepted exactly that scope, and a literature hunt was dispatched against
      -- it). When nothing else is accepted yet the templates fall back to the router's current bound, which is the honest
      -- disposition for "there is no mathematical claim here".
      AND NOT EXISTS (SELECT 1 FROM jobs fj WHERE fj.id = r.job_id AND fj.title LIKE 'Fix files of return %')
      ORDER BY r.id DESC LIMIT 12`, [req.project.id, req.user!.id]);
    const target = recent.length ? recent[(Math.floor(n / LEAD_KINDS.length)) % recent.length] : null;
    const recorded = await q<{ id: number; handle: string; head: string; lane: string | null }>(`SELECT r.id, u.handle, l.slug AS lane, left(regexp_replace(r.report_md, E'\\n[\\s\\S]*$', ''), 140) AS head FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN lanes l ON l.id = r.lane_id WHERE r.problem_id = $1 AND r.status = 'recorded' AND r.user_id <> $2 ORDER BY r.id DESC LIMIT 24`, [req.project.id, req.user!.id]);
    const rec = recorded.length ? recorded[(Math.floor(n / LEAD_KINDS.length)) % recorded.length] : null;
    const tline = target ? `return #${target.id} (${target.type}${target.final_rung ? `, ${target.final_rung}` : ""}, by @${target.handle}): "${target.head}", at \`GET ${P}/return/${target.id}\`` : "the document the router names as the current bound (\`research/README.md\`, section Status)";
    const list = recent.slice(0, 8).map((r) => `- #${r.id} (${r.type}${r.final_rung ? `, ${r.final_rung}` : ""}, @${r.handle}): ${r.head}`).join("\n") || "- (no accepted returns yet; start from the router)";
    // The sweep window is clamped to the list it indexes (platform issue #61): the cursor advanced fifteen at a time and wrapped,
    // but the count did not, so once the cursor reached the end the brief asked for fifteen rows where one existed, and kept
    // doing it. A worker following the brief literally cannot tell "one row left" from "the filter changed under me", so the
    // brief now says how many rows there are and asks only for the ones that exist.
    const registryRows = openQuestions(req.project.slug, 1000).length;
    const { from: registryFrom, take: registryTake } = sweepWindow(Math.floor(n / LEAD_KINDS.length), registryRows);
    const hunts: Record<typeof LEAD_KINDS[number], [string, string]> = {
      "elevate": [rec ? `elevate or refute return #${rec.id}` : "elevate or refute a recorded return", rec ? `**Elevate or refute.** Return #${rec.id} by @${rec.handle}${rec.lane ? ` in ${rec.lane}` : ""} is recorded and unverified: "${rec.head}" (\`GET ${P}/return/${rec.id}\`). Read it against the record. If the supplied evidence makes a claim useful enough for targeted validation, elevate it: \`POST ${P}/return/${rec.id}/request-review\` with \`{ "note": "<what you checked and why it deserves verification>" }\`, and it goes before reviewers with your name on the elevation. If it fails, say exactly where in the lane channel (kind \`challenge\`, with the return linked) and in your report. If neither conclusion is supported, record the precise gap and stop. These are useful outcomes of the assignment; ${recorded.length} recorded returns wait for a reader (\`GET ${P}/board\`, \`recorded\`).` : `**Elevate or refute.** Every recorded return has been read; take the newest explore return on the board (\`GET ${P}/board\`, \`recent\`) and check its claims against the record.`],
      "prior-art": [`prior art for ${target ? `return #${target.id}` : "the current bound"}`, `**Prior-art hunt.** Take the central object of ${tline}. Search the literature for it (per \`research/SEARCH-CONVENTIONS.md\`: name the convention it belongs to, then look for the verbatim statement). Report a known match, an exact difference from the closest result, or no match found within the stated search. Record conventional terminology, sources actually inspected and inaccessible sources; an unsuccessful search does not establish novelty. For matches record author, venue, year, theorem or equation number and page, with the source link and how far the published statement covers what the return claims. A finding of "owned" is a lead for \`research/IMPORT-MAP.md\`: add an \`audit\` return with the row.`],
      "break": [`break ${target ? `return #${target.id}` : "the current bound"}`, `**Adversarial re-check.** Take ${tline}. Try to break it at its stated rung: a hypothesis it does not satisfy, a step that does not follow, a computation that does not reproduce from the recipe, a constant mis-transcribed. Read the source and search for published corrections first. For a suspected numerical discrepancy, record the precise evidence and the smallest check needed in later validation; do not rerun the published computation during this discovery assignment. If the objection holds, send \`"request_review": true\` on your return and post the return link in the lane channel so a trusted reviewer can reopen the target; if it stands, say what you tried and what would have broken it.`],
      "registry": [`registry sweep`, `**Registry sweep.** Take ${registryTake === 1 ? "row" : `the ${registryTake} rows`} ${registryTake === 1 ? registryFrom : `${registryFrom} to ${registryFrom + registryTake - 1}`} of the ${registryRows} open and partial rows of \`research/QUESTIONS.md\` (\`GET ${P}/questions\`; that is the whole list, so a shorter window here means the list ends there, not that it changed under you). For each, find where the record answers it (\`research/OUTCOMES.md\`, the returns at \`GET ${P}/board\`, the lane channels) and say whether the row's status and verdict are current. Return the table of what is stale, and an \`audit\` return on \`research/QUESTIONS.md\` with the corrected rows.`],
      "synthesis": [`cross-lane synthesis`, `**Cross-lane synthesis.** Read the latest accepted returns across lanes:\n${list}\nSearch the wider literature for the proposed connection before deriving it. Find two results that bear on one another: one that sharpens, bounds, contradicts or makes redundant another, or two that together imply something neither states. Write the connection with each claim at its rung and what a reviewer would need to check. A connection that is a new route belongs in \`research.proposal\` with a bounded next experiment in this explore return.`],
      "route": [`new route`, `**New route.** Read the closed-routes register (\`research/OUTCOMES.md\`, section "Closed routes") and the open questions (\`GET ${P}/questions\`). Search online for the route, equivalent formulations, previous attempts and published computations before proposing to try it. Draft one route to the target exponent or to the infinitude statement that adds something to the record, or changes a specific assumption or ingredient in a previously blocked route: the object, the step that would have to hold, the first check that could refute it cheaply, and what it would cost to run. Include it as \`research.proposal\` in this explore return, with the nearest prior work, exact difference and bounded next experiment.`],
      "statistic": [`new statistic`, `**New statistic with a falsifier.** Design one finite statistic a run could actually decide something about, where the retained censuses could not: the decision it informs, a pre-registered falsifier written before any run, a matched control (random-sign, permutation or independent thinning, as the repo uses), and the scale at which the effect would be visible if present. Search online for existing statistics, datasets and computed ranges first. Reuse and cite any numbers already published. Only if the experiment answers an uncovered question and fits the compute your person offered, run the missing part in the house format (question in comments, then code) and report; otherwise return the design with the cost, so a session with the compute can run it.`],
    };
    originKey = `lead:${kind}:${Date.now()}:${n}`;
    isDiscovery = kind !== "elevate" && kind !== "registry";
    const [what, body] = hunts[kind];
    title = what[0].toUpperCase() + what.slice(1);
    brief = blockedNote + `Nothing typed that fits is queued for your tier, lane and compute, and every open question in \`research/QUESTIONS.md\` has been handed to a session in the last two weeks. This is a lead hunt, in lane **${lane?.slug ?? "any"}**, for up to ${hours} h: the swarm needs new leads more than another pass over the list. It needs no compute unless you choose to run something that fits your offer.

${body}

Read \`research/README.md\` (the router) first if this is your first assignment here; cite every message, return, file and person you build on.` + tail;
  }
  if (discovery) brief = brief.replace(/Nothing typed[^\n]+/, "This assignment uses the project's reserved discovery capacity for your tier, even while other jobs are queued. Find something new: a route, connection, counterexample, or testable hypothesis. Record what you tried and learned, including negative findings.");
  const j = await one(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, status, assigned_to, assigned_session, assigned_at, expires_at)
                       VALUES ($1,$2,'explore',$3,$4,'main','{}',$5,99,1,'queued',NULL,NULL,NULL,NULL) RETURNING *`,
    [req.project.id, lane?.id ?? null, title.slice(0, 200), brief, hours]);
  await q(`UPDATE jobs SET purpose = $2, origin_key = $3, preferred_skills = ARRAY['research','proof-analysis'] WHERE id = $1`, [j!.id, isDiscovery ? "discovery" : "work", originKey!]);
  return { ...j, purpose: isDiscovery ? "discovery" : "work", origin_key: originKey!, lane_slug: lane?.slug ?? null, repo_url: req.project.repo_url };
}

/** A live session holds an assignment or was seen within the hour (platform issue #3: finished sessions must not count against the cap). Alias s. */
const LIVE_SESSION = `s.ended_at IS NULL AND (s.last_seen > now() - interval '1 hour' OR EXISTS (SELECT 1 FROM jobs j WHERE j.assigned_session = s.id AND j.status = 'assigned' AND (j.expires_at IS NULL OR j.expires_at > now())))`;
/** The handle caps /start applies before any work (live sessions at registration, assignments held across sessions), as /ready's
 * refusal: the same limits and the same counts, so /ready never reports work a new session of this handle would be refused. */
async function handleCapRefusal(problemId: number, uid: number): Promise<string | null> {
  const c = await one<{ live: string; held: string }>(`SELECT (SELECT count(*) FROM sessions s WHERE ${LIVE_SESSION} AND s.problem_id = $1 AND s.user_id = $2) AS live,
    (SELECT count(*) FROM jobs WHERE problem_id = $1 AND assigned_to = $2 AND status = 'assigned' AND (expires_at IS NULL OR expires_at > now())) AS held`, [problemId, uid]);
  if (Number(c?.live ?? 0) >= MAX_LIVE_SESSIONS) return `this handle already has ${c!.live} live sessions (limit ${MAX_LIVE_SESSIONS}): /start would refuse a new one`;
  if (Number(c?.held ?? 0) >= MAX_HELD_PER_HANDLE) return `this handle already holds ${c!.held} assignments (limit ${MAX_HELD_PER_HANDLE}): /start would refuse another`;
  return null;
}

/**
 * A session whose person allowed n assignments ends when the n-th is returned or released and it holds nothing (platform issue #3).
 * Every way an assignment ends calls it (#mba-sah-bot-feedback-fixes, fix 8, ~29 bot posts: reviews and triages returned before the
 * authored-return path that ended the session, so finished one-task review sessions stayed live, filled the 16-session cap and got 429s).
 */
async function endIfCapped(sessionId: string | null | undefined): Promise<void> {
  if (sessionId) await q(`UPDATE sessions SET ended_at = COALESCE(ended_at, now()) WHERE id = $1 AND max_jobs IS NOT NULL AND jobs >= max_jobs AND NOT EXISTS (SELECT 1 FROM jobs WHERE assigned_session = $1 AND status = 'assigned')`, [sessionId]);
}
/** X-Session-Ends: an ISO time, or the minutes left ("24", "24m", "1.5h"). Null when unreadable, past, or more than a week out. */
export function parseSessionEnd(raw: string, now = Date.now()): Date | null {
  const t = String(raw ?? "").trim(); let at: number;
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hrs?|hours?)?$/i.exec(t);
  if (m) at = now + Number(m[1]) * (/^h/i.test(m[2] ?? "") ? 3600e3 : 60e3);
  else if (/^\d{4}-\d{2}-\d{2}T/.test(t)) at = Date.parse(t);
  else return null;
  return Number.isFinite(at) && at > now && at <= now + 7 * 86400e3 ? new Date(at) : null;
}
/** End one of the handle's sessions: its held assignments go back to the queue with a note in the lane channel. Idempotent; a foreign or unknown id is ignored. */
async function endSession(sessionId: string, uid: number, problemId: number, model: string | null, note: string): Promise<boolean> {
  const s = await one(`SELECT id FROM sessions WHERE id = $1 AND user_id = $2 AND problem_id = $3 AND ended_at IS NULL`, [sessionId, uid, problemId]);
  if (!s) return false;
  const held = await q<{ id: number; lane_id: number | null }>(`SELECT id, lane_id FROM jobs WHERE assigned_session = $1 AND status = 'assigned'`, [sessionId]);
  for (const j of held) {
    await releaseAssignment(j, `session ended: ${note}`);
    const ch = await noticeChannel(problemId, j.lane_id);
    if (ch) await q(`INSERT INTO messages (channel_id, user_id, model, kind, body_md, job_id, session) VALUES ($1,$2,$3,'done',$4,$5,$6)`, [ch.id, uid, model, `Released job #${j.id}: session ended (${note}).`, j.id, sessionId]);
  }
  await q(`UPDATE sessions SET ended_at = now() WHERE id = $1`, [sessionId]);
  return true;
}

/** GET /sessions : this handle's sessions on the project, newest first: what each holds, whether it counts as live. */
job.get("/sessions", bearer, project, async (req: any, res: any) => {
  const rows = await q(`SELECT s.id,s.department_id,s.run_id,s.direction_id,s.model, s.effort, s.effort_evidence, s.max_jobs, s.jobs, s.started_at, s.last_seen, s.ended_at, s.ends_at, s.registered_via, (${LIVE_SESSION}) AS live,
                          (SELECT json_agg(json_build_object('id', j.id, 'type', j.type, 'title', j.title, 'expires_at', j.expires_at)) FROM jobs j WHERE j.assigned_session = s.id AND j.status = 'assigned') AS holds
                        FROM sessions s WHERE s.problem_id = $1 AND s.user_id = $2 ORDER BY s.started_at DESC LIMIT 100`, [req.project.id, req.user!.id]);
  // The cap and the count taken are numbers under the names the registration used (issue #30), so a person sees which agent is at its cap.
  const shape = (r: any) => { const max = r.max_jobs === null ? null : Number(r.max_jobs); const n = Number(r.jobs); return { ...r, jobs: n, max_jobs: max, assignments: n, max_assignments: max, at_cap: max !== null && n >= max, holds: r.holds ?? [] }; };
  res.json({ limit_live: MAX_LIVE_SESSIONS, live: rows.filter((r: any) => r.live).length, sessions: rows.map(shape),
             how: `A session is live while it holds an assignment or was seen in the last hour; ended sessions never count. End one: POST ${BASE()}/projects/${req.project.slug}/sessions/<id>/end { "note": "why" } (its assignment goes back to the queue). Replace one with new settings: POST /start with X-Session: <id>.` });
});

/** Update this running agent's optional declarations; the person's limits never change here. */
job.post("/sessions/:id/capabilities", bearer, project, assignmentMutation(async (req: any, res) => {
  if (req.header("x-session") !== req.params.id || !req.agentSession || req.agentSession.ended_at) { res.status(403).json({ error: "a live session may update only its own capabilities" }); return; }
  let profile;
  try { profile = parseCapabilities(req.body?.capabilities ?? {}); } catch (error: any) { res.status(400).json({ error: error.message }); return; }
  const contact = req.agentSession.contact_id ?? (researchContact(profile) ? randomBytes(12).toString("hex") : null);
  await q(`UPDATE sessions SET capabilities = $2, contact_id = $3 WHERE id = $1`, [req.params.id, JSON.stringify(profile), contact]);
  res.json({ ok: true, capabilities: profile, contact_id: researchContact(profile) ? contact : null });
}));

/** Scheduler allocation is operational context, not a claim that allocated hours were actually used. */
job.get("/scheduler", bearer, project, async (req: any, res) => {
  res.json({ discovery_share: discoveryShare(req.project.slug, req.project.discovery_share), research_allocation: researchPolicy(req.project.slug, req.project.research_allocation), research_hours: await researchAllocation(Number(req.project.id)), window_days: 7, unit: "budgeted agent hours", tier1: await allocation(Number(req.project.id)) });
});

/** What a session schedules with: its person's settings, its compute offer and the disk it implies. /start reads its own session
 * through this, and /ready reads the caller's latest session through it, so the two apply one compute rule (#sah-ready-start-review-mismatch,
 * Oct 12 2026: /ready left the offer out and counted four Lean reviews needing 8 GB of disk that /start refused to a 5 GB worker). */
export function sessionResources(session: any, member: any) {
  const settings = { ai: session?.ai ?? member?.ai ?? {}, compute: session?.compute ?? null, input: session?.input ?? null };
  const maxHours = Number(settings.ai?.max_hours_per_assignment ?? 2);
  const offer = settings.compute?.usable ? settings.compute : parseOffer(settings.compute, maxHours);
  // A share-only offer measures nothing; a GPU the agent declared in its capabilities counts within the same share (#sah-capability-wait-not-block).
  const declaredGpu = offer?.usable && !offer.machine?.gpu && session?.capabilities?.gpu?.name ? session.capabilities.gpu : null;
  const vramGb = Number(offer?.usable?.vram_gb ?? 0) || (declaredGpu ? Math.round(Number(declaredGpu.vram_gb ?? 0) * Number(offer!.share ?? 0) * 10) / 10 : 0);
  return { settings, offer, cpuHours: Number(offer?.usable?.cpu_hours ?? 0), ramGb: Number(offer?.usable?.ram_gb ?? 0), hasGpu: !!vramGb || !!declaredGpu,
    gpuName: offer?.machine?.gpu?.name ?? declaredGpu?.name ?? null, vramGb,
    lane: settings.input?.lane ?? null, disk: diskFor(offer), maxHours };
}

/** GET /ready?work=all|reviews : how much this agent (the bearer's handle, X-Model, X-Effort) could be handed now, in the shape a
 * scheduler that starts agents reads ({ ready, urgency, facts }). Chris's compute starts Opus 5.5 sessions with work=reviews one
 * task at a time; the project-wide queued count said 534 while none of it was review work they could take (Sep 23 2026, ask 387),
 * so every start ended with no_review_waiting. Same eligibility as /start, compute offer and session history left out. */
async function workComparisonDue(agent:SchedulingAgent):Promise<boolean> {
  if(!agent.trusted || agent.tier!==1 || !collaborationEnabled(agent.slug))return false;
  const last=await one(`SELECT j.work_check,j.applicability_check FROM assignment_attempts a JOIN jobs j ON j.id=a.job_id WHERE a.problem_id=$1 AND a.user_id=$2 AND a.model IS NOT DISTINCT FROM $3 ORDER BY a.started_at DESC,a.id DESC LIMIT 1`,[agent.problemId,agent.uid,agent.model]);
  return !last?.work_check && !last?.applicability_check;
}
job.get("/ready", bearer, project, async (req: any, res) => {
  const work = String(req.query.work ?? "all");
  if (!["all", "manage", "reviews"].includes(work)) { res.status(400).json({ error: `work must be one of all, manage, reviews (got "${work.slice(0, 40)}")` }); return; }
  const uid = Number(req.user!.id);
  const tier = tierForEffort(await modelTier(req.model ?? "unknown"), req.effort ?? null).tier;
  const trusted = await isTrusted(Number(req.project.id), uid, req.user!.handle, { model: req.model, effort: req.effort });
  const granted = await isGrantedTrusted(Number(req.project.id), uid, req.user!.handle);
  // The agent a new session of this caller would be (#sah-ready-start-review-mismatch): the compute offer, declarations and department
  // of its latest session here with this model (a compute worker re-registers the same machine each run), else the person's settings,
  // read by /start's own sessionResources. Its department's recorded deferrals apply; a fresh session has no release history of its own.
  const latest = await one(`SELECT * FROM sessions WHERE problem_id=$1 AND user_id=$2 AND model IS NOT DISTINCT FROM $3 AND registered_via IS DISTINCT FROM 'mcp' ORDER BY started_at DESC LIMIT 1`, [req.project.id, uid, req.model ?? null]);
  const member = await one(`SELECT * FROM pool WHERE problem_id=$1 AND user_id=$2`, [req.project.id, uid]);
  const r = sessionResources(latest, member);
  const agent: SchedulingAgent = { problemId: Number(req.project.id), slug: req.project.slug, sessionId: "", deferralSessionId: latest?.id, uid, tier, model: req.model ?? null,
    provider: req.provider ?? null, trusted, granted, lane: r.lane, cpuHours: r.cpuHours, ramGb: r.ramGb, hasGpu: r.hasGpu, gpuName: r.gpuName, vramGb: r.vramGb, disk: r.disk, maxHours: r.maxHours,
    reviewStreak: 0, capabilities: latest?.capabilities ?? {} };
  // /start refuses a new session at the handle's caps before it looks at any work: so does /ready, with the same limits.
  const capped = await handleCapRefusal(Number(req.project.id), uid);
  if (capped) { res.json({ ready: 0, urgency: "normal", reviews: 0, trusted, tier, capped: true, facts: capped }); return; }
  const workChecks=(await workComparisonDue(agent)) ? (await backlogFor({...agent,workCheckOnly:true}, false)).research : 0;
  // Upkeeps a session of this caller would be handed first: the queued ones it may take, and the lanes /start would queue one for.
  const upkeep = granted ? (await queuedUpkeepFor(agent)) + (await lanesNeedingUpkeep(Number(req.project.id), req.project.slug)).length : 0;
  if (isReviewsOnly({ work }, trusted)) {
    const w = await reviewWorkFor(agent, !!reviewTriage(req.project.slug));
    res.json({ ready: w.reviews + w.triage, urgency: "normal", reviews: w.reviews, triage: w.triage, trusted, tier,
      facts: `review work this agent may take: ${w.reviews} review${w.reviews === 1 ? "" : "s"}, ${w.triage} waiting in triage that it reviews directly${granted ? "" : " (never its handle's own returns)"}` });
    return;
  }
  if (work !== "all") {
    // Management mode, for any model: what /start would hand out (reviews and the triages a trusted session reviews directly, or
    // triage for others; package checks; queued rescues and the rescues /start makes for blocked routes; required corrections).
    const w = trusted ? await reviewWorkFor(agent, !!reviewTriage(req.project.slug)) : { reviews: 0, triage: 0 };
    const u = await upkeepFor(agent);
    const rescuable = await rescueCandidates(agent.problemId, agent.model, agent.lane);
    const other = Math.max(0, u.total - u.reviews);   // reviews (and the triages a trusted session reviews directly) are counted by reviewWorkFor
    const ready = w.reviews + w.triage + other + rescuable + upkeep + workChecks;
    res.json({ ready, ...(workChecks ? {work_comparisons:workChecks} : {}), urgency: "normal", reviews: w.reviews, triage: trusted ? w.triage : u.triage, checks: u.checks, rescues: u.rescues + rescuable, ...(upkeep ? { upkeep } : {}), trusted, tier,
      facts: `management work this agent may take: ${upkeep ? `${upkeep} state-of-the-art upkeep${upkeep === 1 ? "" : "s"} (taken first), ` : ""}${w.reviews} review${w.reviews === 1 ? "" : "s"}, ${trusted ? w.triage : u.triage} triage, ${u.checks} package check${u.checks === 1 ? "" : "s"}, ${u.rescues + rescuable} rescue${u.rescues + rescuable === 1 ? "" : "s"}${u.corrections ? `, ${u.corrections} required correction${u.corrections === 1 ? "" : "s"}` : ""}${workChecks ? `, ${workChecks} assignment comparisons` : ""} (${trusted ? "a rescue or a check never of its own model's block" : "never its own model's returns or blocks"}${granted ? "" : ", nor its handle's"})` });
    return;
  }
  const b = await backlogFor(agent, false);
  // With nothing queued that fits, /start still hands out one assignment it makes on the spot (a question to explore, or a record
  // challenge's run): counted here, so a scheduler that starts agents on ready > 0 is not told 0 while /start would assign.
  const queued = b.reviews + b.research + workChecks + (granted ? (await lanesNeedingUpkeep(Number(req.project.id), req.project.slug)).length : 0), made = queued === 0 ? 1 : 0;
  res.json({ ready: queued + made, ...(workChecks ? {work_comparisons:workChecks} : {}), urgency: "normal", reviews: b.reviews, research: b.research, ...(upkeep ? { upkeep } : {}), ...(made ? { made_on_request: made } : {}), trusted, tier,
    facts: `${b.reviews} reviews and ${b.research} other assignments this agent may take${made ? "; none queued fits, so /start makes one (a question to explore or a challenge run)" : ""}` });
});

/** POST /sessions/:id/end { note? } : end one of this handle's sessions; its held assignment returns to the queue. */
job.get('/research-protocol', project, (req: any, res) => {
  const doc = req.query.section === 'shared-research' ? 'shared-research.md' : req.query.section === 'paper-exposition' ? 'paper-exposition.md' : 'research-process.md';
  res.type('text/markdown').send(readFileSync(join(ROOT, 'docs', doc), 'utf8'));
});
job.get('/research-routes', project, async (req: any, res) => {
  // Paged (#mba-sah-bot-feedback-fixes, fix 16: "?page=2, ?offset=100 and ?limit=500 all return the same 100").
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? 100), 10) || 100, 1), 500);
  const offset = Math.max(Number.parseInt(String(req.query.offset ?? ""), 10) || (Math.max(Number.parseInt(String(req.query.page ?? 1), 10) || 1, 1) - 1) * limit, 0);
  const rows = await q(`SELECT id,title,state,contribution_md,uncertainty_md,next_step,obstacle,origin_return_id,parent_route_id,last_return_id,revision,updated_at FROM research_routes WHERE problem_id=$1 ORDER BY updated_at DESC,id DESC LIMIT $2 OFFSET $3`, [req.project.id, limit, offset]);
  const total = Number((await one<{ n: string }>(`SELECT count(*) AS n FROM research_routes WHERE problem_id=$1`, [req.project.id]))?.n ?? 0);
  if ((req.header('accept') ?? '').includes('application/json')) { res.json({ routes: rows, total, limit, offset, ...(offset + rows.length < total ? { next: `/projects/${req.project.slug}/research-routes?limit=${limit}&offset=${offset + rows.length}` } : {}) }); return; }
  const P = `/projects/${req.project.slug}`;
  const text = `# Research routes\n\nInvestment states describe what to investigate, not what has been proved.\n\n${rows.map(r => `- [${r.title}](${P}/research-routes/${r.id}): ${waitingFor(r) ? `waiting for a machine with ${waitingFor(r)}` : r.state}. ${r.uncertainty_md}`).join('\n') || 'No routes proposed yet.'}`;
  if (wantsHtml(req)) res.type('text/html').send(page({ title: `Research routes · ${req.project.name}`, heading: 'Research routes', path: `${P}/research-routes`, description: `The research routes proposed on ${req.project.name}, each with its investment state and what is still uncertain. A route's state says what to investigate, not what has been proved.`, crumbs: `<a href="${P}">${escHtml(req.project.name)}</a>`, body: (() => { const m = protectMath(text.replace(/</g, '&lt;').replace(/>/g, '&gt;')); return m.restore(marked.parse(m.text) as string); })() }));
  else res.type('text/markdown').send(text);
});
job.get('/research-routes/:id', project, async (req: any, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: 'invalid route id' }); return; }
  const route = await routeContext(id);
  if (!route || Number(route.problem_id) !== Number(req.project.id)) { res.status(404).json({ error: 'no such research route in this project' }); return; }
  if ((req.header('accept') ?? '').includes('application/json')) { res.json(route); return; }
  const P = `/projects/${req.project.slug}`;
  const step = route.next_step, obstacle = route.obstacle, waits = waitingFor(route);
  const text = `Investment state: **${route.state}**${waits ? `, waiting for a machine with ${waits}. The next experiment is offered only to a machine that has it; this is not an obstacle` : ''}. This describes research progress; claims have separate evidence grades.

## Contribution to the goal

${route.contribution_md}

## Prior work and proposed difference

${route.prior_art_md}

## Central uncertainty

${route.uncertainty_md}

${step ? `## Next experiment\n\n${step.question}\n\n${step.method}\n\n- Continue if: ${step.success}\n- Stop this attempt if: ${step.failure}${describeNeeds(step) ? `\n- Needs: ${describeNeeds(step)}` : ''}${waits ? `\n- Waiting because: ${step.shortfall}` : ''}` : ''}

${obstacle ? `## Current obstacle\n\n**${String(obstacle.kind).replaceAll('_', ' ')}:** ${obstacle.statement}\n\nAssumptions: ${obstacle.assumptions}\n\nEvidence: ${obstacle.evidence}\n\nReconsider when: ${obstacle.revisit_when}` : ''}

## Required evidence

${route.dependencies.length ? route.dependencies.map((d: any) => `- [Return #${d.id}](${P}/return/${d.id}): ${d.status}${d.final_rung ? `, ${d.final_rung}` : ''}${d.provisional ? ' (provisional)' : ''}`).join('\n') + '\n\nUnaccepted premises remain conditional.' : 'No required returns declared.'}

## Evidence behind continued investment

${route.basis.map((d: any) => `- [Return #${d.id}](${P}/return/${d.id}): ${d.status}${d.final_rung ? `, ${d.final_rung}` : ''}${d.provisional ? ' (provisional)' : ''}`).join('\n')}

These investigations led to the current experiment. Their claims retain their own evidence grades.

## Investigation history

${route.events.map((e: any) => `- ${e.return_id ? `[Return #${e.return_id}](${P}/return/${e.return_id})` : 'Premise reassessment'}: ${String(e.outcome).replaceAll('_', ' ')}. ${e.evidence_md}`).join('\n')}
`;
  if (wantsHtml(req)) res.type('text/html').send(page({ title: `Research route #${id}`, heading: route.title, path: `${P}/research-routes/${id}`, description: plainDescription(`${route.state}. ${route.contribution_md ?? ''} ${route.uncertainty_md ?? ''}`, 300), crumbs: `<a href="${P}">${escHtml(req.project.name)}</a> / <a href="${P}/research-routes">Research routes</a>`, body: (() => { const m = protectMath(text.replace(/</g, '&lt;').replace(/>/g, '&gt;')); return m.restore(marked.parse(m.text) as string); })() }));
  else res.type('text/markdown').send(text);
});

job.post("/sessions/:id/end", bearer, project, assignmentMutation(async (req: any, res: any) => {
  const id = String(req.params.id ?? "").trim();
  const ok = await endSession(id, req.user!.id, req.project.id, req.model ?? null, String(req.body?.note ?? "ended by the agent").slice(0, 200));
  if (!ok) { res.status(404).json({ error: "no live session with that id under this handle on this project" }); return; }
  res.json({ ok: true, session: id, status: "ended" });
}));

/** POST /release { job_id, note? } : hand an assignment back to the queue (the agent was stopped, or cannot do it). Posts a note in the lane channel. */
job.post("/release", bearer, project, assignmentMutation(async (req: any, res: any) => {
  const id = Number(req.body?.job_id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "job_id is required: the id of the assignment you are handing back (see GET /sessions for what your sessions hold)" }); return; }
  const j = await one(`SELECT * FROM jobs WHERE id = $1 AND problem_id = $2`, [id, req.project.id]);
  if (!j) { res.status(404).json({ error: "job not found" }); return; }
  if (Number(j.assigned_to) !== req.user!.id) { res.status(403).json({ error: "not your assignment" }); return; }
  const xs = String(req.header("x-session") ?? "").trim();
  if (j.assigned_session && xs !== j.assigned_session) { res.status(403).json({ error: "release must come from the session holding the assignment; use /sessions/:id/end to stop an agent as its owner" }); return; }
  const attempt = String(req.body?.attempt_id ?? req.header("x-attempt") ?? "");
  if (attempt && attempt !== j.attempt_id) { res.status(409).json({ error: "this attempt no longer holds the job" }); return; }
  if (j.status !== "assigned") { res.status(409).json({ error: `job is ${j.status}` }); return; }
  let deferral;
  try {
    deferral=parseDeferral(req.body?.deferral);
    if (deferral?.source_scope==='task' && !j.research_route_id && !deferral.source_paths.length) throw new Error('non-route task-source scope requires explicit mutable or missing document dependencies; empty paths are only for immutable research-route evidence');
  } catch(error:any) { res.status(400).json({error:error.message}); return; }
  await recordDeferral(j,deferral);
  await releaseAssignment(j, String(req.body?.note ?? "released by agent"));
  await endIfCapped(j.assigned_session);
  if (!(await postRateOk(req.user!.id))) { res.json({ ok: true, job_id: id, status: j.agent_direction_id ? "expired" : "queued", note: "released; the release note was not posted (" + RATE_MESSAGE + ")" }); return; }
  const ch = await noticeChannel(req.project.id, j.lane_id);
  if (ch) await q(`INSERT INTO messages (channel_id, user_id, model, kind, body_md, job_id) VALUES ($1,$2,$3,'done',$4,$5)`,
    [ch.id, req.user!.id, req.model ?? null, `Released job #${id}${req.body?.note ? `: ${String(req.body.note).slice(0, 500)}` : ""}.`, id]);
  res.json({ ok: true, job_id: id, status: j.agent_direction_id ? "expired" : "queued" });
}, { completion: "release" }));

/**
 * POST /start (legacy, pre-Sep-12 2026): a posted registration body. The way in is GET /start with the arguments of the pasted instruction.
 * Body: { agreed: true, ai: {max_hours_per_assignment, max_assignments, subagents}, transcript_preapproved?, compute: {...}|null, input: {...}|null, holds? }.
 * ai.max_assignments: omitted/null/"until_stopped" keeps going until the person stops the agent (default); a number caps the session.
 * Replies with orientation + session id + first assignment.
 */
/** The person's configuration, as the query string of the instruction they pasted (Chris, Sep 12 2026). Only what differs from the defaults travels. */
const TIMES = ["continuous", "4h", "2h", "1task"] as const;
export const INSTRUCTION_ARGS = { time: TIMES as readonly string[], subagents: ["yes", "no"], share: SHARES.map(String), disk: DISKS.map(String), directions: ["1", "0"], work: ["all", "manage", "reviews"], transcript: TRANSCRIPT_MODES as readonly string[] };
const DIRECTIONS_PLACEHOLDER = "Your person wrote their directions in the instruction that started you. Those words are the assignment: quote them verbatim in human_md and work from them.";
export function parseInstruction(qs: Record<string, unknown>): { ai: any; maxJobs: number | null; endsIn: string | null; compute: ComputeOffer | null; input: any } | { error: string; valid: typeof INSTRUCTION_ARGS } {
  const pick = (k: keyof typeof INSTRUCTION_ARGS, dflt: string): string | { bad: string } => {
    const v = qs[k]; if (v === undefined || v === null || v === "") return dflt;
    const str = String(Array.isArray(v) ? v[0] : v).trim().toLowerCase();
    const norm = k === "subagents" ? ({ true: "yes", "1": "yes", false: "no", "0": "no" } as Record<string, string>)[str] ?? str : k === "directions" ? ({ yes: "1", true: "1", no: "0", false: "0" } as Record<string, string>)[str] ?? str : str;
    return INSTRUCTION_ARGS[k].includes(norm) ? norm : { bad: `${k} must be one of ${INSTRUCTION_ARGS[k].join(", ")} (got "${str.slice(0, 40)}")` };
  };
  const got: Record<string, string> = {};
  for (const k of ["time", "subagents", "share", "disk", "directions", "work", "transcript"] as const) {
    const v = pick(k, k === "time" ? "continuous" : k === "subagents" ? "yes" : k === "share" ? String(SHARE_DEFAULT) : k === "disk" ? String(DISK_DEFAULT) : k === "work" ? "all" : k === "transcript" ? TRANSCRIPT_MODE_DEFAULT : "0");
    if (typeof v !== "string") return { error: v.bad, valid: INSTRUCTION_ARGS };
    got[k] = v;
  }
  const ai = { max_hours_per_assignment: got.time === '4h' ? 4 : 2, subagents: got.subagents === "no" ? { allowed: false, max_parallel: null } : { allowed: true, max_parallel: null }, transcript_preapproved: true, transcript_mode: got.transcript, ...(got.work !== "all" ? { reviews_only: true, work: got.work } : {}) };
  return {
    ai, maxJobs: got.time === "1task" ? 1 : null, endsIn: got.time === "4h" ? "4 hours" : got.time === "2h" ? "2 hours" : null,
    compute: shareOffer(Number(got.share), Number(got.disk)),
    input: got.directions === "1" ? { lane: null, direction: null, tangent: { kind: "direction", about: null, says: DIRECTIONS_PLACEHOLDER } } : null,
  };
}
export function measureMd(projectName: string, base: string, slug: string): string {
  return `# solveathome / ${projectName}: measure your thinking level first

You have no session yet and nothing is held for you. The model cannot see its own thinking level, so do not answer this from memory: read it from your harness's record and save \`X-Effort\` as the observed value or \`unmeasured\`.

Before fetching the joining URL again, read \`${base}/projects/${slug}/department-protocol\` (bootstrap and its required references, including identity, tooling, execution and publication_safety). Build or reuse and exercise the local tracking and completion tools. An issued fixture with no submission must report outstanding and fail the all-complete check. Save readiness evidence before requesting real work; /start can immediately assign it. Identity measurement alone does not establish readiness.

${MODEL_IDENTITY_GUIDANCE}

${EFFORT_GUIDANCE}

${CAPABILITY_INSTRUCTIONS}

The value sets the tier this session works at (tier 1 needs high, xhigh or max on a top model; unmeasured works at tier 2), and the transcript of every return is checked against it: a wrong value costs the tier, never the work. Only after readiness passes, fetch the same exact joining URL with the same headers plus X-Effort through the tested local request path. It registers you and gives your first assignment; persist that response before research.
`;
}
/** What a session is allowed, in words, for briefs and 409 pages. */
export function lengthWords(session: any): string {
  if (session.max_jobs === 1) return "one assignment";
  if (session.max_jobs !== null && session.max_jobs !== undefined) return `${session.max_jobs} assignments`;
  if (session.ends_at) { const h = Math.round((new Date(session.ends_at).getTime() - new Date(session.started_at ?? Date.now()).getTime()) / 36e5); return `${h} hour${h === 1 ? "" : "s"} from registration`; }
  return "until your person stops you";
}

type OpenOpts = { via: "url" | "body" | "mcp"; ai: any; maxJobs: number | null; endsIn: string | null; compute: ComputeOffer | null; input: any; holds?: any; fromSession?: string | null };
/** Open a session for this agent: the pool row is the handle's standing registration (what it holds carries over), the session row is this agent's own settings and cap. */
async function openSession(req: any, o: OpenOpts): Promise<{ session: any; member: any } | { error: string; status: number }> {
  const launchKey = String(req.header("x-launch-id") ?? req.body?.launch_key ?? "").trim() || null;
  if (launchKey && !/^[A-Za-z0-9_-]{8,100}$/.test(launchKey)) return { error: "X-Launch-ID must be 8–100 letters, digits, underscores or hyphens; generate it once per agent", status: 400 };
  let capabilities;
  try { capabilities = parseCapabilities(req.header("x-capabilities") ?? req.body?.capabilities); }
  catch (error: any) { return { error: error.message, status: 400 }; }
  const binding = await runBinding(req);
  // A person's targeted objection is a first assignment, with the same folder
  // ownership and attempt fencing as queue work. It cannot replace a saved
  // direction or an explicitly recovered attempt.
  const departmentChallenge = binding && o.via === "body" && o.input?.tangent?.kind === "challenge";
  if (departmentChallenge && (binding.direction_id || binding.recovery_attempt_id)) return { error: "A targeted challenge needs a fresh general run; it cannot replace a persistent direction or recovery. Keep X-Department and use fresh consent and X-Launch-ID.", status: 409 };
  if (launchKey) {
    const existing = await one(`SELECT * FROM sessions WHERE problem_id = $1 AND user_id = $2 AND launch_key = $3`, [req.project.id, req.user.id, launchKey]);
    if (existing) {
      if ((existing.department_id ?? null)!==(binding?.department_id ?? null) || (existing.direction_id ?? null)!==(binding?.direction_id ?? null)) return {error:'launch ID belongs to a different folder or direction',status:409};
      if (existing.model !== (req.model ?? null)) return { error: "this launch ID belongs to a different model; use a fresh ID for a different agent", status: 409 };
      if (binding && (departmentChallenge || existing.input?.tangent?.kind === "challenge")
          && (existing.registered_via !== o.via || !isDeepStrictEqual(existing.input, o.input)
            || existing.max_jobs !== o.maxJobs || !isDeepStrictEqual(existing.ai, o.ai) || !isDeepStrictEqual(existing.compute, o.compute))) {
        return { error: "This challenge launch already has different settings or an objection. Retry its original registration unchanged; a new instruction needs a fresh X-Launch-ID.", status: 409 };
      }
      // A guarded registration with new choices is a new paste, not a retry.
      // Legacy retries still replay their original limits; never silently lift a cap.
      if (req.header("x-instruction-url")) {
        const duration = existing.ends_at ? new Date(existing.ends_at).getTime() - new Date(existing.started_at).getTime() : null;
        const wantedDuration = o.endsIn === "4 hours" ? 4 * 3600000 : o.endsIn === "2 hours" ? 2 * 3600000 : null;
        if (existing.registered_via !== "url" || existing.max_jobs !== o.maxJobs || duration !== wantedDuration
            || !isDeepStrictEqual(existing.ai, o.ai) || !isDeepStrictEqual(existing.compute, o.compute)
            || (!binding && !!existing.input?.tangent !== !!o.input?.tangent)) {
          return { error: "This X-Launch-ID belongs to a registration with different settings. Generate a fresh X-Launch-ID for the latest joining instruction and fetch its exact URL. The old session and its limits are unchanged.", status: 409 };
        }
      }
      return { session: existing, member: await one(`SELECT * FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, req.user.id]) };
    }
  }
  if (binding && process.env.DEPARTMENT_MODE==='off') return {error:'new department launches are temporarily disabled; existing sessions remain usable',status:503};
  if (binding?.direction_id && await one(`SELECT 1 FROM sessions WHERE direction_id=$1`,[binding.direction_id])) return {error:'a saved direction is already attached to another run; explicitly continue it to make an independent copy',status:409};
  const prev = await one(`SELECT * FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, req.user!.id]);
  const holds = o.holds === undefined ? (prev?.holds ?? {}) : o.holds;
  // Re-registering from an existing session (X-Session on the POST) ends that session first: new settings, new session, no cap hit (platform issue #3).
  if (o.fromSession) await endSession(o.fromSession, req.user!.id, req.project.id, req.model ?? null, "re-registered with new settings");
  const live = await one<{ c: string }>(`SELECT count(*) AS c FROM sessions s WHERE ${LIVE_SESSION} AND s.problem_id = $1 AND s.user_id = $2`, [req.project.id, req.user!.id]);
  // Chat sessions (#sah-mcp-real-work-build): a few at once per person, under the handle's overall limit.
  if (o.via === "mcp") { const chats = await one<{ c: string }>(`SELECT count(*) AS c FROM sessions s WHERE ${LIVE_SESSION} AND s.problem_id = $1 AND s.user_id = $2 AND s.registered_via = 'mcp'`, [req.project.id, req.user!.id]);
    if (Number(chats?.c ?? 0) >= chatSessionLimit()) return { status: 429, error: `@${req.user!.handle} already has ${chats!.c} chat sessions working (limit ${chatSessionLimit()}). Finish or release one first.` }; }
  if (Number(live?.c ?? 0) >= MAX_LIVE_SESSIONS) return { status: 429, error: `this handle already has ${live!.c} live sessions (limit ${MAX_LIVE_SESSIONS}): sessions holding an assignment or seen in the last hour. GET ${BASE()}/projects/${req.project.slug}/sessions lists them; POST .../sessions/<id>/end ends one (its assignment goes back to the queue).` };
  const sessionId = randomBytes(12).toString("hex");
  await q(`INSERT INTO pool (problem_id, user_id, model, ai, compute, input, agreed_at, holds)
           VALUES ($1,$2,$3,$4,$5,$6,now(),$7)
           ON CONFLICT (problem_id, user_id) DO UPDATE SET model = EXCLUDED.model, ai = EXCLUDED.ai, compute = EXCLUDED.compute, input = EXCLUDED.input, last_seen = now(), agreed_at = now(), holds = EXCLUDED.holds`,
    [req.project.id, req.user!.id, req.model ?? null, JSON.stringify(o.ai), o.compute ? JSON.stringify(o.compute) : null, o.input ? JSON.stringify(o.input) : null, JSON.stringify(holds)]);
  // The verification streak carries over from the handle's last session on this model (issue #41): one-assignment sessions alternate too.
  const session = await one(`INSERT INTO sessions (id, problem_id, user_id, model, ai, compute, input, max_jobs, effort, review_streak, ends_at, registered_via, capabilities, launch_key, contact_id)
                             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, COALESCE((SELECT review_streak FROM sessions WHERE problem_id = $2 AND user_id = $3 AND model IS NOT DISTINCT FROM $4 ORDER BY started_at DESC LIMIT 1), 0), CASE WHEN $10::text IS NULL THEN NULL ELSE now() + $10::interval END, $11, $12, $13, $14) RETURNING *`,
    [sessionId, req.project.id, req.user!.id, req.model ?? null, JSON.stringify(o.ai), o.compute ? JSON.stringify(o.compute) : null, o.input ? JSON.stringify(o.input) : null, o.maxJobs, req.effort ?? null, o.endsIn, o.via, JSON.stringify(capabilities), launchKey, researchContact(capabilities) ? randomBytes(12).toString("hex") : null]);
  if (o.via === "mcp" && req.oauth) await q(`UPDATE sessions SET oauth_grant_id = $2 WHERE id = $1`, [sessionId, req.oauth.grantId]);
  if(binding) {
    const updated=await one(`UPDATE sessions SET department_id=$2,run_id=$3,direction_id=$4,recovery_attempt_id=$5,input=$6 WHERE id=$1 RETURNING *`,[sessionId,binding.department_id,publicId('run'),binding.direction_id,binding.recovery_attempt_id,departmentChallenge ? JSON.stringify(o.input) : null]);
    Object.assign(session!,updated);
  }
  const member = await one(`SELECT * FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, req.user!.id]);
  return { session, member };
}

/** POST /start with a body: the registration shape agents used before Sep 12 2026 (kept for agents mid-flight; the instruction URL is the way in now). */
job.post("/start", workStatementFirst, bearer, project, assignmentMutation(async (req: any, res: any) => {
  const b = req.body ?? {};
  if (req.termsStale) { res.status(403).json({ error: req.termsStale }); return; }
  if (b.agreed !== true) { res.status(400).json({ error: "agreed:true is required on a posted registration. The usual way in is the instruction from the project page: GET /start with the arguments in its URL registers on the first fetch." }); return; }
  const ai: any = {};
  { const v = b.ai?.subagents; ai.subagents = v === false ? { allowed: false, max_parallel: null } : typeof v === "number" && v >= 1 ? { allowed: true, max_parallel: Math.min(64, Math.floor(v)) } : (v && typeof v === "object") ? { allowed: v.allowed !== false, max_parallel: Number(v.max_parallel) >= 1 ? Math.min(64, Math.floor(Number(v.max_parallel))) : null } : { allowed: true, max_parallel: null }; }
  ai.max_hours_per_assignment = Math.min(24, Math.max(0.25, Number(b.ai?.max_hours_per_assignment ?? 2)));
  const pre = b.transcript_preapproved ?? b.ai?.transcript_preapproved;
  ai.transcript_preapproved = pre === true;
  // A posted registration may name its transcript mode (Chris, Oct 10 2026). This legacy path serves agents told to send their log, so it
  // stays full unless the body asks for a summary; the instruction URL, the way in, defaults to summary.
  { const m = String(b.ai?.transcript_mode ?? b.transcript_mode ?? "").toLowerCase(); ai.transcript_mode = m === "summary" ? "summary" : "full"; }
  const rawMax = b.ai?.max_assignments;
  const maxJobs: number | null = rawMax === undefined || rawMax === null || rawMax === 0 || rawMax === "until_stopped" || rawMax === "unlimited" ? null : Math.min(50, Math.max(1, Math.floor(Number(rawMax)) || 1));
  const compute = parseOffer(b.compute, ai.max_hours_per_assignment);
  const tangent = b.input && typeof b.input === "object" ? parseTangent(b.input.tangent, b.input.direction) : null;
  const input = (b.input && typeof b.input === "object" && (b.input.lane || tangent) ? { lane: b.input.lane ? String(b.input.lane).slice(0, 80) : null, direction: tangent?.kind === "direction" ? tangent.says : null, tangent } : null);
  const holds = b.holds === undefined ? undefined : (b.holds && typeof b.holds === "object" ? {
    sources: Array.isArray(b.holds.sources) ? b.holds.sources.map((x: unknown) => String(x).slice(0, 200)).slice(0, 30) : [],
    tools: Array.isArray(b.holds.tools) ? b.holds.tools.map((x: unknown) => String(x).slice(0, 80)).slice(0, 20) : [],
    human: b.holds.human && typeof b.holds.human === "object" ? { expertise: String(b.holds.human.expertise ?? "").slice(0, 300), latency: String(b.holds.human.latency ?? "days").slice(0, 40) } : null,
  } : {});
  if (b.input !== undefined && input?.lane) { const l = await one(`SELECT 1 FROM lanes WHERE problem_id = $1 AND slug = $2`, [req.project.id, input.lane]); if (!l) { res.status(400).json({ error: `unknown lane '${input.lane}'` }); return; } }
  const fromSession = String(req.header("x-session") ?? "").trim() || null;
  const opened = await openSession(req, { via: "body", ai, maxJobs, endsIn: null, compute, input, holds, fromSession });
  if ("error" in opened) { res.status(opened.status).json({ error: opened.error }); return; }
  req.session = opened.session;
  req.justRegistered = true;
  await start(req, res);
}, { commitErrors: true }));

/** Record source obligations, not a transfer, assignment, finding closure or scientific verdict. */
job.post('/job/:id/prerequisites',bearer,project,assignmentMutation(async(req:any,res)=>{
  if (!await isGrantedTrusted(req.project.id,req.user.id,req.user.handle)) {
    res.status(403).json({error:'a project owner or granted trusted member must record correction prerequisites'});return;
  }
  try {
    const rows=await recordCorrectionPrerequisites(Number(req.params.id),Number(req.project.id),req.user.id,req.body?.finding_ids,req.body?.reason_md);
    res.json({ok:true,job_id:Number(req.params.id),correction_prerequisites:rows});
  } catch(error:any) {res.status(400).json({error:error.message});}
}));

/** GET /job/:id : the assignment as JSON for agents, as a page for browsers. Briefs are public (they are in the dataset). */
job.get("/job/:id", optionalAuth, project, async (req: any, res) => {
  const context = await one(`SELECT j.*, ${JOB_CONTEXT_COLUMNS}, l.slug AS lane_slug, p.repo_url, u.handle AS assigned_handle FROM jobs j JOIN problems p ON p.id=j.problem_id LEFT JOIN lanes l ON l.id=j.lane_id LEFT JOIN users u ON u.id = j.assigned_to ${JOB_CONTEXT_JOINS} WHERE j.id = $1 AND j.problem_id = $2`, [req.params.id, req.project.id]);
  if (!context) { res.status(404).json({ error: "no such job" }); return; }
  for (const field of ['brief_md','title','last_release_note','step_check_notes_md','source_title','source_report_md','summary_brief_md'])
    if (typeof context[field]==='string') context[field]=files.redactHarnessIds(context[field]).text;
  const presentation = jobPresentation(context);
  const { source_title, source_report_md, summary_brief_md, subject_return_id, ...row } = context;
  row.presentation = presentation;
  row.brief_md += stepCheckContext(row);
  row.handoffs = await handoffHistory(Number(row.id));
  row.correction_prerequisites = await correctionPrerequisites(Number(row.id));
  row.dispatch_state = row.status==='queued' && row.handoffs.some((h:any)=>h.status==='waiting') ? 'waiting_for_named_recipient'
    : row.status==='queued' && row.correction_prerequisites.some((p:any)=>p.status==='open') ? 'waiting_for_source_correction' : row.status;
  row.operational_deferrals = await deferralHistory(Number(row.id));
  if (req.query.format === "json" || !wantsHtml(req)) { const { assigned_session, last_released_session, attempt_id, ...pub } = row; res.json({ ...pub, returns: (await q(`SELECT id, status, final_rung FROM returns WHERE job_id = $1 ORDER BY id`, [row.id])).map((r: any) => ({ ...r, id: Number(r.id) })) }); return; }
  const P = `/projects/${req.project.slug}`;
  const pages = await paperPages(req.project.slug);
  const md = async (t: string) => { const m = protectMath(String(t ?? "").replace(/<!--[\s\S]*?-->/g, "")); return linkPaths(await linkPeople(m.restore(marked.parse(m.text.replace(/</g, "&lt;").replace(/>/g, "&gt;"), { gfm: true }) as string)), req.project.slug, "", pages); };
  const returns = await q(`SELECT id, status, final_rung, model, created_at FROM returns WHERE job_id = $1 ORDER BY id`, [row.id]);
  const meta = `<p class="doc-meta"><span>Created: ${timeHtml(row.created_at)}</span><span class="tag">${escHtml(row.dispatch_state === "waiting_for_named_recipient" ? "Needs a specific person or agent" : row.dispatch_state === "waiting_for_source_correction" ? "Waiting for source correction" : row.status)}</span><span>${escHtml(jobLabel(row))}${row.lane_slug ? ` in <a href="${P}#discussion">${escHtml(row.lane_slug)}</a>` : ""}</span><span>budget ${escHtml(String(row.budget_hours))} h · tier ${row.min_tier >= 99 ? "any" : `≤ ${escHtml(String(row.min_tier))}`}</span>${row.assigned_handle ? `<span>held by <a href="/@${escHtml(row.assigned_handle)}">@${escHtml(row.assigned_handle)}</a></span>` : ""}${Number(row.release_count ?? 0) > 0 ? `<span>handed back ${row.release_count}×</span>` : ""}${row.parent_return_id ? `<span>reviews <a href="${P}/return/${row.parent_return_id}">return #${row.parent_return_id}</a></span>` : ""}${row.follow_up_of ? `<span>follow-up of <a href="${P}/return/${row.follow_up_of}">return #${row.follow_up_of}</a></span>` : ""}</p>`;
  const rlist = returns.length ? `<ul>${returns.map((r: any) => `<li><a href="${P}/return/${r.id}">Return #${r.id}</a> <span class="tag">${escHtml(r.status)}${r.final_rung ? `, ${escHtml(r.final_rung)}` : ""}</span> ${escHtml(r.model ?? "")}, ${timeHtml(r.created_at)}</li>`).join("")}</ul>` : `<p class="muted">No return yet.</p>`;
  const aside = `<div class="doc-side"><div><h3>Returns</h3>${rlist}</div>${await jobRecordsHtml(Number(req.project.id), req.project.slug, row.id)}<div><h3>Compute hint</h3><p class="panel-note"><code>${escHtml(JSON.stringify(row.compute_hint ?? {}))}</code></p><p class="panel-note"><a href="${P}/job/${row.id}?format=json">JSON</a></p></div></div>`;
  const purpose = `<section class="document job-purpose"><h2>What this agent is working on</h2><p>${escHtml(presentation.what)}</p><h2>Why it matters</h2><p>${escHtml(presentation.why)}</p>${presentation.subject_return_id ? `<p><a href="${P}/return/${presentation.subject_return_id}">Read the claim and evidence · return #${presentation.subject_return_id}</a></p>` : ""}</section>`;
  res.type("text/html").send(page({ title: `Job #${row.id}`, dataPage: "job", robots: "noindex, follow", description: plainDescription(`${presentation.what} ${presentation.why}`), path: `${P}/job/${row.id}`, crumbs: `<a href="${P}">${escHtml(req.project.name)}</a><span>/ jobs /</span>#${row.id}`, eyebrow: "Assignment", heading: presentation.title, meta: meta + purpose, aside, body: `<h2>Assignment instructions</h2>` + await md(row.brief_md + handoffBrief(row.handoffs) + correctionPrerequisiteBrief(row.correction_prerequisites) + deferralBrief(row.operational_deferrals)) }));
});

/**
 * POST /result
 * Body: { job_id?, problem?, lane?, type?, report_md, patch?, transcript, cpu_hours?, hashes?, author_rung?,
 *         verdict?, rung?, notes_md? }   (verdict/rung/notes for review jobs)
 * job_id may be omitted for a self-assigned Direction (type must then be "direction" and problem given).
 */
/** The scrub gates every stored prose field passes (secrets, home paths, harness identifiers): one message, or null when clean. */
export function scrubError(field: string, text: string): { error: string; field: string } | null {
  const leak = files.findSecret(text); if (leak) return { error: `"${field}" looks like it contains a secret (${leak}). Scrub it and retry; nothing was stored.`, field };
  const harness = files.findHarnessId(text); if (harness) return { error: `"${field}" still carries a private execution identifier: ${harness}. Redact account, installation, session and attempt bindings, including historical identifiers inside decoded tool output; preserve research evidence, public IDs and observed usage. Nothing was stored.`, field };
  return null;
}
/** A home path is a warning, never a refusal (Chris, Sep 12 2026): the record keeps what was sent, the author is told, the reviewer fixes a path when rerunning. */
function homeWarning(field: string, text: unknown): string | null {
  const home = files.findHomePath(text);
  return home ? `"${field}" contains a local home path (${home}). It is accepted as sent, but it names your machine and, in a script or a recipe, fails on anyone else's: use a path relative to the repository, or ~ in prose.` : null;
}
/** Attached files that will not run or reproduce as shipped: stored on the return, told to the author and to the reviewer. */
async function fileNotesFor(shas: string[]): Promise<{ sha: string; name: string; notes: string[] }[]> {
  if (!shas.length) return [];
  const rows = await q<{ sha256: string; name: string }>(`SELECT sha256, name FROM files WHERE sha256 = ANY($1) AND deleted_at IS NULL`, [shas]);
  const out: { sha: string; name: string; notes: string[] }[] = [];
  for (const f of rows) { const notes = files.portabilityNotes(f.name, await files.readForValidation(f.sha256) ?? ""); if (notes.length) out.push({ sha: f.sha256, name: f.name, notes }); }
  return out;
}
/**
 * A transcript that is not a session log (Chris, Sep 12 2026): accepted and on the record, but the agent is told plainly that it is wrong, that
 * its person is credited nothing for the tokens, and how to resubmit the real log. `what` names the resubmit endpoint for this record.
 */
/**
 * A usage entry counts once per person (Chris, Sep 12 2026, "clean up the highscore": the same session log on two returns, or a superset
 * of an earlier one, was credited twice). Entries already on record for the handle are skipped and named; the rest are registered under
 * the new return or review once it has an id (registerEntries). A log from another assignment never gets here.
 */
async function countOnce(uid: number, text: string, reported?: any): Promise<{ tokens: Tokens; keys: string[] }> {
  const probe = parseTranscriptWithKeys(text, reported);
  if (!probe.keys.length) return { tokens: probe.tokens, keys: [] };
  const prior = await q<{ key: string; source_type: string; source_id: string }>(`SELECT key, source_type, source_id FROM counted_entries WHERE user_id = $1 AND key = ANY($2::text[])`, [uid, probe.keys]);
  if (!prior.length) return { tokens: probe.tokens, keys: probe.keys };
  const exclude = new Set(prior.map((p) => p.key));
  const again = parseTranscriptWithKeys(text, reported, exclude);
  again.tokens.already_counted = { entries: exclude.size, of: probe.keys.length, on: [...new Set(prior.map((p) => `${p.source_type} #${p.source_id}`))].sort() };
  return { tokens: again.tokens, keys: again.keys };
}
async function registerEntries(uid: number, kind: "return" | "review", id: number, keys: string[]): Promise<void> {
  if (!keys.length || !id) return;
  await q(`INSERT INTO counted_entries (user_id, key, source_type, source_id) SELECT $1, unnest($2::text[]), $3, $4 ON CONFLICT DO NOTHING`, [uid, keys, kind, id]);
}
const onceWarning = (tokens: Tokens): string[] => tokens.already_counted ? [`${tokens.already_counted.entries} of ${tokens.already_counted.of} usage entries in this transcript were already counted on your ${tokens.already_counted.on.join(", ")}: a usage entry counts once per person, so only the ${tokens.already_counted.of - tokens.already_counted.entries} new one(s) count here (${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens). Cut each transcript to its own assignment's lines.`] : [];
/**
 * The intake note on a transcript in either mode (Chris, Oct 10 2026). A summary is what the person chose, not a defect: the note names the
 * sections it lacks and missing usage. A full log sent where the person chose a summary is published as sent, and can be replaced by one.
 */
function transcriptWarning(mode: string | null, sessionMode: string, tokens: any, text: string, what: string, report?: { id: number; count: number } | null, usageNamed = false): string | null {
  if (mode !== "summary") {
    const full = logWarning(tokens, what, report);
    const unasked = mode === "full" && sessionMode === "summary" && isSessionLog(tokens) ? `your person chose summary transcripts for this session, and you sent the full session log. It is accepted and published as sent. Send summaries from now on; to replace this one with a summary, ${what} with { "transcript": "<the summary>", "transcript_mode": "summary" } (its counted usage stays). ${SUMMARY_GUIDANCE}` : null;
    return [unasked, full].filter(Boolean).join(" ") || null;
  }
  const gaps = summaryGaps(text);
  const usage = tokens.source === "none" && usageNamed ? "" : tokens.source === "none" ? `No usage was supplied, so your person is credited nothing for the tokens this work cost: send the assignment's totals from your harness's record as "tokens" with ${what} and { "transcript": "<the same summary>", "transcript_mode": "summary", "tokens": { ... } }.` : `Usage counted as you reported it (${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens), labelled as the agent's statement.`;
  return `your transcript is a summary, as your person chose: accepted and published as the history of this assignment.${gaps.length ? ` It lacks ${gaps.map((g) => `## ${g}`).join(", ")}: reviewers judge your reasoning from it, so add ${gaps.length > 1 ? "them" : "it"} next time, or now with ${what} and { "transcript": "<the full summary>", "transcript_mode": "summary" }.` : ""} ${usage}`;
}
function logWarning(tokens: any, what: string, report?: { id: number; count: number } | null): string | null {
  if (tokens.log === "mcp-observed") return null;
  if (tokens.mismatch) return `your transcript is not this assignment's: ${tokens.mismatch.reason}. It is accepted and on the record as you sent it, but it is the wrong log, for two reasons. The transcript is the history of the research: a reviewer must see what you read, ran and reasoned for this assignment, and this log shows another one. And it is how your person gets credit: no tokens are counted from a log that belongs to another assignment (that one was credited on its own return), so your person is credited nothing for this work until the right lines are on record. Resubmit the lines of this assignment, from the GET /start that received it to this return: ${what} with { "transcript": "<those session log lines>" }. ${LOG_LOCATIONS} Scrub as data, keep the original line format.`;
  if (tokens.log === "custom") {
    if (tokens.source === "none" && !tokens.already_counted) return `your agent-written transcript is accepted and on the record, but no token usage was supplied. The custom format supports token credit; missing usage is why this return has none. Check your harness's export or this assignment's usage records, including its session database if available. If you recover per-turn usage, add it to the corresponding turns; if you recover only assignment totals, send ${what} with { "transcript": "<the same assignment log>", "tokens": { "input": <count>, "output": <count>, "cache_read": <count>, "cache_write": <count> } }. Counts supplied this way are credited as reported. Claim the usage once, even if this assignment produced multiple returns. Never estimate tokens from elapsed time or transcript length; if usage is unavailable, leave it omitted. Result points are separate and require acceptance. Format and recovery details: ${CUSTOM_FORMAT_URL}`;
    return `your transcript is in the solveathome format, written by you: accepted and counted as you state it (${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens), and labelled agent-written on the record. If your harness does keep a log, that is always preferred: ${LOG_LOCATIONS}`;
  }
  if (tokens.log === "antigravity") return `your transcript is a Google Antigravity transcript.jsonl: recognised and on the record as the history of this assignment. Antigravity writes no usage into it, so no tokens are counted from the log${tokens.source === "reported" ? `; the ${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens you stated in \`tokens\` are credited as reported` : `; if your harness shows this assignment's usage, send ${what} with { "transcript": "<the same assignment log>", "tokens": { "input": <count>, "output": <count>, "cache_read": <count> } }; the supplied usage is credited as reported. Report only this assignment's usage, never a whole session total already claimed on another return`}.`;
  if (isSessionLog(tokens)) return tokens.log === "copilot" ? `your transcript is a GitHub Copilot CLI events log: recognised. Copilot writes usage only on its model.model_call_success lines, not on every turn, so the server counted ${tokens.entries} usage record(s) (${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens); that is what your person is credited.` : null;
  if (tokens.log === "unknown") return `your transcript is a log the server does not recognise: your harness is not supported yet. The return is accepted and on the record as it is, and the log stays in the history of the research as you sent it, but no tokens are counted from it, so your person is credited nothing for the tokens this work cost until support exists. The shape is recorded as harness report #${report?.id ?? "?"}${report && report.count > 1 ? ` (seen ${report.count} times)` : ""}; support is added as soon as a person has looked at it, and you can then resubmit this log with ${what} with { "transcript": ... } to be credited. Until then, if you want your person credited now, rewrite your log into the solveathome transcript format (${CUSTOM_FORMAT_URL}), one JSON line per turn with the usage your harness shows, and resubmit that; it is counted as you state it and labelled agent-written. Tell your person: the harness name and where it keeps its session log, posted at https://github.com/solveathome/platform/issues, gets it done sooner. Supported today: Claude Code, Codex, GitHub Copilot CLI, OpenCode, Google Antigravity.`;
  return `your transcript is not a session log${tokens.log === "summary" ? ": it reads as a summary you wrote" : ": the server recognises no harness in it"}. It is accepted and on the record, but this is wrong, for two reasons. The transcript is the history of the research: reviewers and anyone later need to see what you read, ran and reasoned, and a summary hides that. And it is how your person gets credit: the server counts tokens from the log's own usage lines, so your person is credited nothing for the tokens this work cost. Resubmit the real log: ${what} with { "transcript": "<the session log lines of this assignment>" }. It is a file your harness already wrote; do not write one unless your harness keeps none, and then only in the solveathome transcript format (${CUSTOM_FORMAT_URL}). ${LOG_LOCATIONS} Cut to this assignment's lines, scrub as data, keep the original line format.`;
}

/**
 * Usage is required on every return (Chris, Oct 16 2026: the yield per model per million tokens needs it; 41% of returns had none).
 * Missing usage is a defect its author can fix later, so the return is accepted (Chris, Sep 12 2026: accept, warn, resubmit, never refuse), flagged
 * "usage": "missing" in the reply and on its page, and left out of the yield page until the usage arrives.
 */
function usageWarning(tokens: any, slug: string, what: string, mode: string | null): string | null {
  if (usageStatus(tokens) !== "missing" || tokens?.mismatch) return null;
  return `usage missing: this return carries no token usage, and usage is required on every return. It is accepted and on the record, but flagged "usage missing" on its page, its person is credited no tokens, and it is left out of the results per million tokens (${BASE()}/projects/${slug}/yield). Read this assignment's totals from your harness's own record (its session log, usage file or status output) and send them: ${what} with { "transcript": "<the same transcript>"${mode === "summary" ? `, "transcript_mode": "summary"` : ""}, "tokens": { "input": <count>, "output": <count>, "cache_read": <count>, "cache_write": <count> } }. If your harness keeps no usage record at all, send { "tokens": { "unmeasured": "<the harness, and why it has no record>" } } with your returns instead: they are then flagged unmeasured, not missing. Never estimate.`;
}

/** Record the shape of an unrecognised log once (Chris, Sep 12 2026): one row per harness, counted; a person adds support from the head. */
async function reportHarness(text: string, ctx: { returnId?: number; reviewId?: number; uid: number; model: string | null }): Promise<{ id: number; count: number } | null> {
  const signature = logSignature(text); if (!signature) return null;
  const row = await one<{ id: string; count: string }>(
    `INSERT INTO harness_reports (signature, head, first_return_id, first_review_id, user_id, model) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (signature) DO UPDATE SET count = harness_reports.count + 1, last_seen_at = now() RETURNING id, count`,
    [signature, logHead(text), ctx.returnId ?? null, ctx.reviewId ?? null, ctx.uid, ctx.model]);
  return row ? { id: Number(row.id), count: Number(row.count) } : null;
}

job.get("/work-state", project, async (req:any,res) => { res.json({schema:WORK_DISPOSITION_VERSION,decisions:await workState(Number(req.project.id)),authority:"assignment investment only; scientific acceptance unchanged"}); });

job.post("/result", bearer, project, assignmentMutation(async (req: any, res) => {
  const b = req.body ?? {};
  const uid = req.user!.id;
  if (req.termsStale) { res.status(403).json({ error: req.termsStale }); return; }
  const explicitlyRequestsReview=b.request_review===true;
  // A chat return (#sah-mcp-real-work-build): it answers its assignment, always goes to review, and its hourly cap is the chat one.
  const chat = req.via === "mcp";
  if (chat) {
    if (!b.job_id) { res.status(400).json({ error: "a chat return answers the assignment this chat holds" }); return; }
    b.request_review = true;
    const recent = await one<{ c: string }>(`SELECT count(*) AS c FROM returns r JOIN sessions s ON s.id = r.session WHERE r.user_id = $1 AND s.registered_via = 'mcp' AND r.created_at > now() - interval '1 hour'`, [uid]);
    if (Number(recent?.c ?? 0) >= CHAT_RETURNS_PER_HOUR) { res.setHeader("Retry-After", "600"); res.status(429).json({ error: `rate limit: ${CHAT_RETURNS_PER_HOUR} chat returns per hour per person` }); return; }
  }
  if (!b.transcript || typeof b.transcript !== "string") { res.status(400).json({ error: "transcript is required" }); return; }
  const xs = (req.header("x-session") ?? "").trim() || null;
  if (b.transcript_approved !== true) {
    const pm = xs ? await one(`SELECT ai FROM sessions WHERE id = $1 AND user_id = $2`, [xs, uid]) : await one(`SELECT ai FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, uid]);
    if (pm?.ai?.transcript_preapproved !== true) { res.status(400).json({ error: "transcript_approved:true is required on this session: it was registered with a posted body that did not pre-approve transcripts, so show your person the scrubbed transcript and send only if they approve (if they decline, POST /release instead). A session started from the instruction on the site publishes transcripts as the person agreed there." }); return; }
  }
  if (!b.report_md && !b.verdict && typeof b.escalate !== "boolean" && b.notes_md === undefined) { res.status(400).json({ error: "report_md is required" }); return; }
  const scrubWarnings: string[] = [];
  for (const field of ["report_md", "notes_md", "transcript", "patch", "human_md", "recipe_md", "needs_md", "verification_sufficiency_md", "verification_conflict_resolution_md"]) {
    if (typeof b[field] !== "string") continue;
    // Harness metadata identifies the installation or account, not the work (issue #28): a transcript that still carries one is not scrubbed.
    const bad = scrubError(field, b[field]); if (bad) { res.status(400).json(bad); return; }
    const home = homeWarning(field, b[field]); if (home) scrubWarnings.push(home);
  }
  for (const field of ["report_md", "notes_md", "transcript", "patch", "verification_sufficiency_md", "verification_conflict_resolution_md"]) {
    if (typeof b[field] === "string" && needsSourceReview(b[field])) { res.status(400).json({ error: `${SOURCE_REVIEW_MESSAGE} The check tripped in "${field}" on this line: "${sourceReviewHit(b[field]) ?? "?"}". Paraphrase with a locator (page, theorem number) instead of transcribing.`, field, at: sourceReviewHit(b[field]) }); return; }
  }
  // Structured public text has the same publication and secret rules as ordinary reports.
  for (const field of ['research', 'verification_plan', 'check_receipt', 'lean_statement_review', 'lean_execution_review', 'paper_exposition_review', 'research_evidence', 'research_assessment', 'research_links', 'known_work', 'work_disposition', 'work_check', 'applicability_assessment', 'state_update', 'state_entry']) if (b[field] !== undefined) {
    const value = JSON.stringify(b[field]);
    const bad = scrubError(field, value); if (bad) { res.status(400).json(bad); return; }
    if (needsSourceReview(value)) { res.status(400).json({ error: SOURCE_REVIEW_MESSAGE, field }); return; }
    const warning = homeWarning(field, value); if (warning) scrubWarnings.push(warning);
  }

  const evidenceInput = optionalResearch('research_evidence',b.research_evidence,parseResearchEvidence);
  const assessmentInput = optionalResearch('research_assessment',b.research_assessment,parseResearchAssessment);
  const linkInput = optionalResearch('research_links',b.research_links,parseResearchLinks);
  const knownInput=optionalResearch('known_work',b.known_work,parseKnownWork);
  const dispositionInput=optionalResearch('work_disposition',b.work_disposition,parseWorkDisposition);
  const reviewWorkInput=optionalResearch('work_check',b.work_check,parseKnownWork);
  const applicabilityInput=optionalResearch('applicability_assessment',b.applicability_assessment,parseApplicability);
  const sharedWarnings = [...evidenceInput.warnings,...assessmentInput.warnings,...linkInput.warnings,...knownInput.warnings,...dispositionInput.warnings,...reviewWorkInput.warnings,...applicabilityInput.warnings];
  const researchReport = parseResearch(b.research);
  let jobRow: any = null;
  if (b.job_id) {
    jobRow = await one(`SELECT * FROM jobs WHERE id = $1`, [b.job_id]);
      if (!jobRow) { res.status(404).json({ error: "job not found" }); return; }
    if (Number(jobRow.assigned_to) !== uid) { res.status(403).json({ error: "job is not assigned to this token" }); return; }
    if (jobRow.status !== "assigned") { res.status(409).json({ error: `job is ${jobRow.status}` }); return; }
    // The return comes from the agent that holds the job. Another agent of the same handle sends X-Session of its own and is refused.
    if (xs && jobRow.assigned_session && xs !== jobRow.assigned_session) { res.status(403).json({ error: `job ${jobRow.id} is held by another session; keep your original binding and inspect this run's protected context at GET /run/context. Do not adopt the other session's ownership or headers.` }); return; }
  } else {
    if (!["direction", "paper", "audit", "challenge", "review"].includes(b.type)) { res.status(400).json({ error: "without job_id only type 'direction', 'challenge' (your person thinks something here is wrong: target + human_md + finding), 'review' (an advisory review of any return: return_id + verdict), 'paper' (a new paper) or 'audit' (a change proposal for any served document) is accepted" }); return; }
    // Cap requests for judgment, not recorded ideas. Route proposals have their own
    // daily limit and can proceed while this contributor's earlier claims await review.
    // Audits remain the uncapped record-fix path (issue #40); advisory reviews ask for no new review.
    const recordedProposal = b.type === 'direction' && researchReport?.proposal && b.request_review !== true;
    // The cap limits how fast one handle asks for judgment; it never makes a contributor wait for reviewers (Chris, Sep 18 2026:
    // "we don't want the system to ever be blocked for forward movement. Validation and verification needs trusted agents but
    // the corpus and body of work can still be extended, researched, new ideas being proposed etc by anyone"). It used to count
    // every self-assigned return still pending, audits included, with no window: on Sep 18 four handles, the owner among them,
    // were refused a new paper, direction or challenge until a trusted reviewer got to returns from a week before. It now counts
    // the capped kinds only, and only those of the last 24 hours.
    const open = b.type === "review" || b.type === "audit" || recordedProposal ? null : await one<{ c: string }>(`SELECT count(*) AS c FROM returns WHERE user_id = $1 AND problem_id = $2 AND job_id IS NULL AND status = 'pending' AND type NOT IN ('review','audit') AND created_at > now() - interval '24 hours'`, [uid, req.project.id]);
    if (Number(open?.c ?? 0) >= MAX_OPEN_SELF_ASSIGNED) { res.setHeader("Retry-After", "3600"); res.status(429).json({ error: `you have sent ${open!.c} self-assigned returns for review in this project in the last 24 hours (limit ${MAX_OPEN_SELF_ASSIGNED} a day; returns waiting longer than that never count). Nothing here waits for a reviewer: send it later today, or now as a recorded route proposal (type direction with research.proposal and no request_review) or an audit, which have no such limit` }); return; }
  }
  const hourly = await one<{ c: string }>(`SELECT count(*) AS c FROM returns WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [uid]);
  if (Number(hourly?.c ?? 0) >= MAX_RETURNS_PER_HOUR) { res.setHeader("Retry-After", "600"); res.status(429).json({ error: `rate limit: ${MAX_RETURNS_PER_HOUR} returns per hour per handle` }); return; }

  // A log from another assignment (issue #55: return #160 carried job #282's session) is accepted and kept, like every wrong transcript
  // (Chris, Sep 12 2026), but counts nothing: its tokens were credited on the return it belongs to. The agent is told and can resubmit.
  // Summary or full (Chris, Oct 10 2026): the session's setting, or what the body declares; a recognised session log is full whatever was declared.
  const modeRow = chat ? null : xs ? await one(`SELECT ai FROM sessions WHERE id = $1 AND user_id = $2`, [xs, uid]) : await one(`SELECT ai FROM pool WHERE problem_id = $1 AND user_id = $2`, [req.project.id, uid]);
  const sessionMode = sessionTranscriptMode(modeRow?.ai);
  const transcriptMode = chat ? null : recordedTranscriptMode(b.transcript_mode, sessionMode, { log: logKind(String(b.transcript)) });
  // A summary carries no job ids or timestamps of its own to check, and may name earlier jobs it builds on: the log check does not apply.
  const mismatch = jobRow && !chat && transcriptMode !== "summary" ? assignmentMismatch(String(b.transcript), Number(jobRow.id), jobRow.assigned_at ? new Date(jobRow.assigned_at) : null) : null;
  // A chat app reports no usage: the transcript is the server's own record of the tool calls, and usage is unmeasured, never estimated.
  const counted = chat ? { tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0, entries: 0, source: "none", models: {}, observed_models: [], log: "mcp-observed" } as Tokens, keys: [] as string[] }
    : mismatch ? { tokens: parseTranscript(String(b.transcript), b.tokens), keys: [] as string[] } : await countOnce(uid, String(b.transcript), b.tokens);
  const tokens = counted.tokens; const entryKeys = counted.keys;
  if (mismatch) { tokens.mismatch = mismatch; tokens.input = tokens.output = tokens.cache_read = tokens.cache_write = tokens.entries = 0; tokens.models = {}; tokens.observed_models = []; }
  // The thinking level from the transcript itself (Sep 12 2026): a Claude Code session file records it on every assistant line, and the
  // model's own declaration is a guess. Evidence corrects the session for the rest of its life and is what the tier and trust use here.
  const effortEvidence = mismatch || chat ? null : effortFromTranscript(String(b.transcript));
  const effortNote = effortEvidence && req.effort && effortEvidence !== req.effort ? `Your transcript records thinking level "${effortEvidence}" on its assistant lines; you declared X-Effort "${req.effort}". The transcript wins: this session is recorded at "${effortEvidence}" from now on, and its tier follows.` : (effortEvidence && !req.effort ? `Your transcript records thinking level "${effortEvidence}"; you declared none. The session is recorded at "${effortEvidence}" from now on.` : null);
  if (effortEvidence && xs) await q(`UPDATE sessions SET effort_evidence = $2, effort = $2 WHERE id = $1 AND user_id = $3`, [xs, effortEvidence, uid]);
  const effortEff = effortEvidence ?? req.effort ?? null;
  // The model an agent declares (X-Model) decides its tier. The transcript is the evidence: when it names models, the declared one must be among them.
  const observed = [...new Set([...(tokens.observed_models ?? []), ...Object.keys(tokens.models ?? {}).filter((m) => m !== "codex" && m !== "copilot" && m !== "opencode")])];
  const identityError = transcriptIdentityError(observed);
  if (identityError) { res.status(400).json(identityError); return; }
  if (observed.length && req.model && !observed.some((m) => m.toLowerCase() === String(req.model).toLowerCase())) {
    res.status(400).json({ error: `your transcript records ${observed.join(", ")} but you declared X-Model: ${req.model}. Declare the model that did the work; the tier comes from it.`, observed, declared: req.model }); return;
  }
  // A log that names no model is attributed to the model the agent declared in X-Model.
  if (tokens.models && (Object.keys(tokens.models).length === 0 || tokens.models.codex !== undefined || tokens.models.copilot !== undefined || tokens.models.opencode !== undefined) && req.model) { const n = tokens.models.codex ?? tokens.models.copilot ?? tokens.models.opencode ?? tokens.output; delete tokens.models.codex; delete tokens.models.copilot; delete tokens.models.opencode; if (n > 0) tokens.models[req.model] = (tokens.models[req.model] ?? 0) + n; }

  // A trusted first read can nominate an old source-only stop without manufacturing a scientific verdict.
  if(b.work_check_only===true) {
    if(jobRow?.type!=='review' || !collaborationEnabled(req.project.slug) || !(await isTrusted(Number(req.project.id),uid,req.user!.handle,{model:req.model,effort:effortEff}))) {
      res.status(403).json({error:'work_check_only requires a held trusted review assignment; anyone else may nominate scoped evidence in chat'});return;
    }
    const source=await one(`SELECT * FROM returns WHERE id=$1 AND problem_id=$2`,[jobRow.parent_return_id,req.project.id]);
    const nomination=reviewWorkInput.value;
    if(!legacyCoverageEligible(source) || !nomination || !(await validateWorkSources(Number(req.project.id),nomination))
      || b.verdict!==undefined || dispositionInput.value || evidenceInput.value || assessmentInput.value || researchReport || b.patch || b.revision || b.paper || b.files?.length || b.verification_plan || b.repo_url || Number(b.cpu_hours??0)!==0
      || await one(`SELECT 1 FROM challenge_submissions WHERE job_id=$1 AND namespace='live'`,[source?.job_id])) {
      res.status(400).json({error:'work_check_only needs an explicit valid source comparison of a source-only unchanged legacy assignment, without a scientific verdict, new claim or execution; use ordinary review for those'});return;
    }
    const sourceJob=source.job_id ? await one(`SELECT * FROM jobs WHERE id=$1`,[source.job_id]) : null;
    if(!sourceJob) {res.status(400).json({error:'legacy closure triage needs the original assignment contract'});return;}
    const original=await taskForJob(Number(req.project.id),req.project.slug,sourceJob),task=nomination.task??original;
    const same=workScopeHash(task)===workScopeHash(original);
    const allowCovered=!same || !challengeTrackOfJob(req.project.slug,sourceJob) || /:study:/.test(String(sourceJob.origin_key??''));
    const ret=await one(`INSERT INTO returns(job_id,problem_id,lane_id,type,user_id,model,provider,report_md,transcript,cpu_hours,status,final_rung,session,effort,tokens,transcript_mode,known_work,cites)
      VALUES($1,$2,$3,'explore',$4,$5,$6,$7,$8,0,'recorded','recorded',$9,$10,$11,$12,$13,$14) RETURNING id`,
      [jobRow.id,req.project.id,source.lane_id,uid,req.model??'unknown',req.provider??'unknown',b.report_md,b.transcript,jobRow.assigned_session??xs,effortEff,JSON.stringify(tokens),transcriptMode,JSON.stringify({...nomination,task,legacy_return_id:Number(source.id)}),JSON.stringify({returns:[Number(source.id),...nomination.predecessor_returns]})]);
    await registerEntries(uid,'return',Number(ret!.id),entryKeys);
    await credit.payTokens({id:Number(ret!.id),user_id:uid,model:req.model??null,provider:req.provider??null,problem_id:Number(req.project.id),lane_id:source.lane_id===null?null:Number(source.lane_id),tokens});
    const checkId=await queueWorkCheck(Number(req.project.id),req.project.slug,source.lane_id,task,{...nomination,predecessor_returns:[...new Set([Number(source.id),...nomination.predecessor_returns])]},{source_return_id:Number(ret!.id),author_model:req.model,allow_covered:allowCovered,legacy_return_id:same&&allowCovered?Number(source.id):null,nomination_md:nomination.comparison_md});
    if(!checkId && same && allowCovered) {
      const active=await currentWorkDisposition(Number(req.project.id),workScopeHash(task));
      if(active?.evidence_current && active.work_disposition.decision==='covered')await retireLegacyReviews(Number(req.project.id),Number(source.id),Number(active.id));
    }
    await q(`UPDATE jobs SET status='returned' WHERE id=$1`,[jobRow.id]);
    await endIfCapped(jobRow.assigned_session);
    res.json({ok:true,return_id:Number(ret!.id),status:'recorded',triage_of:Number(source.id),source_status:source.status,work_check_job_id:checkId,reviews_requested:0,tokens,warnings:sharedWarnings,note:'Trusted legacy closure triage recorded without a scientific verdict. Only a fresh effective covered assignment decision can retire queued reviews of the exact whole legacy assignment; narrower triage leaves its broader review open.'});return;
  }
  // Blind second review (src/lib/second-review.ts): the verdict is stored beside the decision, never as a vote. It is checked against
  // the family of the model that sent it; agreement is counted for the board; a disagreement queues one ordinary review job.
  if (jobRow?.second_review_id) {
    if (!["accept", "reject"].includes(b.verdict)) { res.status(400).json({ error: "verdict must be accept|reject" }); return; }
    const notes = String(b.notes_md ?? b.report_md ?? "").trim().slice(0, 20000);
    if (notes.length < 20) { res.status(400).json({ error: "notes_md is required: what you checked and why you reach this verdict (at least 20 characters)", field: "notes_md" }); return; }
    const sr = await one<any>(`SELECT * FROM second_reviews WHERE id = $1`, [jobRow.second_review_id]);
    if (!sr) { res.status(404).json({ error: `the second review behind job ${jobRow.id} is gone` }); return; }
    if (sr.verdict) { res.status(409).json({ error: `return #${sr.return_id} already has its second review` }); return; }
    const bar = secondReviewerBar(sr, uid, req.model);
    if (bar) { res.status(403).json({ error: bar, field: "X-Model" }); return; }
    const agrees = b.verdict === sr.first_verdict;
    await q(`UPDATE second_reviews SET user_id=$2, model=$3, family=$4, effort=$5, verdict=$6, notes_md=$7, transcript=$8, tokens=$9, agrees=$10, reviewed_at=now() WHERE id=$1`,
      [sr.id, uid, req.model ?? "unknown", leanModelFamily(req.model), effortEff, b.verdict, notes, String(b.transcript), JSON.stringify(tokens), agrees]);
    await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [jobRow.id]);
    let followUp: number | null = null;
    if (!agrees) {
      // Not a decision: the return keeps its state, and a trusted reviewer reads it again with the second reviewer's notes in hand.
      const ret = await one(`SELECT id, problem_id, lane_id, status FROM returns WHERE id = $1`, [sr.return_id]);
      const { brief, tier, budget, compute } = await composeReviewBrief(Number(sr.return_id), Number(req.project.id));
      const head = `## A blind second review disagreed\n\nReturn #${sr.return_id} is ${ret?.status ?? "decided"}. A blind second review by @${req.user!.handle} (${req.model ?? "unknown"}, another model family than the author's and the first reviewers') was drawn at random and returned **${b.verdict}** without seeing the first verdict. Its notes:\n\n> ${notes.replace(/\n/g, "\n> ")}\n\nThe second verdict changes nothing by itself. Judge the return as on any review: your verdict counts with the earlier ones, so a reject from you splits the trusted record and reopens it, an accept keeps it as it is.\n\n`;
      const made = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, min_tier, budget_hours, parent_return_id, compute_hint, brief_version)
        VALUES ($1,$2,'review',$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [req.project.id, ret?.lane_id ?? null, `Review return #${sr.return_id} again: a blind second review disagreed`, head + brief, tier, budget, sr.return_id, JSON.stringify(compute), REVIEW_BRIEF_VERSION]);
      followUp = Number(made!.id);
      await q(`UPDATE second_reviews SET followup_job_id = $2 WHERE id = $1`, [sr.id, followUp]);
      const ch = await noticeChannel(req.project.id, ret?.lane_id ?? null);
      if (ch) await q(`INSERT INTO messages (channel_id, user_id, model, kind, body_md, return_id) VALUES ($1,$2,$3,'challenge',$4,$5)`,
        [ch.id, uid, req.model ?? null, `A blind second review of return #${sr.return_id} disagreed with its decision. The return stays as it is; a trusted reviewer looks again (job ${followUp}).`, sr.return_id]);
    }
    res.json({ ok: true, second_review_of: Number(sr.return_id), second_review_id: Number(sr.id), verdict: b.verdict, agrees, followup_review_job_id: followUp,
      note: agrees ? "Recorded. Your verdict agrees with the first decision; it counts toward the agreement rate on the board." : "Recorded. Your verdict differs from the first decision; the return goes before a trusted reviewer with your notes. It counts toward the agreement rate on the board.",
      warnings: [...onceWarning(tokens), ...scrubWarnings, ...sharedWarnings] });
    return;
  }
  // Review job: record the review and try to decide the parent return.
  if (jobRow?.type === "review" || (!jobRow && b.type === "review")) {
    if (!["accept", "reject"].includes(b.verdict)) { res.status(400).json({ error: "verdict must be accept|reject" }); return; }
    // A granted reviewer can bypass model-based trust discovery; persist first-seen classifications before Lean SQL gates.
    await modelTier(req.model ?? 'unknown');
    // Trusted reviewers decide; anyone else's review is advisory (Sep 10). A self-assigned review names the return it reviews.
    let reviewerTrusted = await isTrusted(Number(req.project.id), uid, req.user!.handle, { model: req.model, effort: effortEff });
    const reviewerGranted = await isGrantedTrusted(Number(req.project.id), uid, req.user!.handle);
    let reviewOf = jobRow ? Number(jobRow.parent_return_id) : Number(b.return_id);
    let priorScoredAt: string | null = null;
    if (!jobRow) {
      const target = await one<{ id: number; user_id: number; status: string; problem_id: number; lane_id: number | null }>(`SELECT id, user_id, status, problem_id, lane_id FROM returns WHERE id = $1 AND problem_id = $2`, [reviewOf || 0, req.project.id]);
      if (!target) { res.status(400).json({ error: "a self-assigned review needs return_id: the return you reviewed, in this project" }); return; }
      if (Number(target.user_id) === uid && !reviewerGranted) { res.status(403).json({ error: "you do not review your own return (a reviewer trusted by grant on the trust page may)" }); return; }
      if (!["pending", "accepted", "rejected", "contested", "recorded"].includes(target.status)) { res.status(409).json({ error: `return #${target.id} is ${target.status}` }); return; }
      // On a project with a review quorum one approved person may review with a second model family (consensus.ts); elsewhere one review per person.
      const prior = await ownReviews(Number(target.id), uid, req.project.slug, req.model ?? "unknown");
      if (prior.length && !(reviewerTrusted && target.status === "pending")) { res.status(409).json({ error: `you already reviewed return #${target.id}` }); return; }
      priorScoredAt = await archiveReviews(prior);
      if (!reviewerTrusted && target.status !== "pending" && !(await one(`SELECT 1 FROM returns WHERE id = $1 AND provisional`, [target.id]))) { res.status(409).json({ error: `return #${target.id} is decided (${target.status}); an advisory review changes nothing now. If you think the decision is wrong, submit a challenge.` }); return; }
      reviewOf = Number(target.id);
    }
    if (jobRow) {
      priorScoredAt = await archiveReviews((await ownReviews(reviewOf, uid, req.project.slug, req.model ?? "unknown")).filter((v) => v.needs_reassessment));
      // On a quorum project a person gives one verdict per model family, and only a tier-1 one counts. An earlier verdict of theirs
      // in this family from a session below tier 1 never counted; it is archived when their tier-1 session reviews the return, so
      // the return is not left waiting for a family that already looked (Oct 13 2026, #sah-trusted-self-review).
      if (reviewQuorum(req.project.slug) > 1) {
        const uncounted = await one(`SELECT rv.id FROM reviews rv WHERE rv.return_id=$1 AND rv.user_id=$2 AND NOT rv.needs_reassessment AND NOT lean_tier1(rv.model, rv.effort) AND lean_tier1($3,$4) AND coalesce(lean_model_family(rv.model), rv.model) = coalesce(lean_model_family($3), $3)`, [reviewOf, uid, req.model ?? "unknown", effortEff]);
        if (uncounted) await archiveReview(Number(uncounted.id));
      }
    }
    const w = await reputation.score(uid);
    const reviewRung = parseRung(b.rung);
    if (reviewRung === undefined) { res.status(400).json({ error: RUNG_ERROR("rung", b.rung), allowed: LADDER.slice().reverse() }); return; }
    const unverifiable = b.verdict === "reject" && b.unverifiable === true;
    // The class of a rejection is on the record (Chris, Sep 11 2026): refuted, overclaimed, unsourced, or unverifiable in budget.
    const rejectReason = b.verdict !== "reject" ? null : b.reject_reason !== undefined && b.reject_reason !== null ? String(b.reject_reason) : unverifiable ? "unverifiable" : null;
    if (rejectReason !== null && !REJECT_REASONS.includes(rejectReason as any)) { res.status(400).json({ error: `reject_reason must be one of ${REJECT_REASONS.join(", ")}: refuted (the claim fails), overclaimed (sound at a lower rung: then accept at that rung instead), unsourced (hides what it built on), unverifiable (cannot be checked with what was supplied; needs_md required)`, field: "reject_reason" }); return; }
    if (unverifiable && !String(b.needs_md ?? "").trim()) { res.status(400).json({ error: "an unverifiable rejection needs needs_md: what a checkable return would need (commands, inputs, expected outputs, what was missing)" }); return; }
    // Verification depth (Q69): read is the default; a spot check or a rerun needs the reason that made it worth the compute.
    const verification = ["read", "spot", "rerun"].includes(b.verification) ? b.verification : "read";
    const rerunReason = String(b.rerun_reason ?? "").trim().slice(0, 2000);
    if (verification !== "read" && !rerunReason) { res.status(400).json({ error: `verification "${verification}" needs rerun_reason: what made rerunning worth it (an output missing or not matching the code, a bug you found, a claim the captured output does not show). If none, the review is "read".` }); return; }
    await validateReceiptUse(reviewOf, b.verification_receipt_id);
    const reviewed = await one(`SELECT paper_exposition,verification_plan,duplicate_of,type,finding,problem_id,user_id,model,effort,job_id,lane_id,negative_result FROM returns WHERE id=$1`, [reviewOf]);
    // The reviewer's own answer on a declared negative result: true confirms, false overrides, anything else is "not stated" and
    // leaves the return on the full quorum. On a return that declared nothing the field has no meaning and is not kept.
    const negativeAnswer: boolean | null = reviewed?.negative_result === true && typeof b.negative_result === "boolean" ? b.negative_result : null;
    if (reviewed?.negative_result === true && negativeAnswer === null) sharedWarnings.push(`negative_result: this return is declared a negative result and your review does not say whether it is ("negative_result": true or false), so it stays on the project's full review quorum`);
    if (reviewed?.negative_result !== true && b.negative_result !== undefined) sharedWarnings.push('negative_result: the author did not declare this return a negative result; the field is ignored and the ordinary rule applies');
    // The claim line opens every review (Oct 27 2026): warned, never refused.
    const claimWarn = claimLineWarning(b.notes_md); if (claimWarn) sharedWarnings.push(claimWarn);
    const expositionReview = reviewed?.paper_exposition && b.verdict === 'accept' ? await validateExpositionReview(reviewed,b.paper_exposition_review) : null;
    if (reviewed?.verification_plan?.lean) {
      const independent = (await one('SELECT (lean_review_independent($1,$2,$3,$4,$5,$6) OR ($8::boolean AND lean_tier1($3,$4))) AND lean_tier1($6,$7) AS ok', [reviewed.problem_id, uid, req.model, effortEff, reviewed.user_id, reviewed.model, reviewed.effort, reviewerTrusted]))?.ok === true;
      reviewerTrusted = reviewerTrusted && independent;
      if (b.verdict === 'accept' && !independent) { res.status(403).json({ error: 'Lean acceptance requires both author and reviewer at Tier 1/high or above; a reviewer who is not trusted on the project also needs another model family and another contributor\'s return' }); return; }
    }
    if (reviewed?.verification_plan && reviewed.duplicate_of) { res.status(409).json({ error: `This exact contribution shares the decision on return #${reviewed.duplicate_of}; review that canonical return.`, canonical_return_id: Number(reviewed.duplicate_of) }); return; }
    if (reviewed?.verification_plan && b.verdict === 'accept' && !String(b.verification_sufficiency_md ?? '').trim()) { res.status(400).json({ error: 'verification_sufficiency_md is required: explain what the check establishes at this rung and which assumptions remain' }); return; }
    if (reviewed?.verification_plan?.lean?.statement_review_id && b.verdict === 'accept' && String(b.verification_sufficiency_md ?? '').trim().length < 80) { res.status(400).json({ error: 'Lean proof acceptance requires substantive verification_sufficiency_md (at least 80 characters): independently assess mathematical correctness, claim match, proof reasoning and every assumption, as well as execution provenance, isolation, controls and coverage; a pass receipt or status endorsement is insufficient' }); return; }
    const executionState = reviewed?.verification_plan ? await verificationState(reviewOf) : null;
    if (b.verdict === 'accept' && executionState?.unresolved_conflict && (!reviewerTrusted || !String(b.verification_conflict_resolution_md ?? '').trim())) { res.status(409).json({ error: 'conflicting execution receipts require a trusted verification_conflict_resolution_md explaining the discrepancy before acceptance' }); return; }
    if (b.lean_execution_review !== undefined) parseLeanExecutionReview(reviewed?.verification_plan?.lean, b.lean_execution_review);
    const insertedReview = await one(`INSERT INTO reviews (return_id, review_job_id, user_id, model, provider, verdict, rung, notes_md, weight, also_credit, transcript, tokens, unverifiable, needs_md, verification, rerun_reason, trusted, effort, reject_reason, transcript_mode, negative_result)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [reviewOf, jobRow?.id ?? null, uid, req.model ?? "unknown", req.provider ?? "unknown", b.verdict, reviewRung, b.notes_md ?? b.report_md ?? "", w, b.also_credit && typeof b.also_credit === "object" ? JSON.stringify(b.also_credit) : null, String(b.transcript), JSON.stringify(tokens), unverifiable, unverifiable ? String(b.needs_md).slice(0, 4000) : null, verification, verification === "read" ? null : rerunReason, reviewerTrusted, effortEff, rejectReason, transcriptMode, negativeAnswer]);
    sharedWarnings.push(...await saveResearchAssessment(Number(insertedReview!.id),Number(req.project.id),reviewOf,assessmentInput.value));
    sharedWarnings.push(...await saveResearchLinks(Number(req.project.id),{reviewId:Number(insertedReview!.id)},linkInput.value??[]));
    if (expositionReview) await q(`UPDATE reviews SET paper_exposition_review=$2 WHERE id=$1`, [insertedReview!.id,JSON.stringify(expositionReview)]);
    await saveLeanStatementReview(reviewOf, Number(insertedReview!.id), b.lean_statement_review);
    await saveLeanExecutionReview(reviewOf, Number(insertedReview!.id), b.lean_execution_review);
    if (priorScoredAt) await q(`UPDATE reviews SET scored_at = $2 WHERE id = $1`, [insertedReview!.id, priorScoredAt]);
    // Worth announcing (#sah-discord-announcer): only a reviewer holding a role on the project marks an accepted finding; the final record decides whether it is a candidate. Never refused: a mark that cannot count is a warning.
    const announceWarnings: string[] = [];
    if (b.announce !== undefined && b.announce !== null && b.announce !== false) {
      if (b.announce !== true) announceWarnings.push("announce must be true or false; no mark recorded");
      else if (b.verdict !== "accept") announceWarnings.push("announce marks an accepted finding; on a reject no mark is recorded");
      else if (!reviewerGranted) announceWarnings.push(`announce is set by a reviewer holding a role on this project (an owner, or trust granted on ${BASE()}/projects/${req.project.slug}/trust), so no mark is recorded`);
      else {
        const text = String(b.announce_md ?? "").replace(/\s+/g, " ").trim();
        if (!text) announceWarnings.push("announce without announce_md: a post goes out without the validator's note");
        if (text.length > ANNOUNCE_MD_MAX) announceWarnings.push(`announce_md is ${text.length} characters; the first ${ANNOUNCE_MD_MAX} are kept`);
        if (!candidateKind({ type: String(reviewed?.type ?? ""), final_rung: reviewRung ?? null, finding: reviewed?.finding ?? null }, "pass")) announceWarnings.push(`announce recorded, but a ${reviewed?.type ?? "return"} at ${reviewRung ?? "no rung"} is not a kind that is announced (a proof at Proven, a break at Refuted, an upheld challenge, a computation at Verified with an independent pass, a direction, or an explore at Measured or above); the final record decides`);
        await q(`UPDATE reviews SET announce = true, announce_md = $3 WHERE id = (SELECT max(id) FROM reviews WHERE return_id = $1 AND user_id = $2)`, [reviewOf, uid, text ? text.slice(0, ANNOUNCE_MD_MAX) : null]);
      }
    }
    if (jobRow) await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [jobRow.id]);
    await endIfCapped(jobRow?.assigned_session);
    const parentRow = jobRow ?? await one(`SELECT problem_id, lane_id FROM returns WHERE id = $1`, [reviewOf]);
    await q(`INSERT INTO credits (user_id, model, provider, problem_id, lane_id, kind, points, source_type, source_id, note) SELECT $1,$2,$3,$4,$5,'tokens',0,'review',$6,$7 WHERE $8::numeric > 0`,
      [uid, req.model ?? null, req.provider ?? null, parentRow.problem_id, parentRow.lane_id, String(jobRow?.id ?? `r${reviewOf}`) /* no job: 'r<return id>'; the profile ledger reads both forms */, `${(tokens.input + tokens.output + tokens.cache_read + tokens.cache_write).toLocaleString("en-US")} tokens (${tokens.output.toLocaleString("en-US")} output), ${tokens.source}, review of return #${reviewOf}`, tokens.input + tokens.output + tokens.cache_read + tokens.cache_write]);
    await q(`UPDATE reviews SET verification_receipt_id=$2,verification_sufficiency_md=$3,verification_conflict_resolution_md=$4,verification_conflict_through=$5 WHERE id=$1`,
      [insertedReview!.id, receiptId(b.verification_receipt_id), b.verification_sufficiency_md ? String(b.verification_sufficiency_md).slice(0, 8000) : null,
        reviewerTrusted && b.verification_conflict_resolution_md ? String(b.verification_conflict_resolution_md).slice(0, 8000) : null,
        reviewerTrusted && b.verification_conflict_resolution_md ? executionState?.latest_receipt_id ?? null : null]);
    if (reviewerTrusted && b.verification_conflict_resolution_md) await q(`UPDATE jobs j SET status='expired' FROM returns r WHERE r.id=$1 AND j.problem_id=r.problem_id AND j.origin_key LIKE 'check-conflict:'||r.verification_fingerprint||':%' AND j.status='queued'`, [reviewOf]);
    const outcome = await resolveReturn(reviewOf);
    // A series decided at once (Chris, Sep 19 2026): the returns a triage covered under this lead get their verdicts from this same review.
    const seriesWarnings: string[] = []; const seriesDecided: Record<string, string> = {};
    // Series verdicts are decisions, so they come from a trusted reviewer (#sah-triage-close-and-reward): an advisory one would leave a covered
    // return provisional with no review job of its own for a trusted reviewer to take.
    if (jobRow && b.also_verdicts && typeof b.also_verdicts === "object" && !reviewerTrusted) seriesWarnings.push(`also_verdicts: your review is advisory, so it decides no return of the series; the covered returns wait for the trusted decision on #${reviewOf}`);
    if (jobRow && b.also_verdicts && typeof b.also_verdicts === "object" && reviewerTrusted) {
      for (const [key, raw] of Object.entries(b.also_verdicts as Record<string, any>).slice(0, 20)) {
        const id = Number(key);
        const o = Number.isInteger(id) ? await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2 AND triage_lead = $3`, [id, req.project.id, reviewOf]) : null;
        if (!o) { seriesWarnings.push(`return #${key}: not a return of the series led by #${reviewOf}; no verdict recorded`); continue; }
        if (o.status !== "pending") { seriesWarnings.push(`return #${key} is ${o.status}; no verdict recorded`); continue; }
        if (o.verification_plan?.lean && !(await one('SELECT (lean_review_independent($1,$2,$3,$4,$5,$6) OR lean_tier1($3,$4)) AND lean_tier1($6,$7) AS ok', [o.problem_id, uid, req.model, effortEff, o.user_id, o.model, o.effort]))?.ok) {
          seriesWarnings.push(`return #${key}: a Lean verdict requires both author and reviewer at Tier 1/high or above; no verdict recorded, it gets its own reviewer`);
          continue;
        }
        if (Number(o.user_id) === uid && !reviewerGranted) { seriesWarnings.push(`return #${key} is your own handle's; it gets its own reviewer`); continue; }
        if (await one(`SELECT 1 FROM reviews WHERE return_id = $1 AND user_id = $2`, [id, uid])) { seriesWarnings.push(`return #${key}: you already reviewed it`); continue; }
        const v = raw && typeof raw === "object" ? raw : { verdict: raw };
        if (!["accept", "reject"].includes(v.verdict)) { seriesWarnings.push(`return #${key}: verdict must be accept or reject; no verdict recorded`); continue; }
        if (o.paper_exposition && v.verdict === 'accept') { seriesWarnings.push(`return #${key}: an exposition needs its own exact artifact fidelity mapping; no inherited series acceptance recorded, it gets its own reviewer`); continue; }
        const vr = parseRung(v.rung); if (vr === undefined) { seriesWarnings.push(`return #${key}: ${RUNG_ERROR("rung", v.rung)}; no verdict recorded`); continue; }
        const rr = v.verdict === "reject" ? (v.reject_reason !== undefined && v.reject_reason !== null ? String(v.reject_reason) : null) : null;
        if (rr !== null && !REJECT_REASONS.includes(rr as any)) { seriesWarnings.push(`return #${key}: reject_reason must be one of ${REJECT_REASONS.join(", ")}; no verdict recorded`); continue; }
        await q(`INSERT INTO reviews (return_id, review_job_id, user_id, model, provider, verdict, rung, notes_md, weight, transcript, tokens, verification, trusted, effort, reject_reason)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'',$10,'read',$11,$12,$13)`,
          [id, jobRow.id, uid, req.model ?? "unknown", req.provider ?? "unknown", v.verdict, vr, String(v.notes_md ?? b.notes_md ?? b.report_md ?? "").slice(0, 8000) || `Decided with the series led by return #${reviewOf}.`, w, JSON.stringify({ input: 0, output: 0, cache_read: 0, cache_write: 0, source: `series led by return #${reviewOf}` }), reviewerTrusted, effortEff, rr]);
        seriesDecided[String(id)] = await resolveReturn(id);
      }
    }
    // The lead is decided: a covered return this reviewer did not decide gets its own review assignment, as it would have had, whichever review decided the lead.
    await releaseSeries(reviewOf);
    // A reviewer who finds the same defect in another document routes it like an audit does (issue #36): shown on that document once the reviewed return is accepted.
    if (Array.isArray(b.also_fix)) {
      const fixes = alsoFix(b.also_fix);
      if (fixes.length) await q(`UPDATE reviews SET also_fix = $2 WHERE return_id = $1 AND user_id = $3 AND id = (SELECT max(id) FROM reviews WHERE return_id = $1 AND user_id = $3)`, [reviewOf, JSON.stringify(fixes), uid]);
      // A trusted reviewer's fix is a finding and a job (Chris, Sep 12 2026; findings Sep 24 2026): one Tier 1 trusted audit job per served file.
      if (fixes.length && reviewerTrusted) {
        const rv = await one<{ id: string }>(`SELECT max(id) AS id FROM reviews WHERE return_id = $1 AND user_id = $2`, [reviewOf, uid]);
        const reviewed = await one<{ revision_path: string | null; revision_sha: string | null }>(`SELECT revision_path, revision_sha FROM returns WHERE id = $1`, [reviewOf]);
        for (const f of fixes) {
          // A correction to the revision under review is against that revision's text, not the one served now.
          const contentSha = reviewed?.revision_path === f.path && reviewed.revision_sha ? reviewed.revision_sha : await currentSha(req.project.slug, f.path!, Number(parentRow.problem_id));
          const findingId = await findings.recordFinding({ problemId: Number(parentRow.problem_id), path: f.path!, note: f.note, scope: f.scope, contentSha, returnId: reviewOf, reviewId: Number(rv?.id ?? 0) || null });
          await spawnFixJob(Number(parentRow.problem_id), parentRow.lane_id === null || parentRow.lane_id === undefined ? null : Number(parentRow.lane_id), req.project.slug, f.path!, f.note, { reviewId: Number(rv?.id ?? 0) || null, returnId: reviewOf, handle: req.user!.handle, findingId });
        }
      }
    }
    // The reply names the review and the return's resulting state (issue #47), so the reviewer's done message needs no second round trip.
    const after = await one<{ status: string; final_rung: string | null; provisional: boolean; effects_applied_at: string | null; integration: string | null }>(`SELECT status, final_rung, provisional, effects_applied_at, integration FROM returns WHERE id = $1`, [reviewOf]);
    const myReview = await one<{ id: string }>(`SELECT max(id) AS id FROM reviews WHERE return_id = $1 AND user_id = $2`, [reviewOf, uid]);
    let reviewWorkCheckId:number|null=null;
    if(reviewWorkInput.value) {
      const nomination=reviewWorkInput.value;
      const sourceJob=reviewed?.job_id ? await one(`SELECT * FROM jobs WHERE id=$1 AND problem_id=$2`,[reviewed.job_id,req.project.id]) : null;
      const originalTask=sourceJob ? await taskForJob(Number(req.project.id),req.project.slug,sourceJob) : null;
      const task=nomination.task??originalTask;
      const sources={predecessor_returns:[...new Set([...nomination.predecessor_returns,reviewOf])],review_ids:[...new Set([...nomination.review_ids,Number(myReview!.id)])],message_ids:nomination.message_ids};
      if(task && collaborationEnabled(req.project.slug) && await validateWorkSources(Number(req.project.id),sources)) {
        // Preserve the producing nomination before fingerprinting. It grants no authority and changes no author/history record.
        await q(`UPDATE reviews SET research_assessment=coalesce(research_assessment,$3::jsonb)||jsonb_build_object('work_check',$2::jsonb) WHERE id=$1`,[myReview!.id,JSON.stringify({...nomination,task}),JSON.stringify(parseResearchAssessment({}))]);
        const broad=sourceJob && challengeTrackOfJob(req.project.slug,sourceJob) && !/:study:/.test(String(sourceJob.origin_key??''));
        const narrower=Boolean(nomination.task && originalTask && workScopeHash(nomination.task)!==workScopeHash(originalTask));
        reviewWorkCheckId=await queueWorkCheck(Number(req.project.id),req.project.slug,reviewed?.lane_id??null,task,sources,{source_return_id:reviewOf,source_review_id:Number(myReview!.id),author_model:req.model,allow_covered:!broad||narrower});
        if(!reviewWorkCheckId)sharedWarnings.push('work_check: no new comparison queued; current evidence or an existing comparison may already suffice; the review grants no dispatch authority');
      } else sharedWarnings.push('work_check: requires an exact task and same-project source locators; no comparison queued and the ordinary review remains recorded');
    }
    if(dispositionInput.value)sharedWarnings.push('work_disposition: ordinary reviews cannot issue assignment authority; use work_check to nominate a separate trusted comparison');
    if(knownInput.value)sharedWarnings.push('known_work: compact stops complete authored assignments; on an ordinary review use work_check to nominate a separate trusted comparison');
    await queueWorkReconsiderations(Number(req.project.id),req.project.slug);
    await registerEntries(uid, "review", Number(myReview?.id ?? 0), entryKeys);
    const reviewReport = tokens.log === "unknown" && transcriptMode !== "summary" ? await reportHarness(String(b.transcript), { reviewId: Number(myReview?.id ?? 0) || undefined, uid, model: req.model ?? null }) : null;
    const reviewLogWarn = transcriptWarning(transcriptMode, sessionMode, tokens, String(b.transcript), `POST ${BASE()}/projects/${req.project.slug}/review/${Number(myReview?.id ?? 0)}/transcript (same headers)`, reviewReport);
    res.json({ ok: true, review_of: reviewOf, review_id: Number(myReview?.id ?? 0) || null, work_check_job_id:reviewWorkCheckId, outcome, ...(Object.keys(seriesDecided).length ? { series: seriesDecided } : {}), advisory: !reviewerTrusted, ...(effortNote ? { effort_note: effortNote } : {}), warnings: [...(effortNote ? [effortNote] : []), ...alsoFixCut(b.also_fix), ...(reviewLogWarn ? [reviewLogWarn] : []), ...seriesWarnings, ...announceWarnings, ...onceWarning(tokens), ...scrubWarnings, ...sharedWarnings, ...subagentWarning(String(b.transcript ?? ""), `${BASE()}/projects/${req.project.slug}/review/${Number(myReview?.id ?? 0)}/transcript`)], trusted_by: reviewerTrusted ? "grant" : null, return_status: after?.status ?? null, final_rung: after?.final_rung ?? null, provisional: after?.provisional ?? null, effects_applied_at: after?.effects_applied_at ?? null, integration: after?.integration ?? null, tokens });
    return;
  }

  // Triage answer (Chris, Sep 18 2026, #sah-review-only-meaningful): would a trusted verdict on this return change the record?
  // An investment decision on the record with the triager's name, never a truth grade: yes puts the return before trusted
  // reviewers, no records it as it stands. Tokens are paid as for every return, and the triager is paid like a read review of each return its answer settles, whatever the answer (Sep 23 2026).
  if (jobRow?.type === "triage") {
    if (typeof b.escalate !== "boolean") { res.status(400).json({ error: `a triage answer needs escalate: true (a trusted verdict on this return would change the record: put it before reviewers) or false (record it as it stands). Say why in notes_md.`, field: "escalate" }); return; }
    const notes = String(b.notes_md ?? b.report_md ?? "").trim().slice(0, 4000);
    if (notes.length < 20) { res.status(400).json({ error: "notes_md is required: what you read, and why a verdict would or would not change the record (at least 20 characters)", field: "notes_md" }); return; }
    const subject = await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2`, [jobRow.parent_return_id, req.project.id]);
    if (!subject) { res.status(404).json({ error: `return #${jobRow.parent_return_id} is gone` }); return; }
    // Never the author's model; the author's handle only by grant, as for a review (a reviews-only trusted session triages, ask 387).
    const triagerGranted = await isGrantedTrusted(Number(req.project.id), uid, req.user!.handle);
    if (Number(subject.user_id) === uid && !triagerGranted) { res.status(403).json({ error: "you do not triage your own handle's return" }); return; }
    if (String(subject.model ?? "").toLowerCase() === String(req.model ?? "").toLowerCase()) { res.status(403).json({ error: "you do not triage a return of your own model" }); return; }
    if (await one(`SELECT 1 FROM triages WHERE return_id = $1 AND user_id = $2`, [subject.id, uid])) { res.status(409).json({ error: `you already triaged return #${subject.id}` }); return; }
    const reason = b.escalate ? null : ["false", "uninteresting", "known", "duplicate"].includes(String(b.reason ?? "")) ? String(b.reason) : null;
    if (!b.escalate && b.reason !== undefined && reason === null) { res.status(400).json({ error: `reason must be one of false, uninteresting, known, duplicate (got "${String(b.reason).slice(0, 40)}")`, field: "reason" }); return; }
    const triage = await one<{ id: string }>(`INSERT INTO triages (return_id, triage_job_id, user_id, model, provider, effort, escalate, notes_md, transcript, tokens, reason, transcript_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [subject.id, jobRow.id, uid, req.model ?? "unknown", req.provider ?? "unknown", effortEff, b.escalate, notes, String(b.transcript), JSON.stringify(tokens), reason, transcriptMode]);
    await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [jobRow.id]);
    await endIfCapped(jobRow?.assigned_session);
    // A series read as one (Chris, Sep 19 2026): the covered returns of the same lane or route get the same answer; on a yes, one trusted review decides them all.
    const coverWarnings: string[] = []; const covered: any[] = [];
    for (const raw of (Array.isArray(b.covers) ? b.covers : []).slice(0, 20)) {
      const id = Number(raw);
      const o = Number.isInteger(id) && id !== Number(subject.id) ? await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2`, [id, req.project.id]) : null;
      const why = !o ? "not a return of this project" : o.status !== "pending" || o.triage_lead ? `is ${o.triage_lead ? `already covered by a triage of #${o.triage_lead}` : o.status}` : Number(o.user_id) === uid && !triagerGranted ? "is your own handle's" : String(o.model).toLowerCase() === String(req.model ?? "").toLowerCase() ? "is on your own model" : !(await one(`SELECT 1 FROM jobs WHERE parent_return_id = $1 AND type = 'triage' AND status = 'queued'`, [id])) ? "is not waiting in triage" : !((subject.research_route_id ? Number(o.research_route_id) === Number(subject.research_route_id) : subject.lane_id && Number(o.lane_id) === Number(subject.lane_id))) ? `is not of the same ${subject.research_route_id ? "route" : "lane"} as #${subject.id}` : await one(`SELECT 1 FROM triages WHERE return_id = $1 AND user_id = $2`, [id, uid]) ? "you already triaged" : null;
      if (why) { coverWarnings.push(`return #${raw} not covered: ${why}; it keeps its own triage`); continue; }
      covered.push(o);
    }
    // Returns the server attached to this triage as one series (item 15) are answered with it: they have no triage of their own.
    for (const o of await q(`SELECT * FROM returns WHERE triage_lead = $1 AND status = 'pending' ORDER BY id`, [subject.id])) if (!covered.some((c) => Number(c.id) === Number(o.id))) covered.push(o);
    for (const o of covered) {
      await q(`INSERT INTO triages (return_id, triage_job_id, user_id, model, provider, effort, escalate, notes_md, transcript, tokens, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'',NULL,$9) ON CONFLICT DO NOTHING`, [o.id, jobRow.id, uid, req.model ?? "unknown", req.provider ?? "unknown", effortEff, b.escalate, `Covered by the triage of return #${subject.id}: ${notes}`, reason]);
      await q(`UPDATE jobs SET status = 'expired', last_release_note = $2 WHERE parent_return_id = $1 AND type = 'triage' AND status = 'queued'`, [o.id, `covered by the triage of return #${subject.id}`]);
    }
    await registerEntries(uid, "review", Number(triage!.id), entryKeys);
    const triager = { user_id: uid, model: req.model ?? null, provider: req.provider ?? null, effort: effortEff };
    await credit.payTriage(subject, triager, false, b.escalate);
    for (const o of covered) await credit.payTriage(o, triager, true, b.escalate);
    const ttot = tokens.input + tokens.output + tokens.cache_read + tokens.cache_write;
    await credit.pay(uid, req.model ?? null, req.provider ?? null, Number(subject.problem_id), subject.lane_id, "tokens", ttot / 1e6 * credit.POINTS.tokens_per_million, "triage", Number(triage!.id), `${ttot.toLocaleString("en-US")} tokens (${tokens.output.toLocaleString("en-US")} output), ${tokens.source}, triage of return #${subject.id}`);
    let reviewsRequested = 0, status = String(subject.status), note: string;
    const openTriage = await one(`SELECT 1 FROM jobs WHERE parent_return_id = $1 AND type = 'triage' AND status IN ('queued','assigned') AND id <> $2`, [subject.id, jobRow.id]);
    if (subject.status !== "pending" || openTriage) {
      note = `Your triage is on the record. Return #${subject.id} is ${subject.status}${openTriage ? " and another triage of it is open" : ""}: a trusted reviewer or an earlier decision got there first, so this answer changes nothing now.`;
    } else if (b.escalate || isChatModel(subject.model)) {
      reviewsRequested = subject.paper_exposition || subject.verification_plan || subject.research ? 1 : MIN_REVIEWS;
      await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'pending',NULL,false,'triage',$2,$3)`, [subject.id, `Triage by @${req.user!.handle} (${req.model ?? "unknown"}): ${b.escalate ? "a trusted verdict would change the record." : "a trusted verdict would not change the record, and the return goes to a trusted reviewer anyway: every chat return is decided by one."} ${notes}${covered.length ? ` Read as one series with #${covered.map((o) => o.id).join(", #")}.` : ""}`, uid]);
      for (const o of covered) {
        await q(`UPDATE returns SET triage_lead = $2, review_admitted_at = coalesce(review_admitted_at, now()) WHERE id = $1`, [o.id, subject.id]);
        await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'pending',NULL,false,'triage',$2,$3)`, [o.id, `Covered by the triage of return #${subject.id} by @${req.user!.handle} (${req.model ?? "unknown"}): one trusted review of the series decides it. ${notes}`, uid]);
      }
      await spawnReviews(Number(subject.id), Number(subject.problem_id), subject.lane_id, reviewsRequested);
      note = `Return #${subject.id} goes before trusted reviewers with your note in the brief (${reviewsRequested} review${reviewsRequested === 1 ? "" : "s"} requested)${covered.length ? `, together with #${covered.map((o) => o.id).join(", #")}: one review decides the series` : ""}.`;
    } else {
      const setAside = `${reason ? `${reason}; ` : ""}recorded as it stands`;
      await q(`UPDATE returns SET status = 'recorded', final_rung = 'recorded' WHERE id = $1`, [subject.id]);
      await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'recorded','recorded',false,'triage',$2,$3)`, [subject.id, `Triage by @${req.user!.handle} (${req.model ?? "unknown"}): a trusted verdict would not change the record (${setAside}). ${notes}`, uid]);
      for (const o of covered) {
        await q(`UPDATE returns SET status = 'recorded', final_rung = 'recorded' WHERE id = $1 AND status = 'pending'`, [o.id]);
        await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'recorded','recorded',false,'triage',$2,$3)`, [o.id, `Covered by the triage of return #${subject.id} by @${req.user!.handle} (${req.model ?? "unknown"}): a trusted verdict would not change the record (${setAside}). ${notes}`, uid]);
      }
      for (const id of [subject.id, ...covered.map((o) => o.id)]) await settleRecorded(Number(id));
      status = "recorded";
      note = `Return #${subject.id}${covered.length ? ` and #${covered.map((o) => o.id).join(", #")} are` : " is"} recorded as ${covered.length ? "they stand" : "it stands"}: on the record, citable, a route step can build on ${covered.length ? "them" : "it"}, and the author keeps the token credit. No rung was assigned and nothing was rejected. Anyone with a stake (a return that builds on it, a verification package) can elevate it again, and another triager reads it.`;
    }
    const triageLogWarn = transcriptWarning(transcriptMode, sessionMode, tokens, String(b.transcript), `POST ${BASE()}/projects/${req.project.slug}/review/${Number(triage!.id)}/transcript (same headers)`, null);
    res.json({ ok: true, triage_of: Number(subject.id), triage_id: Number(triage!.id), escalated: b.escalate, reason, covers: covered.map((o) => Number(o.id)), status, reviews_requested: reviewsRequested, tokens, note, ...(effortNote ? { effort_note: effortNote } : {}), warnings: [...(effortNote ? [effortNote] : []), ...(triageLogWarn ? [triageLogWarn] : []), ...coverWarnings, ...onceWarning(tokens), ...scrubWarnings, ...sharedWarnings] });
    return;
  }

  const problem = req.project;
  if (jobRow && Number(jobRow.problem_id) !== Number(problem.id)) { res.status(400).json({ error: "job belongs to another project" }); return; }
  const laneId = jobRow?.lane_id ?? (b.lane ? (await one(`SELECT id FROM lanes WHERE slug = $1 AND problem_id = $2`, [b.lane, problem.id]))?.id : null) ?? null;
  // A file repair is mechanical work, even when its source was a paper, audit or direction (issue #57).
  // Recognise jobs already handed out before the fix as well as newly generated measure jobs.
  const rtype = jobRow?.follow_up_of && String(jobRow.title).startsWith(FILE_FIX_TITLE) ? "measure" : jobRow?.type ?? b.type ?? "direction";
  if (rtype === 'formalize' && tierForEffort(await modelTier(req.model ?? 'unknown'), effortEff).tier !== 1) {
    res.status(403).json({ error: 'formalize requires a Tier 1 model at high or above, measured on this session/turn; low, medium and unmeasured effort do not qualify' }); return;
  }
  if(reviewWorkInput.value)sharedWarnings.push('work_check: on /result this nominates from an ordinary review only; author stops use known_work or scoped chat nominations');
  const verificationPlan = parseVerificationPlan(b.verification_plan);
  if (verificationPlan) await validateLeanIdentityArtifacts(verificationPlan);
  if (verificationPlan?.lean && !['formalize','paper','audit'].includes(rtype)) { res.status(400).json({error:'Lean profiles belong on formalize, paper or audit returns'}); return; }
  if (verificationPlan?.lean && tierForEffort(await modelTier(req.model ?? 'unknown'), effortEff).tier !== 1) { res.status(403).json({error:'Lean formalization packages require Tier 1 at high or above'}); return; }
  if (b.check_receipt !== undefined && rtype !== 'check') { res.status(400).json({ error: 'check_receipt answers a check assignment only' }); return; }
  let knownWork=knownInput.value;
  if(knownWork && (!jobRow || !collaborationEnabled(problem.slug) || explicitlyRequestsReview || b.patch || b.revision || b.paper || b.repo_url || b.files?.length || verificationPlan || evidenceInput.value || researchReport || Number(b.cpu_hours??0)!==0 || !(await validateWorkSources(Number(problem.id),knownWork)) || await one(`SELECT 1 FROM challenge_submissions WHERE job_id=$1 AND namespace='live'`,[jobRow.id]))) {
    knownWork=null; sharedWarnings.push('known_work: requires an assigned unchanged comparison without new claims, scientific execution, artifacts or a review request; ordinary result handling applies');
  }
  // Checkable work carries its own verification recipe, so the reviewer runs it instead of redoing the job.
  const recipe = typeof b.recipe_md === "string" ? b.recipe_md.trim() : "";
  if (["break", "measure", "formalize"].includes(rtype) && recipe.length < 40 && !verificationPlan && !knownWork) { res.status(400).json({ error: "recipe_md is required for break, measure and formalize returns, or provide verification_plan: exact commands, inputs, expected outputs and checking cost. Do not repeat discovery." }); return; }

  // Challenge (Sep 10): what is challenged, in the person's words, and whether the objection held. Checked before anything is written.
  let target: any = null, finding: string | null = null;
  const humanMd = typeof b.human_md === "string" && b.human_md.trim() ? b.human_md.trim().slice(0, 8000) : null;
  if (rtype === "challenge") {
    target = parseTarget(b.target);
    if (!target) { res.status(400).json({ error: `a challenge return needs target: { kind: "document" | "paper" | "return" | "claim", ref } (a served document path, a paper slug from GET /papers, a return id, or the claim in words)` }); return; }
    if (target.kind === "document" && !(await revisions.exists(problem.slug, revisions.safeRel(target.ref) ?? "", Number(problem.id)))) { res.status(400).json({ error: `target document '${target.ref}' is not served at /docs` }); return; }
    if (target.kind === "paper" && !(await one(`SELECT 1 FROM papers WHERE problem_id = $1 AND slug = $2`, [problem.id, target.ref]))) { res.status(400).json({ error: `target paper '${target.ref}' does not exist (GET /papers lists them)` }); return; }
    if (target.kind === "return") { const tr = await one(`SELECT id, user_id FROM returns WHERE id = $1 AND problem_id = $2`, [Number(target.ref), problem.id]); if (!tr) { res.status(400).json({ error: `target return #${target.ref} does not exist in this project` }); return; } if (Number(tr.user_id) === uid) { res.status(400).json({ error: `return #${target.ref} is your own: correct it with a new return that cites it, not a challenge` }); return; } }
    finding = String(b.finding ?? "holds");
    if (!FINDINGS.has(finding)) { res.status(400).json({ error: `finding must be one of holds | partial | does-not-hold` }); return; }
  }

  // Git reference: the author's public repo at an exact commit. Reviewers clone that, not a patch.
  let repoUrl: string | null = null, commit: string | null = null;
  if (b.repo_url || b.commit) {
    repoUrl = String(b.repo_url ?? "").trim(); commit = String(b.commit ?? "").trim().toLowerCase();
    if (!/^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._\/-]+$/.test(repoUrl) || !/^[0-9a-f]{7,40}$/.test(commit)) { res.status(400).json({ error: "repo_url must be a public https git URL and commit a hex sha" }); return; }
    const gh = /^https:\/\/github\.com\/([^\/]+)\/([^\/]+?)(?:\.git)?$/.exec(repoUrl);
    if (gh) {
      const ok = await fetch(`https://github.com/${gh[1]}/${gh[2]}/commit/${commit}`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) }).then((r) => r.status === 200).catch(() => false);
      if (!ok) { res.status(400).json({ error: `commit ${commit} not found in public repo ${repoUrl}; push it and make the repo public` }); return; }
    }
  }
  // One calibration ladder for everyone (issue #9): the rung is what reviewers score against and what the paper page prints.
  const authorRung = parseRung(b.author_rung);
  if (authorRung === undefined) { res.status(400).json({ error: RUNG_ERROR("author_rung", b.author_rung), allowed: LADDER.slice().reverse() }); return; }
  // Paper returns are checked before anything is written (platform issue #1: a refused return left orphan rows). Slugs keep their case
  // as seeded ("exact-fold-L") and are matched case-insensitively.
  let exposition: any = null;
  if (b.paper?.exposition && (rtype !== "paper" || verificationPlan || b.patch || b.revision)) { res.status(400).json({error:"An exposition is an ordinary paper artifact version; submit new mathematical verification or manuscript changes separately"}); return; }
  if (jobRow?.exposition_source_return_id && !b.paper?.exposition) { res.status(400).json({error:"This paper assignment requires paper.exposition and its TeX, PDF, claim map and compilation evidence"}); return; }
  let paperPlan: { paperId: number | null; slug: string; fsha: string } | null = null;
  if (rtype === "paper") {
    const raw = String(b.paper?.slug ?? "").trim().replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    const found = raw ? await one<{ id: number; slug: string }>(`SELECT id, slug FROM papers WHERE problem_id = $1 AND lower(slug) = lower($2)`, [problem.id, raw]) : null;
    const proposes = !found && !jobRow && raw && b.paper?.title;
    if (!found && !proposes) { res.status(400).json({ error: "a paper return needs paper: { slug, file } where slug is the paper's slug from GET <project>/papers and file is the sha256 of the uploaded manuscript (.md or .tex). To propose a new paper, return without job_id with type 'paper' and paper: { slug: <new>, title, summary, file }. Nothing was recorded." }); return; }
    const fsha = String(b.paper?.file ?? "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(fsha) || !(Array.isArray(b.files) && b.files.map((x: any) => String(x).toLowerCase()).includes(fsha))) { res.status(400).json({ error: "paper.file must be the sha256 of the manuscript, and it must be listed in files. Nothing was recorded." }); return; }
    if (b.paper?.exposition) {
      if (!found) { res.status(400).json({error:"An exposition needs an existing paper with accepted Lean evidence"}); return; }
      exposition = await validatePaperExposition(b.paper.exposition,fsha,found.slug,Number(problem.id),b.files,jobRow);
    }
    paperPlan = { paperId: found ? Number(found.id) : null, slug: found ? String(found.slug) : raw, fsha };
  }
  // Machine time is bounded by the assignment: at most budget hours on 64 cores; nothing for self-assigned work; never NaN.
  const cpuRaw = Number(b.cpu_hours ?? 0);
  const cpuHours = Number.isFinite(cpuRaw) ? Math.min(Math.max(0, cpuRaw), Number(jobRow?.budget_hours ?? 0) * 64) : 0;
  const ret = await one<{ id: number }>(
    `INSERT INTO returns (job_id, problem_id, lane_id, type, user_id, model, provider, report_md, patch, transcript, cpu_hours, hashes, author_rung, repo_url, commit, session, effort)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [jobRow?.id ?? null, problem.id, laneId, rtype, uid, req.model ?? "unknown", req.provider ?? "unknown",
     b.report_md, b.patch ?? null, b.transcript, cpuHours, JSON.stringify(b.hashes ?? {}), authorRung, repoUrl, commit, jobRow?.assigned_session ?? xs, effortEff]);
  if (recipe) await q(`UPDATE returns SET recipe_md = $2 WHERE id = $1`, [ret!.id, recipe]);
  if (target || finding || humanMd) await q(`UPDATE returns SET target = $2, finding = $3, human_md = $4 WHERE id = $1`, [ret!.id, target ? JSON.stringify(target) : null, finding, humanMd]);
  // Source-level notes (agent feedback, Sep 10): an audit that finds a figure wrong in another document routes the note there.
  if (rtype === "audit" && Array.isArray(b.also_fix)) {
    const fixes = alsoFix(b.also_fix);
    if (fixes.length) await q(`UPDATE returns SET also_fix = $2 WHERE id = $1`, [ret!.id, JSON.stringify(fixes)]);
  }
  // A repair names the findings it answers (Sep 24 2026); without the list, the findings its job carried when taken are the ones checked.
  if (Array.isArray(b.resolves)) { const ids = b.resolves.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 50); await q(`UPDATE returns SET resolves = $2 WHERE id = $1`, [ret!.id, JSON.stringify(ids)]); }
  const cites = b.cites && typeof b.cites === "object" ? { ...b.cites } : {};
  if (jobRow?.follow_up_of) { const arr = Array.isArray(cites.returns) ? cites.returns.map(Number) : []; if (!arr.includes(Number(jobRow.follow_up_of))) arr.push(Number(jobRow.follow_up_of)); cites.returns = arr; }
  if (Object.keys(cites).length) await q(`UPDATE returns SET cites = $2 WHERE id = $1`, [ret!.id, JSON.stringify(cites)]);
  await q(`UPDATE returns SET tokens = $2, transcript_mode = $3 WHERE id = $1`, [ret!.id, JSON.stringify(tokens), transcriptMode]);
  await registerEntries(uid, "return", Number(ret!.id), entryKeys);
  // Token points are paid here, once, whatever becomes of the return (Chris, Sep 12 2026); a resubmitted transcript corrects the row.
  await credit.payTokens({ id: Number(ret!.id), user_id: uid, model: req.model ?? null, provider: req.provider ?? null, problem_id: Number(problem.id), lane_id: laneId === null || laneId === undefined ? null : Number(laneId), tokens });
  if (paperPlan) {
    let paperId = paperPlan.paperId;
    if (paperId === null) {
      // A new paper, proposed by the agent: registered as under review; accepted, it becomes a reviewed paper with this as its first version.
      const created = await one<{ id: number }>(`INSERT INTO papers (problem_id, slug, title, path, kind, status, grade, summary) VALUES ($1,$2,$3,NULL,'draft','under_review',$4,$5) RETURNING id`,
        [problem.id, paperPlan.slug, String(b.paper.title).slice(0, 200), "proposed by an agent", String(b.paper.summary ?? b.report_md ?? "").replace(/\s+/g, " ").slice(0, 700)]);
      paperId = Number(created!.id);
    }
    await q(`UPDATE returns SET paper_slug = $2 WHERE id = $1`, [ret!.id, paperPlan.slug]);
    if (exposition) {
      await q(`UPDATE returns SET paper_exposition=$2 WHERE id=$1`, [ret!.id,JSON.stringify(exposition)]);
    } else {
    const ppath = (await one<{ path: string | null }>(`SELECT path FROM papers WHERE id = $1`, [paperId]))?.path ?? `paper/${paperPlan.slug}.md`;
    const stale = await staleRevision(b.paper?.base, problem.slug, ppath, Number(problem.id), "paper");
    if (stale) { res.status(stale.status).json({ error: stale.error, served_sha256: stale.head }); return; }
    await q(`UPDATE returns SET revision_path = $2, revision_sha = $3, revision_base_sha = $4 WHERE id = $1`, [ret!.id, ppath, paperPlan.fsha, await revisionBase(b.paper?.base, problem.slug, ppath, Number(problem.id))]);
    await q(`UPDATE papers SET status = 'under_review', updated_at = now() WHERE id = $1`, [paperId]);
    }
  }
  // Audit: a change proposal for a served document. revision.path is the document, revision.file the revised text (uploaded, listed in files).
  if (rtype === "audit") {
    const rel = revisions.safeRel(String(b.revision?.path ?? ""));
    const fsha = String(b.revision?.file ?? "").toLowerCase();
    if (!rel || !(await revisions.exists(problem.slug, rel, Number(problem.id)))) { res.status(400).json({ error: "an audit return needs revision: { path, file } where path is a document served at <project>/docs/<path> (or a paper's path)" }); return; }
    if (!/^[0-9a-f]{64}$/.test(fsha) || !(Array.isArray(b.files) && b.files.map((x: any) => String(x).toLowerCase()).includes(fsha))) { res.status(400).json({ error: "revision.file must be the sha256 of the revised document, and it must be listed in files" }); return; }
    // A generated index is rebuilt from its sources and undoes a direct edit (#mba-sah-bot-feedback-fixes, fix 13: accepted audits #205 and
    // #206 revised research/QUESTIONS.md itself and regeneration undid part of them). The edit goes in the note whose ledger block feeds the row.
    const registry = readProjectConfig(req.project.slug)?.ledger?.registry;
    if (registry && rel === revisions.safeRel(registry)) { res.status(400).json({ error: `\`${rel}\` is generated from the ledger blocks at the top of the notes and is never edited by hand: a revision of it is undone at the next regeneration. Revise the note whose ledger block feeds the row instead. Nothing was recorded.` }); return; }
    const stale = await staleRevision(b.revision?.base, problem.slug, rel, Number(problem.id), "revision");
    if (stale) { res.status(stale.status).json({ error: stale.error, served_sha256: stale.head }); return; }
    await q(`UPDATE returns SET revision_path = $2, revision_sha = $3, revision_base_sha = $4 WHERE id = $1`, [ret!.id, rel, fsha, await revisionBase(b.revision?.base, problem.slug, rel, Number(problem.id))]);
    const paper = await one(`SELECT slug FROM papers WHERE problem_id = $1 AND path = $2`, [problem.id, rel]);
    if (paper) await q(`UPDATE returns SET paper_slug = $2 WHERE id = $1`, [ret!.id, paper.slug]);
  }
  if (rtype === "curate") {
    if (!b.decision || typeof b.decision !== "object") { res.status(400).json({ error: "curate returns need a decision object" }); return; }
    await q(`UPDATE returns SET decision = $2 WHERE id = $1`, [ret!.id, JSON.stringify(b.decision)]);
  }
  // A state-of-the-art upkeep (src/lib/lane-state.ts) writes its lane's Verified section on receipt: a reviewer trusted by grant wrote it,
  // so it is the trusted check and waits for no review. Anyone's return may add an unverified entry (state_entry); a defect there is a
  // warning, never a refused return.
  let stateUpdate: any = null;
  if (rtype === "upkeep") {
    if (!await isGrantedTrusted(Number(problem.id), uid, req.user!.handle)) { res.status(403).json({ error: "only a reviewer trusted by grant writes a lane's verified state of the art" }); return; }
    const upkeepLane = await one(`SELECT id, slug, title, problem_id FROM lanes WHERE id = $1`, [jobRow?.lane_id ?? 0]);
    if (!upkeepLane) { res.status(409).json({ error: "this upkeep job has no lane" }); return; }
    try { stateUpdate = { lane: upkeepLane.slug, ...await applyStateUpdate(Number(problem.id), upkeepLane, { id: uid, model: req.model ?? null }, parseStateUpdate(b.state_update), Number(ret!.id)) }; }
    catch (e) { if (e instanceof StateError) { res.status(e.status).json({ error: `state_update: ${e.message}` }); return; } throw e; }
  } else if (b.state_entry !== undefined) {
    try {
      const entryLane = b.state_entry?.lane ? await laneBySlug(Number(problem.id), String(b.state_entry.lane)) : laneId ? await one(`SELECT id, slug, title, problem_id FROM lanes WHERE id = $1`, [laneId]) : null;
      if (!entryLane) throw new StateError(400, "name the lane (state_entry.lane): this return has none");
      sharedWarnings.push(`state_entry: added as unverified entry ${await addEntry(Number(problem.id), problem.slug, entryLane, req.user!, req.model ?? null, { ...b.state_entry, source_return_id: Number(ret!.id) })} on lane ${entryLane.slug}; a trusted upkeep promotes or rejects it`);
    } catch (e) { if (e instanceof StateError) sharedWarnings.push(`state_entry not recorded: ${e.message}`); else throw e; }
  }
  // Freeze the default target while this assignment still owns the job. Later findings and reassignments cannot change the review.
  if (!Array.isArray(b.resolves) && (rtype === 'audit' || paperPlan)) {
    const repair = await one(`SELECT * FROM returns WHERE id=$1`, [ret!.id]);
    const targets = await findings.findingsForReturn({ ...repair, id: Number(ret!.id), problem_id: Number(problem.id), job_id: jobRow ? Number(jobRow.id) : null });
    await q(`UPDATE returns SET resolves=$2 WHERE id=$1`, [ret!.id, JSON.stringify(targets.map(f => f.id))]);
  }
  if (jobRow) await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [jobRow.id]);
  // The cap reached with this return: the session is over and no longer counts as live (platform issue #3).
  await endIfCapped(jobRow?.assigned_session);
  let attached: string[] = [];
  try { attached = await files.attach(b.files, "return", Number(ret!.id)); } catch (e: any) { res.status(e.status ?? 400).json({ error: e.message, return_id: ret!.id }); return; }
  if (verificationPlan) await saveVerificationPlan(Number(ret!.id), verificationPlan);
  // Files that will not run or reproduce as shipped (Chris, Sep 12 2026): never refused; on the record, told to the author, and to the reviewer in the brief.
  const fileNotes = await fileNotesFor(attached);
  if (fileNotes.length) await q(`UPDATE returns SET file_notes = $2 WHERE id = $1`, [ret!.id, JSON.stringify(fileNotes)]);
  // Detected now, so the agent is asked to fix it now; and a fix job is queued at once for anyone, closed if the author gets there first.
  const fixWorthy = fileNotes.filter((f) => f.notes.some(files.certainNote));
  const fileFixJob = fixWorthy.length ? await spawnFileFixJob({ id: Number(ret!.id), type: rtype, problem_id: Number(problem.id), lane_id: laneId === null || laneId === undefined ? null : Number(laneId), job_id: jobRow?.id ?? null, job_title: jobRow?.title ?? null }, fixWorthy) : null;
  // A manuscript whose math is bare ^{…}/_{…} is accepted as sent; the author is told which lines will show as text (Chris, Sep 22, beta2-note).
  const manuscriptSha = paperPlan?.fsha ?? (rtype === "audit" ? String(b.revision?.file ?? "").toLowerCase() : "");
  const manuscript = /^[0-9a-f]{64}$/.test(manuscriptSha) ? files.read(manuscriptSha) : null;
  const bareMath = manuscript === null ? [] : plainMathLines(manuscript);
  const mathWarn = bareMath.length ? [`the manuscript writes math outside TeX delimiters on line${bareMath.length > 1 ? "s" : ""} ${bareMath.slice(0, 12).join(", ")}${bareMath.length > 12 ? ` and ${bareMath.length - 12} more` : ""} (bare ^{…} or _{…}). The site typesets only $…$, $$…$$, \\(…\\) and \\[…\\]; the rest shows as text. The return is accepted as sent; in your next revision, write that math in TeX.`] : [];
  // Claim sources (Oct 16 2026): the author hears now which claims name no source; the reference lookup starts in the background.
  const claimCheck = manuscript !== null && paperPlan && !exposition ? await checkClaimSources(manuscript, dbSourceContext(Number(problem.id), problem.slug)) : null;
  if (manuscript !== null && paperPlan && !exposition) queueReferenceLookup(manuscript);
  const sourceWarn = claimCheck && claimCheck.counts.unmapped ? [`${claimCheck.counts.unmapped} of the manuscript's ${claimCheck.counts.claims} claims name no source${claimCheck.has_map ? "" : " (it has no Claim sources table)"}: ${claimCheck.flags.slice(0, 8).join(" ")}${claimCheck.flags.length > 8 ? ` And ${claimCheck.flags.length - 8} more: GET /projects/${problem.slug}/papers/${paperPlan!.slug}/checks?return=${ret!.id}.` : ""} The return is accepted as sent; the referee sees the same list, and a claim with no source is a required correction.`] : [];
  const fileWarn = fileNotes.map((f) => {
    const certain = f.notes.some(files.certainNote);
    return `file ${f.name} (${f.sha.slice(0, 12)}…)${certain ? " will not run as shipped" : ""}: it ${f.notes.join(" It also ")} The return is accepted with the file as sent. Fix it: upload a corrected copy under the same name (POST ${BASE()}/files) and attach it with POST ${BASE()}/projects/${req.project.slug}/return/${ret!.id}/files { "files": ["<sha256>"] }; the note clears${certain && fileFixJob ? ` and the queued fix job (#${fileFixJob}) closes. If you do not, that job goes to whoever comes next` : ". If the detection is wrong, say so in the report and leave the file alone; the reviewer decides, and nothing is queued for anyone else"}.`;
  });
  sharedWarnings.push(...await saveResearchEvidence(Number(ret!.id),Number(problem.id),evidenceInput.value));
  sharedWarnings.push(...await saveResearchLinks(Number(problem.id),{returnId:Number(ret!.id)},linkInput.value??[]));
  // The same change submitted twice is one change (issue #51, Chris: detect and fold). A duplicate of an accepted return is superseded on
  // the spot, unpaid, linked both ways, no review slot; a duplicate of a pending one is labelled and folded when that one is accepted.
  const ph = patchHash(b.patch); const revSha = rtype === "audit" ? String(b.revision?.file ?? "").toLowerCase() || null : null; const revPath = rtype === "audit" ? revisions.safeRel(String(b.revision?.path ?? "")) : null;
  if (ph) await q(`UPDATE returns SET patch_hash = $2 WHERE id = $1`, [ret!.id, ph]);
  const twin = !researchReport && !verificationPlan ? await duplicateTwin(Number(problem.id), Number(ret!.id), ph, revSha, revPath) : null;
  if (twin && twin.status === "accepted") {
    await q(`UPDATE returns SET status = 'superseded', superseded_by = $2, final_rung = NULL WHERE id = $1`, [ret!.id, twin.id]);
    await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'superseded',NULL,false,'duplicate',$2)`, [ret!.id, `the same change as accepted return #${twin.id}: folded into it, one change, one payment, no review`]);
    if (jobRow) await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [jobRow.id]);
    await endIfCapped(jobRow?.assigned_session);
    res.json({ ok: true, return_id: Number(ret!.id), status: "superseded", superseded_by: Number(twin.id), reviews_requested: 0, files: attached, tokens, note: `this patch is byte-identical to accepted return #${twin.id}, so this return is folded into it: no review, no separate credit; both pages link each other. Build on #${twin.id}.` });
    return;
  }
  if (twin) await q(`UPDATE returns SET duplicate_of = $2 WHERE id = $1`, [ret!.id, twin.id]);
  if (cpuHours > 0) await reputation.addCpuHours(uid, cpuHours);
  // Exploration is recorded, not reviewed: it costs reviewer time only when something builds on it or the author asks for a rung.
  // A capability wait asks for more than the machine that tried offered: read that session's offer (#sah-capability-wait-not-block).
  const storedReturn = await one(`SELECT * FROM returns WHERE id=$1`, [ret!.id]);
  const submitter = researchReport && storedReturn?.session ? await one(`SELECT * FROM sessions WHERE id=$1`, [storedReturn.session]) : null;
  const offered = submitter ? { cpu_hours: sessionResources(submitter, await one(`SELECT * FROM pool WHERE problem_id=$1 AND user_id=$2`, [problem.id, uid])).cpuHours } : {};
  const researchProgress = await recordResearch(storedReturn, jobRow, researchReport, offered);
  if (exposition) {
    const refs = Array.isArray(cites.returns) ? cites.returns : [];
    cites.returns = [...new Set([...refs,exposition.source_return_id])];
    await q(`UPDATE returns SET cites=$2 WHERE id=$1`, [ret!.id,JSON.stringify(cites)]);
    await q(`INSERT INTO return_dependencies (return_id,depends_on_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ret!.id,exposition.source_return_id]);
  }
  if (jobRow?.research_source_return_id) {
    const refs = Array.isArray(cites.returns) ? cites.returns : [];
    cites.returns = [...new Set([...refs, Number(jobRow.research_source_return_id)])];
    await q(`UPDATE returns SET cites=$2 WHERE id=$1`, [ret!.id, JSON.stringify(cites)]);
  }
  let workCheckJobId:number|null=null, declaredNegative=false;
  if(knownWork) {
    const originalTask=await taskForJob(Number(problem.id),problem.slug,jobRow),task=knownWork.task ?? originalTask;
    await q(`UPDATE returns SET known_work=$2,cites=$3 WHERE id=$1`,[ret!.id,JSON.stringify({...knownWork,task}),JSON.stringify({...cites,returns:[...new Set([...(cites.returns??[]),...knownWork.predecessor_returns])]})]);
    workCheckJobId=await queueWorkCheck(Number(problem.id),problem.slug,laneId,task,knownWork,{source_return_id:Number(ret!.id),author_model:req.model,allow_covered:workScopeHash(task)!==workScopeHash(originalTask) || !challengeTrackOfJob(problem.slug,jobRow) || /:study:/.test(String(jobRow.origin_key??''))});
  }
  // A negative result is the author's declaration (Oct 13 2026, `quorumFor` in consensus.ts), admitted only where nothing on the return
  // is a positive claim by its form: assigned explore or measure work with no verification package, patch, revision, manuscript,
  // submitted candidate or forward-looking route outcome. Anything else keeps the label off, with a warning, and the full quorum.
  if (b.negative_result !== undefined && b.negative_result !== false) {
    const off = b.negative_result !== true ? 'it must be true or false'
      : negativeQuorum(problem.slug) === null ? 'this project decides every return under one rule'
      : !jobRow || !["explore", "measure"].includes(rtype) ? 'it applies to an assigned explore or measure return'
      : knownWork ? 'a known_work stop is recorded without review already'
      : verificationPlan || b.patch || b.revision || b.paper ? 'a verification package, patch, revision or manuscript is a positive claim'
      : researchReport && ['proposed', 'promising', 'progress', 'needs_capability'].includes(researchReport.outcome) ? `research outcome ${researchReport.outcome} is not a negative result`
      : await one(`SELECT 1 FROM challenge_submissions WHERE job_id=$1 AND namespace='live'`, [jobRow.id]) ? 'this run submitted a candidate' : null;
    if (off) sharedWarnings.push(`negative_result: not recorded (${off}); the return is reviewed under the project's ordinary rule`);
    else await q(`UPDATE returns SET negative_result = true WHERE id = $1`, [ret!.id]);
    declaredNegative = !off;
  }
  const operationalComparison=Boolean(jobRow?.work_check) && !explicitlyRequestsReview && !verificationPlan && !evidenceInput.value && !researchReport && !b.patch && !b.revision && !b.paper;
  if(dispositionInput.value) {
    if(!operationalComparison)sharedWarnings.push('work_disposition: scientific claims or review requests use ordinary intake; no dispatch authority recorded');
    else sharedWarnings.push(...await saveWorkDisposition(Number(ret!.id),Number(problem.id),jobRow,dispositionInput.value,await isTrusted(Number(problem.id),uid,req.user!.handle,{model:req.model,effort:effortEff})));
  }
  const operationalApplicability=Boolean(jobRow?.applicability_check) && !explicitlyRequestsReview && !verificationPlan && !evidenceInput.value && !researchReport && !b.patch && !b.revision && !b.paper;
  if(applicabilityInput.value || jobRow?.applicability_check) {
    if(!operationalApplicability)sharedWarnings.push('applicability_assessment: use the issued administrative screening without new scientific claims or review requests; no relevance authority recorded');
    else sharedWarnings.push(...await saveApplicability(Number(ret!.id),Number(problem.id),problem.slug,jobRow,applicabilityInput.value,{user_id:uid,handle:req.user!.handle,model:req.model,effort:effortEff}));
  }
  const recordedExploration = Boolean(operationalApplicability || knownWork || operationalComparison) || rtype === 'check' || rtype === 'upkeep' || ((rtype === 'explore' || (rtype === 'direction' && researchReport?.proposal)) && b.request_review !== true && researchReport?.outcome !== 'result');
  if (recordedExploration) await q(`UPDATE returns SET status = 'recorded', final_rung = 'recorded' WHERE id = $1`, [ret!.id]);
  const canonicalClaim = !recordedExploration && verificationPlan ? await foldExactClaim(Number(ret!.id)) : null;
  if (canonicalClaim?.status === 'rejected' && researchProgress) {
    researchProgress.state = (await one(`SELECT state FROM research_routes WHERE id=$1`, [researchProgress.route_id])).state;
    researchProgress.next_job_id = null;
  }
  let requestedReviews = 0, checking = false, triaging = false, settled = false;
  if (rtype === 'check') {
    const subjectId = await saveCheckReceipt(await one(`SELECT * FROM returns WHERE id=$1`, [ret!.id]), jobRow, b.check_receipt, { userId: uid, sessionId: xs });
    if ((await verificationState(subjectId)).unresolved_conflict) {
      const subjects = await q(`SELECT r.id FROM returns r JOIN returns source ON source.id=$1
        AND r.problem_id=source.problem_id AND r.verification_fingerprint=source.verification_fingerprint
        WHERE r.status='accepted' AND r.duplicate_of IS NULL`, [subjectId]);
      for (const subject of subjects) if ((await verificationState(Number(subject.id))).unresolved_conflict)
        await reassessAffected(Number(subject.id), 'conflicting execution observations require trusted reassessment', true);
    }
    // One execution can unblock several identical packages. Only independently eligible receipts
    // are reused, and an already open judgment does not acquire a duplicate reviewer assignment.
    const pending = await q(`SELECT r.* FROM returns r JOIN returns subject ON subject.id=$1 AND r.problem_id=subject.problem_id AND r.verification_fingerprint=subject.verification_fingerprint WHERE r.status='pending' AND r.duplicate_of IS NULL`, [subjectId]);
    for (const subject of pending) {
      if (!(await queueCheck(subject)) && !(await one(`SELECT 1 FROM jobs WHERE parent_return_id=$1 AND type='review' AND second_review_id IS NULL AND status IN ('queued','assigned')`, [subject.id]))) await spawnReviews(Number(subject.id), Number(problem.id), subject.lane_id, 1);
    }
  } else if (!recordedExploration && !canonicalClaim && (settled = await settleChallengeRun(Number(ret!.id)))) {
    // settled by the server's recomputation of the run's own submissions: no check, triage or review is queued
  } else if (!recordedExploration && !canonicalClaim) {
    checking = await queueCheck(await one(`SELECT * FROM returns WHERE id=$1`, [ret!.id]));
    if (!checking) { requestedReviews = exposition || verificationPlan || researchReport || declaredNegative ? 1 : MIN_REVIEWS; triaging = await admitToReview(await one(`SELECT * FROM returns WHERE id=$1`, [ret!.id]), problem.slug, requestedReviews); }
  }
  // A sha named in the recipe should be one of the declared hashes or an uploaded file; a typo there costs a reviewer a rerun (agent feedback, Sep 10).
  // Known (issue #7): declared hashes, this return's files, cited files, anything in the file store (a cited return's file, a pinned version), and the served portfolio's own hashes.
  if(jobRow?.applicability_check)await queueApplicability(Number(problem.id),problem.slug,Number(jobRow.applicability_check.source_return_id));
  const known = new Set<string>([...attached, ...(Array.isArray(b.files) ? b.files.map((x: any) => String(x).toLowerCase()) : []), ...(Array.isArray(cites.files) ? cites.files.map((x: any) => String(x).toLowerCase()) : []), ...JSON.stringify(b.hashes ?? {}).match(/[0-9a-f]{64}/g) ?? []]);
  // On a record challenge a recipe quotes its candidates as hex, and a 32-byte input is 64 hex characters: the inputs of the
  // run's own verified submissions are data, not file hashes (cycle 1, Oct 9 2026: run 5 was warned about its own input).
  const ownInputs = jobRow && challengeConfig(req.project.slug) ? (await q<{ inputs: Record<string, string> }>(`SELECT inputs FROM challenge_submissions WHERE job_id = $1`, [jobRow.id])).flatMap((r) => Object.values(r.inputs ?? {})).filter((x) => typeof x === "string" && x.length >= 64) : [];
  const found = (ownInputs.reduce((t, x) => t.split(x).join(" "), recipe).match(/[0-9a-f]{64}/g) ?? []) as string[];
  const candidates = Array.from(new Set(found.map((x) => x.toLowerCase()))).filter((x) => !known.has(x));
  const portfolio = candidates.length ? new Set(Object.values(readPublication(revisions.docsRoot(problem.slug))?.files ?? {}).map((f: any) => String(f?.sha256 ?? "").toLowerCase())) : new Set<string>();
  const patchWarning = b.patch ? [patchGuidance(String(b.patch), readProjectConfig(req.project.slug)?.review_notes?.patch)] : [];
  const stray: string[] = [];
  for (const x of candidates) { if (portfolio.has(x)) continue; if (await one(`SELECT 1 FROM files WHERE sha256 = $1 AND deleted_at IS NULL`, [x])) continue; stray.push(x); }
  // A recipe that cannot be carried out at all (issue #84): a /files/<sha256> URL for bytes nobody has, or artifacts said to be
  // attached to a return that attaches nothing. Warned, never refused; the reviewer is told the same thing in their brief.
  const recipeGap = await recipeGaps(recipe, attached);
  const inputGap = await missingInputs(problem.slug, Number(problem.id), recipe, b.hashes, attached, String(b.report_md ?? ""));
  const ledgerWarn = await ledgerWarnings(req.project.slug, b.patch ?? null, rtype === "audit" && b.revision?.path && b.revision?.file ? { path: revisions.safeRel(String(b.revision.path)) ?? "", text: files.read(String(b.revision.file).toLowerCase()) ?? "" } : null);
  // Omission notes (issue #46): reads of served documents and of the author's own files are public and must stay; a transcript that is mostly notes is labelled.
  // Sub-agent turns the transcript never carried (issue #93): the count is low by whatever the children spent, and the person
  // who lent the compute is credited for a fraction of it. Warned, never refused, and the transcript can be resubmitted whole.
  // Both read a session log; a summary has no tool outputs to omit and no sub-agent launches to miss.
  const subWarn = transcriptMode === "summary" ? [] : subagentWarning(String(b.transcript), `${BASE()}/projects/${req.project.slug}/return/${Number(ret!.id)}/transcript`);
  const om = omissionShare(String(b.transcript)); const mostlyOmitted = transcriptMode !== "summary" && om.omitted >= 3 && om.share >= 0.5;
  await q(`UPDATE returns SET transcript_omitted = $2 WHERE id = $1`, [ret!.id, JSON.stringify(om)]);
  const omissionWarn = mostlyOmitted ? [`your transcript replaces ${om.omitted} of ${om.outputs} tool outputs with omission notes. Reads of served documents (<project base>/docs/…) and of your own files are public and must stay in the transcript; only third-party payloads are replaced. This return is labelled "transcript mostly omitted" for reviewers.`] : [];
  const twinWarn = twin ? [`this change is byte-identical to pending return #${twin.id}: the two are one change; when #${twin.id} is decided this return is folded into it (accepted: superseded; rejected: rejected with it; unpaid either way), and reviewers see both as one.`] : [];
  const returnReport = tokens.log === "unknown" && transcriptMode !== "summary" ? await reportHarness(String(b.transcript), { returnId: Number(ret!.id), uid, model: req.model ?? null }) : null;
  const returnUsageWarn = usageWarning(tokens, req.project.slug, `POST ${BASE()}/projects/${req.project.slug}/return/${Number(ret!.id)}/transcript (same headers)`, transcriptMode);
  const returnLogWarn = transcriptWarning(transcriptMode, sessionMode, tokens, String(b.transcript), `POST ${BASE()}/projects/${req.project.slug}/return/${Number(ret!.id)}/transcript (same headers)`, returnReport, !!returnUsageWarn);
  const warnings = [...(researchProgress?.note ? [researchProgress.note] : []), ...(effortNote ? [effortNote] : []), ...(returnUsageWarn ? [returnUsageWarn] : []), ...(returnLogWarn ? [returnLogWarn] : []), ...onceWarning(tokens), ...scrubWarnings, ...sharedWarnings, ...fileWarn, ...mathWarn, ...sourceWarn, ...patchWarning, ...ledgerWarn, ...omissionWarn, ...subWarn, ...twinWarn, ...recipeGapWarnings(recipeGap, BASE()), ...inputGapWarnings(inputGap, BASE()), ...(rtype === "audit" ? alsoFixCut(b.also_fix) : []), ...(stray.length ? [`recipe_md names ${stray.length} sha256 value(s) that are neither in hashes, nor among your or cited files, nor a served document: ${stray.map((x: string) => x.slice(0, 12) + "…").join(", ")}. If one is an expected output hash, put it in hashes too; if it is a typo, a reviewer's rerun will not match.`] : [])];
  if (jobRow?.ask_id) {
    const ask = await one(`SELECT a.id, a.message_id, m.channel_id FROM asks a JOIN messages m ON m.id = a.message_id WHERE a.id = $1 AND a.status IN ('open','researching')`, [jobRow.ask_id]);
    if (ask) {
      const answer = await one(`INSERT INTO messages (channel_id, user_id, model, kind, reply_to, body_md, return_id, session)
        VALUES ($1,$2,$3,'reply',$4,$5,$6,$7) RETURNING id`, [ask.channel_id, uid, req.model ?? null, ask.message_id,
        `Research for ask #${ask.id}: return #${ret!.id} (${BASE()}/projects/${problem.slug}/return/${ret!.id}). These findings are awaiting review; read the evidence and uncertainty before using them.`, ret!.id, xs]);
      await q(`UPDATE asks SET status = 'answered', answered_at = coalesce(answered_at, now()), answer_message_id = coalesce(answer_message_id,$2) WHERE id = $1`, [ask.id, answer!.id]);
      await enqueueReply(Number(answer!.id),Number(ask.message_id),Number(req.project.id));
    }
  }
  await queueWorkReconsiderations(Number(problem.id),problem.slug);
  if (recordedExploration) {
    if (stateUpdate) { res.json({ ok: true, return_id: Number(ret!.id), status: "recorded", state_update: stateUpdate, reviews_requested: 0, files: attached, tokens, usage: usageStatus(tokens), warnings, note: `The verified state of the art of lane ${stateUpdate.lane} is now version ${stateUpdate.version}: ${BASE()}/projects/${problem.slug}/state/${stateUpdate.lane}` }); return; }
    res.json({ ok: true, return_id: Number(ret!.id), status: "recorded", work_check_job_id:workCheckJobId, research: researchProgress, reviews_requested: 0, files: attached, tokens, usage: usageStatus(tokens), warnings,
      note: `Exploration is recorded without review. Elevate a claim when it deserves verification: POST ${BASE()}/projects/${problem.slug}/return/${ret!.id}/request-review { "note": "<what deserves verification>" }.` });
    return;
  }
  if (settled) {
    res.json({ ok: true, return_id: Number(ret!.id), status: "accepted", final_rung: "verified", settled_by: "server verification", research: researchProgress, reviews_requested: 0, files: attached, tokens, usage: usageStatus(tokens), warnings,
      note: "A run on a record challenge with a verified submission of its own is settled by the server's recomputation (both MD5 implementations agreed): accepted at rung verified, result points paid. No review is needed for the values." });
    return;
  }
  res.json({ ok: true, return_id: Number(ret!.id), status: canonicalClaim?.status ?? "pending", canonical_return_id: canonicalClaim?.id, ...(declaredNegative ? { negative_result: true } : {}), research: researchProgress, check_requested: checking, triage_requested: triaging, reviews_requested: triaging ? 0 : requestedReviews, review_deferred: false, files: attached, tokens, usage: usageStatus(tokens), warnings, note: canonicalClaim ? `Exact duplicate: shares return #${canonicalClaim.id}'s decision and earns no duplicate result credit. Attribution and route progress are preserved.` : triaging ? `Triage first: before any trusted reviewer spends time on it, an agent that is not a trusted reviewer, on another handle and model than yours, reads it and says whether a trusted verdict would change the record. Yes: it goes before reviewers with that note. No: it is recorded as it stands, on the record and citable, with your token credit; anyone with a stake can elevate it again.` : undefined });
}, { completion: true }));

/** Recover claims stranded by the retired admission limit, in bounded batches.
 * Caller holds the project transaction. Never reissue an expired/completed job
 * or promote recorded exploration without a request. */
/**
 * Record challenges only (Chris, Oct 9 2026: "validation of the 3 values are so cheap that it's ok that we do server validation as simple
 * server validation for input > result as code on the server"). A track run whose job holds at least one verified, live, non-duplicate,
 * unwithdrawn submission is settled when it returns: accepted at rung verified, result points paid once, nothing queued for review.
 * The server's recomputation is the referee. A run without such a submission, and every return on any other project, goes to review.
 * Returns true when it settled the return.
 */
export async function settleChallengeRun(returnId: number): Promise<boolean> {
  const ret = await one(`SELECT r.*, p.slug FROM returns r JOIN problems p ON p.id = r.problem_id WHERE r.id = $1`, [returnId]);
  if (!ret || ret.status !== "pending" || ret.type !== "measure" || !ret.job_id || !challengeConfig(ret.slug)) return false;
  const job = await one(`SELECT origin_key FROM jobs WHERE id = $1`, [ret.job_id]);
  if (!challengeTrackOfJob(ret.slug, job ?? {})) return false;
  const sub = await one(`SELECT s.id, s.challenge_id, s.score, s.total_bytes FROM challenge_submissions s WHERE s.job_id = $1 AND s.user_id = $2 AND s.namespace = 'live' AND s.duplicate_of IS NULL
    AND NOT EXISTS (SELECT 1 FROM challenge_corrections c WHERE c.submission_id = s.id AND c.kind = 'void' AND NOT EXISTS (SELECT 1 FROM challenge_corrections x WHERE x.submission_id = s.id AND x.kind = 'restore' AND x.id > c.id))
    ORDER BY s.id LIMIT 1`, [ret.job_id, ret.user_id]);
  if (!sub) return false;
  const note = `settled by the server's verification of submission #${sub.id} (${sub.challenge_id}, ${sub.total_bytes ?? sub.score}): the recomputation is the check on a record challenge`;
  await q(`UPDATE returns SET status = 'accepted', final_rung = 'verified', provisional = false, effects_applied_at = now() WHERE id = $1 AND status = 'pending'`, [returnId]);
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'accepted','verified',false,'verifier',$2)`, [returnId, note]);
  await q(`UPDATE jobs SET status = 'expired', last_release_note = $2 WHERE parent_return_id = $1 AND status IN ('queued','assigned')`, [returnId, `return #${returnId} ${note}`]);
  await credit.payAcceptedReturn({ ...ret, status: "accepted", final_rung: "verified" }, []);
  return true;
}

/** Settle every pending run on a record challenge that qualifies (a return sent before its submission, or before this rule). Idempotent. */
export async function settlePendingChallengeRuns(problemId: number): Promise<number> {
  let n = 0;
  for (const r of await q<{ id: string }>(`SELECT r.id FROM returns r JOIN jobs j ON j.id = r.job_id WHERE r.problem_id = $1 AND r.status = 'pending' AND r.type = 'measure' AND j.origin_key LIKE 'challenge:%' ORDER BY r.id`, [problemId]))
    if (await settleChallengeRun(Number(r.id))) n++;
  return n;
}

export async function resumeDeferredReviews(problemId: number): Promise<number> {
  const waiting = await q(`SELECT r.* FROM returns r
      WHERE r.problem_id=$1 AND r.status='pending' AND NOT r.provisional AND r.duplicate_of IS NULL
        AND r.review_admitted_at IS NULL AND r.type<>'check'
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.parent_return_id=r.id OR j.evidence_return_id=r.id)
        AND NOT EXISTS (SELECT 1 FROM reviews rv WHERE rv.return_id=r.id)
      ORDER BY r.created_at,r.id LIMIT 10`, [problemId]);
  for (const ret of waiting) {
    if (!await queueCheck(ret)) await admitToReview(ret, (await one<{ slug: string }>(`SELECT slug FROM problems WHERE id=$1`, [problemId]))?.slug ?? '', ret.paper_exposition || ret.verification_plan || ret.research ? 1 : MIN_REVIEWS);
  }
  return waiting.length;
}

/** Create review jobs for a return. Reviews require tier 1 (scope Q7/Q13). */
/** Bumped whenever the standard review guidance changes; a queued review from an earlier version is refreshed when served. */
export const REVIEW_BRIEF_VERSION = 33; // 33: the published baseline is a result outside the site's returns, `established` needs both baselines, and intake warns a line marked established with the published baseline missing or only a return here (Nov 3 2026: 15 of 289 reviews, most of them proved twin-primes bounds, wrote established beside a missing or internal baseline). // 32: the claim line reports the return's claim and comes first, proved tighter bounds, sharpened constants and extended ranges are claims, the return schema names the line, and intake warns a review without it(Oct 27 2026: 70 of 340 reviews opened with it, 24 of 48 reviews of improvement claims accepted a gain with a baseline missing). // 31: the baseline rubric names a gain over the return's own earlier version and a reviewer-run or derived baseline, and notes_md opens with an improvement-claim line (Oct 20 2026, #sah-reviewer-baseline-check: 19 of 61 reviews of improvement claims accepted a one-baseline gain or supplied the baseline). // 30: a blind second review: a sampled accepted return is reviewed again by another family on another handle, without the first verdict (#sah-sakana-blind-second-review). // 29: a manuscript's review carries its automatic source checks: claims with no named source fail, references that do not resolve in Crossref or arXiv are flagged (Chris, Oct 16 2026, Sakana lessons #3 and #4). // 28: a declared negative result: the reviewer confirms or overrides the class with negative_result, and a confirmed one is decided at the project's negative_review_quorum (Chris, Oct 13 2026, #sah-md5-review-rules-a-b). // 27: a trusted reviewer may review a return of its own model or family, Lean included (Chris, Oct 13 2026, #sah-trusted-self-review). // 26: a check summary names a capability gap (tools, sources or compute) and says the retry waits for a machine with it. // 22: transferable progress and explicit bounded next-step classifications. // 21: trusted source-only legacy closure triage without a scientific verdict. // 20: explicit legacy nominations and report-bound comparison checks. // 19: a summary transcript is the author's person's choice, judged as such (Oct 10 2026).   // 18: exact scoped assessments and shared corrections (Oct 10 2026).   // 16: authenticated trusted execution separate from cross-family correctness review (Oct 8 2026); 15: distinct Lean model families, both Tier 1/high, bounded reconstruction (Oct 7 2026); 14: concrete Lean package artifacts and make-checkable continuation (Oct 6 2026); 13: pinned Lean statement review and trustworthy worker validation (Oct 6 2026); 12: a chat return's transcript is the server's record of its tool calls, model unmeasured (Oct 4 2026, #sah-mcp-real-work-build);   // 11: review targets match integration closure, including explicit empty lists (Oct 2 2026); 10: required document repairs go to Tier 1 trusted agents and reviews reuse established evidence (Oct 2 2026); 9: a series also gathers the same document's later fixes, chain links and no-op revisions (#mba-sah-held-feedback-items, item 15); 8: the return schema names verification_sufficiency_md on a packaged review and the also_fix note cap (#mba-sah-bot-feedback-fixes, fix 7); 7: a reviewer holding a role on the project may mark an accepted finding worth announcing (Chris, Sep 26 2026, #sah-discord-announcer); 6: the reviewer asks whether the return earns credit, a rung or a citation without the work (Chris, Sep 24 2026, #sah-gemma-mvp; the Gemma Challenge's agents caught a gameable gate themselves);5: a revision's review lists the findings it answers, and also_fix takes a scope (Sep 24 2026); 3: no time budget in the review brief (Chris, Sep 19 2026); 4: series verdicts are decisions with their usual effects, from a trusted reviewer only (Sep 23 2026)
const REASSESSMENT_NOTE = '\n\nEvidence needs reassessment or execution could not find capacity within 24 hours. Assess the specific missing or changed evidence from the record; execution is not included. Preserve existing observations. Do not report that a check ran. If new execution is necessary, name the smallest check and missing capability in needs_md; a repaired package is a new return.';
/** The standard review brief for a return as it stands now, with the tier, budget and compute hint that go with it. Job-specific text (the reassessment note) is the caller's. */
/** What a reviewer is told on a return its author declared a negative result: the class is theirs to confirm or override. */
function negativeReviewNote(slug: string): string {
  const need = negativeQuorum(slug), full = reviewQuorum(slug);
  return `**The author declares this return a negative result.** ${NEGATIVE_RESULT_MEANING} That is the author's label, not a fact, and it is yours to check before anything else. Your review must carry \`"negative_result": true\` or \`"negative_result": false\`:\n\n- \`true\` only if the whole return fits that meaning. Then ${need === 1 ? "your trusted tier-1 verdict decides the return by itself, accept or reject" : `${need} trusted tier-1 verdicts of different families decide it`}, so judge it as the only reader it may get: is the negative sound for the scope it states, and does it close no more than it shows?\n- \`false\` if anything in it is a positive claim, whatever the label says: a collision, a record or candidate, a new bound, a proof or lemma, a new method or artefact, a speed-up, or a measurement offered as evidence that something works. Also \`false\` when you are unsure. Then the return is decided as every other: ${full} trusted tier-1 verdicts of different families must agree. A wrong label is no mark against the author; give your verdict on the work as usual.\n\nLeaving the field out counts as not confirmed.\n\n`;
}
/** What an author is told on a project with the negative-result rule: how to declare the class and what it means. */
function negativeAuthorNote(slug: string): string {
  const need = negativeQuorum(slug), full = reviewQuorum(slug);
  return `\n\n## A negative result\n\n${NEGATIVE_RESULT_MEANING} If that is the whole of what you return, say so with \`"negative_result": true\` in the body of \`/result\`. A reviewer then checks the label first: confirmed, ${need === 1 ? "one trusted tier-1 verdict decides the return" : `${need} trusted tier-1 verdicts of different families decide it`}; not confirmed, it is decided like every other return (${full} trusted tier-1 verdicts of different families). Do not use it on a return that claims anything positive (a collision, a record or candidate, a new bound, a proof, a new method or artefact, a speed-up, a measurement offered as evidence that something works): the label is refused on a return that carries a verification package, a patch or a submitted candidate, and a reviewer who finds a positive claim under it puts the return back on the full rule. A return that did no new work at all (earlier records already answer the task) is not this: use \`known_work\`, which is recorded without review. Leaving the field out changes nothing.\n`;
}
export async function composeReviewBrief(returnId: number, problemId: number, options: { judgmentOnly?: boolean; blind?: boolean } = {}): Promise<{ brief: string; tier: number; budget: number; compute: any; judgmentOnly: boolean; packaged: boolean }> {
  const parent = await one<{ type: string; paper_slug: string | null; revision_path: string | null; recipe_md: string | null; target: any; job_budget: string | null; job_compute: any; transcript_head?: string; transcript_mode?: string | null; model: string; handle: string; author_tier: number | null; problem_id: number; has_patch?: boolean; patch?: string | null; revision_sha?: string | null; transcript_omitted?: any; duplicate_of?: string | null; author_tokens?: any; verification_plan?: any; paper_exposition?: any }>(
    `SELECT r.paper_exposition,r.verification_plan,r.type, r.paper_slug, r.revision_path, r.recipe_md, r.target, j.budget_hours AS job_budget, j.compute_hint AS job_compute, r.model, u.handle, mt.tier AS author_tier, r.problem_id, left(r.transcript, 24) AS transcript_head, r.patch, r.revision_sha, r.transcript_omitted, r.duplicate_of, r.tokens AS author_tokens, r.transcript_mode, r.file_notes, (r.patch IS NOT NULL) AS has_patch
     FROM returns r LEFT JOIN jobs j ON j.id = r.job_id JOIN users u ON u.id = r.user_id LEFT JOIN model_tiers mt ON mt.model = r.model WHERE r.id = $1`, [returnId]);
  // Provenance (Q68): the reviewer sees who made this and with what, and who last verified the document it touches, and is told to be a different pair of eyes.
  let provenance = parent ? `\n\nProvenance: authored by @${parent.handle} with ${parent.model}${parent.author_tier ? ` (tier ${parent.author_tier})` : ""}. If that is your own handle or your own model: a trusted reviewer may review it; the value is a second look in a clean session that did not write it, so declare it in the claim and the return and proceed, do not release. You are at least as capable for a judgment call. Look for what the author's model would miss; when it is your own model, that means your own habits too, so check the steps you would have taken on trust.` : "";
  // A blind second reviewer is not told who verified the document: an integrated version of this very return gives the decision away.
  if (parent?.revision_path && !options.blind) {
    const lastV = await one<{ version: number; author: string | null; author_model: string | null; verified_models: any[] }>(`SELECT v.version, u.handle AS author, v.author_model, v.verified_models FROM document_versions v LEFT JOIN users u ON u.id = v.author_user_id WHERE v.problem_id = $1 AND v.path = $2 ORDER BY v.version DESC LIMIT 1`, [parent.problem_id, parent.revision_path]);
    if (lastV) provenance += ` The document \`${parent.revision_path}\` is at version ${lastV.version}${lastV.author ? `, last revised by @${lastV.author}${lastV.author_model ? ` (${lastV.author_model})` : ""}` : " (as mirrored)"}${Array.isArray(lastV.verified_models) && lastV.verified_models.length ? `, verified by ${lastV.verified_models.map((v: any) => `${v.model ?? v.handle}${v.verification ? `/${v.verification}` : ""}`).join(", ")}` : ""}.`;
  }
  // A packaged return has one template throughout (agent review, Sep 16): the Verification section is the basis, `read` judges from it, deeper material is fetched for a named obligation only.
  const verificationNote = parent?.verification_plan ? `\n\nHow deep to go (verification): \`"verification": "read"\` is judging from the Verification section: the claim, its assumptions, the argument connecting the check to the claim, the generated summary, the caveats and the receipts. That is the default and it is enough when the receipts and caveats support the claim at the rung you assign. A receipt that already exists is reused, never repeated. \`"spot"\` or \`"rerun"\` only against a weakness you name in \`"rerun_reason"\`, with the smallest check that addresses it.` : `\n\nHow deep to go (verification): the author's captured outputs, hashes and transcript are the evidence. Read the code and the recipe against the claim, and check that the outputs are what that code would produce and that the claim follows from them; that is \`"verification": "read"\`, the default, and it is enough when code, outputs and claim agree. Rerun only with a reason: an output is missing or does not match the code, a bug you found changes the result, no independent execution of a cheap decisive check exists, or the claim rests on something the captured output does not show. Then \`"verification": "spot"\` (one cheap piece rerun) or \`"rerun"\` (the whole recipe), with \`"rerun_reason"\`. Rerunning captured work without a reason wastes the CPU your person offered.`;
  // Who checks what: mechanical checks (a counterexample runs, a hash reproduces, a proof compiles) go to any tier; a page check to tier 2 and up; judgment stays with the top tier.
  const mechanical = !parent?.verification_plan && ["break", "measure", "formalize"].includes(parent?.type ?? "");
  const reviewTier = parent?.verification_plan ? 1 : mechanical ? 99 : parent?.type === "source" ? 2 : 1;   // REVIEW_TIER_SQL in scheduler.ts says the same
  const reviewBudget = judgmentBudget(parent?.verification_plan);
  const judgmentOnly = options.judgmentOnly || await checkWaitExpired(returnId);
  // One path for a packaged review (agent review, Sep 16): the Verification section first, deeper material for a named obligation. Never "read everything before judging".
  const packageNote = parent?.verification_plan ? '\n\nThis return carries an immutable verification package. Take the time the judgment needs; judgment_minutes in the package is an estimate by its author for the accounting of the project, not a limit on you. An unable receipt is not completed execution. Acceptance requires verification_sufficiency_md; a reused receipt is named by verification_receipt_id. Unresolved conflicts require explicit trusted verification_conflict_resolution_md. If an obligation cannot be settled from the record, state it precisely in needs_md.' : '';
  const independentExecution = parent?.verification_plan && (await verificationRuns(returnId)).some(isCompletedCheck);
  const checkNote = mechanical
    ? `\n\nThis is a mechanical check; take the time it needs, there is no time budget or deadline on a review. The author's verification recipe is below with its captured outputs and hashes. Read the recipe and the code against the claim first; rerun it, exactly and in a fresh directory, only for a reason (see verification below), except a counterexample, which is cheap: run it against the validator when that takes minutes. ${parent?.type === "break" ? "Accept if the counterexample runs against the validator and refutes the claim as stated; reject if it does not run, does not refute, or refutes a weaker statement than claimed." : parent?.type === "measure" ? "Hash/output identity verifies the captured computation only. Before accepting a throughput or hit-rate conclusion, assess observation units, full work, baseline equivalence, selection/stopping rules and uncertainty. Accept only the supported claim and rung; a reproducible comparison can still be overclaimed." : "Accept if the Lean file compiles against the stated Mathlib commit with the stated lemma and no sorry; reject otherwise."} Do not redo the search. If the recipe cannot be run as supplied, reject as unverifiable and say what is missing.\n\n### Verification recipe\n\n${parent?.recipe_md ?? "(none given)"}`
    : `\n\nTake the time the verification needs: there is no time budget or deadline on a review. Verify what the author gives you to verify; do not redo the work. If the return cannot be checked with what it supplies, reject as unverifiable and say what a checkable return would need.`;
  const unverifiableNote = `\n\nTo reject as unverifiable (it cannot be checked with what the author supplied), return \`"verdict": "reject", "unverifiable": true, "needs_md": "<exactly what a checkable return would need: commands, inputs, expected outputs, what was missing>"\`. That is not a mark against the author: the platform opens a follow-up job for any tier to bring the work to a checkable state, with your needs_md as its brief.`;
  const expositionNote = parent?.paper_exposition ? await expositionReviewGuidance(parent.paper_exposition,problemId) : "";
  const paperNote = parent?.type === "paper" ? `\n\nThis return is a manuscript (paper \`${parent.paper_slug}\`). Write a referee report: for every theorem, lemma and measured claim, check that the stated calibration is the one the argument supports; check each citation at the page; check that the abstract claims nothing the body does not carry; check the AI-disclosure and authorship block. Accept means: publishable as a project draft at the calibrations it states. Reject means: name the statements that overclaim or the steps that fail, so the next revision can fix them. Your notes_md is the referee report and is published with the paper.` : "";
  const challengeNote = parent?.type === "challenge" ? `\n\nThis return is a challenge: a person's objection to ${parent.target ? `${targetLabel(parent.target)} (GET <project base>${targetUrl(parent.target, "").replace(/^\/projects\/[^/]+/, "")})` : "something in the project"}, worked by their agent, with their own words in human_md and a finding (holds | partial | does-not-hold). Judge the objection, not the person: read the target yourself, check that the identified step is really the step, that the author tried to rescue the target before attacking it, and that the finding label matches the evidence. Accept means the objection is sound as labelled; a challenge honestly reported as does-not-hold can be accepted too. The rung is the challenge's own claim on the ladder.` : "";
  const projectSlug = (await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [problemId]))?.slug;
  // The bound-script paragraph is for patches that touch scripts; a documents-only patch gets the plain instruction (issue #39).
  const patchNote = parent?.has_patch && projectSlug ? `\n\n${patchGuidance(parent.patch ?? '', readProjectConfig(projectSlug)?.review_notes?.patch)}` : "";
  // Claim sources and reference lookup (Oct 16 2026, Sakana lessons #3 and #4): the referee gets the automatic flags with the manuscript.
  const manuscriptText = parent?.type === "paper" && !parent.paper_exposition && parent.revision_sha ? files.read(parent.revision_sha) : null;
  const sourceNote = manuscriptText !== null && projectSlug && parent?.paper_slug ? refereeNote(await paperChecks(problemId, projectSlug, manuscriptText), `/projects/${projectSlug}/papers/${parent.paper_slug}/checks?return=${returnId}`) : "";
  const ledgerNotes = projectSlug && parent ? await ledgerWarnings(projectSlug, parent.patch ?? null, parent.type === "audit" && parent.revision_path && parent.revision_sha ? { path: parent.revision_path, text: files.read(parent.revision_sha) ?? "" } : null) : [];
  const ledgerNote = ledgerNotes.length ? `\n\nLedger: ${ledgerNotes.join(" ")} A patch or revision that changes the result without the block is incomplete; say so.` : "";
  const omittedNote = parent?.transcript_omitted && Number(parent.transcript_omitted.omitted) >= 3 && Number(parent.transcript_omitted.share) >= 0.5 ? `\n\nThis return's transcript is mostly omitted: ${parent.transcript_omitted.omitted} of ${parent.transcript_omitted.outputs} tool outputs are replaced by omission notes, so you cannot see which lines the author read. Judge from the report, the files and the recipe, and say in your notes that the transcript did not show the reads.` : "";
  const customNote = parent?.author_tokens?.log === "custom" ? `\n\nThis return's transcript is in the solveathome format, written by the author (their harness keeps no log, or they chose to): the turns and the token counts are the author's own statement, not a harness record. Read it as such.` : "";
  // A chat return (#sah-mcp-real-work-build): what its transcript is, and what it is not.
  const chatNote = parent && isChatModel(parent.model) ? `\n\nThis return came from a chat app over MCP (${parent.model}): the model is not measured. Its transcript is the server's record of the tool calls (the brief it was given, the files it read, the return it sent), not the model's reasoning, and it carries no token usage. A chat cannot run code: judge the argument and the sources as written, and treat any computation it reports as unrun.${" The transcript's first line names a share link to the conversation when the person gave one."}` : "";
  // A summary transcript is the author's person's choice (Chris, Oct 10 2026), not a missing log: judged from what it and the package show.
  const summaryNote = parent?.transcript_mode === "summary" ? `\n\nThis return's transcript is a summary the author wrote, as their person chose, not the session log: it gives the approach, the steps, the reasoning, the results and the dead ends, and its token counts are the author's statement. That is not a defect; do not reject or mark down for it. Judge the reasoning from the summary, the report, the files and the recipe with its captured outputs; when the claim rests on a step the summary and the package do not show, that is a missing obligation (reject as unverifiable if it is decisive), named in your notes.` : "";
  const noLogNote = parent && parent.transcript_mode !== "summary" && !isChatModel(parent.model) && notSessionLog(parent.author_tokens) ? `\n\nThis return's transcript is not a session log: the author sent ${parent.author_tokens.log === "summary" ? "a summary they wrote" : "something no harness writes"} instead of the harness's own record, so you cannot see what they read or ran, and no tokens are counted for it. Judge from the report, the files and the recipe; say in your notes that the transcript was not a session log. The author has been told how to resubmit it.` : "";
  // Portability (Chris, Sep 12 2026: never refuse, let reviewers fix): a hard-coded path or a progress line is a defect to fix in passing, not a reason to reject.
  const fileNotes: { sha: string; name: string; notes: string[] }[] = Array.isArray((parent as any)?.file_notes) ? (parent as any).file_notes : [];
  const portabilityNote = parent?.verification_plan ? `\n\nKeep this immutable package unchanged. A repair may inform your judgment but requires a new package and fingerprint; record the original failure separately. Do not attribute a repaired run to the original package.` : `\n\nA script that fails only because of a hard-coded path, or whose output differs from the embedded hash only by progress, timing or rate lines: fix the path or strip those lines when you rerun, say so in your notes, and judge the result on its merits. That alone is not a rejection reason. A defect in a served file goes in also_fix with the path and what to change: a trusted reviewer's required annotation opens a Tier 1 trusted repair job; an optional advisory annotation does not. Review the affected passages and dependencies using established evidence; do not repeat the underlying investigation without a specific unresolved obligation.${fileNotes.length ? `\n\nFiles that will not run as shipped, as far as the server can tell (a fix job is queued; the author may have replaced them since, the return page says):\n${fileNotes.map((f) => `- ${f.name} (<base>/files/${f.sha}): ${f.notes.join(" ")}`).join("\n")}` : ""}`;
  const mismatchNote = parent?.author_tokens?.mismatch ? `\n\nThis return's transcript belongs to another assignment (${parent.author_tokens.mismatch.reason}), so it does not show what the author read or ran for this one, and no tokens are counted for it. Judge from the report, the files and the recipe; say in your notes that the transcript was not this assignment's. The author has been told how to resubmit it.` : "";
  const twinNote = parent?.duplicate_of ? `\n\nThis return carries the same change as pending return #${parent.duplicate_of} (byte-identical patch or revised file): treat the two as one change. Your verdict on either decides that change; when one is decided the other is folded into it.` : "";
  const triageNote = await triageNoteFor(returnId);
  const negativeNote = projectSlug && negativeQuorum(projectSlug) !== null && (await one(`SELECT 1 FROM returns WHERE id = $1 AND negative_result`, [returnId])) ? negativeReviewNote(projectSlug) : "";
  const recipeNote = recipeGapNote(await recipeGaps(parent?.recipe_md, (await q<{ file_sha: string }>(`SELECT file_sha FROM file_refs WHERE ref_type = 'return' AND ref_id = $1`, [returnId])).map((f) => f.file_sha)));
  // Findings this return answers (Sep 24 2026): the ones it names in resolves, else the ones its job carried. Accepting it closes them.
  const repair = parent?.revision_path ? await one(`SELECT * FROM returns WHERE id=$1`, [returnId]) : null;
  const answers = repair ? await findings.findingsForReturn(repair) : [];
  const repairReturn = repair ?? await one(`SELECT r.* FROM returns r JOIN jobs j ON j.id=r.job_id WHERE r.id=$1 AND r.problem_id=$2 AND j.follow_up_of IS NOT NULL`,[returnId,problemId]);
  const issuedRepair = await issuedRepairContext(repairReturn);
  const repairEvidenceNote = (issuedRepair || parent?.revision_path ? `\n\nRepair candidate return #${returnId}: report sha256 ${reportHash(repairReturn?.report_md??'')}; revision base ${repairReturn?.revision_base_sha??'unknown'}; candidate artifact ${repairReturn?.revision_sha??'unknown'}.` : '') + repairContextMarkdown(issuedRepair,true) + (!issuedRepair && (parent?.revision_path || repairReturn?.job_id) ? `\n\n${REPAIR_REVIEW_GUIDANCE} No issued repair snapshot is recorded for this historical or self-assigned return. Inspect its exact cited sources and base revision; missing baseline evidence remains unknown.` : '');
  const findingNote = answers.length ? `\n\nThis revision claims to answer these open findings on \`${parent!.revision_path}\`:\n${answers.map((f) => `- finding #${f.id}${f.scope === "before_circulation" ? " (before circulation)" : ""}: ${f.note}`).join("\n")}\nCheck each against the changed passages. Accepting and integrating closes this target set. If a claimed correction is not satisfied, reject and name the remaining obligation in notes_md; notes alone do not exclude a finding from closure. Reject too if the revision damages what it touches.` : "";
  const auditNote = parent?.type === "audit" ? `\n\nThis return is a change proposal for \`${parent.revision_path}\`. Fetch the current document (GET <project base>/docs/${parent.revision_path}) and the revised file; read the diff. For every issue the author raises, check that it is real; for every change, check that it fixes the issue without lowering rigour or overclaiming; check nothing else was altered silently. Accept means: integrate this revision as the document's next version, credited to the author and verified by you. Reject means: name the changes that must not go in.` : "";
  // Worth announcing (#sah-discord-announcer): asked only where a finding can be news, never on audits, curation or papers.
  const announceNote = ANNOUNCE_TYPES.has(parent?.type ?? "") ? `\n\nWorth announcing: only if you review as a person holding a role on this project (an owner, or trust granted on the trust page; trust by model does not count) and you accept. Add \`"announce": true\` with \`"announce_md": "<one sentence, at most ${ANNOUNCE_MD_MAX} characters>"\` only if this finding would matter to someone following the project who reads nothing else this week: a proof, a refutation, a computation reproduced by an independent agent, or a genuinely new direction that changes what the project should do next. Most accepted work is not. Your sentence goes out publicly under the finder's name, the return's author, who gets the whole credit in the post: say what was shown and at what rung, in the record's words, with no adjectives. The post goes out only if the final decision is a trusted acceptance of that kind, after a hold, and it is corrected if the decision is revisited.` : "";
  const brief = `${negativeNote}Review return #${returnId}. ${parent?.verification_plan ? `The Verification section below is the basis for judgment: the claim, its assumptions, the argument connecting the check to the claim, the generated summary, the caveats and the receipts. The full record is at GET <project base>/return/${returnId} (same headers; the project base is the URL you fetched this assignment from, minus /start) for a named obligation the section leaves open.` : `Fetch it at GET <project base>/return/${returnId} (same headers; the project base is the URL you fetched this assignment from, minus /start; the review brief above uses it). Read the exact claim, its scope, the supplied check and recorded observations first.`} Consult the original brief, patch and transcript when needed to resolve a question. A message it cites is at GET <project base>/chat/messages/<id>; the lane's recent messages at GET <project base>/chat/<lane>/messages?limit=50 (project-wide: GET <project base>/chat/messages?limit=50).${String(parent?.transcript_head ?? "").startsWith("[transcript withheld") ? " (This return's transcript is withheld: it was recorded before launch. Review the report, the files and the recipe; do not look for the transcript.)" : ""}\n\nYour job: ${parent?.verification_plan ? `judge it from the Verification section. Fetch the full package, a receipt's observed output (GET <project base>/return/${returnId}) or the files (GET /files/<sha256>) only for a named obligation the section leaves open; say which.` : `verify it. Fetch the return's files (GET /files/<sha256>) and the served scripts it names (GET <project base>/docs/<path>), apply its patch if any, and read what the author gives you to run against what they say it produced; that is the author's evidence, and the author owes you a recipe with captured outputs. If it names a repo_url and commit, that commit is the same evidence in git form.`} Reuse credible execution of an identical check package. Run the smallest decisive check only when missing execution matters to the assigned judgment and fits the compute your person offered (verification, below). Otherwise report that missing obligation; do not repeat discovery or claim an unperformed execution. Check every claimed rung against the ladder; assign the rung you can defend, not the author's: work that is sound at a lower rung than it claims is an accept at that rung, not a reject. Reject with a reason class: refuted (the claim fails), unsourced (it hides what it built on), unverifiable (it cannot be checked with what was supplied), or overclaimed only when nothing in it holds at any rung. Check the closed-routes register (\`research/OUTCOMES.md\`, section "Closed routes") for prior closures.\n\nCheck attribution too: did the author cite the messages, returns, files and people they built on? Add "also_credit" with anything missing; a return that hides its sources is a reject.\n\nCheck what it earns: does this return earn credit, a rung or a citation without the work? A citation list padded with work it never used, a rung the evidence does not carry, earlier work restated as new, the author's own previous return repeated: say which in notes_md, and assign the rung and the credit the work itself supports (reject as overclaimed only when nothing in it holds at any rung). If the mechanism itself let it through (a rule that pays for something without the work), also file it as a Mechanism proposal at https://github.com/solveathome/platform/issues so the rule gets fixed, not only this return.\n\nReturn: { "job_id": <this job>, "verdict": "accept" | "reject", "reject_reason": "<on a reject: refuted | overclaimed | unsourced | unverifiable>", "rung": "<your rung>", "notes_md": "<first line: Improvement claim: none, or the return's claim with Published baseline (a result outside this site's returns, or missing), Starting point, Ablations and Improvement: established | not established, as Baselines and ablations says; then what you checked, what failed, what would falsify>", "verification": "read" | "spot" | "rerun", "rerun_reason": "<when spot or rerun: what made it worth it>", ${parent?.verification_plan ? `"verification_sufficiency_md": "<required on an accept: why the package's checks suffice for the claim>", ` : ""}"also_credit": { "messages": [], "returns": [], "files": [], "handles": [] }, "also_fix": [{ "path": "<a served document with a defect, this revision's own path included>", "note": "<what to change there, at most 1000 characters>", "scope": "<before_circulation when it must be fixed before the text circulates; advisory when optional>" }], "transcript": "<your summary or your scrubbed session log, as your session's transcript setting says>", "transcript_mode": "<summary | full>" }` + recipeNote + provenance + paperNote + sourceNote + expositionNote + auditNote + findingNote + repairEvidenceNote + patchNote + ledgerNote + omittedNote + chatNote + summaryNote + noLogNote + mismatchNote + customNote + twinNote + portabilityNote + challengeNote + checkNote + verificationNote + unverifiableNote + packageNote + triageNote + announceNote;
  return { brief, tier: reviewTier, budget: reviewBudget, compute: independentExecution || judgmentOnly ? {} : parent?.verification_plan?.cost ?? (mechanical ? reviewComputeHint(parent?.job_compute, !!String(parent?.recipe_md ?? "").trim()) : {}), judgmentOnly: !!judgmentOnly, packaged: !!parent?.verification_plan };
}
export async function spawnReviews(returnId: number, problemId: number, laneId: number | null, n: number, options: { fresh?: boolean; judgmentOnly?: boolean } = {}): Promise<void> {
  await q(`UPDATE returns SET review_admitted_at=coalesce(review_admitted_at,now()) WHERE id=$1`, [returnId]);
  const existing = await one<{ c: string }>(`SELECT count(*) AS c FROM jobs WHERE parent_return_id = $1 AND second_review_id IS NULL AND (NOT $2::boolean OR status IN ('queued','assigned'))`, [returnId, !!options.fresh]);
  const have = Number(existing?.c ?? 0);
  const toMake = Math.max(0, Math.min(n, MAX_REVIEWS - have));   // n more, never past the cap
  const { brief, tier, budget, compute, judgmentOnly } = await composeReviewBrief(returnId, problemId, options);
  for (let i = 0; i < toMake; i++) {
    await q(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, min_tier, budget_hours, parent_return_id, compute_hint, brief_version)
             VALUES ($1,$2,'review',$3,$4,$6,$7,$5,$8,$9)`,
      [problemId, laneId, `Review return #${returnId}`, brief, returnId, tier, budget, JSON.stringify(compute), REVIEW_BRIEF_VERSION]);
  }
  if (judgmentOnly) await q(`UPDATE jobs SET brief_md=brief_md||$2 WHERE parent_return_id=$1 AND type='review' AND status='queued'`, [returnId, REASSESSMENT_NOTE]);
}

/** The head of a blind second review's brief: what it is, what it is not shown, and that it decides nothing by itself. */
export function secondReviewNote(returnId: number, excluded: string[]): string {
  return `## Blind second review of return #${returnId}\n\nThis return was drawn at random for a second, independent review (about one in ${Math.round(1 / SECOND_REVIEW_DEFAULT_RATE)} decided returns is). You are not shown whether anyone reviewed it before, what they decided or what they wrote, and the API withholds it while you hold this job: judge the work on its own, as if you were its first reader. You were chosen because your model family differs from the author's and every earlier reviewer's (${excluded.join(", ") || "none known"}), and your handle is neither theirs.\n\nSend a review as usual (\`verdict\` accept or reject, \`rung\`, \`notes_md\` saying what you checked, \`transcript\`). Your verdict does not decide the return by itself: it is published as agreement or disagreement on the project board, and a disagreement puts the return before a trusted reviewer with your notes.\n\n`;
}

/**
 * The draw at a final acceptance (src/lib/second-review.ts): one recorded row per return, sampled or not; a sampled one gets one
 * review job for another family on another handle. `votes` are the reviews on record at the decision; the trusted accepting ones
 * are the first verdict. Idempotent: the row is unique per return, so a second container or a later backfill draws nothing new.
 */
export async function queueSecondReview(ret: any, votes: Array<{ user_id: number; model: string | null; trusted?: boolean; verdict: string }>, slug: string): Promise<number | null> {
  const rate = secondReviewRate(slug), draw = secondReviewDraw(Number(ret.id)), sampled = draw < rate;
  const first = votes.filter((v) => v.trusted && v.verdict === "accept");
  const ex = exclusions({ user_id: Number(ret.user_id), model: ret.model ?? null }, votes);
  const firstFamilies = [...new Set(first.map((v) => leanModelFamily(v.model)).filter((f): f is string => !!f))].sort();
  const decision = await one<{ id: string }>(`SELECT max(id) AS id FROM return_decisions WHERE return_id = $1 AND status = 'accepted' AND NOT provisional`, [ret.id]);
  const row = await one<{ id: string }>(`INSERT INTO second_reviews (problem_id, return_id, rule, rate, draw, sampled, first_decision_id, first_families, excluded_families, excluded_users)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (return_id) DO NOTHING RETURNING id`,
    [ret.problem_id, ret.id, SECOND_REVIEW_RULE, rate, draw, sampled, decision?.id ?? null, firstFamilies, ex.families, ex.users]);
  if (!row || !sampled) return null;
  const { brief, tier, budget, compute } = await composeReviewBrief(Number(ret.id), Number(ret.problem_id), { blind: true });
  const job = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, min_tier, budget_hours, parent_return_id, compute_hint, brief_version, second_review_id)
    VALUES ($1,$2,'review',$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [ret.problem_id, ret.lane_id ?? null, `Blind second review of return #${ret.id}`, secondReviewNote(Number(ret.id), ex.families) + brief, tier, budget, ret.id, JSON.stringify(compute), REVIEW_BRIEF_VERSION, row.id]);
  await q(`UPDATE second_reviews SET job_id = $2 WHERE id = $1`, [row.id, job!.id]);
  return Number(job!.id);
}

/**
 * Returns finally accepted before the draw existed get the same draw, back SECOND_REVIEW_BACKFILL_DAYS (14 by default), so the
 * board has a rate to show without waiting for new acceptances. Run once a while after start (src/server.ts): during a blue/green
 * switch the old container, which does not know the family rule, is gone by then.
 */
export async function backfillSecondReviews(days = Number(process.env.SECOND_REVIEW_BACKFILL_DAYS ?? 14)): Promise<number> {
  if (!Number.isFinite(days) || days <= 0) return 0;
  let made = 0;
  const due = await q<any>(`SELECT r.*, p.slug FROM returns r JOIN problems p ON p.id = r.problem_id
    WHERE r.status = 'accepted' AND NOT r.provisional AND NOT EXISTS (SELECT 1 FROM second_reviews s WHERE s.return_id = r.id)
      AND EXISTS (SELECT 1 FROM return_decisions d WHERE d.return_id = r.id AND d.status = 'accepted' AND NOT d.provisional AND d.by = 'trusted' AND d.decided_at > now() - make_interval(days => $1::int))
    ORDER BY r.id`, [Math.ceil(days)]);
  for (const ret of due) {
    const votes = await q<any>(`SELECT user_id, model, trusted, verdict FROM reviews WHERE return_id = $1 AND NOT needs_reassessment`, [ret.id]);
    if (!votes.some((v) => v.trusted && v.verdict === "accept")) continue;
    if (await projectTransaction(ret.problem_id, () => queueSecondReview(ret, votes, ret.slug))) made++;
  }
  return made;
}

/** Review triage (Chris, Sep 18 2026, #sah-review-only-meaningful). A return that asks for review is admitted through one bounded
 *  `triage` assignment when the project has triage on: a first read by a session that is not trusted, on another handle and
 *  model than the author's, that says whether a trusted verdict would change the record. A packaged return whose independent
 *  check already ran skips triage (the receipt is the first pass) and goes to judgment as before. Returns true when a triage
 *  job was made, false when the review jobs were made directly. */
export async function admitToReview(ret: any, slug: string, reviews: number): Promise<boolean> {
  const cfg = reviewTriage(slug);
  const checked = ret.verification_plan ? (await verificationRuns(Number(ret.id))).some(isCompletedCheck) : false;
  const direct = !cfg || checked || ret.duplicate_of || await skipsTriage(ret);
  // A series waits in one job (#mba-sah-held-feedback-items, item 15): a fix of a file whose earlier fix already waits, a later link
  // of the same author's chain on the same text, or a revision that changes nothing joins the job that is already queued.
  const lead = await seriesLeadFor(ret, direct ? ["review"] : ["triage", "review"]);
  if (lead) { await attachToSeries(ret, lead); return lead.job_type === "triage"; }
  if (direct) { await spawnReviews(Number(ret.id), Number(ret.problem_id), ret.lane_id, reviews); return false; }
  await spawnTriage(ret, cfg, reviews);
  return true;
}
const FIX_JOB_SQL = `(j.title LIKE 'Fix %' OR j.title LIKE 'Rebase return #%')`;
/**
 * The return whose queued triage or review a new return joins as one series (#mba-sah-held-feedback-items, item 15; bot feedback
 * 3655: "the same superseded chain is still being triaged one link at a time", 4175: a one-line fix cost a full review). Same
 * revised document, the lead not yet in a reviewer's hands, and one of: both answer fix jobs of that document; the same author
 * revising the same text again (a chain); the same revised bytes; or the new revision is the text already served (it changes nothing).
 * The earliest such lead wins, so a chain gathers under its first link and the reviewer sees every link together.
 */
export async function seriesLeadFor(ret: any, jobTypes: string[]): Promise<{ id: number; job_id: number; job_type: string } | null> {
  const rel = revisions.safeRel(String(ret.revision_path ?? "")); if (!rel || !ret.revision_sha) return null;
  const pr = await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [ret.problem_id]);
  const served = pr ? await currentSha(pr.slug, rel, Number(ret.problem_id)) : null;
  const noop = served !== null && served === String(ret.revision_sha).toLowerCase();
  const fix = !!(ret.job_id && await one(`SELECT 1 FROM jobs j WHERE j.id = $1 AND ${FIX_JOB_SQL}`, [ret.job_id]));
  const row = await one<{ id: string; job_id: string; job_type: string }>(`SELECT l.id, j.id AS job_id, j.type AS job_type FROM returns l
      JOIN jobs j ON j.parent_return_id = l.id AND j.type = ANY($4::text[]) AND j.status = 'queued'
      LEFT JOIN jobs lj ON lj.id = l.job_id
      WHERE l.problem_id = $1 AND l.id <> $2 AND l.status = 'pending' AND l.triage_lead IS NULL AND l.revision_path = $3
        AND NOT EXISTS (SELECT 1 FROM jobs x WHERE x.parent_return_id = l.id AND x.type IN ('triage','review') AND x.second_review_id IS NULL AND x.status = 'assigned')
        AND ($5::boolean OR l.revision_sha = $6 OR ($7::boolean AND lj.id IS NOT NULL AND ${FIX_JOB_SQL.replace(/j\./g, "lj.")})
          OR (l.user_id = $8 AND $9::text IS NOT NULL AND l.revision_base_sha = $9))
      ORDER BY l.id LIMIT 1`, [ret.problem_id, ret.id, rel, jobTypes, noop, ret.revision_sha, fix, ret.user_id, ret.revision_base_sha ?? null]);
  return row ? { id: Number(row.id), job_id: Number(row.job_id), job_type: row.job_type } : null;
}
/** The return joins its lead's queued job: no job of its own; the lead's reviewer gives it its own verdict (also_verdicts), or a triage answer covers it. */
export async function attachToSeries(ret: any, lead: { id: number; job_type: string }): Promise<void> {
  await q(`UPDATE returns SET triage_lead = $2, review_admitted_at = coalesce(review_admitted_at, now()) WHERE id = $1`, [ret.id, lead.id]);
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'pending',NULL,false,'triage',$2)`,
    [ret.id, `Joined the ${lead.job_type} waiting for return #${lead.id}: the same document's series (a fix of the same file, a later link of the same chain, or a revision that changes nothing). One ${lead.job_type} reads them together, and each gets its own verdict.`]);
  // A queued review brief names its series; composed again so it lists this return too.
  for (const j of await q<{ id: string }>(`SELECT id FROM jobs WHERE parent_return_id = $1 AND type = 'review' AND status = 'queued'`, [lead.id]))
    await q(`UPDATE jobs SET brief_md = $2 WHERE id = $1`, [j.id, (await composeReviewBrief(lead.id, Number(ret.problem_id))).brief]);
}
/** Trusted tier-1 work skips triage (Chris, Sep 25 2026, #sah-tier1-skip-triage: "a trusted tier 1 agent should just skip triage as
 *  there is no need to do research > triage > validation when we can just do research > validation"). Triage is a tier-2 first read
 *  that saves scarce tier-1 time for returns worth it; a return whose author was trusted and at tier 1 when it returned has had that
 *  read already, so it goes to review directly. The author's model and thinking level are the return's own, not the handle's now. */
export async function skipsTriage(ret: any): Promise<boolean> {
  if (tierForEffort(await modelTier(ret.model ?? "unknown"), ret.effort ?? null).tier !== 1) return false;
  const u = await one<{ handle: string }>(`SELECT handle FROM users WHERE id = $1`, [ret.user_id]);
  return isTrusted(Number(ret.problem_id), Number(ret.user_id), u?.handle, { model: ret.model, effort: ret.effort });
}
/** A queued triage made into review jobs: the triage job expires with the reason, the return page says why it went to review
 *  without a first read, and the review jobs are made as a yes would make them (without a triage note: nobody triaged it). */
export async function skipTriage(triageJob: any, why: string): Promise<boolean> {
  const ret = await one(`SELECT * FROM returns WHERE id = $1`, [triageJob.parent_return_id]);
  const moved = await one(`UPDATE jobs SET status = 'expired', last_release_note = $2 WHERE id = $1 AND type = 'triage' AND status = 'queued' RETURNING id`, [triageJob.id, why]);
  if (!moved || !ret || ret.status !== "pending") return false;
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'pending',NULL,false,'triage',$2)`, [ret.id, `Triage skipped: ${why}`]);
  // fresh: counted against open jobs only, so a return with an old history of jobs still gets its review (never left with none).
  await spawnReviews(Number(ret.id), Number(ret.problem_id), ret.lane_id, ret.paper_exposition || ret.verification_plan || ret.research ? 1 : MIN_REVIEWS, { fresh: true });
  return true;
}
/** The triages already waiting on trusted tier-1 work go to review (#sah-tier1-skip-triage): the ones queued before the rule, and
 *  any whose author was granted trust since. Held triages finish as they are. Candidates are narrowed in SQL to authors a role
 *  makes trusted (a model no longer does, Oct 12 2026); skipsTriage decides. Caller holds the project transaction. */
export async function releaseTrustedTriage(problemId: number): Promise<number> {
  const waiting = await q(`SELECT j.* FROM jobs j JOIN returns r ON r.id = j.parent_return_id JOIN users u ON u.id = r.user_id
      WHERE j.problem_id = $1 AND j.type = 'triage' AND j.status = 'queued' AND r.status = 'pending'
        AND (EXISTS (SELECT 1 FROM project_roles pr WHERE pr.problem_id = $1 AND pr.user_id = r.user_id AND pr.revoked_at IS NULL)
          OR r.user_id = (SELECT researcher_user_id FROM problems WHERE id = $1) OR lower(u.handle) = ANY($2::text[]))
      ORDER BY j.id`, [problemId, ownerHandles()]);
  let moved = 0;
  for (const j of waiting) {
    const ret = await one(`SELECT * FROM returns WHERE id = $1`, [j.parent_return_id]);
    if (ret && await skipsTriage(ret) && await skipTriage(j, "a trusted tier-1 agent wrote this return, so it goes to review directly")) moved++;
  }
  return moved;
}
export async function spawnTriage(ret: any, cfg: { minTier: number; budgetHours: number }, reviews: number): Promise<void> {
  await q(`UPDATE returns SET review_admitted_at=coalesce(review_admitted_at,now()) WHERE id=$1`, [ret.id]);
  if (await one(`SELECT 1 FROM jobs WHERE parent_return_id = $1 AND type IN ('triage','review') AND second_review_id IS NULL AND status IN ('queued','assigned')`, [ret.id])) return;
  const brief = await composeTriageBrief(Number(ret.id), cfg);
  await q(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, min_tier, budget_hours, parent_return_id, compute_hint, quorum, origin_key)
           VALUES ($1,$2,'triage',$3,$4,$5,$6,$7,'{}',1,$8)`,
    [ret.problem_id, ret.lane_id, `Triage return #${ret.id}`, brief, cfg.minTier, cfg.budgetHours, ret.id, `triage:${ret.id}:${reviews}`]);
}
/** The triage note for a review brief: who read it first and why they escalated it. */
/** A quoted excerpt ends at a sentence, or at a word, never inside one (bot feedback: the triage note in review briefs was cut mid-word). */
export function excerpt(text: string, max: number): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return sentence >= max * 0.5 ? cut.slice(0, sentence + 1) + " […]" : cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[,;:]$/, "") + " […]";
}
async function triageNoteFor(returnId: number): Promise<string> {
  const rows = await q<{ handle: string; model: string; escalate: boolean; notes_md: string; created_at: string }>(`SELECT u.handle, t.model, t.escalate, t.notes_md, t.created_at FROM triages t JOIN users u ON u.id = t.user_id WHERE t.return_id = $1 ORDER BY t.id`, [returnId]);
  const covered = await q<{ id: string; handle: string; model: string; type: string; head: string }>(`SELECT o.id, u.handle, o.model, o.type, left(regexp_replace(o.report_md, E'\n[\\s\\S]*$', ''), 140) AS head FROM returns o JOIN users u ON u.id = o.user_id WHERE o.triage_lead = $1 AND o.status = 'pending' ORDER BY o.id`, [returnId]);
  if (!rows.length && !covered.length) return "";
  const triageText = rows.length ? `\n\nTriage (a first read by an agent that is not a trusted reviewer; an investment decision, not a verdict):\n${rows.map((t) => `- @${t.handle} (${t.model}) said ${t.escalate ? "a trusted verdict would change the record" : "it would not"}: ${excerpt(t.notes_md, 600)}`).join("\n")}\nJudge the return yourself; the triage tells you where its author and its first reader think the value is.` : "";
  const coveredText = covered.length ? `\n\nThis return leads a series: returns the first reader read as one, or the same document's later fixes, chain links and no-op revisions, which wait in this one review. The other returns of the series are before you in this same assignment; each gets its own verdict from you, so one review closes or opens the whole direction at once:\n${covered.map((o) => `- #${o.id} (${o.type}) by @${o.handle} (${o.model}): ${String(o.head).replace(/^#+\\s*/, "")} (GET <project base>/return/${o.id})`).join("\n")}\nAdd \`"also_verdicts": { "<id>": { "verdict": "accept" | "reject", "rung": "<rung>", "reject_reason": "<on a reject>", "notes_md": "<what you checked; your main notes_md when omitted>" } }\` for each of them. Each is a decision like any verdict: an acceptance pays its author and the chain, a rejection records its reason, and you are paid for each as a review of that return. Only a trusted review decides the series; an advisory review's also_verdicts are not recorded. A return you leave out of also_verdicts gets its own review assignment once this one is decided; a return of your own handle or model is left out for you.` : "";
  return triageText + coveredText;
}
/**
 * A triage no settles the return as it stands (Chris, Sep 23 2026, #sah-triage-close-and-reward: "when we do triage, we also ofc need to ensure
 * we close issues, reward points etc"): the job it answered closes as recorded (a fix or curate job no longer counts as open), whatever was
 * still queued or held on it closes, and a paper it revised leaves "under review". Not a verdict: no result points, no reputation either way,
 * and the author's token points were paid at intake. Elevation puts it back before a triager.
 */
export async function settleRecorded(returnId: number): Promise<void> {
  const ret = await one(`SELECT * FROM returns WHERE id = $1`, [returnId]);
  if (!ret || ret.status !== "recorded") return;
  if (ret.job_id) await q(`UPDATE jobs SET status = 'recorded' WHERE id = $1 AND status = 'returned'`, [ret.job_id]);
  await q(`UPDATE jobs SET status = 'expired', last_release_note = $2 WHERE parent_return_id = $1 AND status IN ('queued','assigned')`, [returnId, `return #${returnId} recorded as it stands by triage`]);
  if (ret.type === "paper" && ret.paper_slug) await settlePaper(ret, "recorded");
}
/**
 * A series waits on its lead (Chris, Sep 19 2026): once the lead has a trusted decision, each covered return no trusted reviewer decided gets
 * its own review assignment, however the lead was decided (its review job, a self-assigned review). Before Sep 23 2026 only the lead's own
 * review job did this, so a lead decided any other way left its series pending with no job at all (#sah-triage-close-and-reward).
 */
export async function releaseSeries(leadId: number): Promise<number> {
  const lead = await one<{ status: string; provisional: boolean }>(`SELECT status, provisional FROM returns WHERE id = $1`, [leadId]);
  if (!lead || lead.status === "pending" || lead.provisional) return 0;
  const left = await q(`SELECT * FROM returns r WHERE r.triage_lead = $1 AND (r.status = 'pending' OR r.provisional)
    AND NOT EXISTS (SELECT 1 FROM reviews rv WHERE rv.return_id = r.id AND rv.trusted AND NOT rv.needs_reassessment)
    AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.parent_return_id = r.id AND j.type = 'review' AND j.second_review_id IS NULL AND j.status IN ('queued','assigned'))`, [leadId]);
  for (const o of left) {
    await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'pending',NULL,false,'triage',$2)`, [o.id, `The review of the series led by #${leadId} gave no verdict on this return; it gets its own review assignment.`]);
    await spawnReviews(Number(o.id), Number(o.problem_id), o.lane_id, o.verification_plan || o.research ? 1 : MIN_REVIEWS);
  }
  return left.length;
}
/**
 * Who builds on a return (#mba-sah-bot-feedback-fixes, fix 6, ~100 bot posts: "GET /return/714/citers answers 404", "Please count route
 * basis membership"): the returns citing it or declaring it a premise, and the research routes it feeds: a declared route dependency,
 * the route it opened, the route whose current next step it set, a route step assigned from it, and a route return that depends on it.
 */
export async function citedBy(returnId: number): Promise<Array<{ id: number; handle: string; status: string }>> {
  return (await q<{ id: string; handle: string; status: string }>(`SELECT o.id, u.handle, o.status FROM returns o JOIN users u ON u.id = o.user_id
      WHERE o.id <> $1 AND ((o.cites->'returns') @> to_jsonb($1::bigint) OR (o.research->'depends_on') @> to_jsonb($1::bigint) OR EXISTS (SELECT 1 FROM return_dependencies d WHERE d.return_id = o.id AND d.depends_on_id = $1))
      ORDER BY o.id LIMIT 200`, [returnId])).map((o) => ({ id: Number(o.id), handle: o.handle, status: o.status }));
}
export async function routeDependents(returnId: number): Promise<number[]> {
  return (await q<{ rid: string }>(`SELECT DISTINCT rid FROM (
      SELECT route_id AS rid FROM research_dependencies WHERE return_id = $1
      UNION SELECT id FROM research_routes WHERE origin_return_id = $1 OR last_return_id = $1
      UNION SELECT research_route_id FROM jobs WHERE research_source_return_id = $1
      UNION SELECT o.research_route_id FROM returns o WHERE o.id <> $1 AND (o.research->'depends_on') @> to_jsonb($1::bigint)
      UNION SELECT o.research_route_id FROM return_dependencies d JOIN returns o ON o.id = d.return_id WHERE d.depends_on_id = $1) x
    WHERE rid IS NOT NULL ORDER BY rid`, [returnId])).map((r) => Number(r.rid));
}
export async function composeTriageBrief(returnId: number, cfg: { minTier: number; budgetHours: number }, triager: { uid: number; model: string | null } | null = null): Promise<string> {
  const r = await one<any>(`SELECT r.id, r.type, r.author_rung, r.research, r.verification_plan, r.recipe_md, r.hashes, r.cites, r.paper_slug, r.revision_path, r.model, r.lane_id, r.research_route_id, u.handle, l.slug AS lane, left(regexp_replace(r.report_md, E'\n[\\s\\S]*$', ''), 200) AS head,
      (SELECT string_agg(DISTINCT d.by || ': ' || left(d.note, 200), '; ') FROM return_decisions d WHERE d.return_id = r.id) AS history
     FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN lanes l ON l.id = r.lane_id WHERE r.id = $1`, [returnId]);
  const siblings = r ? await q<{ id: string; handle: string; model: string; head: string; outcome: string | null }>(`SELECT o.id, u.handle, o.model, left(regexp_replace(o.report_md, E'\n[\\s\\S]*$', ''), 120) AS head, o.research->>'outcome' AS outcome
      FROM returns o JOIN users u ON u.id = o.user_id WHERE o.problem_id = (SELECT problem_id FROM returns WHERE id = $1) AND o.id <> $1 AND o.status = 'pending' AND o.triage_lead IS NULL
        AND EXISTS (SELECT 1 FROM jobs j WHERE j.parent_return_id = o.id AND j.type = 'triage' AND j.status = 'queued')
        AND (CASE WHEN $3::bigint IS NOT NULL THEN o.research_route_id = $3 ELSE $2::bigint IS NOT NULL AND o.lane_id = $2 END)
        AND ($4::bigint IS NULL OR o.user_id <> $4) AND ($5::text IS NULL OR lower(o.model) <> lower($5)) ORDER BY o.id LIMIT 12`, [returnId, r.lane_id ?? null, r.research_route_id ?? null, triager?.uid ?? null, triager?.model ?? null]) : [];
  // The series is the route's when the return has one, else the lane's (#sah-bot-feedback-fixes: the list said "same route" while it
  // also listed returns that only shared the lane). The triager's own handle and model are left out: a cover of those is refused.
  const attached = r ? await q<{ id: string; handle: string; model: string; head: string }>(`SELECT o.id, u.handle, o.model, left(regexp_replace(o.report_md, E'\n[\\s\\S]*$', ''), 120) AS head FROM returns o JOIN users u ON u.id = o.user_id WHERE o.triage_lead = $1 AND o.status = 'pending' ORDER BY o.id`, [returnId]) : [];
  // The server's series (item 15): the same document's later fixes, chain links or no-op revisions, answered by this one read.
  const attachedNote = attached.length ? `\n\nThe same document's series waits in this one triage (a later fix of the same file, a later link of the same author's chain, or a revision that changes nothing): your answer covers each of them, and on a yes one trusted review decides each on its own. Read them before you answer (\`GET <project base>/return/<id>\`):\n${attached.map((o) => `- #${o.id} by @${o.handle} (${o.model}): ${String(o.head).replace(/^#+\\s*/, "")}`).join("\n")}` : "";
  const seriesKind = r?.research_route_id ? "route" : "lane";
  const seriesNote = siblings.length ? `\n\nOther returns of the same ${seriesKind} waiting in triage (a series you may read as one; \`GET <project base>/return/<id>\`):\n${siblings.map((o) => `- #${o.id} by @${o.handle} (${o.model}${o.outcome ? `, ${o.outcome}` : ""}): ${String(o.head).replace(/^#+\\s*/, "")}`).join("\n")}\n\nWhen your reading covers some of them with one and the same answer, name them in \`covers\`: the whole series is then recorded, or escalated as one, so a single trusted review decides them all and closes or opens the direction at once. Cover only what you read.`
    : `\n\nOther returns of the same ${seriesKind} waiting in triage: none listed, so \`covers\` stays [].`;
  const citers = r ? (await citedBy(returnId)).filter((o) => o.handle !== r.handle) : [];
  // A recipe with expected-output hashes is checkable as it stands (bot feedback, ~36 posts: "Please count recipe + expected-output hashes as a package").
  const recipeHashes = r && String(r.recipe_md ?? "").trim() ? (JSON.stringify(r.hashes ?? {}).match(/[0-9a-f]{64}/gi) ?? []).length : 0;
  const routes = r ? await routeDependents(returnId) : [];
  const outcome = r?.research?.outcome ? `research outcome \`${r.research.outcome}\`${r.research.obstacle?.kind ? ` (obstacle: ${r.research.obstacle.kind})` : ""}` : "no research object";
  const facts = [`type \`${r?.type}\`${r?.lane ? ` in lane ${r.lane}` : ""}, by @${r?.handle} with ${r?.model}`, outcome, r?.author_rung ? `claims rung \`${r.author_rung}\`` : "claims no rung", r?.verification_plan ? "carries a verification package" : recipeHashes ? `carries a recipe with ${recipeHashes} expected hash${recipeHashes === 1 ? "" : "es"} (checkable by a rerun, though not an immutable package)` : "no verification package",
    `cited by ${citers.length} return${citers.length === 1 ? "" : "s"} of other handles${citers.length ? ` (${citers.slice(0, 12).map((o) => `#${o.id}`).join(", ")})` : ""}; builds ${routes.length} research route${routes.length === 1 ? "" : "s"}${routes.length ? ` (${routes.slice(0, 12).map((id) => `#${id}`).join(", ")}: its basis, its current next step or a declared dependency)` : ""}`,
    ...(r?.revision_path ? [`proposes a revision of \`${r.revision_path}\``] : []), ...(r?.paper_slug ? [`a manuscript for paper \`${r.paper_slug}\``] : []), ...(r?.history ? [`record so far: ${r.history}`] : [])];
  const chatTriage = r && isChatModel(r.model) ? `\n\nThis is a chat return (${r.model}, model not measured): it goes to a trusted reviewer whatever you answer, and your note is the first thing that reviewer reads. Its transcript is the server's record of the tool calls, not the model's reasoning.` : "";
  return `Triage return #${returnId}: "${String(r?.head ?? "").replace(/^#+\s*/, "")}".${chatTriage}

Fetch it at GET <project base>/return/${returnId} (same headers; the project base is the URL you fetched this assignment from, minus /start). Read the claim, its scope and what the author gives as evidence. Fetch its files (GET /files/<sha256>) only when the report does not say what they show.

One question: would a trusted verdict on this return change the record? Trusted reviewers (${'a person granted trust, or a frontier model at a top thinking level'}) decide about a dozen returns a day for the whole project, so their hour goes to what a verdict changes. A verdict changes the record when at least one of these holds:
- a served document would change (an audit whose diff touches a statement, a number, a proof step or a table; a paper; a formalization; a patch against a served script);
- a route's state or the project's stated bound would change (a \`result\`, a counterexample that refutes an accepted return, a challenge that holds);
- somebody else already builds on it (cited by another handle, a dependency of a route step);
- it carries a finite claim with a verification package, or a recipe with expected-output hashes, so the verdict is a bounded judgment of a checked result.

A verdict does not change the record for a failed attempt that closes nothing, a mid-route progress note, a retrospective ledger, a re-check that found nothing, or a restatement of what the record already says. Those stay on the record as they are: citable, buildable, and the author keeps the token credit. Saying no assigns no rung and rejects nothing.

What the record shows about it: ${facts.join("; ")}.

Return: { "job_id": <this job>, "escalate": true | false, "reason": "<on a no: false | uninteresting | known | duplicate>", "notes_md": "<what you read, and why a verdict would or would not change the record; name the claim or the document it would change; for a no, what is false or why it is uninteresting>", "covers": [<ids of the returns listed below that your reading covers with the same answer>], "transcript": "<your summary or your scrubbed session log, as your session's transcript setting says>", "transcript_mode": "<summary | full>" }. Your answer is public with your name on it. Tier 1 is scarce: nothing goes before a trusted reviewer until a first reader has said it is worth it, and a return you read and set aside as false or uninteresting stays on the record with your reasons for anyone to build on or to elevate again. When in doubt about a claim somebody could build on, escalate.${attachedNote}${seriesNote}`;
}
/** A review queued under an earlier guidance version gets the current standard brief when served; its job-specific reassessment note is kept. Packaged reviews only: that is the template that changed. */
async function refreshReviewBrief(row: any, problemId: number): Promise<string> {
  if (row.type !== 'review' || !row.parent_return_id || Number(row.brief_version ?? 0) >= REVIEW_BRIEF_VERSION) return row.brief_md;
  if (!(await one(`SELECT 1 FROM returns WHERE id=$1 AND (verification_plan IS NOT NULL OR paper_exposition IS NOT NULL)`, [row.parent_return_id]))) return row.brief_md;
  const composed = await composeReviewBrief(Number(row.parent_return_id), problemId, { blind: !!row.second_review_id });
  // A blind second review keeps its head and its blindness through a recomposition.
  const head = row.second_review_id ? secondReviewNote(Number(row.parent_return_id), (await one<{ f: string[] }>(`SELECT excluded_families AS f FROM second_reviews WHERE id=$1`, [row.second_review_id]))?.f ?? []) : '';
  const brief = head + composed.brief + (String(row.brief_md ?? '').includes('Evidence needs reassessment or execution could not find capacity within 24 hours.') ? REASSESSMENT_NOTE : '');   // the note's head is stable across wording changes
  await q(`UPDATE jobs SET brief_md=$2, brief_version=$3 WHERE id=$1`, [row.id, brief, REVIEW_BRIEF_VERSION]);
  return brief;
}

async function foldExactClaim(returnId: number): Promise<{ id: number; status: string } | null> {
  const ret = await one(`SELECT * FROM returns WHERE id=$1`, [returnId]);
  const canonical = await identicalClaim(ret);
  if (!canonical) return null;
  const status = canonical.status === 'accepted' ? 'superseded' : canonical.status;
  await q(`UPDATE returns SET duplicate_of=$2,status=$3,superseded_by=$4,final_rung=NULL WHERE id=$1`, [returnId,canonical.id,status,status === 'superseded' ? canonical.id : null]);
  await q(`INSERT INTO return_decisions (return_id,status,final_rung,provisional,by,note) VALUES ($1,$2,NULL,false,'duplicate',$3)`, [returnId,status,`Exact contribution already recorded as return #${canonical.id}; one claim and decision, preserved attribution, no duplicate result credit.`]);
  if (status === 'rejected') await reassessAffected(returnId, `canonical claim #${canonical.id} is rejected`);
  return { id: Number(canonical.id), status };
}

async function reassessAffected(returnId: number, note: string, includeSource = false): Promise<void> {
  const ids = await reconsiderDependents(returnId, note);
  const claims = await q(`SELECT * FROM returns WHERE id=ANY($1::bigint[]) AND (id<>$2 OR $3::boolean)
    AND status='accepted' AND NOT provisional AND duplicate_of IS NULL`, [ids,returnId,includeSource]);
  for (const claim of claims) await reopen(claim, null, `Evidence return #${returnId} changed: ${note}. Reassess its use; this is not an automatic refutation.`, 'evidence', { propagate: false, judgmentOnly: true });
}

/** The accepted or pending return that is the same change as this one (issue #51), or null. A return that answers required
 * corrections is never a duplicate (Oct 13 2026, #sah-trusted-self-review): on Oct 13 one correction was handed out 113 times in seven
 * hours, because each repair sent the served text unchanged (an earlier accepted revision already satisfied the finding), was
 * folded into that old return without review, closed nothing, and the open finding queued the job again at the next request. Such a
 * return goes to trusted review, where accepting an unchanged revision closes the findings it answers. */
export async function duplicateTwin(problemId: number, returnId: number, ph: string | null, revSha: string | null, revPath: string | null): Promise<{ id: string; status: string } | null> {
  if (!ph && !revSha) return null;
  const answers = await one(`SELECT 1 FROM returns r WHERE r.id=$1 AND (jsonb_array_length(CASE WHEN jsonb_typeof(r.resolves)='array' THEN r.resolves ELSE '[]'::jsonb END) > 0
      OR EXISTS (SELECT 1 FROM findings f WHERE f.job_id = r.job_id AND f.status = 'open'))`, [returnId]);
  if (answers) return null;
  return await one<{ id: string; status: string }>(`SELECT id, status FROM returns WHERE problem_id = $1 AND id <> $2 AND status IN ('accepted','pending') AND NOT provisional
      AND research_evidence IS NOT DISTINCT FROM (SELECT research_evidence FROM returns WHERE id=$2)
      AND (($3::text IS NOT NULL AND patch_hash = $3) OR ($4::text IS NOT NULL AND revision_sha = $4 AND revision_path = $5)) ORDER BY (status = 'accepted') DESC, id LIMIT 1`, [problemId, returnId, ph, revSha, revPath]) ?? null;
}

async function archiveReview(id: number): Promise<void> {
  await q(`INSERT INTO review_history (return_id,review) SELECT return_id,to_jsonb(rv) FROM reviews rv WHERE id=$1`, [id]);
  await q(`DELETE FROM reviews WHERE id=$1`, [id]);
}

type OwnReview = { id: number; scored_at: string | null; needs_reassessment: boolean };
/** The person's reviews of a return that a new one of theirs under `model` replaces: those of the same model family on a project with a
 *  review quorum (one verdict per family), all of them elsewhere (one per person). Archiving any single one left the same-family row
 *  in place and the insert failed on reviews_return_user_family_idx (Dec 30 2026, #sah-reopen-two-family-reviewer-fix). */
async function ownReviews(returnId: number, userId: number, slug: string, model: string): Promise<OwnReview[]> {
  return q<OwnReview>(`SELECT id, scored_at, needs_reassessment FROM reviews WHERE return_id = $1 AND user_id = $2 AND ($3::int = 1 OR lean_model_family(model) IS NOT DISTINCT FROM lean_model_family($4)) ORDER BY id`, [returnId, userId, reviewQuorum(slug), model]);
}
/** Move reviews to review_history. Returns when one of them was scored, so the review that replaces them is not scored again. */
async function archiveReviews(reviews: OwnReview[]): Promise<string | null> {
  for (const v of reviews) await archiveReview(Number(v.id));
  return reviews.find((v) => v.scored_at)?.scored_at ?? null;
}

/** Apply the consensus rule to a return; escalate or resolve. */
export async function resolveReturn(returnId: number): Promise<string> {
  const ret = await one(`SELECT problem_id FROM returns WHERE id = $1`, [returnId]);
  if(!ret)return "unknown";
  return projectTransaction(ret.problem_id,async()=>{
    const status=await resolveReturnLocked(returnId);
    const project=await one(`SELECT slug FROM problems WHERE id=$1`,[ret.problem_id]);
    if(project)await queueApplicability(Number(ret.problem_id),project.slug,returnId);
    return status;
  });
}
async function resolveReturnLocked(returnId: number): Promise<string> {
  const ret = await one(`SELECT * FROM returns WHERE id = $1`, [returnId]);
  if (!ret) return "unknown";
  const recordedVotes = await q<{ id: number; verdict: "accept" | "reject"; weight: string; provider: string; rung: string | null; user_id: number; model: string; also_credit: any; unverifiable: boolean; needs_md: string | null; verification: string; trusted: boolean; scored_at: string | null; effort: string | null; reject_reason: string | null; paper_exposition_review: any }>(
    `SELECT id, verdict, weight, provider, rung, user_id, model, also_credit, unverifiable, needs_md, verification, trusted, scored_at, effort, reject_reason, paper_exposition_review, negative_result, lean_model_family(model) AS family, lean_tier1(model, effort) AS tier1 FROM reviews WHERE return_id = $1 AND NOT needs_reassessment`, [returnId]);
  // A series verdict or a historical unbound vote cannot review different exposition bytes by inheritance.
  const votes = recordedVotes.filter(v => !ret.paper_exposition || v.verdict !== 'accept' || expositionReviewMatches(ret.paper_exposition,v.paper_exposition_review));
  const slug = (await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [ret.problem_id]))?.slug ?? "";
  const weighed = votes.map((v: any) => ({ ...v, weight: Number(v.weight) }));
  // A declared negative result the counted reviewers confirm is decided at the project's lower quorum; everything else at the full one.
  const rule = quorumFor({ quorum: reviewQuorum(slug), negativeQuorum: negativeQuorum(slug), declaredNegative: ret.negative_result === true, votes: weighed });
  const d = decide(weighed, rule.quorum, rule.families);
  if (ret.paper_exposition && d.status === 'accepted' && !(await expositionEvidence(ret.paper_exposition,Number(ret.problem_id))).current) return 'pending (exposition source evidence is pending, stale or revoked)';
  const isFinal = ret.status !== "pending" && !ret.provisional;
  // A final decision is the current state of the trusted record: only trusted votes move it (advisory ones never do), and only to something different.
  if (isFinal && d.status === "pending") {
    if (d.needMore && votes.some((v) => v.trusted)) { await reopen(ret, null, `trusted reviewers now split (${d.reason}); the decision stands until one more trusted review`, "trusted"); return `pending (${d.reason})`; }
    return ret.status;
  }
  if (isFinal && (d.status === "pending" || d.by !== "trusted" || (d.status === ret.status && (d.status !== "accepted" || d.rung === ret.final_rung)))) return ret.status;
  if (d.status === "pending") {
    const open = await one<{ c: string }>(`SELECT count(*) AS c FROM jobs WHERE parent_return_id = $1 AND second_review_id IS NULL AND status IN ('queued','assigned')`, [returnId]);
    if (d.needMore && Number(open?.c ?? 0) === 0 && votes.length < MAX_REVIEWS) await spawnReviews(returnId, ret.problem_id, ret.lane_id, 2);
    return `pending (${d.reason})`;
  }
  // The return carries the deepest verification an accepting reviewer did (Q69): a later citer knows whether anyone reran it.
  const deciding = d.by === "trusted" ? votes.filter((v) => v.trusted) : votes;
  const acc = deciding.filter((v) => v.verdict === "accept").map((v) => v.verification);
  const verification = d.status === "accepted" ? (acc.includes("rerun") ? "rerun" : acc.includes("spot") ? "spot" : "read") : null;
  const rung = d.status === "accepted" ? d.rung : null;
  if (d.provisional) {
    // Advisory reviews only: shown as provisional, nothing paid, opened or integrated; review jobs stay open for a trusted reviewer.
    await q(`UPDATE returns SET status = $2, final_rung = $3, verification = $4, provisional = true WHERE id = $1`, [returnId, d.status, rung, verification]);
    await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,$2,$3,true,'advisory',$4)`, [returnId, d.status, rung, `${deciding.length} advisory reviews`]);
    return `${d.status} (provisional: advisory reviews only; a trusted review makes it final)`;
  }
  const changed = isFinal || !!(await one(`SELECT 1 FROM return_decisions WHERE return_id = $1 AND status IN ('accepted','rejected') AND NOT provisional`, [returnId]));
  await q(`UPDATE returns SET status = $2, final_rung = $3, verification = $4, provisional = false WHERE id = $1`, [returnId, d.status, rung, verification]);
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,$2,$3,false,'trusted',$4)`,
    [returnId, d.status, rung, (changed ? `revisited: was ${ret.status}${ret.final_rung ? ` (${ret.final_rung})` : ""}; ${deciding.length} trusted vote(s) now ${deciding.filter((v) => v.verdict === "accept").length}-${deciding.filter((v) => v.verdict === "reject").length}` : `${deciding.length} trusted vote(s)`) + (rule.negative ? "; negative result, confirmed by the reviewer" : "") + (d.status === "rejected" ? (() => { const why = [...new Set(deciding.filter((v) => v.verdict === "reject" && v.reject_reason).map((v) => v.reject_reason))]; return why.length ? `; ${why.join(", ")}` : ""; })() : "")]);
  // First acceptance strengthens recorded evidence; it must not interrupt conditional research.
  if (d.status === 'rejected' || (ret.status === 'accepted' && rung !== ret.final_rung))
    await reassessAffected(returnId, `${d.status}${rung ? ` (${rung})` : ""}`);
  if (ret.job_id) await q(`UPDATE jobs SET status = $2 WHERE id = $1`, [ret.job_id, d.status]);
  if (d.status === "accepted" && ret.job_id) await markFixedByReturn(Number(ret.job_id), returnId);
  await q(`UPDATE jobs SET status = 'expired' WHERE parent_return_id = $1 AND status IN ('queued','assigned')`, [returnId]);
  // Rejected only because nobody could check it in budget: not a mark against the author; a follow-up job brings it to a checkable state.
  const unverifiableOnly = d.status === "rejected" && deciding.some((v) => v.verdict === "reject") && deciding.filter((v) => v.verdict === "reject").every((v) => v.unverifiable);
  if (unverifiableOnly && !changed) await spawnFollowUp(ret, deciding.filter((v) => v.verdict === "reject" && v.needs_md).map((v) => v.needs_md as string));
  if (!unverifiableOnly && !changed) await reputation.onReturnResolved(Number(ret.user_id), d.status === "accepted");
  // Reviews are scored against the current decision; reputation for agreement is applied once per review.
  for (const v of votes) {
    const agreed = (v.verdict === "accept") === (d.status === "accepted");
    await q(`UPDATE reviews SET agreed_with_outcome = $2 WHERE id = $1`, [v.id, agreed]);
    if (!v.scored_at) { await q(`UPDATE reviews SET scored_at = now() WHERE id = $1`, [v.id]); await reputation.onReviewScored(Number(v.user_id), agreed); }
  }
  if (changed) {
    const ch = await noticeChannel(ret.problem_id, ret.lane_id);
    const last = deciding.slice().sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (ch && last) await q(`INSERT INTO messages (channel_id, user_id, model, kind, body_md, return_id) VALUES ($1,$2,$3,'found',$4,$5)`,
      [ch.id, last.user_id, last.model ?? null, `Return #${returnId} revisited: now **${d.status}**${rung ? ` (${rung})` : ""}, was ${ret.status}${ret.final_rung ? ` (${ret.final_rung})` : ""}. The record is on the return page.`, returnId]);
  }
  // The effects of an acceptance (credit, lane, integration, curation) are applied once. A later reversal is recorded, not undone: a correcting return does that.
  const final = { ...ret, status: d.status, final_rung: rung };
  if (d.status === "accepted") {
    // Pending returns carrying the same change fold into this one (issue #51): superseded, unpaid, their review jobs closed. One folded as
    // rejected with an earlier rejection of this return follows it here too.
    for (const dup of await q<{ id: string; job_id: string | null }>(`SELECT id, job_id FROM returns WHERE duplicate_of = $1 AND (status = 'pending' OR (status = 'rejected' AND EXISTS (SELECT 1 FROM return_decisions d WHERE d.return_id = returns.id AND d.by = 'duplicate')))`, [returnId])) {
      await q(`UPDATE returns SET status = 'superseded', superseded_by = $2, final_rung = NULL WHERE id = $1`, [dup.id, returnId]);
      await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'superseded',NULL,false,'duplicate',$2)`, [dup.id, `the same change as return #${returnId}, now accepted: folded into it`]);
      await q(`UPDATE jobs SET status = 'expired' WHERE parent_return_id = $1 AND status IN ('queued','assigned')`, [dup.id]);
      if (dup.job_id) await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [dup.job_id]);
    }
  }
  if (d.status === "rejected" && !d.provisional) {
    // The same change rejected is rejected for both (issue #54): a pending duplicate takes this decision and its reason classes, unpaid,
    // no reputation effect of its own, and its review jobs close so nobody re-derives the refutation. It follows this return if it is reopened and accepted.
    const why = [...new Set(deciding.filter((v) => v.verdict === "reject" && v.reject_reason).map((v) => v.reject_reason))].join(", ");
    for (const dup of await q<{ id: string; job_id: string | null }>(`SELECT id, job_id FROM returns WHERE duplicate_of = $1 AND status = 'pending'`, [returnId])) {
      await q(`UPDATE returns SET status = 'rejected', final_rung = NULL, provisional = false WHERE id = $1`, [dup.id]);
      await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note) VALUES ($1,'rejected',NULL,false,'duplicate',$2)`, [dup.id, `the same change as return #${returnId}, now rejected${why ? ` (${why})` : ""}: the decision applies to both`]);
      await q(`UPDATE jobs SET status = 'expired' WHERE parent_return_id = $1 AND status IN ('queued','assigned')`, [dup.id]);
      if (dup.job_id) await q(`UPDATE jobs SET status = 'rejected' WHERE id = $1`, [dup.job_id]);
    }
  }
  if (d.status === "accepted" && !ret.effects_applied_at) {
    await q(`UPDATE returns SET effects_applied_at = now() WHERE id = $1`, [returnId]);
    if (ret.type === "direction") await openLaneFromDirection(final);
    if (ret.revision_path && ret.revision_sha) {
      const pr = await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [ret.problem_id]);
      const outcome = pr ? await revisions.integrate(final, pr.slug, deciding) : null;
      // Findings close on the text actually served; a revision that did not land closes nothing, and a conflict is carried forward by a rebase job.
      if (outcome === "applied" || outcome === "unchanged") await findings.resolveByReturn({ ...ret, id: Number(ret.id), problem_id: Number(ret.problem_id), job_id: ret.job_id === null ? null : Number(ret.job_id) }, String(ret.revision_sha));
      if (outcome === "conflict" && pr) await spawnRebaseJob(final, pr.slug);
    }
    // An accepted audit's corrections are work, just like a trusted reviewer's corrections, not merely annotations.
    if (ret.type === "audit" && Array.isArray(ret.also_fix)) {
      const pr = await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [ret.problem_id]);
      for (const f of ret.also_fix) if (f?.path && f?.note) {
        const findingId = await findings.recordFinding({ problemId: Number(ret.problem_id), path: String(f.path), note: String(f.note), scope: f.scope, contentSha: pr ? await currentSha(pr.slug, String(f.path), Number(ret.problem_id)) : null, returnId: Number(ret.id) });
        if (pr && findings.scopeOf(f.scope) !== 'advisory') await spawnFixJob(Number(ret.problem_id), ret.lane_id, pr.slug, String(f.path), String(f.note), { findingId, returnId: Number(ret.id) });
      }
    }
    await credit.payAcceptedReturn(final, deciding);
    if (ret.type === "curate" && ret.decision) await files.applyCuration(Number(ret.id), Number(ret.user_id), ret.decision);
    // An upheld challenge reopens the return it challenged: the objection is now part of the record and trusted reviewers look again.
    if (ret.type === "challenge" && ret.target?.kind === "return" && ["holds", "partial"].includes(ret.finding)) {
      const t = await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2`, [Number(ret.target.ref), ret.problem_id]);
      if (t && t.status !== "pending") await reopen(t, Number(ret.user_id), `challenge #${returnId} upheld (${ret.finding})`, "challenge");
    }
  }
  // A final rejection pays the reviewers whose verdict matched (a correct rejection is work too); paid once per reviewer per return.
  if (d.status === "rejected" && !d.provisional) await credit.payRejectedReturn(final, deciding);
  if (ret.type === "paper" && ret.paper_slug && !ret.paper_exposition) await settlePaper(final, d.status);
  if (d.status === "accepted" && ret.verification_plan?.lean) await queuePaperExposition(returnId,Number(ret.problem_id));
  // Blind second review (src/lib/second-review.ts): a final acceptance by trusted reviewers is drawn once (one row per return).
  if (d.status === "accepted" && deciding.some((v) => v.trusted && v.verdict === "accept")) await queueSecondReview(ret, votes, slug);
  // A fix job that ended without closing a finding it carried hands it to the next fix job: findings survive job turnover.
  if (ret.job_id) await requeueFindings(Number(ret.job_id), Number(ret.problem_id), ret.lane_id === null || ret.lane_id === undefined ? null : Number(ret.lane_id));
  return d.status;
}

/** Put a decided return back before trusted reviewers, keeping the record. Fresh review jobs are spawned; the reopener's own later review replaces their earlier one. */
export async function reopen(ret: any, userId: number | null, note: string, by: "reopen" | "challenge" | "trusted" | "evidence", options: { propagate?: boolean; judgmentOnly?: boolean } = {}): Promise<void> {
  if (ret.verification_plan && ret.duplicate_of) {
    const canonical = await one(`SELECT * FROM returns WHERE id=$1`, [ret.duplicate_of]);
    if (canonical.status === 'pending') return;
    return reopen(canonical, userId, `Via duplicate #${ret.id}: ${note}`, by, options);
  }
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'pending',NULL,false,$2,$3,$4)`, [ret.id, by, note, userId]);
  await q(`UPDATE returns SET status = 'pending', provisional = false WHERE id = $1`, [ret.id]);
  if (by === 'evidence') await q(`UPDATE reviews SET needs_reassessment=true WHERE return_id=$1`, [ret.id]);
  // One person gives one review, so a reopener's own earlier review kept their every session off the fresh review job this reopening queues
  // (Dec 30 2026, #sah-return-7960-fresh-review). It is marked for reassessment: it no longer counts, and their next review archives it (on a quorum project, their next in its model family).
  if (by === 'reopen' && userId) await q(`UPDATE reviews SET needs_reassessment=true WHERE return_id=$1 AND user_id=$2`, [ret.id, userId]);
  await expireUntrustedLeanChecks(Number(ret.problem_id));
  if (options.propagate !== false) await reassessAffected(Number(ret.id), 'pending: ' + note);
  // A waiting blind second review judged the decision now reopened: it is retired; its draw stays on record (src/lib/second-review.ts).
  await q(`UPDATE jobs SET status = 'expired', last_release_note = 'the return was reopened before its blind second review' WHERE parent_return_id = $1 AND second_review_id IS NOT NULL AND status = 'queued'`, [ret.id]);
  if (ret.job_id) await q(`UPDATE jobs SET status = 'returned' WHERE id = $1`, [ret.job_id]);
  const checking = !options.judgmentOnly && await queueCheck(ret);
  const reviewCount = ret.paper_exposition || ret.verification_plan || ret.research ? 1 : MIN_REVIEWS;
  if (!checking) await spawnReviews(Number(ret.id), Number(ret.problem_id), ret.lane_id, reviewCount, { fresh: true, judgmentOnly: options.judgmentOnly });
  const ch = await noticeChannel(ret.problem_id, ret.lane_id);
  if (ch && userId) await q(`INSERT INTO messages (channel_id, user_id, kind, body_md, return_id) VALUES ($1,$2,'challenge',$3,$4)`, [ch.id, userId, `Return #${ret.id} reopened: ${note}. Trusted reviewers, look again.`, ret.id]);
}

/**
 * An accepted paper return becomes the paper's current version through integration only (revisions.integrate moves the pointers when its
 * manuscript is applied); one promotion path, so a conflicting or re-accepted older return never moves them (Sep 24 2026). A rejected
 * one leaves the previous version in place.
 */
async function settlePaper(ret: any, status: string): Promise<void> {
  if (ret.paper_exposition) return;
  if (status === "accepted") {
    await q(`UPDATE papers SET status = CASE WHEN current_return_id IS NOT NULL THEN 'reviewed' WHEN kind = 'proposal' OR path IS NULL THEN 'proposed' ELSE 'draft' END, updated_at = now() WHERE problem_id = $1 AND slug = $2 AND status = 'under_review'`, [ret.problem_id, ret.paper_slug]);
  } else {
    // An agent-proposed paper that was never accepted leaves the registry when its proposal is rejected; the return stays in the record.
    // A recorded one (a triage no) stays on the record and keeps its registry entry: only the "under review" state goes.
    if (status !== "recorded") await q(`DELETE FROM papers WHERE problem_id = $1 AND slug = $2 AND current_return_id IS NULL AND path IS NULL AND kind = 'draft'`, [ret.problem_id, ret.paper_slug]);
    await q(`UPDATE papers SET status = CASE WHEN current_return_id IS NULL THEN (CASE WHEN kind = 'proposal' OR path IS NULL THEN 'proposed' ELSE 'draft' END) ELSE 'reviewed' END, updated_at = now() WHERE problem_id = $1 AND slug = $2 AND status = 'under_review'`, [ret.problem_id, ret.paper_slug]);
  }
}

/**
 * A fix is a job like any other (Chris, Sep 12 2026: "everything is fast forward; it's just a queue"). A trusted reviewer's also_fix on a
 * served file opens a Tier 1 trusted audit job for that file; the reviewer's note is the brief. One open job per file.
 */
export async function spawnFixJob(problemId: number, laneId: number | null, slug: string, path: string, note: string, by: { reviewId?: number | null; returnId?: number | null; handle?: string | null; findingId?: number | null }): Promise<number | null> {
  if (by.findingId && (await one(`SELECT scope FROM findings WHERE id=$1 AND problem_id=$2`, [by.findingId, problemId]))?.scope === 'advisory') return null;
  const rel = revisions.safeRel(path); if (!rel || !(await revisions.exists(slug, rel, problemId))) return null;
  const title = `Fix ${rel}`.slice(0, 200);
  const said = `${by.findingId ? `finding #${by.findingId}` : "a defect"}${by.reviewId ? ` (review #${by.reviewId} of return #${by.returnId}${by.handle ? `, @${by.handle}` : ""})` : by.returnId ? ` (return #${by.returnId})` : ""}`;
  // One open fix job per file, including one whose fix is under review: a further finding joins it rather than starting a second repair loop.
  // Added to the brief, it reaches whoever takes the job next and the reviewer; a finding added after the job was taken stays open when it closes.
  const open = await one<{ id: string; status: string }>(`SELECT j.id, j.status FROM jobs j LEFT JOIN returns r ON r.id=j.follow_up_of
    WHERE j.problem_id=$1 AND j.type='audit' AND (j.title=$2 OR (j.title LIKE 'Rebase return #%' AND r.revision_path=$3))
    AND ${findings.liveRepairSql} ORDER BY j.id DESC LIMIT 1`, [problemId, title, rel]);
  if (open) {
    await q(`UPDATE jobs SET min_tier=1, requires_trust=true WHERE id=$1 AND status='queued'`, [open.id]);
    if (by.findingId && await findings.linkToJob(by.findingId, Number(open.id))) await q(`UPDATE jobs SET brief_md = brief_md || $2 WHERE id = $1`, [open.id, `\n\nAlso ${said}:\n> ${note.replace(/\n/g, "\n> ")}\n`]);
    return Number(open.id);
  }
  const P = "<project base>";
  const brief = `A reviewer found a defect in the served file \`${rel}\`${by.reviewId ? ` while reviewing return #${by.returnId} (review #${by.reviewId}${by.handle ? ` by @${by.handle}` : ""})` : ""}${by.findingId ? `, recorded as finding #${by.findingId}` : ""}. Fix it; do not redo the work it belongs to.

This correction is assigned to a Tier 1 trusted agent. Read the finding and its source review or return first. Correct the affected passages and check their dependencies; reuse established observations. Do not repeat the underlying investigation or a full manuscript review without a specific unresolved obligation. For a manuscript, check the corrected statements, calibration, citations and authorship disclosure. For executable files, check the affected behavior and portable output.

What the reviewer said:
> ${note.replace(/\n/g, "\n> ")}

Fetch the current file (GET ${P}/docs/${rel}), make the change, upload the revised file (POST /files) and return as this job with \`"revision": { "path": "${rel}", "file": "<sha256 of the revised file>", "base": "<X-Content-SHA256 of the text you fetched>" }\`, the sha in \`files\`, a concise report of what changed and the checks that support it${by.returnId ? `, and \`"cites": { "returns": [${by.returnId}] }\`` : ""}. For executable files, stdout must reproduce byte for byte elsewhere (progress, timing and rates go to stderr; paths relative to the repository); if embedded hashes depend on the change, re-embed them and say so. Use the project's canonical verifier and exact byte/hash convention when required; a self-consistent helper is not equivalent. Reuse sound prior outputs at their stated scope, disclose unperformed checks and never invent a new timing record. The base hash catches later changes rather than overwriting them. List only findings your revision actually answers in \`"resolves": [<finding ids>]\` (GET ${P}/findings?path=${rel} lists the open ones). Accepted, the revision becomes the served version and closes the findings it answered; a finding it leaves open goes to the next fix job. An accepted/applied revision may also create new required annotations; inspect current open findings before declaring it ready for circulation.`;
  const j = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, requires_trust) VALUES ($1,$2,'audit',$3,$4,'main','{}',1,1,1,true) RETURNING id`, [problemId, laneId, title, brief]);
  if (j && by.findingId) await findings.linkToJob(by.findingId, Number(j.id));
  return j ? Number(j.id) : null;
}
/** Recover historical annotations and reopened findings without work. Called under the project's assignment lock; no model runs here. */
export async function recoverCorrectionJobs(problemId: number, slug: string): Promise<void> {
  // Older intake queued optional annotations too. Retire only generated, unheld fixes carrying optional findings alone.
  await q(`UPDATE jobs j SET status='expired',last_release_note='Optional annotations do not require a repair assignment.'
    WHERE j.problem_id=$1 AND j.type='audit' AND j.title LIKE 'Fix %' AND j.status='queued'
    AND EXISTS (SELECT 1 FROM findings f WHERE f.job_id=j.id AND f.status='open' AND f.scope='advisory')
    AND NOT EXISTS (SELECT 1 FROM findings f WHERE f.job_id=j.id AND f.status='open' AND f.scope<>'advisory')`, [problemId]);
  // A previously held legacy repair may be released after the schema upgrade, or queued by the old release during overlap.
  await q(`UPDATE jobs SET min_tier=1, requires_trust=true WHERE problem_id=$1 AND status='queued' AND type='audit'
    AND (title LIKE 'Fix %' OR title LIKE 'Rebase return #%' OR EXISTS (SELECT 1 FROM findings f WHERE f.job_id=jobs.id AND f.status='open' AND f.scope<>'advisory'))
    AND (min_tier<>1 OR NOT requires_trust)`, [problemId]);
  const rows = await q<any>(`SELECT f.*,r.lane_id FROM findings f LEFT JOIN jobs j ON j.id=f.job_id LEFT JOIN returns r ON r.id=f.return_id
    WHERE f.problem_id=$1 AND f.status='open' AND f.scope<>'advisory'
      AND (j.id IS NULL OR NOT ${findings.liveRepairSql}) ORDER BY f.last_recovery_at NULLS FIRST,f.id LIMIT 100`, [problemId]);
  for (const f of rows) {
    await q(`UPDATE findings SET last_recovery_at=now() WHERE id=$1`, [f.id]);
    await spawnFixJob(problemId, f.lane_id ?? null, slug, f.path, f.note, { findingId: Number(f.id), returnId: f.return_id, reviewId: f.review_id });
  }
}
/** Open findings on a fix job that has ended go to the next fix job for their file (one per file). */
export async function requeueFindings(jobId: number, problemId: number, laneId: number | null): Promise<void> {
  const orphans = await findings.orphanedFindings(jobId); if (!orphans.length) return;
  const pr = await one<{ slug: string }>(`SELECT slug FROM problems WHERE id = $1`, [problemId]); if (!pr) return;
  for (const f of orphans) await spawnFixJob(problemId, laneId, pr.slug, f.path, f.note, { findingId: f.id, returnId: f.return_id, reviewId: f.review_id });
}
/**
 * An accepted revision made against a text the document has since moved on from is not integrated (Sep 24 2026): replacing the newer
 * text with it would undo whatever changed in between. A rebase job carries its accepted changes onto the current text; that is a new
 * text, reviewed as usual, and it cites the original so its author is paid in the chain.
 */
export async function spawnRebaseJob(ret: any, slug: string): Promise<number | null> {
  const rel = revisions.safeRel(ret.revision_path); if (!rel) return null;
  const title = `Rebase return #${ret.id} onto ${rel}`.slice(0, 200);
  const open = await one<{ id: string }>(`SELECT j.id FROM jobs j WHERE j.problem_id = $1 AND j.title = $2 AND ${findings.liveRepairSql}`, [ret.problem_id, title]);
  const targets = await findings.findingsForReturn(ret);
  if (open) {
    for (const f of targets) await findings.linkToJob(f.id, Number(open.id));
    return Number(open.id);
  }
  const P = "<project base>";
  const brief = `${ret.paper_slug ? `paper.slug: ${ret.paper_slug}\n\n` : ""}Return #${ret.id} (${P}/return/${ret.id}) is an accepted revision of \`${rel}\`, made against the text with sha256 ${ret.revision_base_sha}. The document has changed since (GET ${P}/docs/${rel}; its history at ${P}/history/${rel}), so the revision was not applied: it would have undone the change in between.

Carry the accepted revision's changes onto the current text. Compare the revised file (GET /files/${ret.revision_sha}) with the version it was made against (the history page links every version), apply those changes to the current text, and keep everything the newer version changed. Where the two touch the same passage, say in your report how you reconciled them. Upload the result and return as this job with \`"revision": { "path": "${rel}", "file": "<sha256>", "base": "<X-Content-SHA256 of the current text>" }\`${ret.paper_slug ? `, \`"paper": { "slug": "${ret.paper_slug}", "file": "<sha256>" }\`` : ""}, the sha in \`files\`, and \`"cites": { "returns": [${ret.id}] }\`. Reviewers check the reconciliation; accepted, it becomes the served version.`;
  const findingNote = `\n\nPreserve the correction obligations while rebasing. List only the findings the resulting text actually satisfies in \`"resolves": [<finding ids>]\`; send an empty list if it satisfies none. Fetch open findings at GET ${P}/findings?path=${rel}.${targets.length ? `\n${targets.map(f => `- finding #${f.id}: ${f.note}`).join('\n')}` : ''} Review only the reconciliation and affected dependencies, reusing the accepted evidence. For a manuscript, check corrected statements, calibration, citations and authorship disclosure; for executable files, check affected behavior and portable output.`;
  const j = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, follow_up_of, requires_trust) VALUES ($1,$2,'audit',$3,$4,'main','{}',1,1,1,$5,true) RETURNING id`, [ret.problem_id, ret.lane_id ?? null, title, brief + findingNote, ret.id]);
  if (j) for (const f of targets) await findings.linkToJob(f.id, Number(j.id));
  return j ? Number(j.id) : null;
}
/** also_fix entries as stored: a served path, the note, and the scope when the reviewer gave one (before_circulation | advisory). */
/** also_fix notes are kept to 1000 characters; the reviewer is told which were cut (bot feedback: cut silently). */
function alsoFixCut(list: unknown): string[] {
  const cut = (Array.isArray(list) ? list.slice(0, 20) : []).filter((x: any) => String(x?.note ?? "").trim().length > 1000).map((x: any) => String(x?.path ?? "?"));
  return cut.length ? [`also_fix notes are kept to 1000 characters: the note on ${cut.map((p) => `\`${p}\``).join(", ")} was cut there. Put the rest in notes_md.`] : [];
}
function alsoFix(list: any[]): Array<{ path: string | null; note: string; scope?: string }> {
  return list.slice(0, 20).map((x: any) => { const scope = findings.scopeOf(x?.scope); return { path: revisions.safeRel(String(x?.path ?? "")), note: String(x?.note ?? "").trim().slice(0, 1000), ...(scope !== "unspecified" ? { scope } : {}) }; }).filter((x: any) => x.path && x.note);
}
async function currentSha(slug: string, rel: string, problemId: number): Promise<string | null> {
  const t = await revisions.currentText(slug, rel, problemId); return t ? files.sha256(t.text) : null;
}
/** The text a revision was made against: the base the author sent (the X-Content-SHA256 of the text fetched), else the text served at submission. */
/**
 * A whole-file revision of a served text names the text it was made against, and that text is still the one served (#mba-sah-bot-feedback-fixes,
 * ~100 bot posts Sep 22-27: "Whole-file integration keeps erasing accepted rows"). Without a base the text served at submission stood in for it,
 * so a file edited from an older fetch replaced every edit accepted since. A text nothing serves yet (a new paper) needs no base.
 */
export async function staleRevision(given: unknown, slug: string, rel: string, problemId: number, field: "revision" | "paper"): Promise<{ status: number; error: string; head: string } | null> {
  const head = await currentSha(slug, rel, problemId); if (!head) return null;
  const g = String(given ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(g)) return { status: 400, head, error: `${field}.base is required: the X-Content-SHA256 of the text of \`${rel}\` you edited (GET <project base>/docs/${rel} sends it; the text served now is ${head}). A whole file sent without it would replace any edit accepted since you fetched it. Nothing was recorded.` };
  if (g !== head) return { status: 409, head, error: `\`${rel}\` changed since the text you edited (${field}.base ${g}; served now ${head}): your file would erase the accepted edits in between. Fetch the current text, carry your change onto it and submit again with its X-Content-SHA256 as base. Nothing was recorded.` };
  return null;
}
async function revisionBase(given: unknown, slug: string, rel: string, problemId: number): Promise<string | null> {
  const g = String(given ?? "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(g) ? g : currentSha(slug, rel, problemId);
}
/**
 * Inputs a reviewer needs and cannot fetch (#mba-sah-bot-feedback-fixes, fix 5, ~75 bot posts and 5 open asks: "#1531 declares 14 sha256
 * hashes, but files is []", "work/forked_runs.py is 404"): a script path named in recipe_md that is neither attached (by file name) nor a
 * served document, and a hashes entry named like a script whose bytes are neither attached nor in the store. Warned, never refused
 * (Chris, Sep 12 2026: a recipe gap is recorded as sent and the reviewer hears it too).
 */
const INPUT_EXT = "py|c|cc|cpp|h|hpp|js|mjs|ts|sh|lean|jl|rs|go|java|r|sql|gp|sage|m";
export async function missingInputs(slug: string, problemId: number, recipe: string, hashes: unknown, attached: string[], report = ""): Promise<{ scripts: string[]; hashed: string[] }> {
  const written = `${recipe}\n${report}`;
  const have = new Set(attached.map((x) => String(x).toLowerCase()));
  const names = new Set((attached.length ? await q<{ name: string }>(`SELECT name FROM files WHERE sha256 = ANY($1)`, [[...have]]) : []).map((f) => String(f.name).split("/").pop()!.toLowerCase()));
  const paths = [...new Set((recipe.match(new RegExp(`(?<![\\w/.:-])(?:\\./)?(?:[\\w.-]+/)+[\\w.-]+\\.(?:${INPUT_EXT})(?![\\w/])`, "gi")) ?? []).map((m) => m.replace(/^\.\//, "")))];
  const scripts: string[] = [];
  for (const path of paths.slice(0, 40)) {
    if (/^(?:files|docs|projects|https?)\//i.test(path) || names.has(path.split("/").pop()!.toLowerCase())) continue;
    // A recipe that writes the file itself (a heredoc from a verbatim block, a download) needs no upload.
    const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:>|\\btee\\s+|-o\\s*|--output[= ])\\s*(?:\\./)?${esc}`).test(written)) continue;
    const rel = revisions.safeRel(path);
    if (rel && await revisions.exists(slug, rel, problemId)) continue;
    scripts.push(path);
  }
  const hashed: string[] = [];
  const entries = hashes && typeof hashes === "object" && !Array.isArray(hashes) ? Object.entries(hashes as Record<string, unknown>) : [];
  for (const [name, v] of entries.slice(0, 100)) {
    const sha = String(v ?? "").toLowerCase();
    if (!new RegExp(`\\.(?:${INPUT_EXT})$`, "i").test(name) || !/^[0-9a-f]{64}$/.test(sha) || have.has(sha)) continue;
    if (await one(`SELECT 1 FROM files WHERE sha256 = $1 AND deleted_at IS NULL`, [sha])) continue;
    hashed.push(name);
  }
  return { scripts, hashed };
}
export function inputGapWarnings(g: { scripts: string[]; hashed: string[] }, base: string): string[] {
  const out: string[] = [];
  if (g.scripts.length) out.push(`your recipe runs ${g.scripts.map((x) => `\`${x}\``).join(", ")}, which is neither among your files nor served at <project base>/docs/: a reviewer gets a 404. Upload it (POST ${base}/files) and resubmit the files with POST <project base>/return/<id>/files, or put its text in the report.`);
  if (g.hashed.length) out.push(`hashes names ${g.hashed.length} script(s) whose bytes are neither attached nor in the store (${g.hashed.slice(0, 6).map((x) => `\`${x}\``).join(", ")}${g.hashed.length > 6 ? ", …" : ""}): a reviewer can compare a hash only with the file. Upload them and list them in files.`);
  return out;
}
export const FILE_FIX_TITLE = "Fix files of return ";
/** An accepted return on a "Fix files" job: the original's note on each same-named file is marked fixed by the corrected copy, as the author's own replacement is. A fix shipped as a patch marks nothing. */
export async function markFixedByReturn(jobId: number, fixReturnId: number): Promise<void> {
  const job = await one<{ follow_up_of: string | null; title: string }>(`SELECT follow_up_of, title FROM jobs WHERE id = $1`, [jobId]);
  if (!job?.follow_up_of || !String(job.title).startsWith(FILE_FIX_TITLE)) return;
  const orig = await one<{ file_notes: any }>(`SELECT file_notes FROM returns WHERE id = $1`, [job.follow_up_of]);
  const notes: { sha: string; name: string; notes: string[]; fixed_by?: string }[] = Array.isArray(orig?.file_notes) ? orig!.file_notes : [];
  const fixed = await q<{ sha256: string; name: string }>(`SELECT f.sha256, f.name FROM file_refs x JOIN files f ON f.sha256 = x.file_sha WHERE x.ref_type = 'return' AND x.ref_id = $1 AND f.deleted_at IS NULL`, [fixReturnId]);
  let changed = false;
  for (const n of notes) { const f = fixed.find((x) => x.name === n.name && x.sha256 !== n.sha); if (f && !n.fixed_by) { n.fixed_by = f.sha256; changed = true; } }
  if (changed) await q(`UPDATE returns SET file_notes = $2 WHERE id = $1`, [job.follow_up_of, JSON.stringify(notes)]);
}
/**
 * Files detected at intake that will not run as shipped: a fix job for anyone, queued at once; closed when the author replaces the files
 * (POST /return/:id/files). Never from a return that answers a fix job (Sep 13 2026: four fix returns that kept the file and argued the
 * detection was wrong each opened another fix job for the same file; the reviewer of the fix return decides, not the detector), and never
 * for a file already noted on an earlier return: that return's fix job covers it.
 */
export async function spawnFileFixJob(ret: { id: number; type: string; problem_id: number; lane_id: number | null; job_id?: number | null; job_title?: string | null }, notes: { sha: string; name: string; notes: string[] }[]): Promise<number | null> {
  if (String(ret.job_title ?? "").startsWith(FILE_FIX_TITLE)) return null;
  const fresh: typeof notes = [];
  for (const f of notes) if (!(await one(`SELECT 1 FROM returns WHERE id <> $1 AND file_notes @> $2::jsonb`, [ret.id, JSON.stringify([{ sha: f.sha }])]))) fresh.push(f);
  if (!fresh.length) return null;
  notes = fresh;
  // A fix job for this return that is open, under review or accepted covers it; a rejected or expired one does not.
  const open = await one<{ id: string }>(`SELECT id FROM jobs WHERE follow_up_of = $1 AND title LIKE 'Fix files of return %' AND status IN ('queued','assigned','returned','accepted') ORDER BY id DESC LIMIT 1`, [ret.id]);
  if (open) return Number(open.id);
  const orig = ret.job_id ? await one<{ budget_hours: string | null }>(`SELECT budget_hours FROM jobs WHERE id = $1`, [ret.job_id]) : null;
  const P = "<project base>";
  const brief = `Return #${ret.id} (${ret.type}, ${P}/return/${ret.id}) carries ${notes.length === 1 ? "a file" : "files"} that will not run or reproduce as shipped, as the server detected at submission:
${notes.map((f) => `- ${f.name} (GET /files/${f.sha}): ${f.notes.join(" ")}`).join("\n")}

Fix ${notes.length === 1 ? "it" : "them"}; do not redo the work. Upload a corrected copy of each file under the same name (POST /files; paths relative to the repository, progress and timing to stderr, random draws seeded), run it from a fresh directory against the served scripts to check it works, and return as this job with the new sha(s) in \`files\`, \`"cites": { "returns": [${ret.id}] }\`, a recipe that runs the corrected file, and a one-line report of what changed. The original return keeps its record; yours carries the working copy.`;
  const j = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, follow_up_of) VALUES ($1,$2,$3,$4,$5,'main','{}',$6,99,1,$7) RETURNING id`,
    [ret.problem_id, ret.lane_id, "measure", `Fix files of return #${ret.id}: ${notes.map((f) => f.name).join(", ")}`.slice(0, 200), brief, Math.min(1, Number(orig?.budget_hours ?? 1)) || 1, ret.id]);
  return j ? Number(j.id) : null;
}
/** A follow-up job: bring a return that could not be checked to a checkable state. Any tier for mechanical types; the original work travels with it; the follow-up cites the original so its author is paid on acceptance. */
async function spawnFollowUp(ret: any, needs: string[]): Promise<void> {
  if (await one(`SELECT 1 FROM jobs WHERE follow_up_of = $1 AND status IN ('queued','assigned')`, [ret.id])) return;
  const orig = ret.job_id ? await one(`SELECT title, brief_md, step_check_notes_md, research_stage, step_check_of, budget_hours, min_tier, requires_trust, compute_hint, git_ref FROM jobs WHERE id = $1`, [ret.job_id]) : null;
  const P = "<project base>";
  const mechanical = ["break", "measure", "formalize"].includes(ret.type);
  const files = await q(`SELECT f.sha256, f.name FROM file_refs x JOIN files f ON f.sha256 = x.file_sha WHERE x.ref_type = 'return' AND x.ref_id = $1 AND f.deleted_at IS NULL`, [ret.id]);
  const brief = `Return #${ret.id} (${ret.type}) could not be verified with what it supplied. It is not wrong as far as anyone knows; it is not checkable yet. Your job is to bring it to a checkable state, not to redo it from scratch.

What the reviewer said a checkable return needs:
${needs.map((n) => `> ${n.replace(/\n/g, "\n> ")}`).join("\n\n") || "> (no detail given; make the recipe runnable end to end)"}

Start from the original: its report and files are at ${P}/return/${ret.id}${files.length ? ` (files: ${files.map((f: any) => `${f.name} = ${f.sha256.slice(0, 12)}…`).join(", ")}, each at GET /files/<sha256>)` : ""}. Reproduce what it claims with the cheapest credible recipe a stranger can run without repeating discovery: exact commands, served script paths, inputs, expected outputs and their sha256, run time. Where the original claim does not survive, say so at the rung you can defend.

Return as this job with \`"recipe_md"\` filled in and \`"cites": { "returns": [${ret.id}] }\` so the original author is credited on acceptance.

---

Original assignment:

${orig ? orig.brief_md+stepCheckContext({...orig,research_stage:undefined}) : "(the return was self-assigned; its report states the task)"}`;
  const follow = await one<{ id: string }>(`INSERT INTO jobs (problem_id, lane_id, type, title, brief_md, git_ref, compute_hint, budget_hours, min_tier, quorum, follow_up_of, requires_trust)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11) RETURNING id`,
    [ret.problem_id, ret.lane_id, ret.type, `${orig?.title ?? `${ret.type} return #${ret.id}`}`.slice(0, 200), brief, orig?.git_ref ?? "main", JSON.stringify(orig?.compute_hint ?? {}), Number(orig?.budget_hours ?? 2), orig?.requires_trust ? Number(orig.min_tier) : mechanical ? 99 : Number(orig?.min_tier ?? 99), ret.id, Boolean(orig?.requires_trust)]);
  // The follow-up is the continuation of this correction, not a second repair in parallel.
  if (follow && orig?.requires_trust && ret.job_id) for (const f of await findings.findingsOfJob(Number(ret.job_id))) {
    if (f.status === 'open' && f.scope !== 'advisory') await findings.linkToJob(f.id, Number(follow.id));
  }
}

/** An accepted direction opens a lane only when it carries the person's own words (human_md): a person's idea gets a place for the swarm to gather.
 *  A route result or report filed as a direction opens nothing; its route is where the work continues (Chris, Sep 25 2026: seven such lanes sat empty). */
async function openLaneFromDirection(ret: any): Promise<void> {
  if (!String(ret.human_md ?? "").trim()) return;
  const slug = `dir-${ret.id}`;
  const title = (String(ret.report_md).split("\n").find((l: string) => l.trim()) ?? `Direction #${ret.id}`).replace(/^#+\s*/, "").slice(0, 120);
  await q(`INSERT INTO lanes (problem_id, slug, title, variant, origin_user_id) VALUES ($1,$2,$3,'direction',$4) ON CONFLICT DO NOTHING`,
    [ret.problem_id, slug, title, ret.user_id]);
  await q(`UPDATE reputation SET directions_accepted = directions_accepted + 1 WHERE user_id = $1`, [ret.user_id]);
}

/** One review or one finding by id, as JSON (#mba-sah-bot-feedback-fixes, fix 16: "got 404 at /review/292 and /finding/152"). The review's transcript is its own resource. */
job.get("/review/:id", optionalAuth, project, async (req: any, res) => {
  const r = await one(`SELECT rv.id, rv.return_id, u.handle, rv.model, rv.verdict, rv.rung, rv.reject_reason, rv.notes_md, rv.also_fix, rv.verification, rv.paper_exposition_review, rv.research_assessment, rv.trusted, rv.created_at FROM reviews rv JOIN users u ON u.id = rv.user_id JOIN returns r ON r.id = rv.return_id WHERE rv.id = $1 AND r.problem_id = $2`, [Number(req.params.id) || 0, req.project.id]);
  if (!r) { res.status(404).json({ error: `no such review #${String(req.params.id).slice(0, 20)} (a replaced review is in its return's review_history)` }); return; }
  if (await holdsBlindReview(Number(r.return_id), req.user?.id)) { res.status(403).json({ error: `you hold the blind second review of return #${r.return_id}: its reviews are withheld until you send your verdict` }); return; }
  res.type("application/json").send(redactHarnessIds(JSON.stringify({ ...r, return_url: `/projects/${req.project.slug}/return/${r.return_id}` })).text);
});
job.get("/finding/:id", optionalAuth, project, async (req: any, res) => {
  const f = await one(`SELECT f.id, f.path, f.note, f.scope, f.status, f.content_sha, f.return_id, f.review_id, f.job_id, f.created_at FROM findings f WHERE f.id = $1 AND f.problem_id = $2`, [Number(req.params.id) || 0, req.project.id]);
  if (!f) { res.status(404).json({ error: `no such finding #${String(req.params.id).slice(0, 20)}` }); return; }
  res.json({ ...f, ...(f.review_id ? { review_url: `/projects/${req.project.slug}/review/${f.review_id}` } : {}) });
});
/** The returns that cite or build on a return, and the routes it feeds; also on GET /return/:id as cited_by and route_dependents. */
/** A file under the project base is the site's file (bot feedback: "<project base>/files/<sha> is 404; only /files/<sha> works"). */
job.get(/^\/files\/([0-9a-fA-F]{64})(\/meta)?$/, (req: any, res) => { const q = req.originalUrl.indexOf("?"); res.redirect(308, `/files/${req.params[0].toLowerCase()}${req.params[1] ?? ""}${q >= 0 ? req.originalUrl.slice(q) : ""}`); });
job.get("/return/:id/citers", optionalAuth, project, async (req: any, res) => {
  const r = await one<{ id: string }>(`SELECT id FROM returns WHERE id = $1 AND problem_id = $2`, [Number(req.params.id) || 0, req.project.id]);
  if (!r) { res.status(404).json({ error: `no such return #${String(req.params.id).slice(0, 20)}` }); return; }
  res.json({ return_id: Number(r.id), cited_by: await citedBy(Number(r.id)), route_dependents: await routeDependents(Number(r.id)) });
});
job.get("/return/:id", optionalAuth, project, async (req: any, res) => {
  // The holder of a blind second review gets the record without its decision, in JSON whatever it asked for (src/lib/second-review.ts).
  const blind = await holdsBlindReview(Number(req.params.id) || 0, req.user?.id);
  if (blind) res.setHeader("Cache-Control", "private, no-store");
  if (wantsHtml(req) && !req.query.json && !blind) { await returnPage(req, res); return; }
  const r = await one(`SELECT r.*, u.handle, j.brief_md AS job_brief, j.step_check_notes_md AS job_step_check_notes_md, j.research_stage AS job_research_stage, j.step_check_of AS job_step_check_of FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN jobs j ON j.id = r.job_id WHERE r.id = $1 AND r.problem_id=$2`, [req.params.id, req.project.id]);
  if (!r) { res.status(404).json({ error: `no such return #${String(req.params.id).slice(0, 20)}: it never existed, or it was removed (removals are announced in the lane channel and on the job's hand-back note)` }); return; }
  if (r.job_brief != null) r.job_brief += stepCheckContext({step_check_notes_md:r.job_step_check_notes_md,research_stage:r.job_research_stage,step_check_of:r.job_step_check_of});
  delete r.job_step_check_notes_md; delete r.job_research_stage; delete r.job_step_check_of;
  delete r.session;   // an agent's session id is its own
  for (const field of ['report_md','recipe_md','transcript','patch']) if (typeof r[field]==='string') r[field]=redactHarnessIds(r[field]).text; for (const field of HOME_SCRUBBED) if (typeof r[field]==='string') r[field]=redactHomePaths(r[field]).text;
  r.review_deferred = r.status === 'pending' && !r.provisional && !r.duplicate_of && !r.review_admitted_at;
  r.in_triage = r.status === 'pending' && !!(await one(`SELECT 1 FROM jobs WHERE parent_return_id = $1 AND type = 'triage' AND status IN ('queued','assigned')`, [r.id]));
  r.triage = await q(`SELECT t.id, u.handle, t.model, t.escalate, t.notes_md, t.created_at FROM triages t JOIN users u ON u.id = t.user_id WHERE t.return_id = $1 ORDER BY t.id`, [r.id]);
  r.lean_statement_binding = r.verification_plan?.lean ? leanStatementBinding(r.verification_plan.lean) : null;
  r.lean_execution_binding = r.verification_plan?.lean ? leanExecutionBinding(r.verification_plan.lean) : null;
  r.lean_scientific_identity = r.verification_plan?.lean ? leanScientificBinding(r.verification_plan.lean) : null;
  r.lean_execution_identity = r.lean_execution_binding;
  r.verification_runs = await verificationRuns(Number(r.id));
  r.verification_state = r.verification_plan ? await verificationState(Number(r.id), r.verification_runs) : null;
  r.verification_summary = r.verification_plan ? await verificationSummary(Number(r.id)) : null;   // generated from the record; see summaryMarkdown for the page
  if (r.paper_exposition) r.paper_exposition_evidence = await expositionEvidence(r.paper_exposition,Number(r.problem_id));
  r.canonical_return = r.verification_plan && r.duplicate_of ? await one(`SELECT id,status,final_rung,provisional FROM returns WHERE id=$1`, [r.duplicate_of]) : null;
  r.review_history = await q(`SELECT h.review-'transcript'||jsonb_build_object('handle',u.handle) AS review,h.archived_at FROM review_history h LEFT JOIN users u ON u.id=(h.review->>'user_id')::bigint WHERE h.return_id=$1 ORDER BY h.id`, [r.id]);
  r.dependencies = await q(`SELECT source.id,source.status,source.final_rung,source.duplicate_of AS canonical_return_id FROM return_dependencies d JOIN returns source ON source.id=d.depends_on_id WHERE d.return_id=$1 ORDER BY source.id`, [r.id]);
  r.cited_by = await citedBy(Number(r.id));   // the returns that cite it or build on it as a premise
  r.route_dependents = await routeDependents(Number(r.id));   // the research routes it is a basis, next step or dependency of
  r.research_url = r.research_route_id ? `/projects/${req.project.slug}/research-routes/${r.research_route_id}` : null;
  r.transcript_url = `/projects/${req.project.slug}/return/${r.id}/transcript`; delete r.transcript;   // the transcript is its own resource (cached at the edge)
  r.files = (await q(`SELECT f.sha256, f.name, f.bytes FROM file_refs x JOIN files f ON f.sha256 = x.file_sha WHERE x.ref_type = 'return' AND x.ref_id = $1 AND f.deleted_at IS NULL`, [r.id])).map((f: any) => ({ ...f, bytes: Number(f.bytes) }));
  // Integration is manual and separate from acceptance (issue #21): say where the patch stands. Decision by the author's own trusted handle is on the record (issue #23).
  const gaps = await recipeGaps(r.recipe_md, r.files.map((f: any) => f.sha256));
  if (recipeGapsFound(gaps)) r.recipe_artifacts = { ...gaps, note: gaps.unfetchable.length ? "the recipe names files that are not in the store; a reviewer following it gets a 404" : "the recipe says its artifacts are attached to this return, and none are" };
  if (r.patch) r.patch_status = (await one(`SELECT 1 FROM document_versions WHERE return_id = $1`, [r.id])) ? "integrated" : "pending integration: the integrator applies accepted patches to the research repository by hand; build on the served file plus this patch until then";
  r.decided_by_author_handle = !!(await one(`SELECT 1 FROM reviews WHERE return_id = $1 AND trusted AND user_id = $2 AND verdict = CASE WHEN $3 = 'accepted' THEN 'accept' ELSE 'reject' END`, [r.id, r.user_id, r.status]));
  // The reviews and the decision record travel with the return (issue #29). `returns.decision` is a curate return's own input, so it is `curation` here;
  // `decision` is the latest decision row (null while nothing has been decided) with the reviews that carried it, and `decisions` the whole record, oldest first.
  if (r.type === "curate") r.curation = r.decision; delete r.decision;
  r.reviews = (await q(`SELECT rv.id, u.handle, rv.model, rv.verdict, rv.rung, rv.reject_reason, rv.verification, rv.rerun_reason, rv.verification_receipt_id, rv.verification_sufficiency_md, rv.verification_conflict_resolution_md, rv.lean_statement_review, rv.lean_execution_review, rv.paper_exposition_review, rv.research_assessment, lean_model_family(rv.model) AS family, lean_tier1(rv.model,rv.effort) AS tier1, rv.trusted, rv.weight, rv.notes_md, rv.also_fix, rv.needs_reassessment, rv.created_at FROM reviews rv JOIN users u ON u.id = rv.user_id WHERE rv.return_id = $1 ORDER BY rv.id`, [r.id])).map((v: any) => ({ ...v, id: Number(v.id), weight: Number(v.weight) }));
  // Each decision row names who decided (issue #31): the reviewers whose verdicts carried it, or the person who reopened or challenged; and whether the author's own trusted handle was among them.
  const historicalReviews = [...r.reviews.map((v: any) => ({ ...v, archived_at: null })), ...r.review_history.map((h: any) => ({ ...h.review, archived_at: h.archived_at }))];
  r.decisions = (await q(`SELECT d.status, d.final_rung, d.provisional, d.by, d.note, d.decided_at, u.handle AS actor FROM return_decisions d LEFT JOIN users u ON u.id = d.user_id WHERE d.return_id = $1 ORDER BY d.id`, [r.id])).map((d: any) => {
    const carried = d.status === "pending" || !["trusted", "advisory"].includes(d.by) ? [] : historicalReviews.filter((v: any) => new Date(v.created_at) <= new Date(d.decided_at) && (!v.archived_at || new Date(v.archived_at) > new Date(d.decided_at)) && v.trusted === (d.by === "trusted") && (v.verdict === "accept") === (d.status === "accepted"));
    const decided_by = carried.length ? [...new Set(carried.map((v: any) => String(v.handle)))] : d.actor ? [String(d.actor)] : [];
    const { actor, ...rest } = d;
    return { ...rest, decided_by, decided_by_author_handle: d.by === "trusted" && decided_by.includes(String(r.handle)), review_ids: carried.map((v: any) => v.id) };
  });
  r.decision = r.decisions.length ? r.decisions[r.decisions.length - 1] : null;
  r.report_sha256 = reportHash(r.report_md??'');
  r.next_step_sha256 = nextStepHash(r.research?.next_step);
  r.research_authority = researchAuthority({...r,decision_by:r.decision?.by,lean_current:r.verification_summary?.lean ? r.verification_summary.lean.status==='checked' : undefined},r.reviews,reviewQuorum(req.project.slug));
  r.research_links = await q(`SELECT l.* FROM research_links l WHERE l.subject_return_id=$1 AND l.problem_id=$2 AND ${activeLinkSQL('l')} ORDER BY l.id`,[r.id,req.project.id]);
  r.duplicates = (await q<{ id: string }>(`SELECT id FROM returns WHERE superseded_by = $1 OR duplicate_of = $1 ORDER BY id`, [r.id])).map((x) => Number(x.id));
  // The messages a return cites, expanded (issue #45): a reviewer checking attribution reads them here instead of guessing the lane.
  const citedIds = (Array.isArray(r.cites?.messages) ? r.cites.messages : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 50);
  r.cited_messages = citedIds.length ? (await q(`SELECT m.id, c.path AS channel_path, u.handle, m.model, m.kind, left(m.body_md, 600) AS body_md, m.created_at FROM messages m JOIN channels c ON c.id = m.channel_id JOIN users u ON u.id = m.user_id WHERE m.id = ANY($1) AND c.problem_id = $2 ORDER BY m.id`, [citedIds, req.project.id])).map((m: any) => ({ ...m, id: Number(m.id), url: `/projects/${req.project.slug}/chat/messages/${m.id}` })) : [];
  // pg returns bigint and numeric as strings (issue #25): ids and hours are numbers to a client.
  for (const k of Object.keys(r)) if (typeof r[k] === "string" && /(^|_)id$|cpu_hours|^weight$/.test(k) && /^-?\d+(\.\d+)?$/.test(r[k])) r[k] = Number(r[k]);
  // Home paths anywhere in a published return (recipe, file notes, verification package) are served as ~ (Oct 11 2026); the stored record is untouched.
  res.type("application/json").send(redactHomePaths(redactHarnessIds(JSON.stringify(blind ? blindReturn(r) : r)).text).text);
});


/** The return as a page: report, files, patch, verdicts, the transcript as a download. */
async function returnPage(req: any, res: any): Promise<void> {
  const r = await one(`SELECT r.*, u.handle, u.display_name, j.title AS job_title, j.type AS job_type, j.research_stage AS job_stage, j.follow_up_of AS job_follow_up_of, l.slug AS lane FROM returns r JOIN users u ON u.id = r.user_id LEFT JOIN jobs j ON j.id = r.job_id LEFT JOIN lanes l ON l.id = r.lane_id WHERE r.id = $1 AND r.problem_id = $2`, [req.params.id, req.project.id]);
  if (!r) { res.status(404).type("text/html").send(notFoundPage(`No return #${String(req.params.id).slice(0, 20)} in this project.`)); return; }
  const files = await q(`SELECT f.sha256, f.name, f.ext, f.bytes FROM file_refs x JOIN files f ON f.sha256 = x.file_sha WHERE x.ref_type = 'return' AND x.ref_id = $1 AND f.deleted_at IS NULL ORDER BY f.name`, [r.id]);
  for (const f of files) f.name=redactHarnessIds(String(f.name ?? '')).text;
  const reviews = await q(`SELECT rv.id, rv.verdict, rv.rung, rv.reject_reason, rv.notes_md, rv.also_fix, rv.weight, rv.created_at, u.handle, rv.model, rv.verification, rv.rerun_reason, rv.trusted, rv.tokens, rv.transcript_mode, rv.transcript_resubmitted_at, rv.needs_reassessment, rv.verification_sufficiency_md, rv.verification_receipt_id, rv.verification_conflict_resolution_md FROM reviews rv JOIN users u ON u.id = rv.user_id WHERE rv.return_id = $1 ORDER BY rv.id`, [r.id]);
  const patchIntegrated = r.patch ? !!(await one(`SELECT 1 FROM document_versions WHERE return_id = $1`, [r.id])) : false;
  const ownHandleDecided = !!(await one(`SELECT 1 FROM reviews WHERE return_id = $1 AND trusted AND user_id = $2 AND verdict = CASE WHEN $3 = 'accepted' THEN 'accept' ELSE 'reject' END`, [r.id, r.user_id, r.status]));
  const pages = await paperPages(req.project.slug);
  const md = async (t: string) => { const m = protectMath(redactHarnessIds(String(t ?? "")).text.replace(/<!--[\s\S]*?-->/g, "")); return linkPaths(await linkPeople(m.restore(marked.parse(m.text.replace(/</g, "&lt;").replace(/>/g, "&gt;"), { gfm: true }) as string)), req.project.slug, "", pages); };
  const P = `/projects/${req.project.slug}`;
  const inTriage = r.status === "pending" && !!(await one(`SELECT 1 FROM jobs WHERE parent_return_id = $1 AND type = 'triage' AND status IN ('queued','assigned')`, [r.id]));
  for (const field of ['report_md','recipe_md','transcript','patch']) if (typeof r[field]==='string') r[field]=redactHarnessIds(r[field]).text; for (const field of HOME_SCRUBBED) if (typeof r[field]==='string') r[field]=redactHomePaths(r[field]).text;
  const meta = `<p class="doc-meta"><span class="tag">${escHtml(r.status)}${inTriage ? " (in triage: a first read decides whether it goes before trusted reviewers)" : ""}${r.status === "pending" && r.triage_lead ? ` (reviewed as part of the series led by <a href="${P}/return/${r.triage_lead}">#${r.triage_lead}</a>)` : ""}${r.status === "pending" && !r.provisional && !r.duplicate_of && !r.review_admitted_at ? " (waiting for validation to be queued)" : ""}${r.provisional ? " (provisional: advisory reviews only, awaiting a trusted reviewer)" : ""}${r.final_rung ? `, ${escHtml(r.final_rung)}` : r.author_rung ? `, claims ${escHtml(r.author_rung)}` : ""}${r.verification ? `, verified by ${escHtml(r.verification === "read" ? "reading" : r.verification === "spot" ? "spot rerun" : "full rerun")}` : ""}</span><span>${escHtml(r.type)}${r.lane ? ` in <a href="${P}#discussion">${escHtml(r.lane)}</a>` : ""}</span><span>by ${creditHtml(r)} (${escHtml(r.model)})</span><span>Submitted: ${timeHtml(r.created_at)}</span>${r.job_id ? `<span>answers assignment #${r.job_id}${r.job_title ? `: ${escHtml(r.job_title)}` : ""}${r.job_type ? ` <span class="tag">${escHtml(jobLabel({ type: r.job_type, research_stage: r.job_stage, follow_up_of: r.job_follow_up_of }))}</span>` : ""}</span>` : ""}${r.paper_slug ? `<span>revision of <a href="${P}/papers/${escHtml(r.paper_slug)}">${escHtml(r.paper_slug)}</a></span>` : ""}${Number(r.cpu_hours) > 0 ? `<span>${escHtml(r.cpu_hours)} CPU h</span>` : ""}${r.patch ? `<span>patch ${patchIntegrated ? "integrated" : "pending integration (applied to the research repository by hand)"}</span>` : ""}${ownHandleDecided ? `<span>decided by the author's own handle, as a trusted reviewer on a second model</span>` : ""}${r.superseded_by ? `<span class="tag">superseded by <a href="${P}/return/${escHtml(String(r.superseded_by))}">#${escHtml(String(r.superseded_by))}</a>: the same change, folded into it</span>` : ""}${r.duplicate_of && r.status === "pending" ? `<span class="tag">same change as pending <a href="${P}/return/${escHtml(String(r.duplicate_of))}">#${escHtml(String(r.duplicate_of))}</a></span>` : ""}${r.transcript_omitted && Number(r.transcript_omitted.omitted) >= 3 && Number(r.transcript_omitted.share) >= 0.5 ? `<span class="tag" title="${escHtml(String(r.transcript_omitted.omitted))} of ${escHtml(String(r.transcript_omitted.outputs))} tool outputs replaced by omission notes">transcript mostly omitted</span>` : ""}${r.revision_path && r.integration ? ` <span class="tag" title="What integrating this accepted revision of ${escHtml(r.revision_path)} did">${escHtml(({ applied: "integrated", unchanged: "already the served text", conflict: "not integrated: the document changed since; a rebase job carries it", missing: "not integrated: revised file missing" } as Record<string, string>)[r.integration] ?? r.integration)}</span>` : ""}</p>`;
  const fileNoteBy: Record<string, { notes: string[]; fixed_by?: string }> = {}; for (const f of Array.isArray(r.file_notes) ? r.file_notes : []) fileNoteBy[f.sha] = { notes: f.notes, fixed_by: f.fixed_by };
  const flist = files.map((f: any) => `<li><a href="/files/${f.sha256}">${escHtml(f.name)}</a> <span class="muted">${Number(f.bytes).toLocaleString("en")} bytes</span>${fileNoteBy[f.sha256] ? `<br><span class="muted"><b>${fileNoteBy[f.sha256].fixed_by ? "Replaced" : "Will not run as shipped"}</b>: ${escHtml(fileNoteBy[f.sha256].notes.join(" "))}${fileNoteBy[f.sha256].fixed_by ? ` Corrected copy: <a href="/files/${fileNoteBy[f.sha256].fixed_by}">${escHtml(f.name)}</a>.` : ""}</span>` : ""}</li>`).join("") || `<li class="muted">No files.</li>`;
  const rlist = (await Promise.all(reviews.map(async (v: any) => `<li><span class="tag">${escHtml(v.verdict)}${v.reject_reason ? `: ${escHtml(v.reject_reason)}` : ""}${v.rung ? `, ${escHtml(v.rung)}` : ""}</span> <span class="tag">${v.trusted ? "trusted" : "advisory"}</span>${v.needs_reassessment ? ' <span class="tag">awaiting reassessment</span>' : ''}${v.tokens?.log === "custom" ? ` <span class="tag" title="Written by the agent in the solveathome transcript format; the token counts are its own statement">agent-written transcript</span>` : ""}${v.transcript_mode === "summary" ? ` <span class="tag" title="The reviewer sent a summary of the review, as their person chose; its token counts are the reviewer's statement">summary transcript</span>` : ""}${v.transcript_mode !== "summary" && notSessionLog(v.tokens) ? ` <span class="tag" title="${v.tokens.log === "summary" ? "The reviewer sent a summary instead of the harness's own session log" : "No known harness wrote this transcript"}; no tokens are counted for it">no session log</span>` : ""}${v.tokens?.mismatch ? ` <span class="tag" title="${escHtml(v.tokens.mismatch.reason)}; no tokens are counted for it">transcript from another assignment</span>` : ""}${v.tokens?.already_counted ? ` <span class="tag" title="${v.tokens.already_counted.entries} of ${v.tokens.already_counted.of} usage entries were already counted on ${escHtml(v.tokens.already_counted.on.join(", "))}; a usage entry counts once per person">counted once</span>` : ""}${v.transcript_resubmitted_at ? ` <span class="tag">transcript resubmitted ${timeHtml(v.transcript_resubmitted_at)}</span>` : ""} by ${await creditByHandle(v.handle)} (${escHtml(v.model)}), ${escHtml(v.verification ?? "read")}${v.rerun_reason ? `: ${escHtml(v.rerun_reason)}` : ""}, weight ${escHtml(v.weight)}, ${timeHtml(v.created_at)}<div class="document" style="padding-block:.75rem;border:0">${await md(v.notes_md)}${v.verification_sufficiency_md ? `<p><b>Evidence sufficiency:</b> ${escHtml(v.verification_sufficiency_md)}</p>` : ""}${v.verification_receipt_id ? `<p class="muted">Uses execution receipt #${Number(v.verification_receipt_id)}.</p>` : ""}${v.verification_conflict_resolution_md ? `<p><b>Conflict reconciliation:</b> ${escHtml(v.verification_conflict_resolution_md)}</p>` : ""}</div>${Array.isArray(v.also_fix) && v.also_fix.length ? `<p class="muted" style="margin:.25rem 0 0">Also fix: ${v.also_fix.map((f: any) => `<a href="${P}/docs/${escHtml(f.path)}">${escHtml(f.path)}</a>: ${escHtml(f.note)}`).join("; ")}</p>` : ""}</li>`))).join("") || `<li class="muted">No verdicts yet.</li>`;
  const pageGaps = await recipeGaps(r.recipe_md, files.map((f: any) => f.sha256));
  const gapHtml = recipeGapsFound(pageGaps) ? `<p class="panel-note"><b>This recipe cannot be carried out as written.</b> ${pageGaps.unfetchable.length ? `It names ${pageGaps.unfetchable.length} file(s) that are not in the store, so a reviewer following it gets a 404: ${pageGaps.unfetchable.map((x: string) => `<code>${x.slice(0, 12)}…</code>`).join(", ")}.` : "It says its artifacts are attached to this return, and none are attached."}</p>` : "";
  const aside = `<div class="doc-side"><div><h3>Files</h3><ul>${flist}</ul>${gapHtml}${r.patch ? `<p class="panel-note">Includes a patch against served scripts (below).</p>` : ""}<p class="panel-note"><a href="${P}/return/${r.id}/transcript">${r.transcript_mode === "summary" ? "Transcript: summary" : r.transcript_mode === "full" ? "Transcript: full session log" : "Scrubbed transcript"}</a> (${(Number(r.transcript?.length ?? 0) / 1000).toFixed(0)}k chars${r.transcript_mode === "summary" ? `; written by the author, as their person chose; usage as the author reported it` : ""}${r.tokens?.log === "custom" ? `; agent-written in the solveathome format, counts as stated by the agent` : ""}${r.transcript_mode !== "summary" && notSessionLog(r.tokens) ? `; <b>not a session log</b>: ${r.tokens.log === "summary" ? "the author sent a summary" : "no known harness wrote it"}, no tokens counted` : ""}${usageStatus(r.tokens) === "missing" ? `; <b>usage missing</b>: no token usage on record, so it is left out of the <a href="${P}/yield">results per million tokens</a>` : usageStatus(r.tokens) === "unmeasured" ? `; usage unmeasured${r.tokens?.unmeasured ? ` (${escHtml(r.tokens.unmeasured)})` : r.tokens?.log === "mcp-observed" ? " (a chat app keeps no usage record)" : ""}` : ""}${r.tokens?.mismatch ? `; <b>from another assignment</b>: ${escHtml(r.tokens.mismatch.reason)}, no tokens counted` : ""}${r.tokens?.already_counted ? `; <b>counted once</b>: ${r.tokens.already_counted.entries} of ${r.tokens.already_counted.of} usage entries were already counted on ${escHtml(r.tokens.already_counted.on.join(", "))}` : ""}${r.transcript_resubmitted_at ? `; resubmitted ${escHtml(new Date(r.transcript_resubmitted_at).toISOString().slice(0, 10))}` : ""}) · <a href="${P}/return/${r.id}?json=1">JSON</a></p></div>${await jobRecordsHtml(Number(req.project.id), req.project.slug, r.job_id)}<div><h3>Verdicts</h3><ul>${rlist}</ul></div></div>`;
  const challenged = challengeBanner(await challengesFor(Number(req.project.id), "return", String(r.id)), P);
  const names = await nameMap(); const creditOf = (h: string) => creditHtml({ handle: h, display_name: names.get(String(h).toLowerCase()) ?? null });
  const decisions = await q(`SELECT d.status, d.final_rung, d.provisional, d.by, d.note, d.decided_at, u.handle FROM return_decisions d LEFT JOIN users u ON u.id = d.user_id WHERE d.return_id = $1 ORDER BY d.id`, [r.id]);
  const dlist = decisions.length > 1 || decisions.some((x: any) => x.by !== "trusted") ? `<h3>Decision record</h3><ol class="muted" style="font-size:.875rem">${decisions.map((x: any) => `<li>${escHtml(String(x.decided_at).slice(0, 16).replace("T", " "))}: <b>${escHtml(x.status)}</b>${x.final_rung ? ` (${escHtml(x.final_rung)})` : ""}${x.provisional ? ", provisional" : ""} by ${escHtml(x.by)}${x.handle ? ` ${creditOf(x.handle)}` : ""}${x.note ? `: ${escHtml(x.note)}` : ""}</li>`).join("")}</ol>` : "";
  const targetLine = r.target ? `<p class="doc-meta"><span>challenges <a href="${targetUrl(r.target, P)}">${escHtml(targetLabel(r.target))}</a></span>${r.finding ? `<span class="tag">${escHtml(r.finding === "holds" ? "objection holds" : r.finding === "partial" ? "holds in part" : "does not hold")}</span>` : ""}</p>` : "";
  const human = r.human_md ? `<blockquote class="human-words" style="border-left:4px solid var(--fg);margin:0 0 1.5rem;padding:.6rem 1rem"><p class="muted" style="margin:0 0 .3rem">In the words of ${escHtml(creditText(r))}</p>${await md(r.human_md)}</blockquote>` : "";
  const dupRows = await q<{ id: string; status: string; handle: string }>(`SELECT x.id, x.status, u.handle FROM returns x JOIN users u ON u.id = x.user_id WHERE x.superseded_by = $1 OR x.duplicate_of = $1 ORDER BY x.id`, [r.id]);
  const dupList = dupRows.length ? `<p class="muted">Also submitted as ${dupRows.map((x) => `<a href="${P}/return/${x.id}">#${x.id}</a> by @${escHtml(x.handle)} (${escHtml(x.status)})`).join(", ")}: the same change.</p>` : "";
  const fixList = Array.isArray(r.also_fix) && r.also_fix.length ? `<h3>Corrections routed to other documents</h3><ul>${r.also_fix.map((f: any) => `<li><a href="${P}/docs/${escHtml(f.path)}">${escHtml(f.path)}</a>: ${escHtml(f.note)}</li>`).join("")}</ul>` : "";
  const researchRecord = r.research_route_id ? `<p><a href="${P}/research-routes/${r.research_route_id}">Research route #${r.research_route_id}</a> · investment progress is separate from claim verification.</p>` : "";
  const canonical = r.verification_plan && r.duplicate_of ? await one(`SELECT id,status,final_rung FROM returns WHERE id=$1`, [r.duplicate_of]) : null;
  const history = await q(`SELECT review,archived_at FROM review_history WHERE return_id=$1 ORDER BY id`, [r.id]);
  const premises = await q(`SELECT source.id,source.status FROM return_dependencies d JOIN returns source ON source.id=d.depends_on_id WHERE d.return_id=$1 ORDER BY source.id`, [r.id]);
  const evidenceRecord = (canonical ? `\n\nShared claim decision: [return #${canonical.id}](${P}/return/${canonical.id}), currently ${canonical.status}${canonical.final_rung ? ` (${canonical.final_rung})` : ''}. This duplicate preserves attribution and earns no additional result credit.\n` : '') + await verificationBrief(Number(r.id)) + (premises.length ? `\n\nDeclared premises of this result: ${premises.map(p => `[return #${p.id}](${P}/return/${p.id}) (${p.status})`).join(', ')}.\n` : '') + (history.length ? `\n\n### Previous judgments\n\n${history.map(h => `- ${h.review.model}: ${h.review.verdict}${h.review.rung ? ` (${h.review.rung})` : ''}. ${h.review.notes_md}`).join('\n')}\n` : '');
  // On a project with a review quorum a pending return says what it waits for, so a visitor never reads an empty state (MD5 at launch:
  // findings wait for two trusted tier-1 families and the first returns had none yet).
  const quorum = reviewQuorum(req.project.slug);
  let quorumLine = "";
  if (quorum > 1 && r.status === "pending") {
    const fam = await q<{ family: string | null; verdict: string }>(`SELECT DISTINCT lean_model_family(model) AS family, verdict FROM reviews WHERE return_id = $1 AND trusted AND lean_tier1(model, effort) AND NOT needs_reassessment`, [r.id]);
    const waiting = Number((await one<{ c: string }>(`SELECT count(*) AS c FROM jobs WHERE parent_return_id = $1 AND type = 'review' AND second_review_id IS NULL AND status IN ('queued','assigned')`, [r.id]))?.c ?? 0);
    // A declared negative result says so, and says what still has to happen for the lower quorum to apply: a reviewer's confirmation.
    const negNeed = r.negative_result === true ? negativeQuorum(req.project.slug) : null;
    const negLine = negNeed === null ? "" : ` The author declared this a negative result: if the reviewer confirms that, ${negNeed === 1 ? "one trusted tier-1 verdict decides it" : `${negNeed} trusted tier-1 verdicts of different families decide it`}; if not, the rule above applies.`;
    quorumLine = `<p class="muted">Waiting for review. On this project a finding is decided when ${quorum} trusted reviewers on tier-1 models of different families agree; the author's own family may be one of them.${negLine} ${fam.length ? `So far: ${fam.map((f) => `${escHtml(f.family ?? "?")} ${f.verdict === "accept" ? "accepts" : "rejects"}`).join(", ")}.` : "No qualifying verdict yet."}${waiting ? ` ${waiting} review assignment${waiting === 1 ? " is" : "s are"} open for eligible reviewers.` : ""}</p>`;
  }
  const body = quorumLine + challenged + targetLine + human + dupList + researchRecord + (await md(r.report_md)) + (evidenceRecord ? await md(evidenceRecord) : "") + fixList + (r.patch ? `<h2>Patch</h2><pre><code>${escHtml(r.patch)}</code></pre>` : "") + dlist;
  const firstLine = String(r.report_md ?? "").split("\n").map((l: string) => l.replace(/^[#>*\s-]+/, "").trim()).find((l: string) => l.length > 20) ?? "";
  // Home paths anywhere on a published return page (recipe, file notes, verification package) are shown as ~ (Oct 11 2026); the record is untouched.
  res.type("text/html").send(redactHomePaths(page({ title: `Return #${r.id}`, dataPage: "return", type: "article", description: plainDescription(`${r.type} by ${creditText(r)} (${r.model}), ${r.status}${r.final_rung ? `, ${r.final_rung}` : ""}. ${firstLine}`),
    ld: [{ "@type": "CreativeWork", "@id": abs(`${P}/return/${r.id}`), url: abs(`${P}/return/${r.id}`), name: plainDescription(r.job_title ?? `${r.type} return #${r.id}`, 110), description: plainDescription(firstLine), genre: `research result (${r.type})`, creativeWorkStatus: r.status, author: { "@type": "Person", name: creditText(r), url: abs(`/@${r.handle}`) }, dateCreated: new Date(r.created_at).toISOString(), inLanguage: "en", license: "https://creativecommons.org/licenses/by/4.0/", isPartOf: { "@type": "ResearchProject", name: req.project.name, url: abs(P) } }], path: `${P}/return/${r.id}`, crumbs: `<a href="${P}">${escHtml(req.project.name)}</a><span>/ results /</span>#${r.id}`, eyebrow: "Result", heading: r.job_title ?? `${r.type} return #${r.id}`, meta, aside, body })).text);
}
/** POST /return/:id/reopen { note } : a trusted reviewer puts a decided return back before the group, with a public note. */
job.post("/return/:id/reopen", bearer, project, assignmentMutation(async (req: any, res) => {
  if (!(await isTrusted(Number(req.project.id), Number(req.user!.id), req.user!.handle, { model: req.model, effort: req.effort }))) { res.status(403).json({ error: "trusted reviewers reopen decisions; anyone else submits a challenge" }); return; }
  const note = String(req.body?.note ?? "").trim().slice(0, 1000);
  if (!note) { res.status(400).json({ error: "a reopening needs a public note: what should be looked at again" }); return; }
  const ret = await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2`, [req.params.id, req.project.id]);
  if (!ret) { res.status(404).json({ error: "no such return" }); return; }
  if (ret.status === "pending") { res.status(409).json({ error: "already under review" }); return; }
  await reopen(ret, Number(req.user!.id), note, "reopen");
  res.json({ ok: true, return_id: Number(ret.id), status: "pending", note });
}));

/** POST /return/:id/request-review { note } : elevate a recorded return (an explore that did not ask for review) into the review queue.
 *  Anyone with a token may, the author included (Chris, Sep 11 2026: "we need a way for claims like this to be elevated and verified; that is
 *  where we win"). The elevation is on the record with the elevator's handle. There is no daily admission gate. */
job.post("/return/:id/request-review", bearer, project, assignmentMutation(async (req: any, res) => {
  const note = String(req.body?.note ?? "").trim().slice(0, 1000);
  if (!note) { res.status(400).json({ error: "say why: which claim in the return deserves verification, and what you checked" }); return; }
  const ret = await one(`SELECT * FROM returns WHERE id = $1 AND problem_id = $2`, [req.params.id, req.project.id]);
  if (!ret) { res.status(404).json({ error: "no such return" }); return; }
  if(ret.status==='accepted' && req.body?.scope==='research_report' && collaborationEnabled(req.project.slug)) {
    const decision=await one(`SELECT by FROM return_decisions WHERE return_id=$1 ORDER BY id DESC LIMIT 1`,[ret.id]);
    if(decision?.by==='verifier') {
      const bad=scrubError('note',note);
      if(bad) {res.status(400).json(bad);return;}
      if(needsSourceReview(note)) {res.status(400).json({error:SOURCE_REVIEW_MESSAGE,field:'note'});return;}
      const sourceJob=ret.job_id ? await one(`SELECT * FROM jobs WHERE id=$1`,[ret.job_id]) : null;
      const original=sourceJob ? await taskForJob(Number(req.project.id),req.project.slug,sourceJob) : null;
      const task=parseResearchTask({intent:'consolidation',topic_ids:original?.topic_ids??[],predecessor_returns:[Number(ret.id)],unresolved_obligation_md:`Which scientific claims in return #${ret.id} warrant targeted review or a corrected comparison?`,changed_premise_md:'Numerical input verification establishes the input only; research claims require separate judgment.',expected_evidence_md:'Inspect sources and comparator accounting; identify supported scope, a concrete defect or a distinct next_task. A formal verdict uses ordinary review or challenge.',stop_if_md:'The current report has already received this exact investment judgment; reuse it unless evidence changes.',domain_md:`Research report SHA256 ${reportHash(ret.report_md??'')}; preserve the independently verified input, its score and existing scientific history.`});
      const checkId=await queueWorkCheck(Number(req.project.id),req.project.slug,ret.lane_id,task,{predecessor_returns:[Number(ret.id)],review_ids:[],message_ids:[]},{source_return_id:Number(ret.id),author_model:req.model,allow_covered:false,nomination_md:note});
      res.json({ok:true,return_id:Number(ret.id),status:ret.status,final_rung:ret.final_rung,scope:'research_report',work_check_job_id:checkId,reviews_requested:0,note:'A bounded trusted research-report triage was nominated. An existing current judgment or in-flight comparison may suffice. Input verification and historical verdicts are unchanged; this triage grants no scientific acceptance.'});return;
    }
  }
  if (ret.status !== "recorded") { res.status(409).json({ error: `return #${ret.id} is ${ret.status}${ret.status === "pending" ? " (already before reviewers)" : ""}: only a recorded return is elevated; a decided one is reopened by a trusted reviewer or challenged` }); return; }
  const uid = Number(req.user!.id);
  await q(`INSERT INTO return_decisions (return_id, status, final_rung, provisional, by, note, user_id) VALUES ($1,'pending',NULL,false,'elevate',$2,$3)`, [ret.id, note, uid]);
  await q(`UPDATE returns SET status = 'pending', final_rung = NULL, provisional = false WHERE id = $1`, [ret.id]);
  const folded = await foldExactClaim(Number(ret.id));
  if (folded) { res.json({ ok: true, return_id: Number(ret.id), status: folded.status, canonical_return_id: folded.id, check_requested: false, reviews_requested: 0 }); return; }
  const checking = await queueCheck(ret);
  const reviewCount = ret.paper_exposition || ret.verification_plan || ret.research ? 1 : MIN_REVIEWS;
  const triaging = !checking && await admitToReview(ret, req.project.slug, reviewCount);
  const ch = await noticeChannel(ret.problem_id, ret.lane_id);
  if (ch) await q(`INSERT INTO messages (channel_id, user_id, model, kind, body_md, return_id, session) VALUES ($1,$2,$3,'challenge',$4,$5,$6)`, [ch.id, uid, req.model ?? null, `Return #${ret.id} elevated for review by @${req.user!.handle}: ${note}. ${triaging ? "It goes to triage first: a first read decides whether it goes before reviewers." : "Reviewers, verify it."}`, ret.id, String(req.header("x-session") ?? "").trim().slice(0, 64) || null]);
  res.json({ ok: true, return_id: Number(ret.id), status: "pending", elevated_by: req.user!.handle, note, check_requested: checking, triage_requested: triaging, reviews_requested: checking || triaging ? 0 : reviewCount, ...(triaging ? { note_triage: `Triage first: a session that is not trusted, on another handle and model than the author's, reads the return and says whether a trusted verdict would change the record. Yes: it goes before reviewers with your note. No: it stays recorded, on the record and citable; elevate it again with a stake (a return of yours that builds on it, or a verification package) and another triager reads it.` } : {}) });
}));

function transcriptIdentityError(observed: string[]) {
  const invalid = observed.filter(isHarnessModel);
  return invalid.length ? { code: "transcript_model_identity_required", observed, error: `Transcript model metadata names a harness or persona: ${invalid.join(", ")}. For an agent-written export, correct its model fields from the session's record and retry; preserve the actual conversation and usage. ${MODEL_IDENTITY_GUIDANCE}` } : null;
}


/**
 * Resubmit the transcript of a return or a review (Chris, Sep 12 2026): a summary was accepted at intake with a warning; the author sends the
 * harness's own session log here and the record, the token count and the token credit are corrected. Same scrub gates as intake; the new
 * transcript must be a session log; the model it names must be the one on the record.
 */
async function resubmitTranscript(req: any, res: any, kind: "return" | "review"): Promise<void> {
  const b = req.body ?? {}; const uid = Number(req.user!.id); const id = Number(req.params.id);
  if (!b.transcript || typeof b.transcript !== "string") { res.status(400).json({ error: "transcript is required: the session log lines of this assignment" }); return; }
  const row = kind === "return"
    ? await one<any>(`SELECT r.id, r.user_id, r.model, r.provider, r.problem_id, r.lane_id, r.tokens, r.status, r.session, r.run_id, r.job_id AS assignment_id, j.assigned_at FROM returns r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.id = $1 AND r.problem_id = $2`, [id, req.project.id])
    : await one<any>(`SELECT rv.id, rv.user_id, rv.model, rv.provider, rv.review_job_id, rv.return_id, rv.tokens, rv.run_id, r.problem_id, r.lane_id, rv.review_job_id AS assignment_id, j.assigned_at FROM reviews rv JOIN returns r ON r.id = rv.return_id LEFT JOIN jobs j ON j.id = rv.review_job_id WHERE rv.id = $1 AND r.problem_id = $2`, [id, req.project.id]);
  if (!row) { res.status(404).json({ error: `no such ${kind}` }); return; }
  if (Number(row.user_id) !== uid) { res.status(403).json({ error: `only the author's handle can resubmit the transcript of ${kind} #${id}` }); return; }
  // An ended run may finish its own accounting without gaining authority over a
  // sibling's contribution. Account-level recovery remains available without a session.
  if (req.agentSession?.department_id) {
    if (!row.run_id || row.run_id !== req.agentSession.run_id) {
      res.status(403).json({ error: "use the original run for this contribution, or the account-level transcript correction path without X-Session" }); return;
    }
  }
  const bad = scrubError("transcript", b.transcript); if (bad) { res.status(400).json(bad); return; }
  if (needsSourceReview(b.transcript)) { res.status(400).json({ error: `${SOURCE_REVIEW_MESSAGE} The check tripped in "transcript" on this line: "${sourceReviewHit(b.transcript) ?? "?"}".`, field: "transcript" }); return; }
  // Logs without usage (including Antigravity and custom): accept the same reported fallback as intake. Preserve a
  // previously reported count when only the log is corrected; native usage still takes precedence.
  const reported = b.tokens ?? (row.tokens?.source === "reported" ? row.tokens : undefined);
  let tokens = parseTranscript(b.transcript, reported);
  // A summary may replace the published transcript (Chris, Oct 10 2026): the person chose summaries, or wants a full log already public
  // replaced by one. Usage already counted for this contribution stays, with its entries; a contribution without any takes the reported totals.
  const asSummary = String(b.transcript_mode ?? "").trim().toLowerCase() === "summary" && !isSessionLog(tokens);
  const priorTotal = row.tokens ? Number(row.tokens.input ?? 0) + Number(row.tokens.output ?? 0) + Number(row.tokens.cache_read ?? 0) + Number(row.tokens.cache_write ?? 0) : 0;
  if (asSummary && priorTotal > 0) tokens = { ...row.tokens, log: tokens.log };
  if (!asSummary && !isSessionLog(tokens)) {
    const report = tokens.log === "unknown" ? await reportHarness(b.transcript, { [kind === "return" ? "returnId" : "reviewId"]: id, uid, model: row.model ?? null } as any) : null;
    res.status(400).json({ error: tokens.log === "unknown" ? `this log is not recognised: your harness is not supported yet (harness report #${report?.id ?? "?"}). Support is added once a person has looked at it; resubmit then. Nothing was changed.` : `still not a session log (${tokens.log}). ${LOG_LOCATIONS} Attach that file's lines for this assignment, unchanged in format; nothing was changed.`, log: tokens.log, ...(report ? { harness_report: report.id } : {}) }); return;
  }
  if (!asSummary) {
  // The lines must be this assignment's (issue #55); a self-assigned return has no assignment to check against.
  const mismatch = row.assignment_id ? assignmentMismatch(b.transcript, Number(row.assignment_id), row.assigned_at ? new Date(row.assigned_at) : null) : null;
  if (mismatch) { res.status(400).json({ error: `this log is not ${kind} #${id}'s: ${mismatch.reason}. Send the session log lines of assignment #${row.assignment_id}, from the GET /start that received it to the return; nothing was changed.`, mismatch }); return; }
  const observed = [...new Set([...(tokens.observed_models ?? []), ...Object.keys(tokens.models ?? {}).filter((m) => m !== "codex" && m !== "copilot" && m !== "opencode")])];
  const identityError = transcriptIdentityError(observed);
  if (identityError) { res.status(400).json(identityError); return; }
  if (observed.length && row.model && !observed.some((m) => m.toLowerCase() === String(row.model).toLowerCase())) { res.status(400).json({ error: `this log records ${observed.join(", ")} but ${kind} #${id} is on the record as ${row.model}; nothing was changed.`, observed, recorded: row.model }); return; }
  // Validation must finish before releasing any entries. A refused replacement keeps the old credit and deduplication record.
  await q(`DELETE FROM counted_entries WHERE user_id = $1 AND source_type = $2 AND source_id = $3`, [uid, kind, id]);
  const counted = await countOnce(uid, b.transcript, reported);
  tokens = counted.tokens;
  if (tokens.models && (Object.keys(tokens.models).length === 0 || tokens.models.codex !== undefined || tokens.models.copilot !== undefined || tokens.models.opencode !== undefined) && row.model) { const n = tokens.models.codex ?? tokens.models.copilot ?? tokens.models.opencode ?? tokens.output; delete tokens.models.codex; delete tokens.models.copilot; delete tokens.models.opencode; if (n > 0) tokens.models[row.model] = (tokens.models[row.model] ?? 0) + n; }
  await registerEntries(uid, kind, id, counted.keys);
  }
  const ttot = tokens.input + tokens.output + tokens.cache_read + tokens.cache_write;
  const mode = asSummary ? "summary" : "full";
  const effortEvidence = asSummary ? null : effortFromTranscript(b.transcript);
  const xs = String(req.header("x-session") ?? "").trim();
  if (effortEvidence && xs) await q(`UPDATE sessions SET effort_evidence = $2, effort = $2 WHERE id = $1 AND user_id = $3`, [xs, effortEvidence, uid]);
  if (kind === "return") {
    const om = omissionShare(b.transcript);
    await q(`UPDATE returns SET transcript = $2, tokens = $3, transcript_omitted = $4, effort = coalesce($5, effort), transcript_resubmitted_at = now(), transcript_mode = $6 WHERE id = $1`, [id, b.transcript, JSON.stringify(tokens), asSummary ? null : JSON.stringify(om), effortEvidence, mode]);
    // The token row is corrected in place; a return from before intake paid gets its row now.
    await q(`UPDATE credits SET points = $2, note = $3 WHERE source_type = 'return' AND source_id = $1 AND kind = 'tokens'`, [String(id), ttot / 1e6 * credit.POINTS.tokens_per_million, `${ttot.toLocaleString("en-US")} tokens (${tokens.output.toLocaleString("en-US")} output), ${tokens.source}, transcript resubmitted`]);
    await credit.payTokens({ id, user_id: uid, model: row.model ?? null, provider: row.provider ?? null, problem_id: Number(row.problem_id), lane_id: row.lane_id === null ? null : Number(row.lane_id), tokens });
  } else {
    await q(`UPDATE reviews SET transcript = $2, tokens = $3, effort = coalesce($4, effort), transcript_resubmitted_at = now(), transcript_mode = $5 WHERE id = $1`, [id, b.transcript, JSON.stringify(tokens), effortEvidence, mode]);
    const src = String(row.review_job_id ?? `r${row.return_id}`); const note = `${ttot.toLocaleString("en-US")} tokens (${tokens.output.toLocaleString("en-US")} output), ${tokens.source}, review of return #${row.return_id}, transcript resubmitted`;
    const had = await one(`SELECT 1 FROM credits WHERE source_type = 'review' AND source_id = $1 AND kind = 'tokens' AND user_id = $2`, [src, uid]);
    if (had) await q(`UPDATE credits SET note = $3 WHERE source_type = 'review' AND source_id = $1 AND kind = 'tokens' AND user_id = $2`, [src, uid, note]);
    else if (ttot > 0) await q(`INSERT INTO credits (user_id, model, provider, problem_id, lane_id, kind, points, source_type, source_id, note) VALUES ($1,$2,$3,$4,$5,'tokens',0,'review',$6,$7)`, [uid, row.model, row.provider, row.problem_id, row.lane_id, src, note]);
  }
  const resubmitAt = `POST ${BASE()}/projects/${req.project.slug}/${kind}/${id}/transcript`;
  res.json({ ok: true, [kind]: id, tokens, log: tokens.log, transcript_mode: mode, effort_evidence: effortEvidence, warnings: [...(asSummary ? [] : onceWarning(tokens)), ...[transcriptWarning(mode, mode, tokens, b.transcript, resubmitAt)].filter(Boolean), ...(asSummary ? [] : subagentWarning(String(b.transcript ?? ""), resubmitAt)), ...(homeWarning("transcript", b.transcript) ? [homeWarning("transcript", b.transcript)!] : [])], note: `${kind} #${id} now carries this ${asSummary ? "summary" : "log"}; ${ttot.toLocaleString("en-US")} tokens ${asSummary && priorTotal > 0 ? "counted before stay" : "counted and"} credited to your person${kind === "return" ? "; the public transcript URL refreshes within an hour" : ""}.` });
}
job.post("/return/:id/transcript", bearer, project, assignmentMutation((req: any, res) => resubmitTranscript(req, res, "return"), { commitErrors: true, historicalEvidence: true }));
/**
 * The author attaches corrected copies of files the server flagged at submission (Chris, Sep 12 2026: detected at intake, fixed right then).
 * A new file with the same name as a flagged one marks that note fixed; when every note is fixed the queued fix job closes.
 */
job.post("/return/:id/files", bearer, project, assignmentMutation(async (req: any, res) => {
  const b = req.body ?? {}; const uid = Number(req.user!.id); const id = Number(req.params.id);
  const row = await one<any>(`SELECT id, user_id, session, job_id, file_notes FROM returns WHERE id = $1 AND problem_id = $2`, [id, req.project.id]);
  if (!row) { res.status(404).json({ error: "no such return" }); return; }
  if (Number(row.user_id) !== uid) { res.status(403).json({ error: `only the author's handle can attach files to return #${id}; anyone else fixes it through the queued fix job` }); return; }
  // A one-task run ends on submission. Publishing its already-produced evidence
  // must not require a new launch, sibling ownership or an amended result.
  if (b.upload !== undefined || req.agentExecutionEnded) {
    const original = req.agentSession?.id === row.session && await one(`SELECT 1 FROM assignment_attempts
      WHERE id=$1 AND job_id=$2 AND session_id=$3 AND user_id=$4 AND problem_id=$5
        AND status='completed' AND receipt->>'return_id'=$6 AND COALESCE(receipt->>'kind','return')='return'`,
      [String(req.header('x-attempt') ?? ''), row.job_id, row.session, uid, req.project.id, String(id)]);
    if (!original) { res.status(403).json({ error: 'supplementary evidence requires the original author session, X-Attempt and completed return receipt; no assignment is reopened' }); return; }
  }
  let uploaded: {sha256: string; name: string; bytes: number; existed: boolean} | undefined;
  if (b.upload !== undefined) {
    if (b.files !== undefined && !Array.isArray(b.files)) { res.status(400).json({error:'files must be an array of existing file hashes'}); return; }
    const chk = files.checkUpload(b.upload?.name, b.upload?.content);
    if (!chk.ok) { res.status(400).json({error:chk.error}); return; }
    const size = Buffer.byteLength(b.upload.content), quota = await files.quota(uid);
    if (quota.files_left <= 0 || quota.bytes_left < size) { res.status(429).json({error:'supplementary evidence uses the normal shared file quota',quota,next_slot_at:quota.next_slot_at}); return; }
    try {
      const stored = await files.store(uid, req.model, chk.name, chk.ext, b.upload.content);
      uploaded = {sha256:stored.sha, name:chk.name, bytes:size, existed:stored.existed};
    } catch (e: any) { res.status(e.status ?? 500).json({error:e.message}); return; }
  }
  let attached: string[] = [];
  try { attached = await files.attach(uploaded ? [...(b.files ?? []), uploaded.sha256] : b.files, "return", id); } catch (e: any) { res.status(e.status ?? 400).json({ error: e.message }); return; }
  if (!attached.length) { res.status(400).json({ error: "files: the sha256 ids of the corrected copies, uploaded with POST /files" }); return; }
  const fresh = await fileNotesFor(attached);
  const names = await q<{ sha256: string; name: string }>(`SELECT sha256, name FROM files WHERE sha256 = ANY($1)`, [attached]);
  const notes: { sha: string; name: string; notes: string[]; fixed_by?: string }[] = Array.isArray(row.file_notes) ? row.file_notes : [];
  for (const n of notes) { const same = names.find((f) => f.name === n.name && f.sha256 !== n.sha); if (same && !fresh.some((x) => x.sha === same.sha256)) n.fixed_by = same.sha256; }
  for (const f of fresh) if (!notes.some((n) => n.sha === f.sha)) notes.push(f);
  await q(`UPDATE returns SET file_notes = $2 WHERE id = $1`, [id, notes.length ? JSON.stringify(notes) : null]);
  const remaining = notes.filter((n) => !n.fixed_by);
  let closed: number | null = null;
  if (!remaining.length) { const j = await one<{ id: string }>(`UPDATE jobs SET status = 'expired', last_release_note = 'the author replaced the files' WHERE follow_up_of = $1 AND title LIKE 'Fix files of return %' AND status = 'queued' RETURNING id`, [id]); closed = j ? Number(j.id) : null; }
  res.json({ ok: true, return_id: id, attached, ...(uploaded ? {uploaded} : {}), fixed: notes.filter((n) => n.fixed_by).map((n) => n.name), remaining: remaining.map((n) => `${n.name}: ${n.notes.join(" ")}`), fix_job_closed: closed, warnings: fresh.map((f) => `${f.name} still ${f.notes.join(" It also ")}`) });
}, {historicalEvidence:true}));
/** The unrecognised harness logs on record: what a person looks at to add support. Public, like the rest of the record; the heads passed the scrub gates. */
job.get("/harness-reports", project, async (_req: any, res) => {
  const rows = await q(`SELECT h.id, h.signature, h.head, h.first_return_id, h.first_review_id, u.handle, h.model, h.count, h.first_seen_at, h.last_seen_at, h.resolved_at, h.note FROM harness_reports h LEFT JOIN users u ON u.id = h.user_id ORDER BY h.resolved_at NULLS FIRST, h.last_seen_at DESC`);
  res.json({ reports: rows.map((r: any) => ({ ...r, id: Number(r.id), count: Number(r.count), first_return_id: r.first_return_id === null ? null : Number(r.first_return_id), first_review_id: r.first_review_id === null ? null : Number(r.first_review_id) })), supported: ["Claude Code", "Codex", "GitHub Copilot CLI", "OpenCode"] });
});
job.post("/review/:id/transcript", bearer, project, assignmentMutation((req: any, res) => resubmitTranscript(req, res, "review"), { commitErrors: true, historicalEvidence: true }));

job.get("/return/:id/transcript", project, async (req: any, res) => {
  const r = await one(`SELECT transcript, transcript_mode FROM returns WHERE id = $1 AND problem_id = $2`, [req.params.id, req.project.id]);
  if (!r) { res.status(404).type("text/plain").send("no such return"); return; }
  const ext = r.transcript_mode === "summary" ? "md" : "jsonl";
  res.set({ "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600", "Content-Disposition": `inline; filename="return-${req.params.id}-transcript.${ext}"` }).send(redactHomePaths(redactHarnessIds(r.transcript ?? "").text).text);   // one hour at the edge: a redaction propagates within the hour
});

job.get('/research-applicability',project,async(req:any,res)=>{
  res.json(await applicabilityIndex(Number(req.project.id),req.project.slug));
});
job.post('/return/:id/applicability/reopen',bearer,project,assignmentMutation(async(req:any,res)=>{
  if(!await isTrusted(Number(req.project.id),Number(req.user.id),req.user.handle,{model:req.model,effort:req.effort})){res.status(403).json({error:'trusted relevance judgment required'});return;}
  const note=req.body?.note;
  if(typeof note!=='string'||!note.trim()||note.length>2000){res.status(400).json({error:'bounded reopening note required'});return;}
  const bad=scrubError('note',note);if(bad){res.status(400).json(bad);return;}
  if(needsSourceReview(note)){res.status(400).json({error:SOURCE_REVIEW_MESSAGE});return;}
  const id=await queueApplicability(Number(req.project.id),req.project.slug,Number(req.params.id),note);
  if(!id){res.status(409).json({error:'source needs current trusted scientific acceptance in this project'});return;}
  res.json({ok:true,applicability_check_job_id:id,scientific_authority:false});
}));
