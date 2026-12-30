import {q} from '../db/index.js';
import {findSecret, findHarnessId, redactHarnessIds} from './files.js';
import {stepEvidenceSQL, unchangedComparison} from './research.js';

// These fingerprints describe assignment fit, never the truth of a research claim.
export const JOB_FIT_SQL = `md5(jsonb_build_array(j.brief_md,j.compute_hint,j.required_tools,j.required_sources,j.research_route_id,j.research_source_return_id,j.step_checked_through,j.agent_direction_revision)::text)`;
// New task-scoped checkpoints separate comparison bookkeeping from task changes.
// Keep the complete real brief and requirements; do not strip prose or rewrite history.
const TASK_JOB_FIT_SQL = `md5(jsonb_build_array(j.brief_md,j.compute_hint,j.required_tools,j.required_sources,j.research_route_id,j.research_source_return_id,j.agent_direction_revision)::text)`;
export const SOURCE_EPOCH_SQL = `jsonb_build_array((SELECT max(id) FROM document_publications WHERE problem_id=j.problem_id),(SELECT max(created_at) FROM document_versions WHERE problem_id=j.problem_id))`;
export const SESSION_FIT = (s: string) => `jsonb_build_array(${s}.compute,${s}.capabilities->'tools',${s}.capabilities->'sources',${s}.capabilities->'execution',${s}.ai->'subagents',${s}.ai->'max_hours_per_assignment')`;
// Scope is explicit, never inferred from scientific prose. Keep the original full
// snapshot even for scoped comparisons, so old checkpoints and receipts survive.
const runtimeFit = (fit: string) => `jsonb_set(${fit},'{3}',CASE WHEN jsonb_typeof(${fit}->3)='object'
  THEN coalesce(nullif((${fit}->3)-'publication_context_privacy','{}'::jsonb),'null'::jsonb)
  ELSE coalesce(${fit}->3,'null'::jsonb) END)`;

/** Explicit mutable paths plus the complete material route set and its public artifacts.
 * IDs detect versions inserted by an older transaction; absent paths have a visible null baseline.
 * No client-provided hash, prose inference, MAX(return.id) or display LIMIT hides changed evidence. */
const routeSourceEpoch = (paths: string, materialCertificate = true) => `jsonb_build_array(
  (SELECT coalesce(jsonb_agg(jsonb_build_array(w.path,
    (SELECT max(p.id) FROM document_publications p WHERE p.problem_id=j.problem_id AND p.path=w.path),
    (SELECT max(v.id) FROM document_versions v WHERE v.problem_id=j.problem_id AND v.path=w.path)) ORDER BY w.path),'[]'::jsonb)
    FROM unnest(${paths}::text[]) w(path)),
  (SELECT md5(coalesce(jsonb_agg(jsonb_build_array(r.id,r.status,r.final_rung,r.revision_sha,r.revision_base_sha,
      r.verification_fingerprint,r.research,
      (SELECT coalesce(jsonb_agg(f.file_sha ORDER BY f.file_sha),'[]'::jsonb) FROM file_refs f
        JOIN files blob ON blob.sha256=f.file_sha AND blob.deleted_at IS NULL WHERE f.ref_type='return' AND f.ref_id=r.id)) ORDER BY r.id),'[]'::jsonb)::text)
    FROM returns r WHERE r.problem_id=j.problem_id AND r.id IN (
      SELECT material.id FROM (${stepEvidenceSQL('j.problem_id','j.research_route_id')}) material
      UNION SELECT j.research_source_return_id UNION SELECT certificate.id FROM returns certificate
        WHERE certificate.id=j.step_checked_through ${materialCertificate ? `AND NOT ${unchangedComparison('certificate')}` : ''})))`;

// Non-route scope was previously refused. Its new branch watches the complete
// correction obligation and source artifacts; existing route snapshots stay exact.
const taskFindings = `SELECT f.* FROM findings f WHERE f.problem_id=j.problem_id AND (f.job_id=j.id OR EXISTS (
  SELECT 1 FROM job_correction_prerequisites p WHERE p.job_id=j.id AND p.finding_id=f.id))`;
export const taskSourceEpoch = (paths: string, materialCertificate = true) => `CASE WHEN j.research_route_id IS NOT NULL
  THEN ${routeSourceEpoch(paths, materialCertificate)} ELSE jsonb_build_array(
    (SELECT coalesce(jsonb_agg(jsonb_build_array(w.path,
      (SELECT max(p.id) FROM document_publications p WHERE p.problem_id=j.problem_id AND p.path=w.path),
      (SELECT max(v.id) FROM document_versions v WHERE v.problem_id=j.problem_id AND v.path=w.path)) ORDER BY w.path),'[]'::jsonb)
      FROM unnest(${paths}::text[]) w(path)),
    (SELECT coalesce(jsonb_agg(jsonb_build_array(f.id,f.path,f.content_sha,f.return_id,f.review_id,f.note,f.scope,f.status,
      f.resolved_by_return_id,f.resolved_sha) ORDER BY f.id),'[]'::jsonb) FROM (${taskFindings}) f),
    (SELECT md5(coalesce(jsonb_agg(jsonb_build_array(r.id,r.status,r.final_rung,r.provisional,r.report_md,r.also_fix,
      r.revision_sha,r.revision_base_sha,r.verification_fingerprint,
      (SELECT coalesce(jsonb_agg(x.file_sha ORDER BY x.file_sha),'[]'::jsonb) FROM file_refs x JOIN files blob ON blob.sha256=x.file_sha
        AND blob.deleted_at IS NULL WHERE x.ref_type='return' AND x.ref_id=r.id)) ORDER BY r.id),'[]'::jsonb)::text)
      FROM returns r WHERE r.problem_id=j.problem_id AND r.id IN (
        SELECT f.return_id FROM (${taskFindings}) f
        UNION SELECT rv.return_id FROM reviews rv JOIN (${taskFindings}) f ON f.review_id=rv.id
        UNION SELECT j.parent_return_id UNION SELECT j.evidence_return_id UNION SELECT j.research_source_return_id))
  ) END`;

export function parseDeferral(raw: any) {
  if (raw === undefined) return null;
  if (!raw || !['execution','source'].includes(raw.kind)) throw new Error('deferral.kind must be execution or source; mathematical obstacles belong in research evidence');
  const fitScope = raw.fit_scope ?? 'legacy';
  if (!['legacy','runtime','publication'].includes(fitScope) || (raw.kind==='source' && fitScope!=='legacy'))
    throw new Error('deferral.fit_scope must be legacy, runtime or publication; source deferrals use legacy');
  const sourceScope=raw.source_scope ?? 'project';
  if (!['project','task'].includes(sourceScope) || (sourceScope==='task' && raw.kind==='execution' && fitScope!=='runtime'))
    throw new Error('deferral.source_scope task requires a source or explicit runtime execution deferral');
  let sourcePaths: string[]=[];
  if (sourceScope==='task') {
    if (!Array.isArray(raw.source_paths) || raw.source_paths.length>20 || raw.source_paths.some((p:any)=>
      typeof p!=='string' || !p || p!==p.trim() || p.length>300 || /[\u0000-\u001f\u007f]/.test(p) || p.startsWith('/') || p.includes('\\') || p.includes(':') ||
      p.split('/').some((part:string)=>!part || part==='.' || part==='..') || findSecret(p) || findHarnessId(p)))
      throw new Error('deferral.source_paths requires at most 20 relative project-document paths (explicit [] for immutable artifacts only)');
    sourcePaths=[...new Set<string>(raw.source_paths)].sort();
  } else if (raw.source_paths!==undefined) throw new Error('deferral.source_paths requires source_scope task');
  for (const key of ['evidence_md','reopen_when']) {
    if (typeof raw[key] !== 'string' || !raw[key].trim() || raw[key].length > 2000) throw new Error(`deferral.${key} requires 1–2000 characters`);
    if (findSecret(raw[key]) || findHarnessId(raw[key])) throw new Error('deferral must contain no credentials or private harness identifiers');
  }
  return {kind:raw.kind, fit_scope:fitScope, source_scope:sourceScope, source_paths:sourcePaths, evidence_md:raw.evidence_md, reopen_when:raw.reopen_when};
}

/** Historical imports cannot reconstruct an earlier scoped source/control snapshot. */
export function parseHistoricalDeferral(raw: any) {
  const d=parseDeferral(raw);
  if (!d || d.fit_scope!=='legacy' || d.source_scope!=='project')
    throw new Error('Historical imports require legacy fit and project source scope; scoped checkpoints must accompany a new owned release');
  return d;
}

/** Called only after the original assignment's ownership checks, in its release transaction. */
export async function recordDeferral(job: any, deferral: ReturnType<typeof parseDeferral>) {
  if (!deferral) return;
  await q(`INSERT INTO assignment_deferrals(job_id,attempt_id,user_id,department_id,model,kind,job_fingerprint,session_fit,source_epoch,evidence_md,reopen_when,fit_scope,source_scope,source_paths,task_source_epoch,task_job_fingerprint)
    SELECT j.id,j.attempt_id,s.user_id,s.department_id,s.model,$2,${JOB_FIT_SQL},${SESSION_FIT('s')},${SOURCE_EPOCH_SQL},$3,$4,$5,$6,$7,
      CASE WHEN $6='task' THEN ${taskSourceEpoch('$7')} ELSE NULL END,
      CASE WHEN $6='task' THEN ${TASK_JOB_FIT_SQL} ELSE NULL END
    FROM jobs j JOIN sessions s ON s.id=j.assigned_session WHERE j.id=$1 AND j.status='assigned'
    ON CONFLICT (attempt_id) DO NOTHING`, [job.id,deferral.kind,deferral.evidence_md,deferral.reopen_when,deferral.fit_scope,deferral.source_scope,deferral.source_paths]);
}

/** A new session in the same department reuses the checkpoint until sources, task or actual controls change.
 * Explicit human job/direction choices bypass this investment policy, never ownership/trust checks. */
export function deferralEligibility(sid: string) {
  return `NOT EXISTS (SELECT 1 FROM assignment_deferrals d JOIN (SELECT * FROM sessions WHERE id=${sid} OFFSET 0) current ON true
    WHERE d.job_id=j.id AND d.user_id=current.user_id AND d.department_id IS NOT DISTINCT FROM current.department_id
    AND CASE WHEN d.task_job_fingerprint IS NOT NULL THEN d.task_job_fingerprint=${TASK_JOB_FIT_SQL}
      ELSE d.job_fingerprint=${JOB_FIT_SQL} END
    AND (CASE d.fit_scope
      WHEN 'runtime' THEN ${runtimeFit('d.session_fit')}=${runtimeFit(SESSION_FIT('current'))}
      WHEN 'publication' THEN (d.session_fit->3->'publication_context_privacy') IS NOT DISTINCT FROM (current.capabilities->'execution'->'publication_context_privacy')
      ELSE d.session_fit=${SESSION_FIT('current')} END)
    AND NOT EXISTS (SELECT 1 FROM assignment_deferrals newer WHERE newer.id>d.id
      AND ((d.kind='execution' AND newer.kind='execution' AND d.fit_scope='runtime' AND newer.fit_scope='runtime')
        OR (d.kind='source' AND newer.kind='source' AND d.fit_scope='legacy' AND newer.fit_scope='legacy'))
      AND newer.source_scope='task' AND newer.job_id=d.job_id AND newer.user_id=d.user_id
      AND newer.department_id IS NOT DISTINCT FROM d.department_id
      AND (newer.job_fingerprint=d.job_fingerprint OR (newer.task_job_fingerprint IS NOT NULL AND d.task_job_fingerprint IS NOT NULL
        AND newer.task_job_fingerprint=d.task_job_fingerprint))
      AND CASE WHEN d.kind='source' THEN newer.session_fit=d.session_fit ELSE ${runtimeFit('newer.session_fit')}=${runtimeFit('d.session_fit')} END)
    AND CASE WHEN d.source_scope='task' THEN d.task_source_epoch=CASE WHEN d.task_job_fingerprint IS NOT NULL
      THEN ${taskSourceEpoch('d.source_paths')} ELSE ${taskSourceEpoch('d.source_paths', false)} END
      ELSE d.source_epoch=${SOURCE_EPOCH_SQL} END)`;
}

/** The generated questions index must follow its source repairs, not compete with them.
 * Only exact co-origin trusted findings establish this dependency; no prose heuristic changes scientific status. */
export const INDEX_PREREQUISITES_SQL = `NOT EXISTS (SELECT 1 FROM job_correction_prerequisites dep JOIN findings f ON f.id=dep.finding_id WHERE dep.job_id=j.id AND f.status='open') AND NOT (j.type='audit' AND (j.title='Fix research/QUESTIONS.md' OR EXISTS (SELECT 1 FROM findings target_path WHERE target_path.job_id=j.id AND target_path.path='research/QUESTIONS.md') OR EXISTS (SELECT 1 FROM returns rebased WHERE rebased.id=j.follow_up_of AND rebased.revision_path='research/QUESTIONS.md')) AND EXISTS (
  SELECT 1 FROM findings target JOIN findings source ON source.problem_id=target.problem_id
    AND source.path<>target.path AND source.path<>'research/OUTCOMES.md' AND source.scope<>'advisory' AND source.status='open'
    AND ((source.review_id IS NOT NULL AND source.review_id=target.review_id)
      OR (source.review_id IS NULL AND target.review_id IS NULL AND source.return_id=target.return_id))
  WHERE target.job_id=j.id AND target.status='open' AND target.scope<>'advisory'))`;

export async function deferralHistory(jobId: number, sessionId: string | null = null) {
  // Anonymous readers need only history; new jobs usually have none. Avoid
  // planning complete source/control probes for those ordinary page reads.
  const columns='d.id,d.kind,d.fit_scope,d.source_scope,d.source_paths,d.evidence_md,d.reopen_when,d.created_at';
  let rows=await q(`SELECT ${columns},NULL AS current_comparison FROM assignment_deferrals d WHERE d.job_id=$1 ORDER BY d.id`,[jobId]);
  if (sessionId && rows.length) rows=await q(`SELECT ${columns},
    CASE WHEN current.id IS NULL THEN NULL ELSE jsonb_build_object(
      'task_changed',NOT (CASE WHEN d.task_job_fingerprint IS NOT NULL THEN d.task_job_fingerprint=${TASK_JOB_FIT_SQL} ELSE d.job_fingerprint=${JOB_FIT_SQL} END),
      'controls_changed',NOT (CASE d.fit_scope
        WHEN 'runtime' THEN ${runtimeFit('d.session_fit')}=${runtimeFit(SESSION_FIT('current'))}
        WHEN 'publication' THEN (d.session_fit->3->'publication_context_privacy') IS NOT DISTINCT FROM (current.capabilities->'execution'->'publication_context_privacy')
        ELSE d.session_fit=${SESSION_FIT('current')} END),
      'sources_changed',NOT (CASE WHEN d.source_scope='task' THEN d.task_source_epoch=CASE WHEN d.task_job_fingerprint IS NOT NULL
        THEN ${taskSourceEpoch('d.source_paths')} ELSE ${taskSourceEpoch('d.source_paths',false)} END ELSE d.source_epoch=${SOURCE_EPOCH_SQL} END)
    ) END AS current_comparison
    FROM assignment_deferrals d JOIN jobs j ON j.id=d.job_id LEFT JOIN sessions current ON current.id=$2 AND current.problem_id=j.problem_id
    WHERE d.job_id=$1 ORDER BY d.id`,[jobId,sessionId]);
  return rows.map(row=>({...row,evidence_md:redactHarnessIds(row.evidence_md).text,reopen_when:redactHarnessIds(row.reopen_when).text}));
}

export function deferralBrief(rows: any[]): string {
  if (!rows.length) return '';
  return `\n\n## Prior assignment-fit checkpoints\n\nThese are source/execution limits, not mathematical refutations. Current comparisons describe snapshot differences, not proof that a producer now fits. A project-wide source change may be unrelated: check the named prerequisite cheaply, retain its evidence and narrow a new checkpoint only when its complete dependency scope is known. Human-directed revisits remain available.\n\n${rows.map(d=>{
    const c=d.current_comparison;
    const changes=c ? ` Current snapshot: task ${c.task_changed?'changed':'unchanged'}, controls ${c.controls_changed?'changed':'unchanged'}, ${d.source_scope} sources ${c.sources_changed?'changed':'unchanged'}.` : '';
    return `${d.kind} (fit scope: ${d.fit_scope}, source scope: ${d.source_scope}).${changes} ${d.evidence_md} Reopen when: ${d.reopen_when}`;
  }).join('\n\n')}`;
}
