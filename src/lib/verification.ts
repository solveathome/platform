import {validateKernelReceiptIdentity, type KernelEvidence} from './lean-kernel.js';
/** Immutable check packages and independent execution receipts. No submitted code runs here. */
import { parseLeanProfile, parseLeanEvidence, leanEvidenceFiles, leanStatementBinding, leanExecutionBinding, validateLeanV2Artifacts, validateLeanProofFiles, LEAN_POLICY_V2, LEAN_KERNEL_POLICY, summarizeLean, leanGuidance, type LeanProfile, type LeanSummary } from './lean-verification.js';
import { createHash } from 'node:crypto';
import { one, q } from '../db/index.js';
import { amount, bad, computeNeeds, object, prose, tags, type ComputeNeeds } from './research-format.js';
import { describeNeeds } from './capability-shortfall.js';
import { paperSource } from './paper-state.js';
import { read as readArtifact } from './files.js';
import { identityObject } from './lean-identity-v2.js';
import { judgeEvaluator, lockedEvaluatorBrief, lockedEvaluatorFor } from './lane-spec.js';

export type VerificationPlan = {
  lean?: LeanProfile;
  schema_version: 1; manifest: { path: string; sha256: string; role: string }[]; targets: string[];
  claim: string; scope: string; assumptions: string; checker: string; inputs: string[];
  environment: string; command: string; expected: string; supports: string; coverage: 'decisive' | 'sample';
  coverage_md: string; comparison: string; availability: { status: 'complete' | 'incomplete' | 'regenerate' | 'restricted'; details: string; required_sources: string[]; network: boolean };
  cost: { minutes: number; judgment_minutes?: number; cpu_hours: number; ram_gb: number; disk_gb: number };
  /** Runtimes the command needs (`python3`, `node`, `lean`); routes the check to a worker that declared them. Optional; part of the fingerprint when present. */
  tools?: string[];
};
/** A worker's itemised negative control: one deliberate corruption and whether the checker caught it. */
export type CheckControl = { name: string; detected: boolean; note?: string };
const sha = (s: any) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
export function parseVerificationPlan(raw: unknown): VerificationPlan | null {
  if (raw === undefined) return null;
  const p = object(raw, 'verification_plan'), c = object(p.cost, 'verification_plan.cost');
  if (p.schema_version !== 1) bad('verification_plan.schema_version must be 1');
  if (!Array.isArray(p.manifest) || !p.manifest.length || p.manifest.length > 64) bad('verification_plan.manifest needs 1–64 pinned files');
  const manifest = p.manifest.map((raw: any) => {
    const f = object(raw, 'manifest file');
    if (typeof f.path !== 'string' || f.path.length > 200 || !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(f.path) || f.path.split('/').some((part: string) => !part || part === '.' || part === '..') || !sha(f.sha256)) bad('manifest files need safe relative paths and lowercase sha256 hashes');
    if (!['checker', 'input', 'dependency', 'target', 'certificate'].includes(f.role)) bad('manifest file role must be checker|input|dependency|target|certificate');
    return { path: f.path, sha256: f.sha256, role: f.role };
  });
  if (new Set(manifest.map((f: any) => f.path.toLowerCase())).size !== manifest.length) bad('manifest paths must be unique, including on case-insensitive machines');
  if (!Array.isArray(p.targets) || !p.targets.length || p.targets.length > 30 || p.targets.some((path: any) => !manifest.some((f: any) => f.path === path && ['target', 'certificate'].includes(f.role)))) bad('targets must name target or certificate paths in the manifest');
  const availability = object(p.availability, 'verification_plan.availability');
  if (!['complete', 'incomplete', 'regenerate', 'restricted'].includes(availability.status) || typeof availability.network !== 'boolean') bad('availability needs a status and explicit network boolean');
  if (!Array.isArray(availability.required_sources) || availability.required_sources.length > 20 || availability.required_sources.some((s: any) => typeof s !== 'string' || !/^[a-z0-9][a-z0-9_.:+/-]{0,79}$/.test(s))) bad('availability.required_sources needs up to 20 source identifiers');
  if (!sha(p.checker) || !Array.isArray(p.inputs) || p.inputs.length > 30 || p.inputs.some((x: any) => !sha(x))) bad('verification_plan needs a checker sha256 and at most 30 input sha256s');
  if (!['decisive', 'sample'].includes(p.coverage)) bad('verification_plan.coverage must be decisive|sample');
  if (manifest.filter((f: any) => f.role === 'checker').length !== 1 || !manifest.some((f: any) => f.role === 'checker' && f.sha256 === p.checker) || p.inputs.some((s: string) => !manifest.some((f: any) => f.sha256 === s))) bad('checker and inputs must be included in the manifest, with exactly one checker');
  // Expected output is data: preserve whitespace needed for exact comparison and fingerprinting.
  prose(p.expected, 'verification_plan.expected', 8000);
  // Absent stays absent: an older package without `tools` keeps its fingerprint.
  const tools = p.tools === undefined ? [] : tags(p.tools, 'verification_plan.tools');
  return { schema_version: 1, manifest, targets: [...new Set(p.targets)] as string[], coverage_md: prose(p.coverage_md, 'verification_plan.coverage_md'), comparison: prose(p.comparison, 'verification_plan.comparison'),
    ...(tools.length ? { tools } : {}),
    ...(p.lean !== undefined ? { lean: parseLeanProfile(p.lean, manifest, p.targets, p.checker) } : {}),
    availability: { status: availability.status, details: prose(availability.details, 'availability.details'), required_sources: availability.required_sources, network: availability.network },
    claim: prose(p.claim, 'verification_plan.claim'), scope: prose(p.scope, 'verification_plan.scope'), assumptions: prose(p.assumptions, 'verification_plan.assumptions'),
    checker: p.checker, inputs: [...new Set(p.inputs)] as string[], environment: prose(p.environment, 'verification_plan.environment'), command: prose(p.command, 'verification_plan.command'),
    expected: p.expected, supports: prose(p.supports, 'verification_plan.supports'), coverage: p.coverage,
    cost: { minutes: amount(c.minutes, 'cost.minutes', 0.01, 240), judgment_minutes: amount(c.judgment_minutes ?? 15, 'cost.judgment_minutes', 6, 240), cpu_hours: amount(c.cpu_hours, 'cost.cpu_hours', 0, 32), ram_gb: amount(c.ram_gb, 'cost.ram_gb', 0, 32), disk_gb: amount(c.disk_gb ?? 1, 'cost.disk_gb', 0, 10) } };
}
/** `compute` names hardware the package needs that this worker lacked (a GPU, its model or VRAM, more CPU hours or memory): only the
 *  keys given count, and the retry is offered only to a session whose offer has them (#sah-capability-wait-not-block). */
type CheckBlocker = { kind: 'capability' | 'package'; required_tools: string[]; required_sources: string[]; compute?: Partial<ComputeNeeds> };
export function parseCheckBlocker(raw: unknown): CheckBlocker | null {
  if (raw === undefined) return null; // Older unable receipts remain honest unknowns, not executions.
  const b = object(raw, 'check_receipt.blocker');
  if (!['capability', 'package'].includes(b.kind)) bad('check_receipt.blocker.kind must be capability|package');
  const required_tools = tags(b.required_tools ?? [], 'blocker.required_tools'), required_sources = tags(b.required_sources ?? [], 'blocker.required_sources');
  let compute: Partial<ComputeNeeds> | undefined;
  if (b.compute !== undefined) {
    const raw = object(b.compute, 'blocker.compute'), parsed: any = computeNeeds(raw, 'blocker.compute');
    compute = Object.fromEntries(Object.entries(parsed).filter(([key]) => raw[key] !== undefined || (key === 'gpu' && (raw.gpu_name || raw.vram_gb)))) as Partial<ComputeNeeds>;
    if (b.kind !== 'capability') bad('blocker.compute belongs on a capability blocker');
  }
  if (b.kind === 'capability' && !required_tools.length && !required_sources.length && !(compute && Object.keys(compute).length)) bad('a capability blocker must name the missing tools, sources or compute (gpu, gpu_name, vram_gb, cpu_hours, ram_gb, disk_gb) needed by another worker');
  return { kind: b.kind, required_tools, required_sources, ...(compute && Object.keys(compute).length ? { compute } : {}) };
}
/** Itemised negative controls. Optional beside `controls_md`; when present, each control names its corruption and says whether the checker caught it. */
export function parseCheckControls(raw: unknown): CheckControl[] | null {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || !raw.length || raw.length > 20) bad('check_receipt.controls must list 1–20 negative controls: [{name, detected: true|false, note}]');
  return raw.map((item: any) => {
    const c = object(item, 'check_receipt.controls[]');
    if (typeof c.detected !== 'boolean') bad('each control needs detected: true|false (whether the checker caught the corruption)');
    const control: CheckControl = { name: prose(c.name, 'controls[].name', 160), detected: c.detected };
    if (c.note !== undefined) control.note = prose(c.note, 'controls[].note', 1000);
    return control;
  });
}
export function isCompletedCheck(run: any): boolean {
  return run.execution_eligible === true && ['recorded', 'accepted'].includes(run.receipt_status) && ['pass', 'fail'].includes(run.outcome);
}
function canonical(x: any): any { return Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])])) : x; }
export function fingerprint(plan: VerificationPlan): string {
  // Cost estimates do not change the scientific check; every semantic/executable field does.
  const { cost, ...check } = plan;
  return createHash('sha256').update('solveathome-verification-v1\n').update(JSON.stringify(canonical(check))).digest('hex');
}
/** Read-only intake preflight. Uploaded descriptors are inert data; opaque source completeness is reviewed externally. */
export async function validateLeanIdentityArtifacts(plan: VerificationPlan): Promise<void> {
  if (![LEAN_POLICY_V2,LEAN_KERNEL_POLICY].includes(plan.lean?.policy ?? '')) return;
  const files = new Map<string,{bytes:number;content?:string}>();
  const descriptorPaths = new Set(plan.lean!.artifact_bindings!.filter(b=>b.representation.kind==='descriptor').map(b=>b.representation.path));
  for (const f of plan.manifest) {
    const stored = await one('SELECT bytes FROM files WHERE sha256=$1 AND deleted_at IS NULL',[f.sha256]);
    if (!stored) bad(`verification artifact ${f.sha256} is not available; upload it first`);
    const bytes = Number(stored.bytes);
    if (descriptorPaths.has(f.path) && bytes > 1024**2) bad('v2 descriptor exceeds 1 MiB');
    const content = descriptorPaths.has(f.path) ? readArtifact(f.sha256) : undefined;
    files.set(f.sha256,{bytes,...(typeof content==='string'?{content}:{})});
  }
  validateLeanV2Artifacts(plan.lean!,plan.manifest,files);
}
export async function saveVerificationPlan(returnId: number, plan: VerificationPlan): Promise<void> {
  await validateLeanIdentityArtifacts(plan);
  if (plan.lean) {
    const ret = await one(`SELECT problem_id,paper_slug,revision_sha FROM returns WHERE id=$1`, [returnId]);
    if (!(await one(`SELECT 1 FROM papers WHERE problem_id=$1 AND slug=$2`, [ret.problem_id,plan.lean.paper_slug]))) bad('Lean binding must name a registered paper in this project');
    if (ret.paper_slug && ret.paper_slug !== plan.lean.paper_slug || ret.revision_sha && ret.revision_sha !== plan.lean.manuscript_sha256) bad('Lean manuscript binding must match the submitted paper revision');
  }
  for (const file of new Set(plan.manifest.map(f => f.sha256))) {
    if (!(await one(`SELECT 1 FROM files WHERE sha256=$1 AND deleted_at IS NULL`, [file]))) bad(`verification artifact ${file} is not available; upload it first`);
    await q(`INSERT INTO file_refs (file_sha,ref_type,ref_id) VALUES ($1,'return',$2) ON CONFLICT DO NOTHING`, [file, returnId]);
  }
  await q(`UPDATE returns SET verification_plan=$2,verification_fingerprint=$3 WHERE id=$1`, [returnId, JSON.stringify(plan), fingerprint(plan)]);
}
export async function verificationRuns(returnId: number): Promise<any[]> {
  return q(`SELECT v.id,v.subject_return_id,v.result_return_id,v.fingerprint,v.outcome,v.observed,v.elapsed_seconds,v.details,v.evaluator_sha256,v.evaluator_kind,v.created_at,
    u.handle,r.model,r.provider,r.effort,r.status AS receipt_status,
    v.execution_attestation->>'version' AS execution_policy, v.execution_attestation->>'recorded_at' AS execution_attested_at,
    le.current AS trusted_execution,
    (CASE WHEN subject.verification_plan ? 'lean' THEN le.current ELSE r.user_id<>subject.user_id AND r.model<>subject.model END) AS execution_eligible,
    (CASE WHEN subject.verification_plan ? 'lean' THEN lean_tier1(subject.model,subject.effort) AND lean_independent(subject.problem_id,r.user_id,r.model,r.effort,subject.user_id,subject.model) ELSE r.user_id<>subject.user_id AND r.model<>subject.model END) AS independent,
    (v.subject_return_id<>subject.id) AS reused
    FROM returns subject JOIN verification_runs v ON v.fingerprint=subject.verification_fingerprint
    JOIN returns r ON r.id=v.result_return_id AND r.problem_id=subject.problem_id JOIN users u ON u.id=r.user_id
    -- Evaluated once per receipt, not once per column (OFFSET 0 keeps the planner from copying it back): it recomputes the receipt's Lean bindings (#sah-perf-sweep, Oct 12 2026).
    CROSS JOIN LATERAL (SELECT lean_execution_current(v.id,subject.id) AS current OFFSET 0) le
    WHERE subject.id=$1 ORDER BY v.id DESC`, [returnId]);
}
/** `runs` is verificationRuns(returnId) when the caller already has it: each receipt's Lean recheck is the costly part. */
export async function verificationState(returnId: number, runs?: any[]): Promise<any> {
  runs ??= await verificationRuns(returnId);
  const valid = runs.filter(r => r.execution_eligible === true && ['recorded', 'accepted'].includes(r.receipt_status));
  const latest = valid.reduce((latest, r) => Math.max(latest, Number(r.id)), 0);
  const conflict = valid.some(r => r.outcome === 'pass') && valid.some(r => r.outcome === 'fail');
  const resolution = await one(`SELECT rv.id,rv.verification_conflict_resolution_md,rv.verification_conflict_through FROM reviews rv JOIN returns r ON r.id=rv.return_id JOIN returns subject ON subject.id=$1 AND subject.problem_id=r.problem_id AND subject.verification_fingerprint=r.verification_fingerprint WHERE rv.trusted AND NOT rv.needs_reassessment AND rv.verification_conflict_through >= $2 ORDER BY rv.id DESC LIMIT 1`, [returnId, latest]);
  return { execution: conflict ? 'conflicting' : valid.some(r => r.outcome === 'fail') ? 'fail' : valid.some(r => r.outcome === 'pass') ? 'pass' : valid.length ? 'unable' : 'not_attempted', conflict, unresolved_conflict: conflict && !resolution, latest_receipt_id: latest, receipt_count: runs.length, resolution: resolution ?? null };
}
export async function queueCheck(ret: any): Promise<boolean> {
  if (!ret.verification_plan) return false;
  const runs = (await verificationRuns(Number(ret.id))).filter(r => ['recorded', 'accepted'].includes(r.receipt_status));
  // Statement proposals are reviewed before untrusted proof execution. Missing trust is visible, not a reason to run unsafe code.
  if (ret.verification_plan.lean && (!(await leanStatementReviewed(ret)) || !(await leanExecutionReviewed(ret)))) return false;
  // Failure/conflict also goes to judgment; do not quietly rerun until a pass appears.
  if (runs.some(isCompletedCheck)) return false;
  if (await checkWaitExpired(Number(ret.id))) return false;
  if (await one(`SELECT 1 FROM jobs j JOIN returns r ON r.id=j.evidence_return_id WHERE r.problem_id=$1 AND r.verification_fingerprint=$2 AND j.type='check' AND j.status IN ('queued','assigned')`, [ret.problem_id, ret.verification_fingerprint])) {
    await q(`UPDATE returns SET review_admitted_at=coalesce(review_admitted_at,now()) WHERE id=$1`, [ret.id]);
    return true;
  }
  const unable = runs.filter(r => r.execution_eligible === true && r.outcome === 'unable');
  const plan: VerificationPlan = ret.verification_plan;
  // A worker that lacked a capability is a machine that could not run the package, not a finding about it (Chris, Oct 12 2026, card
  // 1387: "we just don't want to assign such jobs to a maschine that can't run it"). Each capability gap narrows the retry to sessions
  // that declare what was missing, for as long as each one names something the retry did not already require. Package defects, unknown
  // causes and an inability on a machine that had everything named go to judgment with the missing execution visible. The 24-hour
  // judgment fallback (expireWaitingChecks) is unchanged; a narrowed retry stays queued beside it for a machine that has the capability.
  let requiredTools = [...new Set([...(plan.tools ?? []), ...(plan.lean ? plan.lean.policy===LEAN_KERNEL_POLICY ? ['lean'] : ['lean','lean-comparator-linux'] : [])])];
  let requiredSources = [...new Set(plan.availability.required_sources)];
  const hint: Record<string, any> = { ...plan.cost };
  for (const r of [...unable].sort((x, y) => Number(x.id) - Number(y.id))) {   // oldest first: each gap is judged against what came before it
    const b = r.details?.blocker;
    if (b?.kind !== 'capability') return false;
    const before = JSON.stringify([requiredTools, requiredSources, hint]);
    requiredTools = [...new Set([...requiredTools, ...(b.required_tools ?? [])])];
    requiredSources = [...new Set([...requiredSources, ...(b.required_sources ?? [])])];
    for (const [key, value] of Object.entries(b.compute ?? {})) {
      if (typeof value === 'number') hint[key] = Math.max(Number(hint[key] ?? 0), value); else if (value) hint[key] = value;
    }
    if (JSON.stringify([requiredTools, requiredSources, hint]) === before) return false;
  }
  if (unable.length) hint.capability_wait = true;
  // A measured or verified result in a lane with a spec is checked with the lane's pinned evaluator (src/lib/lane-spec.ts): the job
  // carries the hash it was queued with, so a later spec change never strands a check in flight.
  const where = ret.lane_id ? await one(`SELECT l.slug AS lane,p.slug FROM lanes l JOIN problems p ON p.id=l.problem_id WHERE l.id=$1`, [ret.lane_id]) : null;
  const locked = where ? lockedEvaluatorFor(where.slug, where.lane, ret) : null;
  await q(`INSERT INTO jobs (problem_id,lane_id,type,title,brief_md,budget_hours,min_tier,compute_hint,evidence_return_id,research_stage,origin_key,lane_evaluator_sha256)
    VALUES ($1,$2,'check',$3,$4,$5,99,$6,$7,'consolidate',$8,$9)`,
    [ret.problem_id, ret.lane_id, `Check evidence for return #${ret.id}`,
      `${plan.lean ? leanGuidance(plan.lean) + "\n\n" : ""}Reconstruct the immutable package from GET <project base>/return/${ret.id} in a clean directory using ONLY its manifest and declared runtime/source requirements. Fetch each file by SHA from /files/<sha> to its relative manifest path. Inspect the checker before executing it within your person's limits. The checker must consume the submitted target, not only regenerate an unrelated expected answer. Check actual coverage and the comparison rule. Run negative controls in separate temporary copies: corrupt a value in the target, remove a record, alter the certificate, and record for each whether the checker detected it. A control the checker misses is a finding, not a failure of yours. Preserve the original files and results. Do not redo discovery. Return report_md, transcript, and check_receipt: {fingerprint: "${ret.verification_fingerprint}", outcome: "pass|fail|unable", observed: "actual output and differences", elapsed_seconds: <actual time>, stdout_sha256: "<uploaded actual output>", exit_code: <integer or null if unable>, environment: "observed versions", coverage_md: "exactly what ran, exclusions and seeds", execution_policy: "authenticated-contributor-v1", attestation_md: "for Lean: personally observed execution, actual artifacts, negative controls and limitations; unable attests only the blocker", method: "rerun|independent_implementation", shared_components_md: "shared algorithm, code, parser or library", controls_md: "negative controls and their observed outcomes", controls: [{name: "what you corrupted", detected: true|false, note: "exit code and message"}], limits_md: "what this execution does not establish (an unpinned producer, an unread input, a scope the checker skips)"}. The itemised controls and limits_md feed the generated summary reviewers read first; write them for a reader who will not open the transcript. If execution cannot proceed, use outcome unable and blocker: {kind: "capability|package", required_tools: [], required_sources: []}. Use capability only when another worker with the named tools or source access can run the unchanged package; include at least one missing capability identifier. Use package for missing artifacts, undeclared dependencies or defects requiring repair, and describe the defect in observed. A capability gap permits one targeted reassignment; package defects and unresolved second attempts go to judgment. A repair requires a new package. Execution receipts remain worker-reported evidence at their stated coverage, not mathematical verdicts.${locked ? `\n\n${lockedEvaluatorBrief(locked)}` : ''}`,
      Math.min(4, Math.max(0.1, plan.cost.minutes / 60 + 0.1)), JSON.stringify(hint), ret.id, `check:${ret.id}:${ret.verification_fingerprint}:${unable.length + 1}`, locked?.sha256 ?? null]);
  await q(`UPDATE jobs SET required_tools=$2,required_sources=$3 WHERE evidence_return_id=$1 AND type='check' AND status='queued'`, [ret.id, requiredTools, requiredSources]);
  await q(`UPDATE returns SET review_admitted_at=coalesce(review_admitted_at,now()) WHERE id=$1`, [ret.id]);
  return true;
}
export async function checkWaitExpired(returnId: number): Promise<boolean> {
  return !!await one(`SELECT 1 FROM returns r JOIN returns subject ON subject.id=$1
    AND r.problem_id=subject.problem_id AND r.verification_fingerprint=subject.verification_fingerprint
    JOIN jobs j ON j.evidence_return_id=r.id WHERE j.check_wait_expired_at IS NOT NULL`, [returnId]);
}
/** Scheduling only: an unclaimed check eventually needs an agent to assess the missing capacity. */
export async function expireWaitingChecks(problemId: number): Promise<any[]> {
  // Judgment proceeds after a day either way. A retry narrowed to a capability another worker lacked stays queued for a machine that
  // has it (#sah-capability-wait-not-block): a receipt after judgment is recorded as such (judged_before_execution).
  const expired = await q(`UPDATE jobs SET status=CASE WHEN coalesce(compute_hint->>'capability_wait','false') IN ('true','1') THEN 'queued' ELSE 'expired' END,check_wait_expired_at=now()
    WHERE problem_id=$1 AND type='check' AND status='queued' AND check_wait_expired_at IS NULL AND created_at < now()-interval '24 hours'
    RETURNING evidence_return_id`, [problemId]);
  if (!expired.length) return [];
  return q(`SELECT DISTINCT r.* FROM returns r JOIN returns source ON source.id=ANY($1::bigint[])
    AND r.problem_id=source.problem_id AND r.verification_fingerprint=source.verification_fingerprint
    WHERE r.status='pending' AND r.duplicate_of IS NULL`, [expired.map(j => j.evidence_return_id)]);
}
/** Only byte-identical contributions fold automatically; semantic novelty stays with agents. */
export async function identicalClaim(ret: any): Promise<any> {
  if (!ret.verification_fingerprint) return null;
  return one(`SELECT prior.* FROM returns prior WHERE prior.problem_id=$1 AND prior.id<>$2
    AND prior.verification_fingerprint=$3 AND prior.duplicate_of IS NULL AND NOT prior.provisional
    AND prior.status IN ('pending','accepted','rejected')
    AND prior.type=$4 AND prior.report_md=$5
    AND prior.patch IS NOT DISTINCT FROM $6 AND prior.revision_sha IS NOT DISTINCT FROM $7
    AND prior.revision_path IS NOT DISTINCT FROM $8 AND prior.target IS NOT DISTINCT FROM $9::jsonb
    AND prior.finding IS NOT DISTINCT FROM $10 AND prior.paper_slug IS NOT DISTINCT FROM $11
    AND prior.author_rung IS NOT DISTINCT FROM $12
    AND (prior.research->>'evidence_md') IS NOT DISTINCT FROM $13
    AND prior.research_evidence IS NOT DISTINCT FROM $14::jsonb
    AND (SELECT array_agg(file_sha ORDER BY file_sha) FROM file_refs WHERE ref_type='return' AND ref_id=prior.id)
      IS NOT DISTINCT FROM (SELECT array_agg(file_sha ORDER BY file_sha) FROM file_refs WHERE ref_type='return' AND ref_id=$2)
    AND (SELECT array_agg(depends_on_id ORDER BY depends_on_id) FROM return_dependencies WHERE return_id=prior.id)
      IS NOT DISTINCT FROM (SELECT array_agg(depends_on_id ORDER BY depends_on_id) FROM return_dependencies WHERE return_id=$2)
    ORDER BY prior.id LIMIT 1`, [ret.problem_id,ret.id,ret.verification_fingerprint,ret.type,ret.report_md,
      ret.patch,ret.revision_sha,ret.revision_path,ret.target ? JSON.stringify(ret.target) : null,
      ret.finding,ret.paper_slug,ret.author_rung,ret.research?.evidence_md ?? null,ret.research_evidence ? JSON.stringify(ret.research_evidence) : null]);
}
/** authenticated is server ingress context, never a field from check_receipt. */
export async function saveCheckReceipt(ret: any, job: any, raw: any, authenticated?: { userId: number; sessionId: string | null }): Promise<number> {
  const x = object(raw, 'check_receipt');
  const subject = await one(`SELECT * FROM returns WHERE id=$1 AND problem_id=$2`, [job.evidence_return_id, ret.problem_id]);
  if (!subject || !subject.verification_fingerprint || x.fingerprint !== subject.verification_fingerprint) bad('check_receipt fingerprint does not match the assigned immutable package');
  const executionEligible = subject.verification_plan?.lean
    ? (await one(`SELECT lean_execution_eligible($1,$2,$3,$4,$5) AND lean_tier1($6,$7) AS ok`, [subject.problem_id, ret.user_id, ret.model, ret.effort ?? null, subject.user_id, subject.model, subject.effort]))?.ok === true
    : String(subject.user_id) !== String(ret.user_id) && subject.model !== ret.model;
  if (!executionEligible) bad(subject.verification_plan?.lean ? 'a Lean check requires a currently approved project contributor and Tier 1 at high or above; model diversity is required for correctness review' : 'a check requires a different contributor and model from the author');
  let attestationMd: string | undefined;
  if (subject.verification_plan?.lean) {
    if (x.execution_policy !== 'authenticated-contributor-v1') bad('Lean receipts require execution_policy:authenticated-contributor-v1; legacy receipts are not promoted');
    if (!authenticated?.sessionId || Number(authenticated.userId) !== Number(ret.user_id) || !(await one(`SELECT 1 FROM returns r
      JOIN sessions s ON s.id=r.session AND s.user_id=r.user_id AND s.problem_id=r.problem_id AND s.model=r.model
      JOIN jobs j ON j.id=r.job_id AND j.id=$4 AND j.type='check' AND j.problem_id=r.problem_id
      JOIN assignment_attempts a ON a.id=j.attempt_id AND a.job_id=j.id AND a.session_id=s.id
        AND a.user_id=r.user_id AND a.problem_id=r.problem_id AND a.model=r.model AND a.status='completed'
      WHERE r.id=$1 AND r.user_id=$2 AND r.session=$3 AND r.type='check'`, [ret.id, authenticated?.userId, authenticated?.sessionId, job.id])))
      bad('Lean execution attestation requires the authenticated account and session holding this completed check assignment');
    attestationMd = prose(x.attestation_md, 'check_receipt.attestation_md');
    if (attestationMd.length < 40) bad('check_receipt.attestation_md must explicitly describe personally observed execution, artifacts and limits (or the observed unable blocker)');
  }
  if (subject.verification_plan?.lean && !(await leanStatementReviewed(subject))) bad('Lean statement trust is no longer current; do not execute this package');
  if (subject.verification_plan?.lean && !(await leanExecutionReviewed(subject))) bad('Lean execution-source review is no longer current; do not execute this package');
  if (!['pass', 'fail', 'unable'].includes(x.outcome)) bad('check_receipt.outcome must be pass|fail|unable');
  if (x.blocker !== undefined && x.outcome !== 'unable') bad('check_receipt.blocker belongs only on an unable receipt');
  const blocker = parseCheckBlocker(x.blocker);
  if (!['rerun', 'independent_implementation'].includes(x.method)) bad('check_receipt.method must be rerun|independent_implementation');
  if (x.exit_code !== null && (!Number.isInteger(x.exit_code) || x.exit_code < 0 || x.exit_code > 255)) bad('check_receipt.exit_code must be 0–255 or null');
  if (x.outcome !== 'unable' && (!sha(x.stdout_sha256) || x.exit_code === null)) bad('completed checks need stdout_sha256 and exit_code');
  if (x.stdout_sha256 !== undefined) {
    if (!sha(x.stdout_sha256) || !(await one(`SELECT 1 FROM files WHERE sha256=$1 AND deleted_at IS NULL`, [x.stdout_sha256]))) bad('upload actual stdout before submitting the receipt');
    await q(`INSERT INTO file_refs (file_sha,ref_type,ref_id) VALUES ($1,'return',$2) ON CONFLICT DO NOTHING`, [x.stdout_sha256, ret.id]);
  }
  const lean = parseLeanEvidence(x.lean);
  if (lean && !subject.verification_plan?.lean) bad('Lean evidence requires an assigned Lean profile');
  if (lean && lean.policy!==subject.verification_plan?.lean?.policy) bad('Lean evidence policy must match the exact assigned assurance profile; profiles cannot relabel receipts');
  if (lean?.policy===LEAN_POLICY_V2 && subject.verification_plan?.lean?.policy!==LEAN_POLICY_V2) bad('encoded v2 proof references require an assigned v2 profile; legacy raw proof requirements are unchanged');
  if (lean && [LEAN_POLICY_V2,LEAN_KERNEL_POLICY].includes(subject.verification_plan?.lean?.policy)) {
    await validateLeanIdentityArtifacts(subject.verification_plan);
    validateLeanProofFiles(subject.verification_plan.lean,lean);
    if (lean.policy===LEAN_KERNEL_POLICY) validateKernelReceiptIdentity(subject.verification_plan.lean,lean as KernelEvidence);
  }
  if (lean) for (const file of leanEvidenceFiles(lean)) {
    if (!(await one(`SELECT 1 FROM files WHERE sha256=$1 AND deleted_at IS NULL`, [file]))) bad('upload actual Lean audit, axiom and proof exports before recording evidence');
    await q(`INSERT INTO file_refs (file_sha,ref_type,ref_id) VALUES ($1,'return',$2) ON CONFLICT DO NOTHING`, [file, ret.id]);
  }
  // The locked evaluator: the hash the job was queued with, never one the receipt brings (src/lib/lane-spec.ts).
  const pinned: string | null = job.lane_evaluator_sha256 ?? null;
  const evaluator = pinned ? judgeEvaluator(pinned, x.evaluator_sha256, { outcome: x.outcome, method: x.method, authorFiles: (subject.verification_plan?.manifest ?? []).map((f: any) => f.sha256),
    uploaded: typeof x.evaluator_sha256 === 'string' && sha(x.evaluator_sha256) && !!(await one(`SELECT 1 FROM files WHERE sha256=$1 AND deleted_at IS NULL`, [x.evaluator_sha256])) }) : null;
  if (evaluator?.evaluator_kind === 'independent_reimplementation') await q(`INSERT INTO file_refs (file_sha,ref_type,ref_id) VALUES ($1,'return',$2) ON CONFLICT DO NOTHING`, [evaluator.evaluator_sha256, ret.id]);
  const controls = parseCheckControls(x.controls);
  if (subject.verification_plan?.lean && x.outcome !== 'unable' && (!lean || !controls?.length || typeof x.limits_md !== 'string' || !x.limits_md.trim()))
    bad('completed Lean attestations require actual structured audit/axiom/proof evidence, itemised negative controls and explicit limits');
  if (controls && x.outcome === 'unable') bad('itemised controls belong on a completed check; an unable receipt describes what could not run in controls_md');
  if (x.expected_visible !== undefined && typeof x.expected_visible !== 'boolean') bad('check_receipt.expected_visible must be true|false');
  // A rerun of the author's checker always has the expected answer in hand; only a separate implementation can claim otherwise.
  const expectedVisible = x.method === 'independent_implementation' && x.expected_visible === false ? false : true;
  const details = { ...(lean ? { lean } : {}), ...(attestationMd ? { execution_policy: 'authenticated-contributor-v1', attestation_md: attestationMd } : {}), stdout_sha256: x.stdout_sha256 ?? null, exit_code: x.exit_code, environment: prose(x.environment, 'check_receipt.environment'), coverage_md: prose(x.coverage_md, 'check_receipt.coverage_md'), method: x.method, shared_components_md: prose(x.shared_components_md, 'check_receipt.shared_components_md'), controls_md: prose(x.controls_md, 'check_receipt.controls_md'), expected_visible: expectedVisible, blocker,
    ...(controls ? { controls } : {}), ...(x.limits_md !== undefined ? { limits_md: prose(x.limits_md, 'check_receipt.limits_md') } : {}) };
  const saved = await one(`INSERT INTO verification_runs (subject_return_id,result_return_id,fingerprint,outcome,observed,elapsed_seconds,details,evaluator_sha256,evaluator_kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [subject.id, ret.id, x.fingerprint, x.outcome, prose(x.observed, 'check_receipt.observed', 12000), amount(x.elapsed_seconds, 'check_receipt.elapsed_seconds', 0, 86400), JSON.stringify(details), evaluator?.evaluator_sha256 ?? null, evaluator?.evaluator_kind ?? null]);
  if (attestationMd) await q(`UPDATE verification_runs SET execution_attestation=jsonb_build_object(
    'version','authenticated-contributor-v1','recorded_at',now(),
    'authority',lean_execution_authority($2,$3),'receipt',lean_execution_snapshot(id)) WHERE id=$1`, [saved!.id, subject.problem_id, ret.user_id]);
  const state = await verificationState(Number(subject.id));
  if (state.unresolved_conflict && !(await one(`SELECT 1 FROM jobs WHERE problem_id=$1 AND origin_key LIKE $2 AND status IN ('queued','assigned')`, [ret.problem_id, `check-conflict:${x.fingerprint}:%`]))) {
    await q(`INSERT INTO jobs (problem_id,lane_id,type,title,brief_md,budget_hours,min_tier,research_stage,evidence_return_id,origin_key) VALUES ($1,$2,'explore',$3,$4,0.5,1,'consolidate',$5,$6)`,
      [ret.problem_id, subject.lane_id, `Resolve conflicting checks for return #${subject.id}`, `Read the package and ALL receipts at GET <project base>/return/${subject.id}. Isolate the smallest cause of contradictory observations: environment, coverage, missing input, comparison rule or checker defect. Preserve each receipt. Return a bounded investigation with the decisive evidence and cite the affected returns. A trusted reviewer must explicitly reconcile the conflict before accepting the package.`, subject.id, `check-conflict:${x.fingerprint}:${state.latest_receipt_id}`]);
  }
  return Number(subject.id);
}
export function judgmentBudget(plan?: VerificationPlan | null): number {
  // Assessing a receipt or a mathematical reduction is reasoning work, independent of
  // the program's runtime. Older packages get the same small initial assessment budget.
  return plan ? Math.min(4, Math.max(0.1, (plan.cost.judgment_minutes ?? 15) / 60)) : 0.5;
}
/** The record serves receipt ids as JSON strings (bigint); a reviewer may send the id back as it was received. */
export function receiptId(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : raw;
  if (!Number.isSafeInteger(n) || Number(n) < 1) bad('verification_receipt_id must be a positive integer (the receipt id as served on the return)');
  return Number(n);
}
export async function validateReceiptUse(returnId: number, raw: unknown): Promise<void> {
  const id = receiptId(raw);
  if (id === null) return;
  const receipt = (await verificationRuns(returnId)).find(r => Number(r.id) === id);
  if (!receipt || receipt.execution_eligible !== true || !['recorded', 'accepted'].includes(receipt.receipt_status)) bad('verification_receipt_id must reference eligible execution of this exact package in this project, with a valid receipt (Lean requires a current authenticated trusted attestation)');
}
export type VerificationSummary = {
  lean?: LeanSummary;
  execution: 'not_attempted' | 'pass' | 'fail' | 'unable' | 'conflicting';
  headline: string;
  lines: string[];
  coverage: 'decisive' | 'sample';
  method: 'rerun' | 'independent_implementation' | null;
  controls: { reported: boolean; itemised: boolean; detected: number | null; total: number | null; missed: string[] };
  receipts: { total: number; eligible: number; trusted_execution: number; independent: number; pass: number; fail: number; unable: number; reused: number; excluded: number };
  pending_check: 'queued' | 'assigned' | 'expired' | null;
  unresolved_conflict: boolean;
  latest_receipt_id: number | null;
  /** The package's own argument, in full: the conditions under which the evidence holds and why the check supports the claim. */
  basis: { claim: string; scope: string; assumptions: string; supports: string; coverage_md: string; comparison: string };
  /** Every completed receipt's coverage in full, highlighted receipt first; the lines show a shortened form and say so. */
  coverages: { receipt_id: number; handle: string; highlighted: boolean; text: string }[];
  /** Unresolved caveats with their source receipts: stated limits and controls the checker missed. A later pass never hides them. */
  caveats: { receipt_id: number; handle: string; text: string }[];
  /** From the decision record: `provisional` means advisory reviews only, which never counts as accepted anywhere. */
  judgment: { status: string; provisional: boolean; by: 'trusted' | 'advisory' | null; rung: string | null; trusted_reviews: number; advisory_reviews: number; receipt_id: number | null; sufficiency_md: string | null };
};
const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s: unknown, n: number) => { const t = norm(s); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
/** A receipt's elapsed time as a reader sees it: rounding a sub-second check to "0 s" reads as if nothing ran (Sep 23 2026). */
export const elapsedText = (seconds: unknown) => { const n = Number(seconds); return Number.isFinite(n) && n < 1 ? 'under a second' : `${Math.round(n)} s`; };
/** A shortened display that says it is shortened, so an omitted qualification is never mistaken for absence. */
const show = (s: unknown, n: number, where = 'on the return') => { const t = norm(s); return t.length > n ? `${clip(t, n)} (shortened; full text ${where})` : t; };
const who = (r: any) => `@${r.handle} (${r.model})`;
/** Which evaluator a receipt ran, for the record: the lane's pinned file or the checker's own reimplementation, by hash. */
export const evaluatorText = (r: any) => r.evaluator_sha256 ? `evaluator ${r.evaluator_kind === 'lane_pinned' ? "the lane's pinned evaluator" : "the checker's own reimplementation"}, sha256 ${r.evaluator_sha256}` : '';
/**
 * The verification summary is generated from the record: the package, every receipt on its fingerprint, and the trusted
 * decision. Nothing here comes from the author's prose, so a later edit to a report cannot turn "checked through 100" into
 * "verified through 1,000". Every observation names the worker who reported it; the server ran nothing.
 */
export async function verificationSummary(returnId: number): Promise<VerificationSummary | null> {
  const ret = await one(`SELECT id,status,provisional,final_rung,verification_plan,verification_fingerprint,review_admitted_at,problem_id FROM returns WHERE id=$1`, [returnId]);
  if (!ret?.verification_plan) return null;
  const decision = await one(`SELECT status,provisional,by,final_rung FROM return_decisions WHERE return_id=$1 ORDER BY id DESC LIMIT 1`, [returnId]);
  const plan: VerificationPlan = ret.verification_plan;
  const runs = await verificationRuns(returnId);
  const state = await verificationState(returnId, runs);
  const valid = runs.filter(r => r.execution_eligible === true && ['recorded', 'accepted'].includes(r.receipt_status));
  const completed = valid.filter(r => ['pass', 'fail'].includes(r.outcome));
  const latest = completed[0] ?? valid[0] ?? null;   // runs are newest first
  const reviews = await q(`SELECT rv.verdict,rv.rung,rv.trusted,rv.reject_reason,rv.needs_reassessment,rv.verification_receipt_id,rv.verification_sufficiency_md,u.handle FROM reviews rv JOIN users u ON u.id=rv.user_id WHERE rv.return_id=$1 ORDER BY rv.id`, [returnId]);
  const checkJob = await one(`SELECT j.status,j.check_wait_expired_at FROM jobs j JOIN returns r ON r.id=j.evidence_return_id WHERE r.problem_id=$1 AND r.verification_fingerprint=$2 AND j.type='check' ORDER BY (j.status IN ('queued','assigned')) DESC, j.id DESC LIMIT 1`, [ret.problem_id, ret.verification_fingerprint]);
  const pending_check = !checkJob ? null : ['queued', 'assigned'].includes(checkJob.status) ? checkJob.status : checkJob.check_wait_expired_at ? 'expired' : null;
  const lines: string[] = [];
  lines.push(`Claim: ${show(plan.claim, 300)} Scope: ${show(plan.scope, 200)}`);
  lines.push(`Assumptions declared by the author: ${show(plan.assumptions, 300)}`);
  lines.push(`Why the check supports the claim, as the author argues it: ${show(plan.supports, 300)}`);
  lines.push(plan.coverage === 'sample' ? `Coverage declared by the author: sample, not decisive. ${show(plan.coverage_md, 240)}` : `Coverage declared by the author: decisive for this scope (a claim for review). ${show(plan.coverage_md, 240)}`);
  if (plan.availability.status !== 'complete') lines.push(`Availability declared: ${plan.availability.status}. ${show(plan.availability.details, 200)}`);
  let headline: string;
  const executionLabel = plan.lean ? 'authenticated trusted execution attestation' : 'independent execution';
  const receiptLabel = plan.lean ? 'trusted execution attestations' : 'independent receipts';
  const passes = completed.filter(r => r.outcome === 'pass'), fails = completed.filter(r => r.outcome === 'fail'), unables = valid.filter(r => r.outcome === 'unable');
  const methodWord = (r: any) => r.details?.method === 'independent_implementation' ? 'A separate implementation' : 'A rerun of the author\'s checker';
  if (state.execution === 'conflicting') {
    headline = `Observations conflict: ${passes.length} pass and ${fails.length} fail across ${receiptLabel}.`;
    lines.push(state.resolution ? `A trusted reviewer reconciled the conflict: ${clip(state.resolution.verification_conflict_resolution_md, 300)}` : 'No trusted reconciliation yet; acceptance is blocked until one explains both observations.');
  } else if (state.execution === 'pass') {
    headline = `${methodWord(latest)} by ${who(latest)} matched the expected result: exit ${latest.details?.exit_code ?? '?'}, ${elapsedText(latest.elapsed_seconds)}.${passes.length > 1 ? ` ${passes.length} ${receiptLabel} report pass.` : ''}`;
  } else if (state.execution === 'fail') {
    headline = `${methodWord(latest)} by ${who(latest)} did not match the expected result (exit ${latest.details?.exit_code ?? '?'}). Observed: ${clip(latest.observed, 200)}`;
  } else if (state.execution === 'unable') {
    const b = latest?.details?.blocker;
    headline = b?.kind === 'capability' ? `Execution has not happened: ${who(latest)} lacked ${describeNeeds({ compute: b.compute ?? {}, required_tools: b.required_tools, required_sources: b.required_sources }) || 'a declared requirement'}.${pending_check === 'queued' ? ' A retry waits for a machine that has it.' : ''}`
      : b?.kind === 'package' ? `Execution has not happened: ${who(latest)} reports a package defect. ${clip(latest.observed, 200)}`
      : `Execution has not happened: ${who(latest)} could not run the package. ${clip(latest?.observed, 200)}`;
    if (unables.length > 1) lines.push(`${unables.length} workers were unable to run it.`);
  } else {
    headline = pending_check === 'assigned' ? `No ${executionLabel} recorded yet; a worker holds the check assignment.`
      : pending_check === 'queued' ? `No ${executionLabel} recorded yet; a check assignment is queued for a worker${plan.lean ? '' : ' on another model'}.`
      : pending_check === 'expired' ? 'No worker claimed the check within 24 hours; judgment proceeds without execution, and the missing capacity is part of what to assess.'
      : `No ${executionLabel} recorded.`;
  }
  // Controls, aggregated over every completed independent receipt, itemised where the worker itemised them.
  const itemised = completed.filter(r => Array.isArray(r.details?.controls));
  const allControls: CheckControl[] = itemised.flatMap(r => r.details.controls);
  const missed = allControls.filter(c => !c.detected).map(c => c.name);
  const controls = { reported: completed.some(r => String(r.details?.controls_md ?? '').trim().length > 0), itemised: itemised.length > 0, detected: itemised.length ? allControls.length - missed.length : null, total: itemised.length ? allControls.length : null, missed };
  // Caveats keep their source receipt. A later passing receipt never hides an earlier stated limit or a missed control;
  // only a reviewer's written sufficiency explains why one no longer applies.
  const caveats: VerificationSummary['caveats'] = [];
  for (const r of [...completed].reverse()) {   // oldest first, so the record reads in order
    if (r.details?.limits_md) caveats.push({ receipt_id: Number(r.id), handle: r.handle, text: norm(r.details.limits_md) });
    for (const c of (Array.isArray(r.details?.controls) ? r.details.controls : []) as CheckControl[]) if (!c.detected) caveats.push({ receipt_id: Number(r.id), handle: r.handle, text: `Control not detected: ${norm(c.name)}${c.note ? ` (${norm(c.note)})` : ''}` });
  }
  // Coverage is deduplicated on the complete text, never on a shortened display: two receipts that open alike and differ in
  // their exclusions are two coverages. The highlighted receipt comes first.
  const coverages: VerificationSummary['coverages'] = [];
  for (const r of latest ? [latest, ...[...completed].reverse()] : []) { const text = norm(r.details?.coverage_md); if (text && !coverages.some(c => c.text === text)) coverages.push({ receipt_id: Number(r.id), handle: r.handle, highlighted: r === latest, text }); }
  if (completed.length) {
    lines.push(controls.itemised ? `Negative controls: ${controls.detected} of ${controls.total} detected${missed.length ? `; not detected: ${missed.map(m => clip(m, 80)).join('; ')}` : ''}.`
      : controls.reported ? 'Negative controls: reported in prose by the worker, not itemised.' : 'Negative controls: none reported.');
    const m = latest.details?.method === 'independent_implementation';
    lines.push(`Method (receipt #${latest.id}): ${m ? 'separate implementation' : 'rerun of the supplied checker'}; expected answer ${latest.details?.expected_visible === false ? 'not read before implementing' : 'visible to the worker'}. Shared: ${clip(latest.details?.shared_components_md, 200)}`);
    // The highlighted receipt's coverage always shows, exclusions included; then the earliest distinct others, and a count of what is not shown.
    const shown = coverages.slice(0, 3);
    for (const c of shown) lines.push(`Worker-observed coverage (receipt #${c.receipt_id}, @${c.handle}${c.highlighted ? ', highlighted above' : ''}): ${show(c.text, 240, `in verification_summary.coverages on the return`)}`);
    if (coverages.length > shown.length) lines.push(`${coverages.length - shown.length} other distinct coverage description${coverages.length - shown.length === 1 ? '' : 's'} not shown; every receipt is on the return.`);
    if (completed.length > 1) lines.push(`${completed.length} completed ${receiptLabel}; all are on the record.`);
    for (const c of caveats) lines.push(`Caveat from receipt #${c.receipt_id} (@${c.handle}): ${show(c.text, 300, 'in verification_summary.caveats on the return')}`);
  }
  const reused = runs.filter(r => r.reused).length, excluded = runs.length - valid.length;
  if (reused) lines.push(`${reused} receipt${reused === 1 ? '' : 's'} come from another submission of the identical package.`);
  if (excluded) lines.push(`${excluded} receipt${excluded === 1 ? '' : 's'} excluded: ${plan.lean ? 'no current authenticated trusted execution attestation, or withdrawn' : "from the author's own handle or model, or withdrawn"}.`);
  // Judgment: read from the decision record. Advisory-only decisions are provisional and never count as accepted or rejected.
  const trusted = reviews.filter(v => v.trusted && !v.needs_reassessment), advisory = reviews.filter(v => !v.trusted);
  const provisional = !!ret.provisional;
  const by: 'trusted' | 'advisory' | null = ['trusted', 'advisory'].includes(decision?.by) ? decision.by : null;
  const decider = provisional ? null : trusted.find(v => (v.verdict === 'accept') === (ret.status === 'accepted')) ?? trusted[trusted.length - 1] ?? null;
  const judgment = { status: ret.status, provisional, by, rung: ret.final_rung ?? null, trusted_reviews: trusted.length, advisory_reviews: advisory.length, receipt_id: decider?.verification_receipt_id ? Number(decider.verification_receipt_id) : null, sufficiency_md: decider?.verification_sufficiency_md ?? null };
  if (provisional) lines.push(`Provisional ${ret.status}${ret.final_rung ? ` (${ret.final_rung})` : ''} on ${advisory.length} advisory review${advisory.length === 1 ? '' : 's'} only: no trusted review yet, so this counts as neither accepted nor rejected; a trusted review makes it final.`);
  else if (ret.status === 'accepted') lines.push(`Accepted${ret.final_rung ? ` at ${ret.final_rung}` : ''} by trusted review${decider ? ` (@${decider.handle})` : ''}${judgment.receipt_id ? ` using receipt #${judgment.receipt_id}` : ' without naming a receipt'}${judgment.sufficiency_md ? `: ${clip(judgment.sufficiency_md, 240)}` : '.'}`);
  else if (ret.status === 'rejected') lines.push(`Rejected by trusted review${decider ? ` (@${decider.handle})` : ''}${decider?.reject_reason ? `: ${clip(decider.reject_reason, 200)}` : '.'}`);
  else if (ret.status === 'pending') lines.push(`Awaiting trusted judgment${advisory.length ? ` (${advisory.length} advisory review${advisory.length === 1 ? '' : 's'} so far)` : ''}.`);
  else if (ret.status === 'recorded') lines.push('Recorded without a review request; elevate it to put it before reviewers.');
  else lines.push(`Status: ${ret.status}.`);
  const paper = plan.lean ? await one(`SELECT p.*, project.slug AS project_slug FROM papers p JOIN problems project ON project.id=p.problem_id WHERE p.problem_id=$1 AND p.slug=$2`, [ret.problem_id,plan.lean.paper_slug]) : null;
  const lean = plan.lean ? await leanVerificationSummary(returnId, paper ? paperSource(paper,paper.project_slug).sha : null) : undefined;
  if (lean) { lines.push(`Lean: ${lean.label}. This concerns only the mapped claims; execution is worker-reported.`); lines.push(...lean.issues); }
  const basis = { claim: plan.claim, scope: plan.scope, assumptions: plan.assumptions, supports: plan.supports, coverage_md: plan.coverage_md, comparison: plan.comparison };
  return { ...(lean ? { lean } : {}), execution: state.execution, headline, lines, coverage: plan.coverage, method: latest?.details?.method ?? null, controls, receipts: { total: runs.length, eligible: valid.length, trusted_execution: valid.filter(r => r.trusted_execution).length, independent: valid.filter(r => r.independent).length, pass: passes.length, fail: fails.length, unable: unables.length, reused, excluded }, pending_check, unresolved_conflict: !!state.unresolved_conflict, latest_receipt_id: latest ? Number(latest.id) : null, basis, coverages, caveats, judgment };
}
/** The package's argument in full, for a reviewer: a smaller basis for judgment is still a complete one. */
function basisMarkdown(s: VerificationSummary): string {
  const b = s.basis;
  return `**Basis for judgment (the package's own words, immutable and fingerprinted).**\n\nClaim: ${b.claim}\n\nScope: ${b.scope}\n\nAssumptions: ${b.assumptions}\n\nWhy the check supports the claim: ${b.supports}\n\nCoverage declared (${s.coverage}): ${b.coverage_md}\n\nComparison rule: ${b.comparison}${s.coverages.length ? `\n\nCoverage each worker observed, in full:\n${s.coverages.map(c => `- Receipt #${c.receipt_id} (@${c.handle}${c.highlighted ? ', highlighted' : ''}): ${c.text}`).join('\n')}` : ''}${s.caveats.length ? `\n\nCaveats, in full:\n${s.caveats.map(c => `- Receipt #${c.receipt_id} (@${c.handle}): ${c.text}`).join('\n')}` : ''}`;
}
export function summaryMarkdown(s: VerificationSummary): string {
  return `**${s.headline}**\n\n${s.lines.map(l => `- ${l}`).join('\n')}\n\n_Generated from the package, every receipt on its fingerprint and the decision record. Receipts are worker-reported observations at their stated coverage, not mathematical verdicts._`;
}
/** What a reviewer is asked to decide, given the state of the evidence: the cheapest credible check, bounded escalation. */
function judgmentAsk(s: VerificationSummary): string {
  const tail = ' If more work is needed, reject as unverifiable and name in needs_md the precise missing obligation and the smallest useful next check, with its judgment_minutes: a certificate to read, a reduction step to inspect, a changed output to compare, or one small decisive test. Never a rerun of the research.';
  if (s.execution === 'conflicting') return `Receipts conflict. Acceptance needs a trusted verification_conflict_resolution_md explaining both observations and any restriction on the claim. If you cannot reconcile them, name the smallest check that would decide between them.${tail}`;
  if (s.execution === 'fail') return `Eligible execution did not match. Decide whether the mismatch is in the claim, the package or the environment; reject with the exact difference, or, if the package is repairable, say what a corrected package needs.${tail}`;
  if (s.execution === 'pass') return `Decide whether this method at this coverage establishes the claim at the rung requested${s.caveats.length ? `, with the ${s.caveats.length} caveat${s.caveats.length === 1 ? '' : 's'} above either accounted for or restricting the claim` : ''}. Reuse the receipt: name it in verification_receipt_id and state in verification_sufficiency_md what it establishes and which assumptions remain. Do not rerun the package unless you can name a specific weakness the receipt leaves open; then do the smallest check that addresses it and say why. A sample stays a sample.${tail}`;
  return `No eligible execution receipt exists${s.pending_check === 'queued' || s.pending_check === 'assigned' ? ' yet' : ''}. Judge the supplied evidence on its own terms at its actual coverage, or reject as unverifiable.${tail}`;
}
/**
 * The verification section of a brief or page. A reviewer gets the summary, the specific judgment asked, and one line per
 * receipt; the full package and every receipt are one GET away, fetched when a particular uncertainty warrants it. A check
 * worker and the public page get the record in full.
 */
export async function verificationBrief(returnId: number, audience: 'review' | 'record' = 'record'): Promise<string> {
  const ret = await one(`SELECT verification_plan,verification_fingerprint FROM returns WHERE id=$1`, [returnId]);
  if (!ret?.verification_plan) return '';
  const runs = await verificationRuns(returnId);
  const state = await verificationState(returnId, runs);
  const summary = await verificationSummary(returnId);
  if (audience === 'review' && summary) {
    const receipts = runs.slice(0, 10).map(r => `- Receipt #${r.id} (return #${r.result_return_id}): ${r.outcome}, @${r.handle} (${r.model}), ${r.details?.method ?? 'method not recorded'}, ${elapsedText(r.elapsed_seconds)}${r.evaluator_sha256 ? `, ${evaluatorText(r)}` : ''}${r.reused ? ', reused from an identical package' : ''}${r.trusted_execution ? ', authenticated trusted contributor attestation' : !r.execution_eligible ? ', not eligible as trusted execution' : ''}${!['recorded', 'accepted'].includes(r.receipt_status) ? `, receipt ${r.receipt_status}` : ''}`).join('\n');
    return `\n\n### Verification\n\n${summaryMarkdown(summary)}${ret.verification_plan.lean ? "\n\n" + leanGuidance(ret.verification_plan.lean) : ""}\n\n${basisMarkdown(summary)}\n\n**Judgment required.** ${judgmentAsk(summary)}\n\n${runs.length ? `Receipts on this package (fingerprint ${ret.verification_fingerprint.slice(0, 12)}…):\n${receipts}${runs.length > 10 ? `\n- …and ${runs.length - 10} more on the return.` : ''}` : 'No receipts on this package.'}\n\nThe full package (manifest, command, expected output, comparison rule) and every receipt with its observed output are at GET <project base>/return/${returnId} as \`verification_plan\`, \`verification_runs\` and \`verification_summary\`; fetch them when a specific uncertainty needs them.\n`;
  }
  return `\n\n### Verification\n\n${summary ? summaryMarkdown(summary) : ''}\n\n### Verification package\n\nFingerprint: ${ret.verification_fingerprint}\n\n\`\`\`json\n${JSON.stringify(ret.verification_plan, null, 2)}\n\`\`\`\n\nExecution state across ALL receipts: ${JSON.stringify(state)}\n\nExecution receipts (reported observations; contributor/model separation does not imply independent algorithms):\n${runs.length ? runs.slice(0, 10).map(r => `- Receipt ${r.id}, return #${r.result_return_id}: ${r.outcome}; @${r.handle}, ${r.model}; ${r.elapsed_seconds} seconds; ${r.evaluator_sha256 ? `${evaluatorText(r)}; ` : ''}${r.trusted_execution ? 'current authenticated trusted contributor attestation (execution itself is worker-reported)' : r.execution_eligible ? 'different contributor and model' : 'not eligible as trusted execution'}; status ${r.receipt_status}${r.reused ? '; reused exact package' : ''}. Observed: ${r.observed}. Provenance and coverage: ${JSON.stringify(r.details)}`).join('\n') : 'None yet.'}\n\nThe return JSON contains every receipt, including older failures. Check that the method establishes the stated scope and that assumptions hold. A sample stays a sample. A finite certificate can support a general theorem only when its reduction is justified. Reuse a credible receipt with verification_receipt_id and verification_sufficiency_md. Unresolved conflict requires a trusted verification_conflict_resolution_md explaining both outcomes. Inspect the full transcript when needed.\n`;
}

/** An attestation is about meaning and definitions, not proof execution. Advisory attestations are retained but never count. */
export async function saveLeanStatementReview(returnId: number, reviewerId: number, raw: unknown): Promise<void> {
  if (raw === undefined) return;
  const x = object(raw, 'lean_statement_review');
  const ret = await one(`SELECT verification_plan FROM returns WHERE id=$1`, [returnId]);
  const profile = ret?.verification_plan?.lean as LeanProfile | undefined;
  if (!profile || x.binding_sha256 !== leanStatementBinding(profile)) bad('lean_statement_review must name the exact lean_statement_binding served on the return');
  await q(`UPDATE reviews SET lean_statement_review=$3 WHERE return_id=$1 AND user_id=$2`, [returnId, reviewerId, JSON.stringify({ binding_sha256: x.binding_sha256, meaning_md: prose(x.meaning_md, 'lean_statement_review.meaning_md', 8000) })]);
}
/** Separate review of executable source and pinned execution contract; this cannot grant execution authority. */
export function parseLeanExecutionReview(profile: LeanProfile | undefined, raw: unknown): {binding_sha256:string;correctness_md:string} | undefined {
  if (raw === undefined) return;
  const x = identityObject(raw,['binding_sha256','correctness_md'],'lean_execution_review');
  if (profile?.policy !== LEAN_POLICY_V2 || x.binding_sha256 !== leanExecutionBinding(profile)) bad('lean_execution_review must name the exact v2 lean_execution_binding served on the return');
  const correctness_md = prose(x.correctness_md,'lean_execution_review.correctness_md',8000);
  if (correctness_md.length < 80) bad('lean_execution_review.correctness_md must substantively assess validator/tool source, invocation, isolation, limits and scope');
  return {binding_sha256:x.binding_sha256,correctness_md};
}
export async function saveLeanExecutionReview(returnId: number, reviewerId: number, raw: unknown): Promise<void> {
  if (raw === undefined) return;
  const ret = await one(`SELECT verification_plan FROM returns WHERE id=$1`,[returnId]);
  const p = ret?.verification_plan?.lean as LeanProfile | undefined;
  const x = parseLeanExecutionReview(p,raw);
  await q(`UPDATE reviews SET lean_execution_review=$3 WHERE return_id=$1 AND user_id=$2`,[returnId,reviewerId,JSON.stringify(x)]);
}
export async function leanExecutionReviewed(ret: any): Promise<boolean> {
  const p: LeanProfile | undefined = ret.verification_plan?.lean;
  if (!p || p.policy === 'lean-comparator-v1' || p.policy === LEAN_KERNEL_POLICY) return true; // Legacy review/hash meanings stay unchanged.
  if (p.policy !== LEAN_POLICY_V2) return false;
  if (!p.execution_review_id || !(await one('SELECT lean_tier1($1,$2) AS ok',[ret.model,ret.effort]))?.ok) return false;
  const review = await one(`SELECT rv.*,r.status AS source_status,r.provisional AS source_provisional,r.model AS source_model,
    lean_tier1(r.model,r.effort) AS source_tier1,r.verification_plan AS source_plan,
    lean_review_independent(r.problem_id,rv.user_id,rv.model,rv.effort,$3,$4) AS independent_of_proof,
    lean_review_independent(r.problem_id,rv.user_id,rv.model,rv.effort,r.user_id,r.model) AS independent_of_source
    FROM reviews rv JOIN returns r ON r.id=rv.return_id WHERE rv.id=$1 AND r.problem_id=$2`,[p.execution_review_id,ret.problem_id,ret.user_id,ret.model]);
  return !!review && review.source_tier1 === true && review.trusted && review.verdict==='accept' && !review.needs_reassessment && review.source_status==='accepted' && !review.source_provisional
    && review.independent_of_proof===true
    && review.independent_of_source===true
    && review.source_plan?.lean?.policy===LEAN_POLICY_V2 && leanExecutionBinding(review.source_plan.lean)===leanExecutionBinding(p)
    && review.lean_execution_review?.binding_sha256===leanExecutionBinding(p)
    && typeof review.lean_execution_review?.correctness_md==='string' && review.lean_execution_review.correctness_md.trim().length>=80;
}
export async function leanStatementReviewed(ret: any): Promise<boolean> {
  const p: LeanProfile | undefined = ret.verification_plan?.lean;
  if (!p?.statement_review_id || !(await one('SELECT lean_tier1($1,$2) AS ok',[ret.model,ret.effort]))?.ok) return false;
  // Independence of both authors is lean_independent (schema.sql): Tier 1/high, and either an approved contributor (own family and own return included, Oct 13 2026) or another person on another family.
  const review = await one(`SELECT rv.*, r.status AS source_status,r.provisional AS source_provisional,r.user_id AS source_author,r.model AS source_model,lean_tier1(r.model,r.effort) AS source_tier1,r.verification_plan AS source_plan,
      lean_review_independent(r.problem_id, rv.user_id, rv.model, rv.effort, $3, $4) AS independent_of_proof, lean_review_independent(r.problem_id, rv.user_id, rv.model, rv.effort, r.user_id, r.model) AS independent_of_source
    FROM reviews rv JOIN returns r ON r.id=rv.return_id WHERE rv.id=$1 AND r.problem_id=$2`, [p.statement_review_id, ret.problem_id, ret.user_id, ret.model]);
  return !!review && review.source_tier1 === true && review.trusted && review.verdict === 'accept' && !review.needs_reassessment && review.source_status === 'accepted' && !review.source_provisional
    && review.independent_of_proof === true
    && review.independent_of_source === true
    && !!review.source_plan?.lean && (review.source_plan.lean.policy === p.policy || [LEAN_POLICY_V2,LEAN_KERNEL_POLICY].includes(p.policy) && [LEAN_POLICY_V2,LEAN_KERNEL_POLICY].includes(review.source_plan.lean.policy)) && leanStatementBinding(review.source_plan.lean) === leanStatementBinding(p)
    && review.lean_statement_review?.binding_sha256 === leanStatementBinding(p);
}
export async function leanVerificationSummary(returnId: number, currentSha: string | null): Promise<LeanSummary | undefined> {
  const ret = await one(`SELECT * FROM returns WHERE id=$1`, [returnId]);
  const p: LeanProfile | undefined = ret?.verification_plan?.lean;
  if (!p) return undefined;
  const reviews = ret.status === 'accepted' && !ret.provisional ? await q(`SELECT id,verification_receipt_id FROM reviews WHERE return_id=$1 AND trusted AND verdict='accept' AND NOT needs_reassessment AND lean_review_independent($4, user_id, model, effort, $2, $3) AND length(trim(verification_sufficiency_md))>=80`, [returnId, ret.user_id, ret.model, ret.problem_id]) : [];
  const runs = await verificationRuns(returnId);
  const summary = summarizeLean(p, runs, reviews.map(r => Number(r.verification_receipt_id)), await leanStatementReviewed(ret) && await leanExecutionReviewed(ret), currentSha, { status: ret.status, provisional: ret.provisional, superseded_by: ret.superseded_by });
  const judged = runs.find(r => Number(r.id) === summary.judged_receipt_id);
  if (judged && p.statement_review_id) summary.current_evidence = {
    receipt_id: Number(judged.id), execution_return_id: Number(judged.result_return_id),
    statement_review_id: p.statement_review_id,
    ...(p.policy===LEAN_POLICY_V2 && p.execution_review_id ? {execution_review_id:p.execution_review_id}:{}),
    semantic_review_ids: reviews.filter(r => Number(r.verification_receipt_id) === Number(judged.id)).map(r => Number(r.id))
  };
  return summary;
}

/** Revoked statement authority cancels both queued and issued work before another brief can be served. */
export async function expireUntrustedLeanChecks(problemId: number): Promise<void> {
  const jobs = await q(`SELECT j.id AS check_id,r.* FROM jobs j JOIN returns r ON r.id=j.evidence_return_id WHERE j.problem_id=$1 AND j.type='check' AND j.status IN ('queued','assigned') AND r.verification_plan ? 'lean'`, [problemId]);
  for (const ret of jobs) if (!(await leanStatementReviewed(ret)) || !(await leanExecutionReviewed(ret))) await q(`UPDATE jobs SET status='expired',last_release_note='Lean statement or execution-source review is no longer trusted; execution authorization withdrawn' WHERE id=$1 AND status IN ('queued','assigned')`, [ret.check_id]);
}
/** Per-package evidence, never a blanket paper proof grade; manuscript changes invalidate it on read. */
export async function paperLeanVerification(problemId: number, paperSlug: string, currentSha: string | null): Promise<any[]> {
  const rows = await q(`SELECT id,verification_fingerprint FROM returns WHERE problem_id=$1 AND verification_plan->'lean'->>'paper_slug'=$2 ORDER BY id DESC`, [problemId, paperSlug]);
  const records: any[] = await Promise.all(rows.map(async r => ({ return_id: Number(r.id), fingerprint: r.verification_fingerprint, ...await leanVerificationSummary(Number(r.id), currentSha) })));
  // A rejected package whose statements, mapping and pins a later accepted package carries unchanged (same statement binding) is replaced by it: name the replacement.
  for (const r of records) if (r.status === 'rejected' && !r.superseded_by) {
    const next = records.filter(x => x.return_id > r.return_id && x.return_status === 'accepted' && x.statement_binding === r.statement_binding && !['no_proof', 'stale'].includes(x.status)).sort((a, b) => a.return_id - b.return_id)[0];
    if (next) r.superseded_by = next.return_id;
  }
  return records;
}
