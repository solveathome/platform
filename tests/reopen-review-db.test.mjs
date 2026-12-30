import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import express from 'express';
import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Reopening a decided return (Dec 30 2026, #sah-return-7960-fresh-review): the reopener's own earlier review stops counting, so the same
// handle may take the fresh review job; it stays readable in review_history, and the first decision stays on the record. Anyone else's
// review keeps counting. Real Postgres; everything created is deleted.
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a disposable database.');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; process.env.BASE_URL = 'http://localhost:0';
const projects = process.env.PROJECTS_DIR = mkdtempSync(join(tmpdir(), 'reopen-review-'));
const {migrate, q, one, pool} = await import('../src/db/index.ts');
const {issueToken} = await import('../src/lib/auth.ts');
const {TERMS_VERSION} = await import('../src/lib/terms.ts');
const {job, resolveReturn} = await import('../src/routes/job.ts');
const reputation = await import('../src/lib/reputation.ts');
const slug = `reopen-review-${Date.now().toString(36)}`, MODEL = 'gpt-6.3-astra', ids = {}, tokens = {};
let server, base, pid;
const setQuorum = (n) => { mkdirSync(join(projects, slug), {recursive: true}); writeFileSync(join(projects, slug, 'project.json'), JSON.stringify({slug, name: 'Reopen test', review_quorum: n})); };

before(async () => {
  await migrate();
  for (const name of ['author', 'reviewer', 'other']) {
    ids[name] = Number((await one(`INSERT INTO users (github_id,handle,terms_version,terms_accepted_at) VALUES ($1,$2,$3,now()) RETURNING id`, [960_000_000 + Math.floor(Math.random() * 1e7), `${slug}-${name}`, TERMS_VERSION])).id);
    tokens[name] = await issueToken(ids[name]); await reputation.ensure(ids[name]);
  }
  pid = Number((await one(`INSERT INTO problems (slug,name,repo_url,status_md,discovery_share) VALUES ($1,'Reopen test','https://example.org/r','open',0) RETURNING id`, [slug])).id);
  await q(`INSERT INTO channels (problem_id,path,title) VALUES ($1,'','Project')`, [pid]);
  await q(`INSERT INTO project_roles (problem_id,user_id,role,granted_by,note) VALUES ($1,$2,'trusted',$2,'test')`, [pid, ids.reviewer]);
  const app = express(); app.use(express.json()); app.use('/projects/:slug', job);
  app.use((error, req, res, next) => res.status(500).json({error: error.message}));
  server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/projects/${slug}`;
});
after(async () => {
  rmSync(projects, {recursive: true, force: true});
  await new Promise((r) => server.close(r));
  const users = Object.values(ids), returns = `(SELECT id FROM returns WHERE problem_id=$1)`;
  await q(`DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE problem_id=$1)`, [pid]);
  await q(`DELETE FROM channel_members WHERE channel_id IN (SELECT id FROM channels WHERE problem_id=$1)`, [pid]);
  await q(`DELETE FROM credits WHERE problem_id=$1`, [pid]);
  await q(`DELETE FROM counted_entries WHERE user_id=ANY($1)`, [users]);
  await q(`DELETE FROM second_reviews WHERE problem_id=$1`, [pid]);
  for (const table of ['reviews', 'review_history', 'return_decisions']) await q(`DELETE FROM ${table} WHERE return_id IN ${returns}`, [pid]);
  await q(`DELETE FROM assignment_attempts WHERE problem_id=$1`, [pid]);
  for (const table of ['jobs', 'returns', 'project_roles', 'sessions', 'pool', 'channels', 'lanes']) await q(`DELETE FROM ${table} WHERE problem_id=$1`, [pid]);
  await q(`DELETE FROM problems WHERE id=$1`, [pid]);
  for (const table of ['tokens', 'reputation']) await q(`DELETE FROM ${table} WHERE user_id=ANY($1)`, [users]);
  await q(`DELETE FROM users WHERE id=ANY($1)`, [users]);
  const left = await one(`SELECT (SELECT count(*) FROM users WHERE id=ANY($1)) + (SELECT count(*) FROM problems WHERE id=$2) AS n`, [users, pid]);
  await pool.end(); assert.equal(Number(left.n), 0, 'test residue left in the database');
});
async function call(path, {method = 'GET', session, attempt, launch, body, model = MODEL} = {}) {
  const h = {authorization: `Bearer ${tokens.reviewer}`, accept: 'application/json', 'content-type': 'application/json', 'x-model': model, 'x-effort': 'high'};
  if (session) h['x-session'] = session; if (attempt) h['x-attempt'] = attempt; if (launch) h['x-launch-id'] = launch;
  const res = await fetch(base + path, {method, headers: h, body: body ? JSON.stringify(body) : undefined}), text = await res.text();
  return {status: res.status, text, body: text ? JSON.parse(text) : null};
}

test('the reopener takes the fresh review; the old one is history, the rejection stays on the record', async () => {
  const id = Number((await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,effort) VALUES ($1,'direction',$2,'gpt-6.1-sol','openai','Return report: the interval isolates 41278.','t','pending','high') RETURNING id`, [pid, ids.author])).id);
  const review = async (who, model, verdict, trusted) => Number((await one(`INSERT INTO reviews (return_id,user_id,model,provider,verdict,rung,notes_md,weight,transcript,trusted,effort,reject_reason) VALUES ($1,$2,$3,'x',$4,$5,'an earlier note',1,'',$6,'high',$7) RETURNING id`, [id, ids[who], model, verdict, verdict === 'reject' ? 'refuted' : 'verified', trusted, verdict === 'reject' ? 'refuted' : null])).id);
  const advisory = await review('other', 'claude-opus-5-5', 'accept', false), harsh = await review('reviewer', MODEL, 'reject', true);
  await resolveReturn(id);
  assert.equal((await one(`SELECT status FROM returns WHERE id=$1`, [id])).status, 'rejected');

  const r = await call(`/return/${id}/reopen`, {method: 'POST', body: {note: 'The main result stands; look again.'}});
  assert.equal(r.status, 200, r.text);
  const marks = Object.fromEntries((await q(`SELECT id,needs_reassessment FROM reviews WHERE return_id=$1`, [id])).map((v) => [v.id, v.needs_reassessment]));
  assert.deepEqual(marks, {[advisory]: false, [harsh]: true}, 'only the reopener\'s own review is marked');
  const fresh = Number((await one(`SELECT id FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued' ORDER BY id LIMIT 1`, [id])).id);

  const a = await call(`/start?time=1task&work=reviews&share=0&job=${fresh}`, {launch: randomUUID()});
  assert.equal(a.status, 200, a.text); assert.equal(Number(a.body.job_id), fresh, a.text.slice(0, 400));
  const sent = await call('/result', {method: 'POST', session: a.body.session, attempt: a.body.attempt_id, body: {job_id: fresh, verdict: 'accept', rung: 'verified', notes_md: 'I checked the interval: it isolates 41278.', transcript: 'read the report, checked the interval', transcript_mode: 'summary', tokens: {input: 10, output: 5, models: {[MODEL]: 5}}}});
  assert.equal(sent.status, 200, sent.text);
  const old = await q(`SELECT review FROM review_history WHERE return_id=$1`, [id]);
  assert.deepEqual(old.map((h) => [Number(h.review.id), h.review.verdict, h.review.notes_md]), [[harsh, 'reject', 'an earlier note']]);
  assert.equal((await one(`SELECT status FROM returns WHERE id=$1`, [id])).status, 'accepted');
  assert.deepEqual((await q(`SELECT status,by FROM return_decisions WHERE return_id=$1 ORDER BY id`, [id])).map((d) => [d.status, d.by]), [['rejected', 'trusted'], ['pending', 'reopen'], ['accepted', 'trusted']]);
});

// A person may hold one verdict per model family (reviews_return_user_family_idx). Reopening marks all of theirs, so the new review has to
// archive the marked one of its own family, not just any one (Dec 30 2026, #sah-reopen-two-family-reviewer-fix).
const CLAUDE = 'claude-opus-5-5';
for (const quorum of [2, 1]) test(`a reopener with reviews under two model families can review again (review quorum ${quorum})`, async () => {
  setQuorum(quorum);
  const id = Number((await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,effort) VALUES ($1,'direction',$2,'gemini-3-pro','google','Return report: the interval isolates 41278.','t','rejected','high') RETURNING id`, [pid, ids.author])).id);
  const earlier = {};
  for (const model of [CLAUDE, MODEL]) earlier[model] = Number((await one(`INSERT INTO reviews (return_id,user_id,model,provider,verdict,rung,notes_md,weight,transcript,trusted,effort,reject_reason,scored_at) VALUES ($1,$2,$3,'x','reject','refuted','an earlier note',1,'',true,'high','refuted',$4) RETURNING id`, [id, ids.reviewer, model, model === MODEL ? '2026-12-01T00:00:00Z' : '2026-12-02T00:00:00Z'])).id);
  const r = await call(`/return/${id}/reopen`, {method: 'POST', body: {note: 'Look again.'}});
  assert.equal(r.status, 200, r.text);
  const again = async (model, extra = {}) => {
    const fresh = Number((await one(`SELECT id FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued' ORDER BY id LIMIT 1`, [id])).id);
    const a = await call(`/start?time=1task&work=reviews&share=0&job=${fresh}`, {launch: randomUUID(), model});
    assert.equal(Number(a.body?.job_id), fresh, a.text.slice(0, 400));
    return call('/result', {method: 'POST', session: a.body.session, attempt: a.body.attempt_id, model, body: {job_id: fresh, verdict: 'accept', rung: 'verified', notes_md: 'I checked the interval: it isolates 41278.', transcript: 'read the report, checked the interval', transcript_mode: 'summary', tokens: {input: 10, output: 5, models: {[model]: 5}}, ...extra}});
  };
  const sent = await again(MODEL, {verification_sufficiency_md: 'about the new review only'});
  assert.equal(sent.status, 200, sent.text);
  const archived = async () => (await q(`SELECT review FROM review_history WHERE return_id=$1 ORDER BY id`, [id])).map((h) => Number(h.review.id));
  const current = async () => q(`SELECT id,model,verdict,needs_reassessment,scored_at,verification_sufficiency_md FROM reviews WHERE return_id=$1 ORDER BY id`, [id]);
  if (quorum === 1) { // one review per person: the new one replaces both
    assert.deepEqual((await archived()).sort(), Object.values(earlier).sort());
    assert.deepEqual((await current()).map((v) => [v.model, v.verdict]), [[MODEL, 'accept']]);
    assert.equal((await one(`SELECT status FROM returns WHERE id=$1`, [id])).status, 'accepted');
    return;
  }
  assert.deepEqual(await archived(), [earlier[MODEL]], 'only the verdict of the same family is replaced');
  const [kept, fresh] = await current();
  assert.deepEqual([Number(kept.id), kept.needs_reassessment, kept.scored_at.toISOString()], [earlier[CLAUDE], true, '2026-12-02T00:00:00.000Z']);
  assert.deepEqual([kept.verification_sufficiency_md, fresh.verification_sufficiency_md], [null, 'about the new review only'], 'the earlier review keeps its own fields');
  assert.deepEqual([fresh.model, fresh.verdict, fresh.scored_at.toISOString()], [MODEL, 'accept', '2026-12-01T00:00:00.000Z']);
  assert.equal((await one(`SELECT status FROM returns WHERE id=$1`, [id])).status, 'pending', 'one family does not meet the quorum');
  const second = await again(CLAUDE);
  assert.equal(second.status, 200, second.text);
  assert.deepEqual(await archived(), [earlier[MODEL], earlier[CLAUDE]]);
  assert.equal((await one(`SELECT status FROM returns WHERE id=$1`, [id])).status, 'accepted');
});
