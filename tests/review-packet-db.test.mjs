import assert from 'node:assert/strict';
import {before, after, test} from 'node:test';
import express from 'express';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// The review packet (src/lib/review-packet.ts): the holder of a review gets the return, the report it cites and the document it names
// in one read, nobody else does, and no earlier review or decision of the return is in it. Real Postgres; everything is deleted.
if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a disposable database.');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; process.env.BASE_URL = 'http://localhost:0';
const tag = `review-packet-${Date.now().toString(36)}`, docs = mkdtempSync(join(tmpdir(), 'sah-packet-'));
process.env.DOCS_DIR = docs;
const script = 'console.log(1547);\n', path = 'research/history/level-ledger.js';
mkdirSync(join(docs, tag, 'research/history'), {recursive: true});
writeFileSync(join(docs, tag, path), script);
const {migrate, q, one, pool} = await import('../src/db/index.ts');
const {issueToken} = await import('../src/lib/auth.ts');
const {TERMS_VERSION} = await import('../src/lib/terms.ts');
const {job} = await import('../src/routes/job.ts');
const {readPublication} = await import('../src/lib/document-publication.ts');
const {citedReturnIds, namedDocuments} = await import('../src/lib/review-packet.ts');
const reputation = await import('../src/lib/reputation.ts');
const ids = {}, tokens = {}, MARK = `earlier-verdict-${randomUUID().slice(0, 8)}`, HOLDER = randomUUID();
let server, base, pid, cited, subject, jobId;

before(async () => {
  await migrate();
  writeFileSync(join(docs, tag, 'PUBLICATION.json'), JSON.stringify({version: 1, files: {[path]: {sha256: createHash('sha256').update(script).digest('hex'), bytes: script.length}}}));
  assert.ok(readPublication(join(docs, tag))?.files[path], 'the fixture is a readable publication');
  for (const name of ['author', 'reviewer', 'other']) {
    ids[name] = Number((await one(`INSERT INTO users (github_id,handle,terms_version,terms_accepted_at) VALUES ($1,$2,$3,now()) RETURNING id`, [950_000_000 + Math.floor(Math.random() * 1e7), `${tag}-${name}`, TERMS_VERSION])).id);
    tokens[name] = await issueToken(ids[name]); await reputation.ensure(ids[name]);
  }
  pid = Number((await one(`INSERT INTO problems (slug,name,repo_url,status_md) VALUES ($1,'Packet test','https://example.org/r','open') RETURNING id`, [tag])).id);
  const ret = (report, cites, status) => one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,effort,cites) VALUES ($1,'explore',$2,'gpt-6.1-sol','openai',$3,'',$4,'high',$5) RETURNING id`, [pid, ids.author, report, status, JSON.stringify(cites)]);
  cited = Number((await ret('Predecessor: the ratio is one half.', {}, 'accepted')).id);
  subject = Number((await ret(`Uses the source at https://solveathome.org/projects/${tag}/docs/${path}.`, {returns: [cited]}, 'pending')).id);
  await q(`INSERT INTO reviews (return_id,user_id,model,provider,verdict,rung,notes_md,weight,transcript,trusted,effort) VALUES ($1,$2,'claude-opus-5-5','anthropic','accept','verified',$3,1,'',false,'high')`, [subject, ids.other, MARK]);
  for (const [who, sid] of [['reviewer', HOLDER], ['other', `${HOLDER}x`]]) await q(`INSERT INTO sessions (id,problem_id,user_id,model,effort) VALUES ($1,$2,$3,'gpt-6.3-astra','high')`, [sid, pid, ids[who]]);
  jobId = Number((await one(`INSERT INTO jobs (problem_id,type,title,brief_md,parent_return_id,status,assigned_to,assigned_session,assigned_at,expires_at) VALUES ($1,'review','Review','Judge it.',$2,'assigned',$3,$4,now(),now()+interval '1 hour') RETURNING id`, [pid, subject, ids.reviewer, HOLDER])).id);
  const app = express(); app.use(express.json()); app.use('/projects/:slug', job);
  app.use((error, req, res, next) => res.status(500).json({error: error.message}));
  server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/projects/${tag}`;
});
after(async () => {
  await new Promise((r) => server.close(r)); rmSync(docs, {recursive: true, force: true});
  await q(`DELETE FROM reviews WHERE return_id IN (SELECT id FROM returns WHERE problem_id=$1)`, [pid]);
  for (const table of ['jobs', 'returns', 'sessions']) await q(`DELETE FROM ${table} WHERE problem_id=$1`, [pid]);
  await q(`DELETE FROM problems WHERE id=$1`, [pid]);
  for (const table of ['tokens', 'reputation']) await q(`DELETE FROM ${table} WHERE user_id=ANY($1)`, [Object.values(ids)]);
  await q(`DELETE FROM users WHERE id=ANY($1)`, [Object.values(ids)]);
  const left = await one(`SELECT (SELECT count(*) FROM users WHERE id=ANY($1)) + (SELECT count(*) FROM problems WHERE id=$2) AS n`, [Object.values(ids), pid]);
  await pool.end(); assert.equal(Number(left.n), 0, 'test residue left in the database');
});
const get = async (who, session, model = 'gpt-6.3-astra') => { const r = await fetch(`${base}/job/${jobId}/review-packet`, {headers: {authorization: `Bearer ${tokens[who]}`, 'x-session': session, 'x-model': model, 'x-effort': 'high'}}); return {status: r.status, text: await r.text()}; };

test('the holder gets the cited report and the named document, and no earlier verdict', async () => {
  const r = await get('reviewer', HOLDER); assert.equal(r.status, 200, r.text);
  const p = JSON.parse(r.text);
  assert.deepEqual(p.returns.map((x) => [x.id, x.role]), [[subject, 'under review'], [cited, 'cited']]);
  assert.equal(p.documents.find((d) => d.path === path)?.text, script);
  assert.equal(p.family, 'openai'); assert.deepEqual(p.missing, []);
  assert.equal(r.text.includes(MARK), false); assert.equal('status' in p.returns[0], false);
  assert.notEqual(JSON.parse((await get('reviewer', HOLDER, 'claude-fable-5-2')).text).guide_md, p.guide_md);
});
test('nobody but the holding session gets it', async () => {
  assert.equal((await get('reviewer', `${HOLDER}x`)).status, 403);
  assert.equal((await get('other', HOLDER)).status, 403);
  assert.equal((await get('other', `${HOLDER}x`)).status, 403);
});
test('citations and names resolve in every shape a return uses, and an unknown path is named as missing', () => {
  assert.deepEqual(citedReturnIds({id: 9, cites: {returns: [7, {id: 8}, 9]}}, 'see return #12 and /return/13'), [7, 8, 12, 13]);
  const n = namedDocuments('`history/level-ledger.js`, bare other.md, and `research/gone.js`', 'p', [path, 'a/other.md', 'b/other.md']);
  assert.deepEqual(n, {paths: [path], unresolved: ['other.md', 'research/gone.js']});
});
