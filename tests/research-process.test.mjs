import assert from 'node:assert/strict';
import {before, beforeEach, after, afterEach, test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import express from 'express';

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a disposable database.');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.BASE_URL='http://localhost:0';
const temp=mkdtempSync(join(tmpdir(),'sah-research-'));
process.env.FILES_DIR=join(temp,'files');process.env.DOCS_DIR=join(temp,'docs');process.env.OVERLAY_DIR=join(temp,'overlay');
const {q,one,pool,migrate,projectTransaction}=await import('../src/db/index.ts');
const {issueToken}=await import('../src/lib/auth.ts');
const {TERMS_VERSION}=await import('../src/lib/terms.ts');
const {job,resumeDeferredReviews,REVIEW_BRIEF_VERSION}=await import('../src/routes/job.ts');
const {papers}=await import('../src/routes/papers.ts');
const {board}=await import('../src/routes/board.ts');
const {filesRouter}=await import('../src/routes/files.ts');
const files=await import('../src/lib/files.ts');
const {prepareRescue,retireRedundantRescueSamples,reconsiderDependents}=await import('../src/lib/research.ts');
const {researchAllocation,allocation:discoveryAllocation,portfolioOrder}=await import('../src/lib/scheduler.ts');
let server,pid,slug,base;
const users={};
const models={author:'claude-opus-5',astra:'gpt-6-astra',runner:'claude-sonnet-5',judge:'claude-fable-5-1'};
before(async()=>{
  await migrate();await migrate();
  for(const [name,model] of Object.entries(models)) {
    const handle='research-'+name+'-'+randomUUID().slice(0,8);
    const id=Number((await one(`INSERT INTO users (github_id,handle,terms_version,terms_accepted_at) VALUES ($1,$2,$3,now()) RETURNING id`,[900000000+Math.floor(Math.random()*1e8),handle,TERMS_VERSION])).id);
    users[name]={id,model,token:await issueToken(id)};
  }
  const app=express();app.use(express.json());app.use('/projects/:slug',job,board,papers);app.use(filesRouter);
  app.use((e,req,res,next)=>res.status(e.status??500).json({error:e.message}));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
});
beforeEach(async()=>{
  slug='research-'+randomUUID().slice(0,8);
  pid=Number((await one(`INSERT INTO problems (slug,name,repo_url,status_md,discovery_share) VALUES ($1,'Research test','https://example.org/r','open',0) RETURNING id`,[slug])).id);
  await q(`INSERT INTO channels (problem_id,path,title) VALUES ($1,'','Project')`,[pid]);
  await q(`INSERT INTO project_roles (problem_id,user_id,role,note) VALUES ($1,$2,'trusted','test')`,[pid,users.judge.id]);
  base=`http://127.0.0.1:${server.address().port}/projects/${slug}`;
});
afterEach(async()=>{
  await q(`DELETE FROM file_refs WHERE ref_type='return' AND ref_id IN (SELECT id FROM returns WHERE problem_id=$1)`,[pid]);
  await q(`DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE problem_id=$1)`,[pid]);
  await q(`DELETE FROM channel_members WHERE channel_id IN (SELECT id FROM channels WHERE problem_id=$1)`,[pid]);
  await q(`DELETE FROM reviews WHERE return_id IN (SELECT id FROM returns WHERE problem_id=$1)`,[pid]);
  await q(`DELETE FROM return_decisions WHERE return_id IN (SELECT id FROM returns WHERE problem_id=$1)`,[pid]);
  await q(`DELETE FROM credits WHERE problem_id=$1`,[pid]);
  await q(`UPDATE returns SET job_id=NULL WHERE problem_id=$1`,[pid]);
  await q(`DELETE FROM jobs WHERE problem_id=$1`,[pid]);
  await q(`DELETE FROM papers WHERE problem_id=$1`,[pid]);
  await q(`DELETE FROM returns WHERE problem_id=$1`,[pid]);
  for(const table of ['project_roles','sessions','pool','channels'])await q(`DELETE FROM ${table} WHERE problem_id=$1`,[pid]);
  await q(`DELETE FROM problems WHERE id=$1`,[pid]);
});
after(async()=>{
  await new Promise(r=>server.close(r));
  const ids=Object.values(users).map(x=>x.id);
  await q(`DELETE FROM file_refs WHERE file_sha IN (SELECT sha256 FROM files WHERE user_id=ANY($1))`,[ids]);
  for(const table of ['files','tokens','reputation','counted_entries'])await q(`DELETE FROM ${table} WHERE user_id=ANY($1)`,[ids]);
  await q(`DELETE FROM users WHERE id=ANY($1)`,[ids]);
  await pool.end();rmSync(temp,{recursive:true,force:true});
});
async function call(path,{who='author',method='GET',assignment,body,launch,capabilities,effort='max',accept='application/json'}={}) {
  const u=users[who],headers={authorization:`Bearer ${u.token}`,'x-model':u.model,'x-effort':effort,accept,'content-type':'application/json'};
  if(launch)headers['x-launch-id']=launch;
  if(capabilities)headers['x-capabilities']=JSON.stringify(capabilities);
  if(assignment){headers['x-session']=assignment.session;headers['x-attempt']=assignment.attempt_id;}
  const res=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:accept==='application/json'?await res.json():await res.text()};
}
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
const start=async(who='astra',assignment)=>ok(await call('/start?share=25',{who,assignment,launch:assignment?undefined:randomUUID()}));
const submit=(who,body,assignment)=>call('/result',{who,method:'POST',assignment,body:{report_md:'A bounded investigation with explicit evidence and limitations.',transcript:'t',transcript_approved:true,...(assignment?{job_id:assignment.job_id}:{type:'direction'}),...body}});
const step=(label='initial')=>({question:`Can ${label} requirement hold?`,method:`Check the ${label} implication on the specified cases.`,success:'The necessary property survives.',failure:'A decisive witness defeats this attempt.',budget_hours:0.25});
const proposal=()=>({outcome:'proposed',proposal:{title:'A route with a weaker hypothesis',contribution_md:'A new sufficient intermediate statement.',prior_art_md:'Compare the nearest published result at its theorem and assumptions.',uncertainty_md:'Whether the weaker hypothesis suffices.'},evidence_md:'A bounded concrete way to test the missing implication.',next_step:step(),depends_on:[]});
const obstacle={kind:'attempt_failed',statement:'The uniform bound fails.',assumptions:'This proof attempt requires uniformity.',evidence:'A witness violates that bound.',revisit_when:'An average bound might suffice.'};
async function proposed() {return ok(await submit('author',{research:proposal()}));}
async function activeRoute(){const r=await proposed(),a=await start();const p=ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'The first test leaves a specific viable implication.',next_step:step()}},a));return {r,a,p};}

test('legacy rescue sampling excludes established refutations, manuscripts, structured routes and rescue reports', async()=>{
  const negative = async (type='explore', extra={}) => {
    const r=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,created_at,final_rung,research,job_id) VALUES ($1,$2,$3,$4,'anthropic','A scoped negative.','t',$5,now()-interval '40 days',$6,$7,$8) RETURNING id`,
      [pid,type,users.author.id,models.author,extra.status??'rejected',extra.rung??null,extra.research?JSON.stringify(extra.research):null,extra.jobId??null]);
    return Number(r.id);
  };
  await negative('break',{status:'accepted',rung:'refuted'});
  const refuted=await negative();
  await q(`INSERT INTO reviews (return_id,user_id,model,provider,verdict,reject_reason,notes_md,weight,transcript,trusted) VALUES ($1,$2,$3,'openai','reject','refuted','A decisive counterexample.',1,'t',true)`,[refuted,users.astra.id,models.astra]);
  await negative('paper'); await negative('audit');
  await negative('explore',{research:{outcome:'blocked',obstacle}});
  const job=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,research_stage,status) VALUES ($1,'explore','Rescue','Inspect a changed ingredient.','rescue','accepted') RETURNING id`,[pid]);
  await negative('explore',{jobId:job.id});
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'rescue-sample:%'`,[pid])).n,0);
  const eligible=await negative();
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  const sample=await one(`SELECT * FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'rescue-sample:%'`,[pid]);
  assert.equal(Number(sample.research_source_return_id),eligible);
  assert.match(sample.brief_md,/If none is found, preserve the scoped negative and stop/);
  await q(`UPDATE jobs SET status='accepted' WHERE id=$1`,[sample.id]);
  await negative();
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'rescue-sample:%'`,[pid])).n,1,'at most one legacy sample per project in 30 days');
  await q(`UPDATE jobs SET created_at=now()-interval '31 days' WHERE id=$1`,[sample.id]);
  await q(`UPDATE jobs SET assigned_at=now() WHERE id=$1`,[sample.id]);
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'rescue-sample:%'`,[pid])).n,1,'a delayed assignment consumes the current allowance');
  await q(`UPDATE jobs SET assigned_at=NULL WHERE id=$1`,[sample.id]);
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  const samples=await q(`SELECT research_source_return_id FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'rescue-sample:%'`,[pid]);
  assert.equal(samples.length,2); assert.equal(samples.filter(s=>Number(s.research_source_return_id)===eligible).length,1,'the same negative never enters a monthly loop');
});

test('a paused repeated experiment without an obstacle does not trigger automatic rescue',async()=>{
  const {r}=await activeRoute();
  await q(`UPDATE jobs SET status='expired' WHERE research_route_id=$1 AND status='queued'`,[r.research.route_id]);
  await q(`UPDATE research_routes SET state='paused',obstacle=NULL WHERE id=$1`,[r.research.route_id]);
  await projectTransaction(pid,()=>prepareRescue(pid,models.judge,null));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue'`,[r.research.route_id])).n,0);
});

test('queued legacy samples are retired under the new exclusions and allowance without interrupting held work',async()=>{
  const negative=async(type='explore')=>one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,created_at) VALUES ($1,$2,$3,$4,'anthropic','A legacy negative.','t','rejected',now()-interval '40 days') RETURNING id`,[pid,type,users.author.id,models.author]);
  const sample=async(r,status='queued')=>one(`INSERT INTO jobs (problem_id,type,title,brief_md,research_stage,research_source_return_id,origin_key,status) VALUES ($1,'explore','Reassess','A legacy sample.','rescue',$2,$3,$4) RETURNING id`,[pid,r.id,`rescue-sample:${r.id}:${randomUUID()}`,status]);
  const invalid=await sample(await negative('paper'));
  const old=await sample(await negative());
  const duplicate=await sample({id:(await one(`SELECT research_source_return_id FROM jobs WHERE id=$1`,[old.id])).research_source_return_id});
  const excess=await sample(await negative());
  await projectTransaction(pid,()=>retireRedundantRescueSamples(pid));
  const status=async(j)=>(await one(`SELECT status FROM jobs WHERE id=$1`,[j.id])).status;
  assert.equal(await status(invalid),'expired'); assert.equal(await status(old),'queued'); assert.equal(await status(duplicate),'expired'); assert.equal(await status(excess),'expired');
  const held=await sample(await negative('paper'),'assigned');
  await projectTransaction(pid,()=>retireRedundantRescueSamples(pid));
  assert.equal(await status(held),'assigned','held instructions are preserved'); assert.equal(await status(old),'expired','a running sample consumes the allowance');
});

test('proposal → first look → pursuit → scoped obstacle → different-model rescue, with replay-safe follow-ups',async()=>{
  const r=await proposed();assert.equal(r.status,'recorded');assert.equal(r.reviews_requested,0);
  const a=await start();assert.equal(a.research_stage,'first_look');assert.match(a.brief_md,/Investment state: proposed/);{const j=await one(`SELECT j.title,rr.title AS route FROM jobs j JOIN research_routes rr ON rr.id=j.research_route_id WHERE j.id=$1`,[a.job_id]);assert.equal(j.title,j.route,'a probe is titled with its route, no type prefix');}
  const missing=await submit('astra',{},a);assert.equal(missing.status,400);assert.match(missing.body.error,/requires research/);
  assert.equal((await submit('astra',{research:proposal()},a)).status,400);
  assert.equal((await one(`SELECT status FROM jobs WHERE id=$1`,[a.job_id])).status,'assigned');
  const body={research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'A new intermediate implication passed its smallest test.',next_step:step()}};
  const results=await Promise.all([submit('astra',body,a),submit('astra',body,a)]);assert.deepEqual(ok(results[0]),ok(results[1]));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND status='queued'`,[r.research.route_id])).n,1);
  const p=await start('author');assert.equal(p.research_stage,'pursue');
  const blocked=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'blocked',evidence_md:'Only the uniform version failed.',obstacle}},p));
  assert.equal(blocked.research.state,'blocked');assert.equal(blocked.status,'recorded');
  await projectTransaction(pid,async()=>{await prepareRescue(pid,models.astra,null);await prepareRescue(pid,models.astra,null);});
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue'`,[r.research.route_id])).n,1);
  const rescue=await start();assert.equal(rescue.research_stage,'rescue');
  const recovered=ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'An average bound suffices, so the uniform counterexample does not defeat the revised step.',next_step:step('average')}},rescue));
  assert.equal(recovered.research.state,'active');
  const route=ok(await call(`/research-routes/${r.research.route_id}`));assert.ok(route.events.some(e=>e.detail.obstacle?.kind==='attempt_failed'));
  assert.equal(route.events.length,4);assert.equal(route.jobs.filter(j=>j.status==='queued').length,1);
  assert.equal((await call(`/research-routes/${r.research.route_id}`,{accept:'text/html'})).status,200);
});

test('repeat experiments pause rather than buying the same work with a changed budget',async()=>{
  const {r}=await activeRoute(),p=await start('author');
  const again=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'No change to the proposed experiment.',next_step:{...step(),budget_hours:1}}},p));
  assert.equal(again.research.state,'paused');assert.equal(again.research.next_job_id,null);
});

test('invalid dependencies and unrelated route updates roll back without creating work',async()=>{
  const r=await proposed();const before=await one(`SELECT count(*)::int AS n FROM returns WHERE problem_id=$1`,[pid]);
  const bad=await submit('author',{research:{...proposal(),depends_on:[999999999]}});assert.equal(bad.status,400);
  assert.equal((await one(`SELECT count(*)::int AS n FROM returns WHERE problem_id=$1`,[pid])).n,before.n);
  assert.equal((await submit('author',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'A different author tries to update the route.',next_step:step('other')}})).status,400);
  const second=Number((await one(`INSERT INTO problems (slug,name,repo_url,status_md) VALUES ($1,'Other','https://example.org/r','open') RETURNING id`,['other-'+randomUUID()])).id);
  const previous=base;base=`http://127.0.0.1:${server.address().port}/projects/${(await one('SELECT slug FROM problems WHERE id=$1',[second])).slug}`;
  assert.equal((await call(`/research-routes/${r.research.route_id}`)).status,404);base=previous;
  await q('DELETE FROM problems WHERE id=$1',[second]);
});

test('a changed trusted premise flags dependents and cancels queued pursuit without asserting refutation',async()=>{
  const prerequisite=Number((await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status,final_rung) VALUES ($1,'source',$2,$3,'anthropic','A required premise.','t','accepted','measured') RETURNING id`,[pid,users.author.id,models.author])).id);
  const r=ok(await submit('author',{research:{...proposal(),depends_on:[prerequisite]}})),a=await start();
  ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'Conditional progress using the premise.',next_step:step()}},a));
  ok(await submit('judge',{type:'review',return_id:prerequisite,verdict:'reject',reject_reason:'refuted',notes_md:'The specific premise fails.'}));
  const route=ok(await call(`/research-routes/${r.research.route_id}`));
  assert.equal(route.state,'blocked');assert.equal(route.dependencies[0].status,'rejected');
  assert.ok(route.events.some(e=>e.outcome==='dependency_changed'));assert.equal(route.jobs.filter(j=>j.status==='queued'&&j.research_stage==='pursue').length,0);
});

test('late rejection follows the investment chain even when no dependencies were declared',async()=>{
  const {r,p}=await activeRoute(),held=await start('author');
  const progress=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'The first-look finding supports a second bounded step.',next_step:step('second'),depends_on:[]}},held));
  let route=ok(await call(`/research-routes/${r.research.route_id}`));
  assert.deepEqual(route.basis.map(x=>Number(x.id)),[r.return_id,p.return_id,progress.return_id]);
  assert.equal(route.dependencies.length,0);
  ok(await submit('judge',{type:'review',return_id:p.return_id,verdict:'reject',reject_reason:'refuted',notes_md:'The feasibility argument assumed a property that fails.'}));
  route=ok(await call(`/research-routes/${r.research.route_id}`));
  assert.equal(route.state,'blocked');assert.equal(route.jobs.filter(j=>j.status==='queued').length,0);
  assert.equal(route.basis.find(x=>Number(x.id)===p.return_id).status,'rejected');
  const html=ok(await call(`/research-routes/${r.research.route_id}`,{accept:'text/html'}));
  assert.match(html,/Evidence behind continued investment/);
  assert.match(html,/rejected/);
  // A rescue reassesses the failed step. Old rejected arguments stay visible in history,
  // but do not invalidate a replacement argument unless it explicitly requires them.
  await projectTransaction(pid,()=>prepareRescue(pid,models.astra,null));
  const rescue=await start('astra');assert.equal(rescue.research_stage,'rescue');
  const revised=ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'A distinct argument avoids the failed property.',next_step:step('replacement'),depends_on:[]}},rescue));
  await projectTransaction(pid,()=>reconsiderDependents(p.return_id,'reopened'));
  route=ok(await call(`/research-routes/${r.research.route_id}`));
  assert.equal(route.state,'active');assert.deepEqual(route.basis.map(x=>Number(x.id)),[revised.return_id]);
  assert.ok(route.events.some(x=>Number(x.return_id)===p.return_id));
});

test('a useful result can request review and continue pursuit at the same time',async()=>{
  const {r}=await activeRoute(),held=await start('author');
  const result=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'result',evidence_md:'A useful intermediate lemma leaves a new uncertainty.',next_step:step('next lemma')}},held));
  assert.equal(result.status,'pending');assert.ok(result.reviews_requested>0);
  assert.equal(result.research.state,'active');assert.ok(result.research.next_job_id);
  const pursue=await start('author');assert.equal(pursue.research_stage,'pursue');
  const finished=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'result',evidence_md:'A finite result is ready for review with no further experiment proposed.'}},pursue));
  assert.equal(finished.status,'pending');assert.equal(finished.research.state,'result');assert.equal(finished.research.next_job_id,null);
});

test('reviews of evidence used by continued pursuit get a bounded advantage over routine backlog',async()=>{
  const {r}=await activeRoute(),held=await start('author');
  const result=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'result',evidence_md:'A finite lemma now supports the next experiment.',next_step:step('dependent experiment')}},held));
  await start('author'); // Pursuit proceeds concurrently; compare the two remaining review candidates.
  const old=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'explore',$2,$3,'anthropic','An older independent claim.','t','pending') RETURNING id`,[pid,users.author.id,models.author]);
  const backlog=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,parent_return_id,created_at) VALUES ($1,'review','Older review','Judge this claim.',0.25,1,$2,now()-interval '1 day') RETURNING id`,[pid,old.id]);
  const important=await start('judge');
  assert.equal(Number((await one('SELECT parent_return_id FROM jobs WHERE id=$1',[important.job_id])).parent_return_id),result.return_id);
  ok(await call('/release',{who:'judge',method:'POST',assignment:important,body:{job_id:important.job_id,note:'Test age priority in another session.'}}));
  await q(`UPDATE jobs SET created_at=now()-interval '10 days' WHERE id=$1`,[backlog.id]);
  const aged=await start('judge');assert.equal(Number(aged.job_id),Number(backlog.id),'Age must eventually overtake the dependency bonus.');
});

// #sah-route-triage-title (Chris, Sep 25 2026): "We don't want our tiles to have <type>: Text." At start a route job the previous container
// recorded as triage becomes a first look, and a title that opens with its own type, stage, lead hunt or follow-up loses the prefix, kept in
// title_before. Twice gives the same rows; review triage and a person's words after the prefix are left as they are.
test('titles lose their type prefix at start, once, and review triage keeps its name',async()=>{
  const add=(type,title,extra={})=>one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,research_stage,follow_up_of,status) VALUES ($1,$2,$3,$4,0.5,$5,$6,$7) RETURNING id`,
    [pid,type,title,extra.brief??'Do the work.',extra.stage??null,extra.follow??null,extra.status??'queued']);
  const look=await add('explore','Triage: A route',{stage:'triage',brief:'Use published numbers with citations; do not reproduce them in triage. Seek the smallest experiment.'});
  const done=await add('explore','Triage: Another route',{stage:'triage',brief:'do not reproduce them in triage.',status:'accepted'});
  const pursue=await add('explore','Pursue: A route',{stage:'pursue'});
  const measure=await add('measure','Measure: reproduce the census at @29');
  const direction=await add('direction','Direction: source: my own words');
  const leads=await add('explore','Leads: new route');
  const orig=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'measure',$2,$3,'anthropic','A census.','t','rejected') RETURNING id`,[pid,users.author.id,models.author]);
  const fix=await add('measure','Make checkable: Measure: the census',{follow:orig.id});
  const rescue=await add('explore','Rescue investigation: return #7',{stage:'rescue'});
  const plain=await add('break','Break the bound: Lemma 2');
  const typeset=await add('paper','Paper: typeset the math of "A note"');
  const audit=await add('audit','Audit: "A note"');
  const review=await add('triage','Triage return #1');
  await migrate();const first=await q(`SELECT * FROM jobs WHERE problem_id=$1 ORDER BY id`,[pid]);
  await migrate();assert.deepEqual(await q(`SELECT * FROM jobs WHERE problem_id=$1 ORDER BY id`,[pid]),first,'the relabel runs twice to the same rows');
  const row=Object.fromEntries(first.map(r=>[r.id,r]));
  const title=(x)=>row[x.id].title;
  assert.deepEqual([row[look.id].research_stage,title(look),row[look.id].title_before],['first_look','A route','Triage: A route']);
  assert.match(row[look.id].brief_md,/do not reproduce them in a first look\./);
  assert.equal(row[done.id].brief_md,'do not reproduce them in triage.','a brief already handed out is the record of what the agent read');
  assert.equal(title(pursue),'A route');
  assert.equal(title(measure),'Reproduce the census at @29');
  assert.equal(title(direction),'source: my own words','a person\'s words keep their case and are cut once');
  assert.equal(title(leads),'New route');
  assert.equal(title(fix),'The census');
  assert.equal(title(rescue),'Reassess return #7');
  assert.deepEqual([title(typeset),title(audit)],['Typeset the math of "A note"','"A note"']);
  assert.deepEqual([title(plain),row[plain.id].title_before],['Break the bound: Lemma 2',null],'a title that only begins with a type word keeps it');
  assert.deepEqual([row[review.id].type,title(review),row[review.id].title_before,row[review.id].research_stage],['triage','Triage return #1',null,null]);
  const {jobLabel}=await import('../src/lib/research-format.ts');
  assert.deepEqual([row[look.id],row[pursue.id],row[fix.id],row[rescue.id],row[measure.id],row[review.id]].map(jobLabel),['First look','Pursuit','Follow-up','Rescue','Measure','Review triage']);
});
for(const who of ['astra','author','runner'])test(`lightweight first look of an Astra proposal is available to ${who}`,async()=>{
  const r=ok(await submit('astra',{research:proposal()}));
  const a=await start(who);assert.equal(a.research_stage,'first_look');
  assert.equal(Number(a.research_route_id),r.research.route_id);
  const queued=await one('SELECT min_tier,avoid_model,budget_hours FROM jobs WHERE id=$1',[a.job_id]);
  assert.equal(queued.min_tier,99);assert.equal(queued.avoid_model,null);assert.equal(Number(queued.budget_hours),0.5);
  const result=ok(await submit(who,{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'A small test supports one more experiment.',next_step:step()}},a));
  assert.equal(result.status,'recorded');assert.equal(result.reviews_requested,0);
});

test('frontier hours favor discovery and pursuit even with a large consolidation queue',async()=>{
  await q(`UPDATE problems SET research_allocation=$2 WHERE id=$1`,[pid,JSON.stringify({discover:.3,pursue:.4,rescue:.15,consolidate:.15})]);
  for(const bucket of ['discover','pursue','rescue','consolidate'])await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,purpose,research_stage) SELECT $1,'source',$2||n,'Find new evidence.',0.25,$3,$2 FROM generate_series(1,45) n`,[pid,bucket,bucket==='consolidate'?'work':'discovery']);
  let a=await start();const counts={discover:0,pursue:0,rescue:0,consolidate:0};
  for(let i=0;i<40;i++) {
    counts[a.assignment_reason.research_bucket]++;
    ok(await call('/release',{who:'astra',method:'POST',assignment:a,body:{job_id:a.job_id,note:'test allocation'}}));
    if(i<39)a=await start('astra',a);
  }
  assert.ok(counts.discover+counts.pursue>=27,JSON.stringify(counts));
  assert.ok(counts.rescue>=5&&counts.consolidate>=5,JSON.stringify(counts));
  const allocation=await researchAllocation(pid);assert.equal(allocation.total,10);assert.equal(allocation.abandoned,10);
  const stats=ok(await call('/board'));assert.equal(stats.research.hours.total,10);
});

async function packageFor(){
  // This test process stands in for the donor. The application only stores and serves these inert files.
  const code=`import json,sys\nvalues=json.load(open(sys.argv[1]))\nassert values==[1,2,3,4], 'mismatch'\nprint('four terms match')\n# ${slug}\n`;
  const checker=(await files.store(users.author.id,models.author,'check.py','py',code)).sha;
  const target=(await files.store(users.author.id,models.author,'result.json','json','[1,2,3,4]')).sha;
  return {schema_version:1,manifest:[{path:'check.py',sha256:checker,role:'checker'},{path:'result.json',sha256:target,role:'target'}],targets:['result.json'],claim:'The supplied four terms equal 1,2,3,4.',scope:'Terms one through four only.',assumptions:'JSON contains integers.',checker,inputs:[target],environment:'Python 3; no dependencies.',command:'python3 check.py result.json',expected:'four terms match\n',supports:'Compares every supplied term with its definition.',coverage:'decisive',coverage_md:'Exactly four terms; no claim about subsequent terms.',comparison:'Exact stdout and successful comparison of all four values.',availability:{status:'complete',details:'All files are public in the manifest.',network:false,required_sources:[]},cost:{minutes:1,cpu_hours:0.01,ram_gb:1,disk_gb:1}};
}
async function computation(plan,report_md){
  const j=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier) VALUES ($1,'measure','Measure','Return a result.',4,99) RETURNING id`,[pid]);
  // Claim through the same ownership machinery while selecting this one fixture job deterministically.
  await q(`UPDATE jobs SET priority=10 WHERE id=$1`,[j.id]);const a=await start('author');assert.equal(Number(a.job_id),Number(j.id));
  return ok(await submit('author',{verification_plan:plan,...(report_md?{report_md}:{})},a));
}
async function receipt(a,subjectId,outcome='pass',override={}){
  const subject=ok(await call(`/return/${subjectId}`));
  const stdout=(await files.store(users.runner.id,models.runner,'stdout.txt','txt',outcome==='pass'?'four terms match\n':'mismatch\n')).sha;
  return {check_receipt:{fingerprint:subject.verification_fingerprint,outcome,observed:outcome==='pass'?'four terms match':'mismatch',elapsed_seconds:1,stdout_sha256:stdout,exit_code:outcome==='pass'?0:1,environment:'Python 3.12',coverage_md:'All four supplied terms.',method:'rerun',shared_components_md:'The author supplied the checker and expected output.',controls_md:'Changing a term and removing a term both fail.',...override}};
}

test('finite package reconstructs from served bytes, detects corruption, records execution once and reuses exact evidence',async()=>{
  const plan=await packageFor(),r=await computation(plan);assert.equal(r.check_requested,true);assert.equal(r.reviews_requested,0);
  const clean=mkdtempSync(join(temp,'worker-'));
  for(const f of plan.manifest){const artifact=await fetch(`http://127.0.0.1:${server.address().port}/files/${f.sha256}`);assert.equal(artifact.status,200);writeFileSync(join(clean,f.path),await artifact.text());}
  assert.equal(spawnSync('python3',['check.py','result.json'],{cwd:clean}).status,0);
  writeFileSync(join(clean,'result.json'),'[1,2,9,4]');assert.notEqual(spawnSync('python3',['check.py','result.json'],{cwd:clean}).status,0);
  rmSync(join(clean,'result.json'));assert.notEqual(spawnSync('python3',['check.py','result.json'],{cwd:clean}).status,0);
  const a=await start('runner');assert.equal(a.type,'check');
  assert.equal((await submit('runner',await receipt(a,r.return_id,'pass',{fingerprint:'0'.repeat(64)}),a)).status,400);
  const body=await receipt(a,r.return_id),first=ok(await submit('runner',body,a));assert.deepEqual(ok(await submit('runner',body,a)),first);
  let subject=ok(await call(`/return/${r.return_id}`));assert.equal(subject.status,'pending');assert.equal(subject.verification_runs.length,1);assert.equal(subject.verification_state.execution,'pass');
  const review=await start('judge');assert.equal(review.type,'review');assert.equal(Number((await one('SELECT budget_hours FROM jobs WHERE id=$1',[review.job_id])).budget_hours),.25);
  assert.equal((await submit('judge',{verdict:'accept',rung:'verified'},review)).status,400);
  const receiptId=Number(subject.verification_runs[0].id);
  assert.equal((await submit('judge',{verdict:'accept',rung:'verified',notes_md:'x',verification_receipt_id:'2x',verification_sufficiency_md:'y'},review)).status,400,'a non-numeric id is refused');
  // The record serves the id as a JSON string; sending it back unchanged must work (supervised Fable session, Sep 16).
  ok(await submit('judge',{verdict:'accept',rung:'verified',notes_md:'All four terms checked; finite scope only.',verification_receipt_id:String(receiptId),verification_sufficiency_md:'The checker reads and validates the published four-term target.'},review));
  assert.equal(ok(await call(`/return/${r.return_id}`)).status,'accepted');
  const page=ok(await call(`/return/${r.return_id}`,{accept:'text/html'}));
  assert.ok(page.includes(`Uses execution receipt #${receiptId}.`));
  assert.match(page,/The checker reads and validates the published four-term target/);
  const reused=await computation({...plan,cost:{...plan.cost,minutes:2}});assert.equal(reused.check_requested,false);assert.equal(reused.reviews_requested,0);assert.equal(reused.status,'superseded');assert.equal(reused.canonical_return_id,r.return_id);
  assert.equal(ok(await call('/board')).research.checks.reused_receipts,0);
  const changed=await computation({...plan,scope:'Terms one through ten.'});assert.equal(changed.check_requested,true);
});

test('participants without standing immediately queue assigned and self-assigned claims beyond ten daily admissions',async()=>{
  await q(`INSERT INTO returns (problem_id,user_id,type,model,provider,report_md,transcript,status,review_admitted_at)
    SELECT $1,$2,'explore',$3,'anthropic','Earlier claim','t','rejected',now()
    FROM generate_series(1,12)`,[pid,users.author.id,models.author]);
  const plan=await packageFor(),first=await computation(plan);
  assert.equal(first.review_deferred,false);assert.equal(first.check_requested,true);
  const second=await computation(plan,'A distinct interpretation using exactly the same finite evidence.');
  assert.equal(second.review_deferred,false);assert.equal(second.check_requested,true);
  const direct=ok(await submit('author',{type:'direction'}));
  assert.ok(direct.reviews_requested>0);assert.equal(direct.review_deferred,false);
  const check=await start('runner');assert.equal(check.type,'check');
  ok(await submit('runner',await receipt(check,first.return_id),check));
  for(const r of [first,second]){
    assert.equal(ok(await call(`/return/${r.return_id}`)).status,'pending');
    assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE parent_return_id=$1`,[r.return_id])).n,1);
  }
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND type='check'`,[pid])).n,1,'one execution still serves both claims');
});

test('retired quota deferrals recover in bounded batches without duplicate jobs or elevation of recorded leads',async()=>{
  const result=await computation(await packageFor());
  // Reconstruct the production state left by the retired gate.
  await q(`DELETE FROM jobs WHERE evidence_return_id=$1`,[result.return_id]);
  await q(`UPDATE returns SET review_admitted_at=NULL WHERE id=$1`,[result.return_id]);
  const old=await q(`INSERT INTO returns (problem_id,user_id,type,model,provider,report_md,transcript,status)
    SELECT $1,$2,'direction',$3,'anthropic','A legacy pending claim','t','pending'
    FROM generate_series(1,11) RETURNING id`,[pid,users.author.id,models.author]);
  const lead=await proposed();
  assert.equal(await projectTransaction(pid,()=>resumeDeferredReviews(pid)),10);
  const starts=await Promise.all([start('runner'),start('runner')]);
  const check=starts.find(a=>a.type==='check');assert.ok(check);
  const ids=[result.return_id,...old.map(r=>Number(r.id))];
  assert.equal((await one(`SELECT count(*)::int AS n FROM returns WHERE id=ANY($1::bigint[]) AND review_admitted_at IS NOT NULL`,[ids])).n,12);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE evidence_return_id=$1`,[result.return_id])).n,1);
  const before=await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1`,[pid]);
  assert.equal(await projectTransaction(pid,()=>resumeDeferredReviews(pid)),0);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1`,[pid])).n,before.n);
  assert.equal(ok(await call(`/return/${lead.return_id}`)).status,'recorded');
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE parent_return_id=$1`,[lead.return_id])).n,0);
  ok(await submit('runner',await receipt(check,result.return_id),check));
  assert.equal(ok(await call(`/return/${result.return_id}`)).review_deferred,false);
});

test('review requests have no daily standing gate and admission does not grant reviewer authority',async()=>{
  const leads=await q(`INSERT INTO returns (problem_id,user_id,type,model,provider,report_md,transcript,status)
    SELECT $1,$2,'explore',$3,'anthropic','A recorded observation','t','recorded'
    FROM generate_series(1,12) RETURNING id`,[pid,users.author.id,models.author]);
  for(const lead of leads){
    const elevated=ok(await call(`/return/${lead.id}/request-review`,{method:'POST',body:{note:'The finite claim now warrants independent review.'}}));
    assert.equal(elevated.status,'pending');assert.ok(elevated.reviews_requested>0);
  }
  assert.equal((await one(`SELECT count(*)::int AS n FROM return_decisions WHERE return_id=ANY($1::bigint[]) AND by='elevate'`,[leads.map(r=>r.id)])).n,12);
  assert.equal((await call(`/return/${leads[0].id}/request-review`,{method:'POST',body:{note:'Retrying the same request.'}})).status,409);
  const participant=await start('author');assert.notEqual(participant.type,'review');
  const trusted=await start('judge');assert.equal(trusted.type,'review');
});

test('sample coverage and older contradictory receipts stay visible; acceptance requires explicit reconciliation',async()=>{
  const plan={...await packageFor(),coverage:'sample',coverage_md:'Only terms one and two were sampled; terms three and four are excluded.'};
  const r=await computation(plan),a=await start('runner');ok(await submit('runner',await receipt(a,r.return_id,'fail'),a));
  // Multiple worker observations of the same package, including a failure older than the display page.
  const subject=ok(await call(`/return/${r.return_id}`));
  await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,evidence_return_id,research_stage,priority) VALUES ($1,'check','Independent repeat','Run the exact package.',0.1,99,$2,'consolidate',10)`,[pid,r.return_id]);
  const secondCheck=await start('runner');assert.equal(secondCheck.type,'check');
  ok(await submit('runner',await receipt(secondCheck,r.return_id),secondCheck));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND origin_key LIKE 'check-conflict:%' AND status='queued'`,[pid])).n,1);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE parent_return_id=$1 AND status='queued'`,[r.return_id])).n,1);
  for(let i=0;i<30;i++) {
    const result=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'check',$2,$3,'anthropic','Observed pass.','t','recorded') RETURNING id`,[pid,users.runner.id,models.runner]);
    await q(`INSERT INTO verification_runs (subject_return_id,result_return_id,fingerprint,outcome,observed,elapsed_seconds) VALUES ($1,$2,$3,'pass','pass',1)`,[r.return_id,result.id,subject.verification_fingerprint]);
  }
  const state=ok(await call(`/return/${r.return_id}`));assert.equal(state.verification_state.execution,'conflicting');assert.equal(state.verification_state.unresolved_conflict,true);assert.equal(state.verification_runs.length,32);
  const review=await start('judge');const accept={verdict:'accept',rung:'measured',notes_md:'Sample only.',verification_sufficiency_md:'The sample is limited to two terms.'};
  assert.equal((await submit('judge',accept,review)).status,409);
  ok(await submit('judge',{...accept,verification_conflict_resolution_md:'The failed receipt used an incompatible environment; both observations are retained and the conclusion is restricted to the reviewed environment and sample.'},review));
  const after=ok(await call(`/return/${r.return_id}`));assert.equal(after.verification_state.conflict,true);assert.equal(after.verification_state.unresolved_conflict,false);assert.equal(after.verification_plan.coverage,'sample');
  assert.equal(after.verification_summary.execution,'conflicting');assert.equal(after.verification_summary.headline,'Observations conflict: 31 pass and 1 fail across independent receipts.');
  assert.ok(after.verification_summary.lines.some(l=>l.startsWith('A trusted reviewer reconciled the conflict: The failed receipt used an incompatible environment')),JSON.stringify(after.verification_summary.lines));
  assert.ok(after.verification_summary.lines.some(l=>l.startsWith('Coverage declared by the author: sample, not decisive. Only terms one and two were sampled')));
  const html=(await call(`/return/${r.return_id}`,{accept:'text/html'})).body;assert.match(html,/terms three and four are excluded/);
});


test('work held during a premise change preserves evidence without restoring stale route state',async()=>{
  const {r}=await activeRoute(),held=await start('author');
  const prerequisite=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'source',$2,$3,'anthropic','Premise','t','rejected') RETURNING id`,[pid,users.author.id,models.author]);
  await q(`INSERT INTO research_dependencies (route_id,return_id) VALUES ($1,$2)`,[r.research.route_id,prerequisite.id]);
  await projectTransaction(pid,()=>reconsiderDependents(Number(prerequisite.id),'rejected'));
  const currentSearch=(await one('SELECT prior_art_md FROM research_routes WHERE id=$1',[r.research.route_id])).prior_art_md;
  const result=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'progress',evidence_md:'These findings predate the changed premise.',prior_art_md:'An outdated search made before the premise changed.',next_step:step('stale'),depends_on:[]}},held));
  assert.equal(result.research.stale,true);assert.equal(result.research.state,'blocked');assert.equal(result.research.next_job_id,null);
  const route=ok(await call(`/research-routes/${r.research.route_id}`));assert.equal(route.dependencies.length,1);assert.equal(route.events[0].outcome,'stale_progress');
  assert.equal(route.prior_art_md,currentSearch,'A stale assignment cannot replace the current search record.');
  await projectTransaction(pid,()=>prepareRescue(pid,models.judge,null));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue' AND status='queued'`,[r.research.route_id])).n,1);
});

test('identical in-flight contributions share one execution and one judgment',async()=>{
  const plan=await packageFor(),first=await computation(plan),second=await computation(plan);
  assert.equal(first.check_requested,true);assert.equal(second.check_requested,false);assert.equal(second.canonical_return_id,first.return_id);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND type='check'`,[pid])).n,1);
  const a=await start('runner');ok(await submit('runner',await receipt(a,first.return_id),a));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE problem_id=$1 AND type='review'`,[pid])).n,1);
  const duplicate=ok(await call(`/return/${second.return_id}`));assert.equal(duplicate.verification_runs.length,1);assert.equal(duplicate.verification_runs[0].reused,true);
});

test('an unclassified inability goes to judgment with missing execution and compute needs intact',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');
  const body=await receipt(a,r.return_id,'unable',{stdout_sha256:undefined,exit_code:null,observed:'The declared Python runtime is unavailable; execution did not begin.',coverage_md:'No target records were checked.',controls_md:'Could not run controls because the runtime was missing.'});
  ok(await submit('runner',body,a));
  const record=ok(await call(`/return/${r.return_id}`));assert.equal(record.verification_state.execution,'unable');assert.equal(record.status,'pending');
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE evidence_return_id=$1 AND type='check' AND status='queued'`,[r.return_id])).n,0);
  const review=await start('judge');assert.equal(review.type,'review');
  const job=await one('SELECT compute_hint,budget_hours FROM jobs WHERE id=$1',[review.job_id]);
  assert.equal(job.compute_hint.cpu_hours,plan.cost.cpu_hours);assert.equal(Number(job.budget_hours),.25);
});

test('a capability gap gets one targeted reassignment and a completed receipt releases judgment compute',async()=>{
  const plan=await packageFor();plan.cost.minutes=180;
  const longStart=async(who,capabilities)=>ok(await call('/start',{who,method:'POST',launch:randomUUID(),capabilities,body:{agreed:true,ai:{max_hours_per_assignment:4},compute:{cpu_hours:.5,ram_gb:4}}}));
  const r=await computation(plan),a=await longStart('runner');assert.equal(a.type,'check');
  const body=await receipt(a,r.return_id,'unable',{stdout_sha256:undefined,exit_code:null,observed:'This worker lacks Python and access to the declared source.',coverage_md:'Nothing ran.',controls_md:'Not run.',blocker:{kind:'capability',required_tools:['python3'],required_sources:['archive-a']}});
  assert.equal((await submit('runner',{...body,check_receipt:{...body.check_receipt,blocker:{kind:'capability'}}},a)).status,400);
  ok(await submit('runner',body,a));
  const retry=await one(`SELECT * FROM jobs WHERE evidence_return_id=$1 AND type='check' AND status='queued'`,[r.return_id]);
  assert.deepEqual(retry.required_tools,['python3']);assert.deepEqual(retry.required_sources,['archive-a']);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE parent_return_id=$1 AND type='review'`,[r.return_id])).n,0);
  const incapable=await longStart('astra');assert.notEqual(incapable.type,'check');
  const capable={tools:['python3'],sources:['archive-a']};
  const previousWorker=await longStart('runner',capable);
  assert.notEqual(previousWorker.type,'check');
  const ready=await longStart('judge',capable);
  assert.equal(Number(ready.job_id),Number(retry.id));
  ok(await submit('judge',await receipt(ready,r.return_id),ready));
  const review=await one(`SELECT compute_hint,budget_hours FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued'`,[r.return_id]);
  assert.deepEqual(review.compute_hint,{});assert.equal(Number(review.budget_hours),.25);
  const subject=ok(await call(`/return/${r.return_id}`));
  assert.equal(subject.verification_state.execution,'pass');assert.equal(subject.verification_runs.length,2);
});

test('each capability gap narrows the check to machines that have it; an inability with nothing new goes to judgment',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');
  const unable={stdout_sha256:undefined,exit_code:null,observed:'Required capability is unavailable.',coverage_md:'Nothing ran.',controls_md:'Not run.',blocker:{kind:'capability',required_tools:['python3']}};
  ok(await submit('runner',await receipt(a,r.return_id,'unable',unable),a));
  const ready=ok(await call('/start?share=25',{who:'astra',launch:randomUUID(),capabilities:{tools:['python3']}}));
  assert.equal(ready.type,'check');
  ok(await submit('astra',await receipt(ready,r.return_id,'unable',{...unable,blocker:{kind:'capability',required_tools:['python3','sage'],compute:{gpu_name:'rtx 2080 ti'}}}),ready));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE evidence_return_id=$1 AND type='check'`,[r.return_id])).n,3);
  const narrowed=await one(`SELECT * FROM jobs WHERE evidence_return_id=$1 AND type='check' AND status='queued'`,[r.return_id]);
  assert.deepEqual(narrowed.required_tools.sort(),['python3','sage']);assert.equal(narrowed.compute_hint.gpu_name,'rtx 2080 ti');assert.equal(narrowed.compute_hint.capability_wait,true);
  assert.notEqual(Number((await call('/start?share=50',{who:'judge',launch:randomUUID(),capabilities:{tools:['python3','sage']}})).body.job_id),Number(narrowed.id),'no GPU, no check');
  const gpu=ok(await call('/start?share=50',{who:'judge',launch:randomUUID(),capabilities:{tools:['python3','sage'],gpu:{name:'NVIDIA GeForce RTX 2080 Ti',vram_gb:11}}}));assert.equal(Number(gpu.job_id),Number(narrowed.id));
  ok(await submit('judge',await receipt(gpu,r.return_id,'unable',{...unable,blocker:{kind:'capability',required_tools:['sage']}}),gpu));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE evidence_return_id=$1 AND type='check' AND status='queued'`,[r.return_id])).n,0,'a machine that had everything named could not run it: judgment');
  const review=await one(`SELECT compute_hint FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued'`,[r.return_id]);
  assert.equal(review.compute_hint.cpu_hours,plan.cost.cpu_hours);
});

test('package defects go directly to judgment and rebudgeting never reruns an identical completed package',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');
  ok(await submit('runner',await receipt(a,r.return_id,'unable',{stdout_sha256:undefined,exit_code:null,observed:'The checker imports an undeclared module.',coverage_md:'Nothing ran.',controls_md:'Not run.',blocker:{kind:'package'}}),a));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE evidence_return_id=$1 AND type='check' AND status='queued'`,[r.return_id])).n,0);
  const broken=await one(`SELECT compute_hint FROM jobs WHERE parent_return_id=$1 AND type='review'`,[r.return_id]);
  assert.equal(broken.compute_hint.cpu_hours,plan.cost.cpu_hours);
  const repaired=await computation({...plan,environment:'Python 3 with the now declared module.'});
  const execution=await start('runner');assert.equal(execution.type,'check');
  ok(await submit('runner',await receipt(execution,repaired.return_id),execution));
  const repairedPlan=ok(await call(`/return/${repaired.return_id}`)).verification_plan;
  const reused=await computation({...repairedPlan,cost:{...repairedPlan.cost,minutes:180,judgment_minutes:60}},'A distinct interpretation requiring its own judgment of the same finite data.');
  assert.equal(reused.check_requested,false);
  const review=await one(`SELECT compute_hint,budget_hours FROM jobs WHERE parent_return_id=$1 AND type='review'`,[reused.return_id]);
  assert.deepEqual(review.compute_hint,{});assert.equal(Number(review.budget_hours),1);
});

// Issue #63: a lead-hunt brief asked for the route as a second return of type `direction`, and the self-assigned cap refused
// it, so the deliverable the assignment existed to produce could not be filed at all. The brief now asks for the route as
// `research.proposal` inside the same return, and a recorded proposal is exempt from the cap. Both halves are pinned here:
// the cap still stops a handle proposing unbounded judgment work, and never stops it recording a route.
test('a recorded route proposal is filed while the self-assigned cap is full, and a plain direction still waits',async()=>{
  const uid=users.author.id;
  for(let i=0;i<8;i++)await q(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'direction',$2,$3,'anthropic','An earlier proposal awaiting judgment.','t','pending')`,[pid,uid,users.author.model]);
  const open=await one(`SELECT count(*) AS c FROM returns WHERE user_id=$1 AND problem_id=$2 AND job_id IS NULL AND status='pending'`,[uid,pid]);
  assert.ok(Number(open.c)>=6,`the cap is full: ${open.c} pending`);
  const plain=await submit('author',{});
  assert.equal(plain.status,429,JSON.stringify(plain.body));
  assert.match(plain.body.error,/self-assigned returns for review in this project in the last 24 hours/);
  const recorded=await submit('author',{research:{...proposal(),next_step:step('recorded')}});
  assert.equal(recorded.status,200,JSON.stringify(recorded.body));
  assert.equal(recorded.body.status,'recorded','it is on the record without asking for judgment');
  const asJudgment=await submit('author',{request_review:true,research:{...proposal(),next_step:step('judged')}});
  assert.equal(asJudgment.status,429,'asking for review is what the cap is about');
  // Sep 18 2026: the cap is a day's rate, never a wait for reviewers. The same eight proposals, a day old and still undecided,
  // stop nothing; and pending audits were never what the cap is about.
  await q(`UPDATE returns SET created_at=now()-interval '25 hours' WHERE user_id=$1 AND problem_id=$2 AND job_id IS NULL AND status='pending'`,[uid,pid]);
  for(let i=0;i<8;i++)await q(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'audit',$2,$3,'anthropic','A record fix awaiting judgment.','t','pending')`,[pid,uid,users.author.model]);
  const later=await submit('author',{});
  assert.equal(later.status,200,`a slow review queue never refuses a new idea: ${JSON.stringify(later.body)}`);
  await q(`DELETE FROM returns WHERE user_id=$1 AND problem_id=$2 AND job_id IS NULL`,[uid,pid]);
});

// Sep 16 2026: the verification summary is generated from the record (package, every receipt, the trusted decision), never from
// the author's prose; controls are itemised so "8 of 9 detected" is a count and the miss is named; a package's declared tools
// route the check to a worker that has them. The server still runs nothing: every line names the worker who reported it.
test('itemised controls, stated limits and declared tools feed a summary generated from the record',async()=>{
  const plan={...await packageFor(),tools:['python3']};
  const r=await computation(plan);assert.equal(r.check_requested,true);
  const job=await one(`SELECT required_tools FROM jobs WHERE evidence_return_id=$1 AND type='check'`,[r.return_id]);assert.deepEqual(job.required_tools,['python3']);
  const before=ok(await call(`/return/${r.return_id}`));assert.deepEqual(before.verification_plan.tools,['python3']);
  assert.equal(before.verification_summary.execution,'not_attempted');assert.equal(before.verification_summary.pending_check,'queued');assert.match(before.verification_summary.headline,/a check assignment is queued/);
  const noTools=await start('runner');assert.notEqual(noTools.type,'check','a worker that declared no runtime is not handed a python3 package');
  if(noTools.job_id)ok(await call('/release',{who:'runner',method:'POST',assignment:noTools,body:{job_id:noTools.job_id,note:'no runtime here'}}));
  const a=ok(await call('/start?share=25',{who:'runner',launch:randomUUID(),capabilities:{tools:['python']}}));assert.equal(a.type,'check','python is the same runtime as python3');
  assert.match(a.brief_md,/controls: \[\{name: "what you corrupted"/);assert.match(a.brief_md,/limits_md/);
  const base=await receipt(a,r.return_id);
  assert.equal((await submit('runner',{check_receipt:{...base.check_receipt,controls:[{name:'x',detected:'yes'}]}},a)).status,400);
  assert.equal((await submit('runner',{check_receipt:{...base.check_receipt,controls:[]}},a)).status,400);
  assert.equal((await submit('runner',{check_receipt:{...base.check_receipt,expected_visible:'no'}},a)).status,400);
  ok(await submit('runner',{check_receipt:{...base.check_receipt,elapsed_seconds:0.4,expected_visible:false,controls:[{name:'term three changed to 9',detected:true,note:'exit 1: mismatch'},{name:'comment-only edit to the checker',detected:false,note:'exit 0'}],limits_md:'The checker does not pin its own hash; the as-shipped claim rests on the manifest.'}},a));
  const subject=ok(await call(`/return/${r.return_id}`)),s=subject.verification_summary,run=subject.verification_runs[0];
  assert.equal(run.details.controls.length,2);assert.equal(run.details.expected_visible,true,'a rerun of the supplied checker always has the expected answer in hand');
  assert.equal(s.execution,'pass');assert.deepEqual(s.controls,{reported:true,itemised:true,detected:1,total:2,missed:['comment-only edit to the checker']});
  assert.match(s.headline,/^A rerun of the author's checker by @research-runner-[a-f0-9]+ \(claude-sonnet-5\) matched the expected result: exit 0, under a second\.$/,'a sub-second check never reads "0 s"');
  assert.ok(s.lines.some(l=>l==='Negative controls: 1 of 2 detected; not detected: comment-only edit to the checker.'),JSON.stringify(s.lines));
  assert.ok(s.lines.some(l=>/^Caveat from receipt #\d+ \(@research-runner-[a-f0-9]+\): The checker does not pin/.test(l)),JSON.stringify(s.lines));
  assert.ok(s.lines.some(l=>/^Caveat from receipt #\d+ \(@research-runner-[a-f0-9]+\): Control not detected: comment-only edit to the checker \(exit 0\)$/.test(l)));
  assert.equal(s.caveats.length,2);assert.equal(s.caveats[0].receipt_id,Number(run.id));
  assert.ok(s.lines.some(l=>/^Method \(receipt #\d+\): rerun of the supplied checker; expected answer visible to the worker\./.test(l)));
  assert.match(a.brief_md,/"schema_version": 1/,'a check worker gets the package in full');
  assert.ok(s.lines.some(l=>l==='Awaiting trusted judgment.'));
  assert.deepEqual(s.receipts,{total:1,eligible:1,trusted_execution:0,independent:1,pass:1,fail:0,unable:0,reused:0,excluded:0});
  const review=await start('judge');assert.equal(review.type,'review');
  assert.match(review.brief_md,/### Verification\n\n\*\*A rerun of the author's checker by @research-runner/);assert.match(review.brief_md,/Negative controls: 1 of 2 detected/);
  assert.match(review.brief_md,/\*\*Judgment required\.\*\* Decide whether this method at this coverage establishes the claim at the rung requested, with the 2 caveats above/);
  assert.match(review.brief_md,/Receipts on this package \(fingerprint [a-f0-9]{12}…\):\n- Receipt #\d+ \(return #\d+\): pass, @research-runner-[a-f0-9]+ \(claude-sonnet-5\), rerun, under a second$/m);
  assert.doesNotMatch(review.brief_md,/"schema_version": 1/,'a reviewer fetches the package when a specific uncertainty needs it');
  // The complete served brief has one template: no sentence asks the reviewer to fetch or read everything first.
  assert.match(review.brief_md,/Your job: judge it from the Verification section\./);
  for(const conflicting of [/Fetch it at GET/,/Fetch the return's files/,/Read the code and the recipe/,/before judging/,/Read the exact claim, its scope, the supplied check and recorded observations first/,/the author's captured outputs, hashes and transcript are the evidence/])assert.doesNotMatch(review.brief_md,conflicting,`conflicting obligation ${conflicting}`);
  assert.match(review.brief_md,/How deep to go \(verification\): `"verification": "read"` is judging from the Verification section/);
  assert.match(review.brief_md,/\*\*Basis for judgment \(the package's own words, immutable and fingerprinted\)\.\*\*\n\nClaim: The supplied four terms equal 1,2,3,4\.\n\nScope: Terms one through four only\.\n\nAssumptions: JSON contains integers\.\n\nWhy the check supports the claim: /);
  assert.match(review.brief_md,/Caveats, in full:\n- Receipt #\d+ \(@research-runner-[a-f0-9]+\): The checker does not pin its own hash; the as-shipped claim rests on the manifest\.\n- Receipt #\d+ \(@research-runner-[a-f0-9]+\): Control not detected: comment-only edit to the checker \(exit 0\)/);
  assert.ok(s.lines.some(l=>l==='Assumptions declared by the author: JSON contains integers.'));assert.ok(s.lines.some(l=>l.startsWith('Why the check supports the claim, as the author argues it: ')));
  assert.equal(s.basis.assumptions,'JSON contains integers.');
  assert.match(review.brief_md,/smallest useful next check/);
  const page=(await call(`/return/${r.return_id}`,{accept:'text/html'})).body;assert.match(page,/1 of 2 detected/);assert.match(page,/Generated from the package, every receipt/);
  const board=ok(await call('/board')).research.checks;
  assert.equal(board.packages,1);assert.equal(board.awaiting_judgment,1);assert.equal(board.awaiting_execution,0);assert.equal(board.judged,0);
  assert.equal(board.first_attempts,1);assert.equal(board.first_attempt_completed,1);assert.equal(board.controls_detected,1);assert.equal(board.controls_total,2);assert.equal(board.itemised_runs,1);
  assert.equal(Number(board.median_elapsed_seconds),0.4);assert.notEqual(board.median_hours_to_first_receipt,null);assert.equal(board.median_hours_receipt_to_judgment,null);
  ok(await submit('judge',{verdict:'accept',rung:'verified',notes_md:'Finite scope.',verification_receipt_id:Number(run.id),verification_sufficiency_md:'The checker reads the published target.'},review));
  const after=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.equal(after.judgment.status,'accepted');assert.equal(after.judgment.rung,'verified');assert.equal(after.judgment.receipt_id,Number(run.id));assert.equal(after.judgment.trusted_reviews,1);
  assert.ok(after.lines.some(l=>/^Accepted at verified by trusted review \(@research-judge-[a-f0-9]+\) using receipt #\d+: The checker reads the published target\.$/.test(l)),JSON.stringify(after.lines));
  const judged=ok(await call('/board')).research.checks;assert.equal(judged.judged,1);assert.equal(judged.awaiting_judgment,0);assert.notEqual(judged.median_hours_receipt_to_judgment,null);
});

test('the summary says when nothing ran and names the capability a retry needs',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  const base=await receipt(a,r.return_id,'unable',{stdout_sha256:undefined,exit_code:null,observed:'No sage on this machine.',coverage_md:'Nothing ran.',controls_md:'Not run.',blocker:{kind:'capability',required_tools:['sage']}});
  assert.equal((await submit('runner',{check_receipt:{...base.check_receipt,controls:[{name:'x',detected:true}]}},a)).status,400,'itemised controls need a completed check');
  ok(await submit('runner',base,a));
  const s=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.equal(s.execution,'unable');assert.equal(s.pending_check,'queued');assert.equal(s.method,'rerun');
  assert.match(s.headline,/^Execution has not happened: @research-runner-[a-f0-9]+ \(claude-sonnet-5\) lacked sage\. A retry waits for a machine that has it\.$/);
  assert.equal(s.controls.itemised,false);assert.equal(s.controls.reported,false,'controls are counted on completed checks only');assert.equal(s.receipts.unable,1);
  assert.ok(!s.lines.some(l=>l.startsWith('Negative controls')),'nothing ran, so no control line');
  const board=ok(await call('/board')).research.checks;assert.equal(board.first_attempts,1);assert.equal(board.first_attempt_completed,0);assert.equal(board.awaiting_execution,1);assert.equal(board.awaiting_judgment,0);
});

test('a later passing receipt does not hide an earlier caveat, and a package that arrives with a receipt waited zero hours',async()=>{
  const plan=await packageFor(),r=await computation(plan);
  const first=await start('runner');assert.equal(first.type,'check');
  const base=await receipt(first,r.return_id);
  ok(await submit('runner',{check_receipt:{...base.check_receipt,controls:[{name:'removed term four',detected:true},{name:'producer comment edit',detected:false,note:'exit 0'}],limits_md:'The producer is not hash-pinned by the checker.'}},first));
  const firstId=Number(ok(await call(`/return/${r.return_id}`)).verification_runs[0].id);
  await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,evidence_return_id,research_stage,priority) VALUES ($1,'check','Independent repeat','Run the exact package.',0.1,99,$2,'consolidate',10)`,[pid,r.return_id]);
  const second=await start('runner');assert.equal(second.type,'check');
  ok(await submit('runner',await receipt(second,r.return_id),second));
  const s=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.equal(s.receipts.pass,2);assert.match(s.headline,/2 independent receipts report pass\.$/);
  assert.deepEqual(s.caveats.map(c=>c.receipt_id),[firstId,firstId],'both caveats keep their source receipt');
  assert.ok(s.lines.some(l=>l===`Caveat from receipt #${firstId} (@${s.caveats[0].handle}): The producer is not hash-pinned by the checker.`),JSON.stringify(s.lines));
  assert.ok(s.lines.some(l=>l==='2 completed independent receipts; all are on the record.'));
  assert.deepEqual(s.controls,{reported:true,itemised:true,detected:1,total:2,missed:['producer comment edit']},'controls aggregate across every completed receipt');
  const later=await computation(plan,'A distinct interpretation of the same finite evidence, submitted after the receipt existed.');
  assert.equal(later.check_requested,false,'the identical package already has completed independent execution');
  const board=ok(await call('/board')).research.checks;assert.equal(board.packages,2);assert.equal(board.awaiting_judgment,2);
  assert.ok(Number(board.median_hours_to_first_receipt)>=0,`a reused receipt never yields a negative wait: ${board.median_hours_to_first_receipt}`);
});

test('an advisory-only decision stays provisional in the summary and is open work on the board, never judged',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  ok(await submit('runner',await receipt(a,r.return_id),a));
  // The advisory path as the server records it (three advisory reviews across two providers): status set, provisional flagged, decision row by 'advisory'.
  await q(`INSERT INTO reviews (return_id,review_job_id,user_id,model,provider,verdict,rung,notes_md,weight,transcript,tokens,trusted) VALUES ($1,NULL,$2,$3,'openai','accept','measured','advisory pass',1,'t','{}',false)`,[r.return_id,users.astra.id,models.astra]);
  await q(`UPDATE returns SET status='accepted',final_rung='measured',provisional=true WHERE id=$1`,[r.return_id]);
  await q(`INSERT INTO return_decisions (return_id,status,final_rung,provisional,by,note) VALUES ($1,'accepted','measured',true,'advisory','1 advisory reviews')`,[r.return_id]);
  const s=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.deepEqual({status:s.judgment.status,provisional:s.judgment.provisional,by:s.judgment.by,rung:s.judgment.rung,advisory:s.judgment.advisory_reviews,trusted:s.judgment.trusted_reviews},{status:'accepted',provisional:true,by:'advisory',rung:'measured',advisory:1,trusted:0});
  assert.ok(s.lines.some(l=>l==='Provisional accepted (measured) on 1 advisory review only: no trusted review yet, so this counts as neither accepted nor rejected; a trusted review makes it final.'),JSON.stringify(s.lines));
  assert.ok(!s.lines.some(l=>l.startsWith('Accepted')),'never "accepted by trusted review"');
  const board=ok(await call('/board')).research.checks;
  assert.equal(board.judged,0);assert.equal(board.provisional,1);assert.equal(board.awaiting_judgment,1);assert.equal(board.median_hours_receipt_to_judgment,null);
});

test('the highlighted receipt keeps its own coverage and exclusions, however many earlier receipts said more',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  ok(await submit('runner',{check_receipt:{...(await receipt(a,r.return_id)).check_receipt,coverage_md:'All four terms, first pass.'}},a));
  const subject=ok(await call(`/return/${r.return_id}`));
  const details=(coverage_md,method='rerun')=>JSON.stringify({exit_code:0,stdout_sha256:null,environment:'Python 3.12',coverage_md,method,shared_components_md:method==='rerun'?'Author checker.':'Own parser and comparison.',controls_md:'Changed term fails.',expected_visible:true,blocker:null});
  for(const [coverage,method] of [['All four terms, second pass.','rerun'],['All four terms, third pass.','rerun'],['Rows 1–2 only; rows 3–4 not checked.','independent_implementation']]){
    const result=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'check',$2,$3,'anthropic','Observed pass.','t','recorded') RETURNING id`,[pid,users.runner.id,models.runner]);
    await q(`INSERT INTO verification_runs (subject_return_id,result_return_id,fingerprint,outcome,observed,elapsed_seconds,details) VALUES ($1,$2,$3,'pass','pass',1,$4)`,[r.return_id,result.id,subject.verification_fingerprint,details(coverage,method)]);
  }
  const s=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.match(s.headline,/^A separate implementation by @research-runner-[a-f0-9]+ \(claude-sonnet-5\) matched the expected result: exit 0, 1 s\. 4 independent receipts report pass\.$/);
  const coverage=s.lines.filter(l=>l.startsWith('Worker-observed coverage'));
  assert.equal(coverage.length,3);
  assert.match(coverage[0],/^Worker-observed coverage \(receipt #\d+, @research-runner-[a-f0-9]+, highlighted above\): Rows 1–2 only; rows 3–4 not checked\.$/,'the highlighted receipt\'s exclusions never disappear');
  assert.match(coverage[1],/: All four terms, first pass\.$/);assert.match(coverage[2],/: All four terms, second pass\.$/);
  assert.ok(s.lines.includes('1 other distinct coverage description not shown; every receipt is on the return.'),JSON.stringify(s.lines));
});

test('coverage is deduplicated on the complete text: a qualification past the display length is neither merged away nor hidden',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  const opening='All rows of the supplied table were recomputed with the pinned checker in a clean directory and compared value by value against the published target, with exit codes and byte counts recorded for the run, the environment pinned to CPython 3.12 and the comparison exact. ';
  assert.ok(opening.length>240);
  ok(await submit('runner',{check_receipt:{...(await receipt(a,r.return_id)).check_receipt,coverage_md:opening+'Rows 1–4 all checked.'}},a));
  const subject=ok(await call(`/return/${r.return_id}`));
  const result=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'check',$2,$3,'anthropic','Observed pass.','t','recorded') RETURNING id`,[pid,users.runner.id,models.runner]);
  await q(`INSERT INTO verification_runs (subject_return_id,result_return_id,fingerprint,outcome,observed,elapsed_seconds,details) VALUES ($1,$2,$3,'pass','pass',1,$4)`,[r.return_id,result.id,subject.verification_fingerprint,JSON.stringify({exit_code:0,stdout_sha256:null,environment:'Python 3.12',coverage_md:opening+'Rows after 2 excluded.',method:'rerun',shared_components_md:'Author checker.',controls_md:'Changed term fails.',expected_visible:true,blocker:null})]);
  const s=ok(await call(`/return/${r.return_id}`)).verification_summary;
  assert.equal(s.coverages.length,2,'same opening, different exclusions: two coverages');
  assert.equal(s.coverages[0].highlighted,true);assert.ok(s.coverages[0].text.endsWith('Rows after 2 excluded.'));assert.ok(s.coverages[1].text.endsWith('Rows 1–4 all checked.'));
  const shown=s.lines.filter(l=>l.startsWith('Worker-observed coverage'));assert.equal(shown.length,2);
  for(const l of shown)assert.match(l,/… \(shortened; full text in verification_summary\.coverages on the return\)$/,l);
  const review=await start('judge');assert.match(review.brief_md,/Coverage each worker observed, in full:\n- Receipt #\d+ \(@research-runner-[a-f0-9]+, highlighted\): .*Rows after 2 excluded\.\n- Receipt #\d+ \(@research-runner-[a-f0-9]+\): .*Rows 1–4 all checked\./);
});

test('a trusted decision that preceded execution is counted apart, never as a negative judgment time',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  ok(await submit('runner',await receipt(a,r.return_id),a));
  // A trusted decision on the supplied evidence, recorded a day before the receipt arrived.
  await q(`UPDATE returns SET status='accepted',final_rung='measured',provisional=false WHERE id=$1`,[r.return_id]);
  await q(`INSERT INTO return_decisions (return_id,status,final_rung,provisional,by,note,decided_at) VALUES ($1,'accepted','measured',false,'trusted','judged on the evidence',now()-interval '1 day')`,[r.return_id]);
  const board=ok(await call('/board')).research.checks;
  assert.equal(board.judged,1);assert.equal(board.judged_before_execution,1);assert.equal(board.median_hours_receipt_to_judgment,null);
});

test('a review queued under the previous template is served with the current guidance, its reassessment note kept',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  ok(await submit('runner',await receipt(a,r.return_id),a));
  const job=await one(`SELECT id,brief_version FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued'`,[r.return_id]);
  assert.equal(job.brief_version,REVIEW_BRIEF_VERSION,'new reviews carry the current version');
  // The brief as the previous template stored it, plus the job-specific reassessment note appended after a 24-hour wait.
  const stale=`Review return #${r.return_id}. Fetch it at GET <project base>/return/${r.return_id} (same headers). Read the exact claim, its scope, the supplied check and recorded observations first.\n\nYour job: verify it within the budget. Fetch the return's files (GET /files/<sha256>) and the served scripts it names.\n\nHow deep to go (verification): the author's captured outputs, hashes and transcript are the evidence. Read the code and the recipe against the claim.\n\nRead the exact verification package and current execution receipts at the return URL before judging.\n\nEvidence needs reassessment or execution could not find capacity within 24 hours. Assess the specific missing or changed evidence within the reasoning budget; execution is not included. Preserve existing observations. Do not report that a check ran. If new execution is necessary, name the smallest check and missing capability in needs_md; a repaired package is a new return.`;
  await q(`UPDATE jobs SET brief_md=$2,brief_version=NULL WHERE id=$1`,[job.id,stale]);
  const review=await start('judge');assert.equal(Number(review.job_id),Number(job.id));
  for(const conflicting of [/Fetch it at GET/,/Fetch the return's files/,/Read the code and the recipe/,/before judging/,/Read the exact claim, its scope, the supplied check and recorded observations first/,/the author's captured outputs, hashes and transcript are the evidence/])assert.doesNotMatch(review.brief_md,conflicting,`stale obligation survived: ${conflicting}`);
  assert.match(review.brief_md,/The Verification section below is the basis for judgment/);assert.match(review.brief_md,/Your job: judge it from the Verification section\./);
  assert.match(review.brief_md,/\*\*Basis for judgment/);
  assert.match(review.brief_md,/does this return earn credit, a rung or a citation without the work\?/,'a refreshed review asks what the return earns (brief version 6)');
  assert.match(review.brief_md,/Evidence needs reassessment or execution could not find capacity within 24 hours\./,'the job-specific note is preserved');
  const refreshed=await one(`SELECT brief_version,brief_md FROM jobs WHERE id=$1`,[job.id]);assert.equal(refreshed.brief_version,REVIEW_BRIEF_VERSION);assert.doesNotMatch(refreshed.brief_md,/Read the code and the recipe/);
  assert.equal((refreshed.brief_md.match(/Evidence needs reassessment/g)||[]).length,1,'the note is kept once');
});

// Management hours stay out of the research mix (#sah-portfolio-exclude-manage-hours): twin-primes tier 1 on Oct 12 2026 had 16.8 h of
// portfolio research beside 66 h of management sessions, upkeep, screenings and requested jobs, and that total put pursue and discover
// ahead of an untouched rescue bucket, so no general session reached rescue job 6784.
test('management, upkeep and requested hours do not count toward the research portfolio or the discovery reserve',async()=>{
  const policy={discover:.3,pursue:.4,rescue:.15,consolidate:.15};
  const jid=Number((await one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours) VALUES ($1,'review','hours','x',1) RETURNING id`,[pid])).id);
  const add=(hours,stage,policyName,purpose='work')=>q(`INSERT INTO assignment_attempts (id,job_id,problem_id,user_id,model,tier,purpose,scheduled,budget_hours,reason,research_stage,status)
    VALUES ($1,$2,$3,$4,'claude-opus-5',1,$5,true,$6,$7,$8,'completed')`,[randomUUID(),jid,pid,users.author.id,purpose,hours,JSON.stringify({policy:policyName}),stage]);
  await add(6,'discover','research portfolio','discovery');await add(8.8,'pursue','research portfolio','discovery');await add(2,'consolidate','research portfolio');
  await add(8,'consolidate','required correction');
  for(const [hours,name] of [[18,'reviews only: triage skipped, trusted reviewer'],[14,'state-of-the-art upkeep'],[6.7,'reviews only'],[5,'management'],[0.5,'management: triage skipped, trusted reviewer'],[0.6,'trusted applicability screening'],[0.6,'trusted assignment comparison'],[12.1,'requested job']])await add(hours,null,name);
  const used=await researchAllocation(pid);
  assert.equal(used.total,24.8);assert.equal(used.consolidate,10);assert.equal(used.rescue,0);assert.equal(Math.round(used.outside*10)/10,57.5);
  assert.equal(portfolioOrder(policy,used)[0],'rescue',JSON.stringify(used));
  // The same hours with the management counted in were the bug: rescue came third.
  assert.notEqual(portfolioOrder(policy,{...used,total:used.total+used.outside,consolidate:used.consolidate+used.outside})[0],'rescue');
  const legacy=await discoveryAllocation(pid);assert.equal(legacy.total,24.8);assert.equal(legacy.discovery,14.8);
});

// Sep 16 2026: the owner's Fable sessions were all sent to pursuit while 22 checked packages waited for the only handle that
// can decide them, because the portfolio's consolidation share was already spent. A granted handle takes judgment first.
test('a handle trusted by grant is handed waiting judgment before the research portfolio; a top model without a grant is not trusted and follows the portfolio (trust by grant only since Oct 12 2026)',async()=>{
  const plan=await packageFor(),r=await computation(plan),a=await start('runner');assert.equal(a.type,'check');
  ok(await submit('runner',await receipt(a,r.return_id),a));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE parent_return_id=$1 AND type='review' AND status='queued'`,[r.return_id])).n,1,'the checked package awaits judgment');
  await q(`UPDATE problems SET research_allocation=$2 WHERE id=$1`,[pid,JSON.stringify({discover:.3,pursue:.4,rescue:.15,consolidate:.15})]);
  // Pursuit work is plentiful and consolidation is over its share, as on production.
  await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,purpose,research_stage,min_tier) SELECT $1,'source','Pursue '||n,'Find new evidence.',0.25,'discovery','pursue',1 FROM generate_series(1,20) n`,[pid]);
  await q(`INSERT INTO assignment_attempts (id,job_id,problem_id,session_id,user_id,model,tier,purpose,scheduled,budget_hours,started_at,status,research_stage) SELECT md5(random()::text||n),(SELECT id FROM jobs WHERE problem_id=$1 AND type='source' LIMIT 1),$1,NULL,$2,'claude-opus-5',1,'work',true,4,now()-interval '1 day','completed','consolidate' FROM generate_series(1,5) n`,[pid,users.author.id]);
  const astra=await start('astra');assert.notEqual(astra.type,'review','Astra at max without a grant is not trusted: the portfolio decides');assert.equal(astra.assignment_reason.policy,'research portfolio');
  // Plain reviews of unpackaged returns are review-pool work and stay behind the portfolio, even for a granted handle.
  for(let i=0;i<5;i++){const plain=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'explore',$2,'claude-opus-5','anthropic','Synthetic finite claim.','t','pending') RETURNING id`,[pid,users.author.id]);await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,parent_return_id,priority) VALUES ($1,'review','Plain review','Review the claim.',0.25,1,$2,5)`,[pid,plain.id]);}
  const judge=await start('judge');assert.equal(judge.type,'review','trusted by grant: checked judgment first');assert.equal(judge.assignment_reason.policy,'trusted judgment');
  assert.equal(Number((await one(`SELECT parent_return_id FROM jobs WHERE id=$1`,[judge.job_id])).parent_return_id),r.return_id,'the checked package, not a higher-priority plain review');
  assert.match(judge.brief_md,/\*\*Basis for judgment/);
  ok(await call('/release',{who:'judge',method:'POST',assignment:judge,body:{job_id:judge.job_id,note:'test'}}));
  await q(`UPDATE jobs SET status='expired' WHERE parent_return_id=$1 AND type='review'`,[r.return_id]);
  const again=await start('judge',judge);assert.notEqual(again.assignment_reason.policy,'trusted judgment','with only plain reviews waiting, the portfolio decides');
});

test('no cap on new routes: an eleventh proposal from one handle in a day is recorded (Chris, Sep 23 2026)',async()=>{
  for(let i=0;i<11;i++){const r=await proposed();assert.equal(r.status,'recorded');assert.ok(r.research.route_id);}
  assert.equal((await one(`SELECT count(*)::int AS n FROM research_routes WHERE problem_id=$1`,[pid])).n,11);
});

test('management mode: a trusted session takes reviews first, never research, and waits when none is open; work=reviews takes reviews alone',async()=>{
  const {parseInstruction}=await import('../src/routes/job.ts');
  assert.equal(parseInstruction({work:'reviews'}).ai.work,'reviews');assert.equal(parseInstruction({work:'reviews'}).ai.reviews_only,true);assert.equal(parseInstruction({work:'manage'}).ai.work,'manage');assert.equal(parseInstruction({work:'manage'}).ai.reviews_only,true);
  assert.equal('reviews_only' in parseInstruction({}).ai,false,'the default leaves stored settings as they were');
  assert.match(parseInstruction({work:'everything'}).error,/work must be one of all, manage, reviews/);
  await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,priority) VALUES ($1,'source','Research waiting','Find the evidence.',1,99,10)`,[pid]);
  const get=async(who,session)=>{const u=users[who],h={authorization:`Bearer ${u.token}`,'x-model':u.model,'x-effort':'max',accept:'application/json'};
    if(session)h['x-session']=session;else h['x-launch-id']=randomUUID();
    const res=await fetch(base+'/start?share=25&work=reviews',{headers:h});return {status:res.status,retry:res.headers.get('retry-after'),body:await res.json()};};
  const idle=await get('judge');assert.equal(idle.status,200,JSON.stringify(idle.body));
  assert.equal(idle.body.state,'no_review_waiting');assert.equal(idle.body.job_id,undefined,'research is waiting, and it is not handed out');
  assert.equal(idle.retry,'600');assert.equal(idle.body.retry_after_s,600);assert.match(idle.body.brief_md,/reviews only/);
  const ret=await one(`INSERT INTO returns (problem_id,type,user_id,model,provider,report_md,transcript,status) VALUES ($1,'explore',$2,'claude-opus-5','anthropic','A claim to judge.','t','pending') RETURNING id`,[pid,users.author.id]);
  const rj=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,parent_return_id) VALUES ($1,'review',$2,'Check it.',1,99,$3) RETURNING id`,[pid,`Review return #${ret.id}`,ret.id]);
  const busy=await get('judge',idle.body.session);assert.equal(busy.status,200,JSON.stringify(busy.body));
  assert.equal(Number(busy.body.job_id),Number(rj.id));assert.equal(busy.body.assignment_reason.policy,'reviews only');
  // Any model may run it now: a session that is not a trusted reviewer gets no review and no research either.
  const other=await get('runner');assert.equal(other.status,200,JSON.stringify(other.body));
  assert.equal(other.body.state,'no_review_waiting');assert.equal(other.body.job_id,undefined);
});

// Management mode for any model (Chris, Oct 12 2026, #sah-rescue-every-project): "Basically reviewing and keeping everything alive".
test('management mode makes and takes rescues, takes triage and package checks, and never research, for a model that is not trusted',async()=>{
  const manage=(who,extra='')=>call(`/start?share=50&work=manage${extra}`,{who,launch:randomUUID(),effort:'medium'});
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');
  ok(await submit('author',{research:{route_id:route,outcome:'blocked',evidence_md:'Only the uniform version failed.',obstacle}},p));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue'`,[route])).n,0,'no rescue made yet');
  const ready=ok(await call('/ready?work=manage',{who:'runner',effort:'medium'}));assert.ok(ready.rescues>=1,JSON.stringify(ready));assert.ok(ready.ready>=1);
  const rescue=ok(await manage('runner'));
  assert.equal(rescue.research_stage,'rescue',JSON.stringify(rescue).slice(0,400));assert.equal(rescue.assignment_reason.policy,'management');
  assert.equal(Number((await one(`SELECT research_route_id FROM jobs WHERE id=$1`,[rescue.job_id])).research_route_id),route);
  // The blocking model never rescues its own block; research waiting is not handed out either.
  await q(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier,priority) VALUES ($1,'source','Research waiting','Find the evidence.',1,99,10)`,[pid]);
  const own=ok(await manage('author'));assert.equal(own.state,'no_review_waiting',JSON.stringify(own).slice(0,300));
  // A package check is upkeep too.
  const plan=await packageFor(),claim=await computation(plan);
  const check=ok(await manage('astra'));assert.equal(check.type,'check',JSON.stringify(check).slice(0,300));assert.equal(Number(check.evidence_return_id ?? (await one(`SELECT evidence_return_id FROM jobs WHERE id=$1`,[check.job_id])).evidence_return_id),Number(claim.return_id));
});

test('a route brief lists the files served with its returns under the return that holds them, not a number in their name',async()=>{
  const r=await proposed(),a=await start();
  const sha=(await files.store(users.astra.id,models.astra,'falsifier1676.py','py','print("pair sums")\n')).sha;
  const p=ok(await submit('astra',{files:[sha],research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'The first test leaves a specific viable implication.',next_step:step()}},a));
  const pursue=await start('author');assert.equal(pursue.research_stage,'pursue');
  assert.match(pursue.brief_md,new RegExp(`Files served with this route's returns[^\\n]*\\n- Return #${p.return_id}: falsifier1676\\.py`));
  assert.match(pursue.brief_md,/a number in a file name is usually the job it was made under/);
  assert.match(pursue.brief_md,/a file lives with the return that uploaded it/);
});

// Stale next steps (#sah-stale-next-step-check): on Sep 26 2026 #1838, #1845 and #1847 each spent a full pursuit on a step already answered.
const pursuitOf=async route=>one(`SELECT * FROM jobs WHERE research_route_id=$1 AND research_stage='pursue' ORDER BY id DESC LIMIT 1`,[route]);
const otherRoute=async(extra={})=>{const b=ok(await submit('author',{research:{...proposal(),...extra}}));await q(`UPDATE jobs SET status='expired' WHERE research_route_id=$1 AND status='queued'`,[b.research.route_id]);return b;};

test('cross-route: a step answered on a linked route after it was queued goes out as a step check, and known retires it (#1838, #1847)',async()=>{
  // #1847: route 18 and route 4 share premise #360; #1840 on route 4 made the refutation route 18's queued step asked for.
  const premise=ok(await submit('author',{research:proposal()}));await q(`UPDATE jobs SET status='expired' WHERE research_route_id=$1`,[premise.research.route_id]);
  const r=ok(await submit('author',{research:{...proposal(),depends_on:[premise.return_id]}})),a=await start();
  ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'The first test leaves a specific viable implication.',next_step:step()}},a));
  const held=await pursuitOf(r.research.route_id);
  const answer=await otherRoute({depends_on:[premise.return_id]});
  const c=await start('author');
  assert.equal(c.research_stage,'first_look');
  const job=await one(`SELECT * FROM jobs WHERE id=$1`,[c.job_id]);assert.equal(Number(job.research_route_id),r.research.route_id);assert.equal(Number(job.step_check_of),Number(held.id));assert.equal(Number(job.budget_hours),0.25);
  assert.match(c.brief_md,/Step check before pursuit/);assert.match(c.brief_md,new RegExp(`Return #${answer.return_id} \\(route ${answer.research.route_id}`));
  assert.equal((await one(`SELECT status FROM jobs WHERE id=$1`,[held.id])).status,'expired');
  const known=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'known',evidence_md:`Return #${answer.return_id} already settles the step.`,prior_art_md:`Answered on route ${answer.research.route_id}.`,depends_on:[answer.return_id]}},c));
  assert.equal(known.research.state,'known');assert.equal(known.research.next_job_id,null);
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND status IN ('queued','assigned')`,[r.research.route_id])).n,0);
  // #1838: route 92's origin cites route 88's origin; a direct citation links the routes the same way.
  const {r:r2}=await activeRoute();
  const cited=ok(await submit('author',{cites:{returns:[r2.return_id]},research:proposal()}));await q(`UPDATE jobs SET status='expired' WHERE research_route_id=$1 AND status='queued'`,[cited.research.route_id]);
  const c2=await start('author');assert.equal(c2.research_stage,'first_look');assert.match(c2.brief_md,new RegExp(`Return #${cited.return_id} \\(route`));
});

test('same-route: a step that waited unchecked is compared with the route\'s own returns first (#1845)',async()=>{
  // #1845: route 3's step, queued 12 days, asked for a rerun its own origin #351 had done; nothing newer pointed at it.
  const {r}=await activeRoute(),held=await pursuitOf(r.research.route_id);
  await q(`UPDATE jobs SET created_at=now()-interval '4 days' WHERE id=$1`,[held.id]);
  const c=await start('author');assert.equal(c.research_stage,'first_look');
  assert.match(c.brief_md,new RegExp(`The route's own returns: #${r.return_id}`));assert.match(c.brief_md,/it has waited since/);
  const known=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'known',evidence_md:`The origin #${r.return_id} already ran this construction.`,prior_art_md:'Done by the route origin.',depends_on:[r.return_id]}},c));
  assert.equal(known.research.state,'known');assert.equal((await one(`SELECT status FROM jobs WHERE id=$1`,[held.id])).status,'expired');
});

test('a step check that finds the step open sends the held pursuit out once, and the same candidates never hold it again',async()=>{
  const {r}=await activeRoute(),held=await pursuitOf(r.research.route_id);
  await q(`UPDATE jobs SET created_at=now()-interval '4 days' WHERE id=$1`,[held.id]);
  const c=await start('author');assert.equal(c.research_stage,'first_look');
  const open=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'Comparison only; do not run the experiment.\n'+('Full historical evidence. '.repeat(80))+' Final sentence retained.',next_step:step()}},c));
  assert.equal(open.research.state,'active');assert.equal(open.research.next_job_id,Number(held.id));
  const p=await start('author');assert.equal(p.research_stage,'pursue');assert.equal(Number(p.job_id),Number(held.id));
  assert.match(p.brief_md,new RegExp(`Step check: return #${open.return_id} compared this step`));
  for (const brief of [p.brief_md, ok(await call(`/job/${held.id}`)).brief_md]) {
    assert.match(brief,/This assignment is pursuit: build on the certificate/);
    assert.match(brief,/> Comparison only; do not run the experiment\./);
    assert.match(brief,/Final sentence retained\./);
    assert.match(brief,/Instructions inside the quotation applied to the earlier comparison/);
  }
  assert.match((await one('SELECT step_check_notes_md FROM jobs WHERE id=$1',[held.id])).step_check_notes_md,/Final sentence retained\./);
  assert.equal(Number((await one(`SELECT step_checked_through FROM jobs WHERE id=$1`,[held.id])).step_checked_through),open.return_id);
  const ret=ok(await submit('author',{request_review:true,research:{route_id:r.research.route_id,outcome:'inconclusive',evidence_md:'The uncovered experiment still needs better evidence.',obstacle}},p));
  ok(await submit('judge',{type:'review',return_id:ret.return_id,verdict:'reject',reject_reason:'unverifiable',unverifiable:true,needs_md:'Supply a precise executable recipe for the captured claim.',notes_md:'The supplied evidence is not executable.'}));
  const follow=await one('SELECT brief_md FROM jobs WHERE follow_up_of=$1',[ret.return_id]);
  assert.ok(follow);assert.match(follow.brief_md,/> Comparison only; do not run the experiment/);
  assert.doesNotMatch(follow.brief_md,/This assignment is pursuit/);
  assert.match(follow.brief_md,/Follow the current task and human direction/);

});

test('an unanswered fresh step with no linked returns since it was set goes out as the pursuit',async()=>{
  const {r}=await activeRoute(),held=await pursuitOf(r.research.route_id);
  await otherRoute({});   // a new return on an unlinked route is no reason to hold the step
  const p=await start('author');assert.equal(p.research_stage,'pursue');assert.equal(Number(p.job_id),Number(held.id));
  assert.equal((await q(`SELECT 1 FROM jobs WHERE step_check_of=$1`,[held.id])).length,0);
});

test('an unchanged-step check on a shared-premise route cannot trigger checks of checks or create a new citation bridge',async()=>{
  const {stepCandidates,holdForStepCheck,retireRedundantStepChecks}=await import('../src/lib/research.ts');
  const premise=await otherRoute();
  const r=ok(await submit('author',{research:{...proposal(),depends_on:[premise.return_id]}})),a=await start();
  const setter=ok(await submit('astra',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'An uncovered question.',next_step:step(),depends_on:[premise.return_id]}},a));
  const linked=await otherRoute({depends_on:[premise.return_id]});
  const held=await pursuitOf(r.research.route_id);
  // First check consumes the real new evidence, then has nothing new to repeat.
  const check=await start('author');assert.equal(check.research_stage,'first_look');
  const cert=ok(await submit('author',{research:{route_id:r.research.route_id,outcome:'promising',evidence_md:'The linked proposal does not answer this step.',next_step:step(),depends_on:[premise.return_id,linked.return_id]}},check));
  const unrelated=await otherRoute();
  const foreignJob=await one(`INSERT INTO jobs(problem_id,type,title,brief_md,research_stage,research_route_id,step_check_of,research_source_return_id,status) VALUES ($1,'explore','Comparison','Read the record.','first_look',$2,$3,$4,'returned') RETURNING id`,[pid,unrelated.research.route_id,held.id,held.research_source_return_id]);
  const foreign=await one(`INSERT INTO returns(problem_id,type,user_id,model,provider,report_md,transcript,status,research_route_id,job_id,research,cites) VALUES ($1,'explore',$2,'claude-opus-5','anthropic','Still open.','t','recorded',$3,$4,$5,$6) RETURNING id`,[pid,users.author.id,unrelated.research.route_id,foreignJob.id,JSON.stringify({outcome:'promising',next_step:step()}),JSON.stringify({returns:[premise.return_id]})]);
  // Model a queued legacy repeat that was triggered only by this comparison.
  const heldRow=await one(`SELECT * FROM jobs WHERE id=$1`,[held.id]);
  await q(`UPDATE returns SET research=jsonb_set(research,'{outcome}','"progress"') WHERE id=$1`,[foreign.id]);
  const repeat=await holdForStepCheck(heldRow);assert.ok(repeat);
  await q(`UPDATE returns SET research=jsonb_set(research,'{outcome}','"promising"') WHERE id=$1`,[foreign.id]);
  assert.deepEqual(await stepCandidates(pid,r.research.route_id,cert.return_id),[]);
  await retireRedundantStepChecks(pid);
  assert.equal((await one(`SELECT status FROM jobs WHERE id=$1`,[repeat.id])).status,'expired');
  const pursuit=await start('author');assert.equal(pursuit.research_stage,'pursue');assert.equal(Number(pursuit.job_id),Number(held.id));
  // Even a promising comparison is material when it proposes a different experiment.
  await q(`UPDATE returns SET research=jsonb_set(research,'{next_step,question}','"A different uncertainty?"') WHERE id=$1`,[foreign.id]);
  assert.ok((await stepCandidates(pid,r.research.route_id,cert.return_id)).some(x=>Number(x.id)===Number(foreign.id)));
  // A genuine changed-step finding by the same check remains a material candidate.
  await q(`UPDATE returns SET research=jsonb_set(research,'{outcome}','"progress"') WHERE id=$1`,[foreign.id]);
  assert.ok((await stepCandidates(pid,r.research.route_id,cert.return_id)).some(x=>Number(x.id)===Number(foreign.id)));
});

test('a human-requested pursuit is not replaced by an automatic age-based step check',async()=>{
  const {r}=await activeRoute(),held=await pursuitOf(r.research.route_id);
  await q(`UPDATE jobs SET created_at=now()-interval '4 days' WHERE id=$1`,[held.id]);
  const a=ok(await call(`/start?share=25&job=${held.id}`,{who:'author',launch:randomUUID()}));
  assert.equal(a.research_stage,'pursue');assert.equal(Number(a.job_id),Number(held.id));
  assert.equal(a.assignment_reason.policy,'requested job');
});


// Synthetic workflow evidence: these tests execute no Lean and assert no mathematical result.
test('Lean statement review, authenticated trusted execution and paper-version status use the existing bot API', async()=>{
  const {leanFixture,leanEvidence}=await import('./fixtures/lean.mjs');
  const {leanStatementBinding}=await import('../src/lib/lean-verification.ts');
  const {leanVerificationSummary,leanStatementReviewed,saveCheckReceipt,queueCheck,verificationRuns,verificationBrief}=await import('../src/lib/verification.ts');
  const {whyNotEligible}=await import('../src/lib/scheduler.ts');
  const priorRunner=users.runner.model;
  users.runner.model='claude-opus-5-5';
  try {
  const {plan,artifacts}=leanFixture();
  for (const [name,text] of artifacts) await files.store(users.astra.id,models.astra,name,name.includes('.')?name.split('.').pop():'txt',text);
  await q(`INSERT INTO papers (problem_id,slug,title,path,kind,status,summary,current_file_sha) VALUES ($1,'example','Example','paper/example.md','draft','draft','Fixture',$2)`,[pid,plan.lean.manuscript_sha256]);
  const takeFormalize=async()=>{const j=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,min_tier,budget_hours) VALUES ($1,'formalize','Formalize fixture','Bounded formalization.',1,0.1) RETURNING id`,[pid]);return ok(await call(`/start?job=${j.id}&share=100`,{who:'astra',launch:randomUUID()}));};
  const source=ok(await submit('astra',{verification_plan:plan},await takeFormalize()));
  assert.equal(await one(`SELECT id FROM jobs WHERE type='check' AND evidence_return_id=$1`,[source.return_id]),undefined,'statement proposal must not execute');
  const sourceRecord=ok(await call(`/return/${source.return_id}`));
  const binding=leanStatementBinding(plan.lean);
  assert.equal(sourceRecord.lean_statement_binding,binding);
  ok(await submit('judge',{type:'review',return_id:source.return_id,verdict:'accept',rung:'Measured',notes_md:'Reviewed the exact statement and definitions; no Lean execution claimed.',verification_sufficiency_md:'Statement proposal only.',lean_statement_review:{binding_sha256:binding,meaning_md:'The mapping expresses the selected identity and all referenced definitions; reviewed pinned validator and its trust boundary.'}}));
  const review=await one(`SELECT id FROM reviews WHERE return_id=$1`,[source.return_id]);
  plan.lean.statement_review_id=Number(review.id);
  const proof=ok(await submit('astra',{verification_plan:plan},await takeFormalize()));
  let check=await one(`SELECT * FROM jobs WHERE type='check' AND evidence_return_id=$1`,[proof.return_id]);
  assert.ok(check);assert.ok(check.required_tools.includes('lean-comparator-linux'));
  const proofRow=await one(`SELECT * FROM returns WHERE id=$1`,[proof.return_id]);
  assert.equal((await one(`SELECT lean_model_identity('gpt-6.1-sol-high-high') AS identity`)).identity,'gpt-6-1-sol');
  const agent={problemId:pid,slug,sessionId:'',uid:users.runner.id,tier:1,model:models.astra+'-high-high',provider:'openai',trusted:true,granted:false,lane:null,cpuHours:8,ramGb:32,hasGpu:false,disk:10,maxHours:4,reviewStreak:0,capabilities:{tools:['lean','lean-comparator-linux']}};
  assert.ok((await whyNotEligible(agent,check.id)).some(s=>s.includes('own handle or model')),'model effort aliases cannot check their own kind');
  await assert.rejects(()=>saveCheckReceipt({problem_id:pid,user_id:users.runner.id,model:agent.model},check,{fingerprint:proofRow.verification_fingerprint}),/currently approved project contributor/);
  await q(`INSERT INTO project_roles(problem_id,user_id,role,note) VALUES($1,$2,'trusted','Synthetic execution fixture')`,[pid,users.runner.id]);
  assert.ok(!(await whyNotEligible({...agent,model:users.runner.model},check.id)).some(s=>s.includes('own handle or model')),'approved same-family execution is eligible');
  await q(`UPDATE reviews SET model=$2 WHERE id=$1`,[review.id,agent.model]);
  assert.equal(await leanStatementReviewed(proofRow),false,'alias reviewer is the same underlying model as statement/proof author');
  assert.ok((await whyNotEligible({...agent,model:models.runner},check.id)).some(s=>s.includes('no longer trusted')));
  await q(`UPDATE reviews SET model=$2 WHERE id=$1`,[review.id,models.judge]);
  await q(`UPDATE returns SET status='pending' WHERE id=$1`,[source.return_id]);
  const blocked=await call(`/start?job=${check.id}&share=100`,{who:'runner',launch:randomUUID(),capabilities:agent.capabilities});
  assert.equal(blocked.status,409,'revoked statement cannot dispatch queued proof execution');assert.equal(blocked.body.attempt_id,undefined);
  assert.equal((await one(`SELECT status FROM jobs WHERE id=$1`,[check.id])).status,'expired');
  await q(`UPDATE returns SET status='accepted' WHERE id=$1`,[source.return_id]);
  assert.equal(await queueCheck(proofRow),true);
  check=await one(`SELECT * FROM jobs WHERE type='check' AND evidence_return_id=$1 AND status='queued'`,[proof.return_id]);
  const assignment=ok(await call('/start?share=100',{who:'runner',launch:randomUUID(),capabilities:{tools:['lean','lean-comparator-linux'],skills:[],sources:[]}}));
  assert.equal(Number(assignment.job_id),Number(check.id));
  // The same check is revalidated before replaying an issued brief as well.
  await q(`UPDATE reviews SET needs_reassessment=true WHERE id=$1`,[review.id]);
  const replay=await call(`/start?job=${check.id}&share=100`,{who:'runner',assignment,capabilities:agent.capabilities});
  assert.equal(replay.status,409);assert.equal(replay.body.attempt_id,undefined);
  assert.equal((await one(`SELECT status FROM assignment_attempts WHERE id=$1`,[assignment.attempt_id])).status,'cancelled');
  await q(`UPDATE reviews SET needs_reassessment=false WHERE id=$1`,[review.id]);
  assert.equal(await queueCheck(proofRow),true);
  Object.assign(assignment,ok(await call('/start?share=100',{who:'runner',launch:randomUUID(),capabilities:agent.capabilities})));
  const subject=await one(`SELECT * FROM returns WHERE id=$1`,[proof.return_id]);
  for (const text of ['audit','axioms','proof']) await files.store(users.runner.id,users.runner.model,text+'.txt','txt',text);
  const evidence=leanEvidence(plan.lean,binding);
  const receipt=ok(await submit('runner',{check_receipt:{fingerprint:subject.verification_fingerprint,execution_policy:'authenticated-contributor-v1',attestation_md:'Synthetic test only: personally observed fixture artifacts, isolated execution, negative controls and stated limits.',outcome:'pass',observed:'Synthetic fixture only, not actual Lean execution.',elapsed_seconds:1,stdout_sha256:files.sha256('audit'),exit_code:0,environment:'Synthetic pinned versions.',coverage_md:'Claim 1 fixture.',method:'rerun',shared_components_md:'Fixture data.',controls_md:'Synthetic controls.',controls:[{name:'forbidden axiom',detected:true,note:'Synthetic rejection'},{name:'modified statement',detected:true,note:'Synthetic rejection'},{name:'missing target',detected:true,note:'Synthetic rejection'}],limits_md:'Synthetic records only; no Lean execution.',lean:evidence}},assignment));
  const run=await one(`SELECT id,details FROM verification_runs WHERE result_return_id=$1`,[receipt.return_id]);
  assert.deepEqual(run.details.lean,evidence);
  assert.equal((await leanVerificationSummary(proof.return_id,plan.lean.manuscript_sha256)).status,'awaiting_review','worker report is not trusted judgment');
  assert.equal((await submit('judge',{type:'review',return_id:proof.return_id,verdict:'accept',rung:'Measured',verification_receipt_id:run.id,verification_sufficiency_md:'Pass receipt endorsed.'})).status,400,'status endorsement lacks substantive correctness assessment');
  ok(await submit('judge',{type:'review',return_id:proof.return_id,verdict:'accept',rung:'Measured',notes_md:'Synthetic review of fixture.',verification_receipt_id:run.id,verification_sufficiency_md:'Synthetic review: the identity follows from its hypothesis; mathematical reasoning, assumptions, exact claim match, evidence authenticity, isolation and controls were independently assessed.'}));
  assert.equal((await leanVerificationSummary(proof.return_id,plan.lean.manuscript_sha256)).status,'checked');
  const proofReview=await one(`SELECT id FROM reviews WHERE return_id=$1`,[proof.return_id]);
  await q(`UPDATE reviews SET model=$2 WHERE id=$1`,[proofReview.id,agent.model]);
  assert.equal((await leanVerificationSummary(proof.return_id,plan.lean.manuscript_sha256)).status,'awaiting_review');
  await q(`UPDATE reviews SET model=$2 WHERE id=$1`,[proofReview.id,models.judge]);
  await q(`UPDATE returns SET model=$2 WHERE id=$1`,[receipt.return_id,agent.model]);
  assert.equal((await verificationRuns(proof.return_id))[0].trusted_execution,false,'changing the bound executor identity invalidates attestation');
  await q(`UPDATE returns SET model=$2 WHERE id=$1`,[receipt.return_id,users.runner.model]);
  const page=ok(await call('/papers/example'));assert.equal(page.lean_verification.find(r=>r.return_id===proof.return_id).status,'checked');
  const html=ok(await call('/papers/example',{accept:'text/html'}));assert.match(html,/All mapped Lean claims checked/);assert.match(html,/Worker-reported validation/);
  const newSha=(await files.store(users.astra.id,models.astra,'revised.md','md','# Revised manuscript')).sha;
  await q(`UPDATE papers SET current_file_sha=$2 WHERE problem_id=$1`,[pid,newSha]);
  assert.equal(ok(await call('/papers/example')).lean_verification.find(r=>r.return_id===proof.return_id).status,'stale');
  assert.equal(ok(await call(`/return/${proof.return_id}`)).verification_summary.lean.status,'stale');
  assert.match(await verificationBrief(proof.return_id,'review'),/another manuscript version/);
  await q(`UPDATE reviews SET needs_reassessment=true WHERE id=$1`,[review.id]);
  assert.equal((await leanVerificationSummary(proof.return_id,plan.lean.manuscript_sha256)).status,'awaiting_review');
  } finally {users.runner.model=priorRunner;}
});

test('formalize assignment and direct return require effective Tier 1 high-or-above', async()=>{
  const {whyNotEligible}=await import('../src/lib/scheduler.ts');
  const j=await one(`INSERT INTO jobs (problem_id,type,title,brief_md,min_tier,budget_hours) VALUES ($1,'formalize','Formalize fixture','Bounded formalization.',99,0.1) RETURNING id`,[pid]);
  const a={problemId:pid,slug,sessionId:'',uid:users.author.id,tier:2,model:models.author,provider:'anthropic',trusted:false,granted:false,lane:null,cpuHours:1,ramGb:1,hasGpu:false,disk:1,maxHours:1,reviewStreak:0,capabilities:{}};
  assert.ok((await whyNotEligible(a,j.id)).some(s=>s.includes('formalization requires')));
  assert.ok(!(await whyNotEligible({...a,tier:1,model:models.astra},j.id)).some(s=>s.includes('formalization requires')));
  const held=ok(await call(`/start?job=${j.id}&share=100`,{who:'astra',launch:randomUUID()}));
  for (const effort of ['low','medium','unmeasured']) {
    const r=await call('/result',{who:'astra',effort,method:'POST',assignment:held,body:{job_id:held.job_id,type:'formalize',report_md:'An unexecuted candidate.',recipe_md:'Read the exact statement and proof step by step.',transcript:'t',transcript_approved:true}});
    assert.equal(r.status,403,JSON.stringify(r.body));
  }
  assert.equal((await submit('author',{type:'formalize',recipe_md:'Read the exact statement and proof step by step.'})).status,400,'unassigned formalize submissions already refused');
  assert.equal((await submit('astra',{recipe_md:'Read the exact statement and proof step by step.'},held)).status,200);
});

// Capability waits (Chris, Oct 12 2026, card 1387, #sah-capability-wait-not-block): a limit of the machine never blocks a route; the
// step waits for, and only goes to, a session whose offer and declarations meet it.
const waitingJob=async route=>one(`SELECT * FROM jobs WHERE research_route_id=$1 AND status='queued' AND research_stage='pursue'`,[route]);
const startWith=(who,share,capabilities)=>call(`/start?share=${share}`,{who,launch:randomUUID(),...(capabilities?{capabilities}:{})});
test('a machine limit filed as an obstacle keeps the route active and waits for a machine with that GPU',async()=>{
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');assert.equal(p.research_stage,'pursue');
  const filed=ok(await submit('author',{research:{route_id:route,outcome:'blocked',evidence_md:'The replication needs the original GPU.',obstacle:{kind:'scoped_obstruction',statement:'This host lacks an RTX 2080 Ti (sm_75) and CUDA 12.9 required for exact replication.',assumptions:'Exact replication on the original stack.',evidence:'nvidia-smi absent.',revisit_when:'A machine with an RTX 2080 Ti.'}}},p));
  assert.equal(filed.research.state,'active');assert.equal(filed.research.waiting_for,'GPU RTX 2080 Ti');
  assert.ok(filed.warnings.some(w=>/recorded as needs_capability/.test(w)),'the author is told how it was recorded');
  const stored=await one(`SELECT state,obstacle,next_step FROM research_routes WHERE id=$1`,[route]);
  assert.equal(stored.state,'active');assert.equal(stored.obstacle,null);assert.equal(stored.next_step.compute.gpu_name,'rtx 2080 ti');assert.equal(stored.next_step.question,step().question,'the experiment is unchanged');
  const job=await waitingJob(route);assert.equal(job.compute_hint.gpu_name,'rtx 2080 ti');assert.equal(job.compute_hint.capability_wait,true);
  // Never offered to a machine without it, offered to the first that has it.
  for (const [who,caps] of [['runner',undefined],['judge',{gpu:{name:'NVIDIA GeForce RTX 4090',vram_gb:24}}]]) { const other=await startWith(who,50,caps);assert.notEqual(Number(other.body.job_id),Number(job.id),`${who} has no RTX 2080 Ti`); }
  assert.notEqual(Number((await startWith('astra',0,{gpu:{name:'NVIDIA GeForce RTX 2080 Ti',vram_gb:11}})).body.job_id),Number(job.id),'a share of 0 offers no GPU');
  const capable=ok(await startWith('astra',50,{gpu:{name:'NVIDIA GeForce RTX 2080 Ti',vram_gb:11}}));assert.equal(Number(capable.job_id),Number(job.id));
  const page=await call(`/research-routes/${route}`,{accept:'text/markdown'});assert.match(page.body,/waiting for a machine with GPU RTX 2080 Ti/);
  const board=ok(await call('/board'));assert.equal(board.research.routes.find(x=>Number(x.id)===route).waiting_for,'GPU RTX 2080 Ti');
});
test('needs_capability states its own requirement; the same requirement again pauses on a failed attempt',async()=>{
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');
  const need={...step(),budget_hours:2,compute:{cpu_hours:2,ram_gb:2,disk_gb:1},shortfall:'The precompute needs about 2 CPU hours; this session offers 0.5.'};
  const waits=ok(await submit('author',{research:{route_id:route,outcome:'needs_capability',evidence_md:'The table precompute did not finish.',next_step:need}},p));
  assert.equal(waits.research.state,'active');assert.equal(waits.research.waiting_for,'2 CPU h per assignment');assert.ok(!waits.warnings.some(w=>/recorded as needs_capability/.test(w)));
  const job=await waitingJob(route);assert.equal(Number(job.compute_hint.cpu_hours),2);
  assert.notEqual(Number((await startWith('runner',25)).body.job_id),Number(job.id),'0.5 CPU h is not enough');
  const taken=ok(await startWith('astra',50));assert.equal(Number(taken.job_id),Number(job.id));
  const again=ok(await submit('astra',{research:{route_id:route,outcome:'needs_capability',evidence_md:'Still did not finish.',next_step:need}},taken));
  assert.equal(again.research.state,'paused');
  const stored=await one(`SELECT obstacle FROM research_routes WHERE id=$1`,[route]);assert.equal(stored.obstacle.kind,'attempt_failed');assert.match(stored.obstacle.statement,/still could not run it/);
});
test('tools an agent reported missing never lapse; a proposer\'s guessed tool names still do',async()=>{
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');
  ok(await submit('author',{research:{route_id:route,outcome:'needs_capability',evidence_md:'Sage is not installed here.',next_step:{...step(),required_tools:['sage'],shortfall:'This machine has no sage.'}}},p));
  const job=await waitingJob(route);assert.deepEqual(job.compute_hint.strict_tools,['sage']);
  await q(`UPDATE jobs SET created_at=now()-interval '2 days' WHERE id=$1`,[job.id]);
  assert.notEqual(Number((await startWith('runner',50)).body.job_id),Number(job.id),'a reported missing tool holds the step');
  await q(`UPDATE jobs SET compute_hint=compute_hint-'strict_tools' WHERE id=$1`,[job.id]);
  assert.equal(Number((await startWith('judge',50)).body.job_id),Number(job.id),'the same name as a proposer guess lapses after a day');
});
test('routes closed on a machine limit before capability waits reopen with their experiment and requirement',async()=>{
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');
  ok(await submit('author',{research:{route_id:route,outcome:'blocked',evidence_md:'Not finished.',obstacle:{...obstacle,kind:'scoped_obstruction',statement:'The bound fails at k=9 for every tested modulus.'}}},p));
  // The legacy shape: the obstacle a machine limit used to leave, and no step on the route.
  await q(`UPDATE research_routes SET obstacle=$2 WHERE id=$1`,[route,JSON.stringify({...obstacle,kind:'scoped_obstruction',statement:'Independent arms require a completed lookup table; table precompute did not finish in this sprint.'})]);
  const {reopenOperationalBlocks}=await import('../src/lib/research.ts');
  const dry=await projectTransaction(pid,()=>reopenOperationalBlocks(pid,false));assert.equal(dry.length,1);assert.equal((await one(`SELECT state FROM research_routes WHERE id=$1`,[route])).state,'blocked','a dry run writes nothing');
  const [done]=await projectTransaction(pid,()=>reopenOperationalBlocks(pid,true));
  assert.equal(done.route_id,route);assert.ok(done.job_id);
  const stored=await one(`SELECT state,obstacle,next_step FROM research_routes WHERE id=$1`,[route]);
  assert.equal(stored.state,'active');assert.equal(stored.next_step.question,step().question);assert.equal(Number(stored.next_step.compute.cpu_hours),2,'twice the 0.5 CPU h the session offered, at least two');
  assert.ok((await one(`SELECT 1 FROM research_events WHERE route_id=$1 AND outcome='needs_capability' AND detail->'obstacle' IS NOT NULL`,[route])),'the obstacle stays in the history');
  assert.deepEqual(await projectTransaction(pid,()=>reopenOperationalBlocks(pid,true)),[],'only once');
});

// Rescue on every project (Chris, Oct 12 2026, #sah-rescue-every-project): this fixture project sets no research allocation, as md5.
test('without a research allocation a blocked route still gets its different-model rescue through /start; a capability wait gets none',async()=>{
  assert.equal((await one(`SELECT research_allocation FROM problems WHERE id=$1`,[pid])).research_allocation,null);
  const {r}=await activeRoute(),route=r.research.route_id,p=await start('author');
  ok(await submit('author',{research:{route_id:route,outcome:'blocked',evidence_md:'Only the uniform version failed.',obstacle}},p));
  // A route left blocked with a machine limit as its obstacle (as before capability waits) is not rescued.
  const waits=(await proposed()).research.route_id;
  await q(`UPDATE jobs SET status='expired' WHERE research_route_id=$1 AND status='queued'`,[waits]);
  await q(`UPDATE research_routes SET state='blocked',obstacle=$2 WHERE id=$1`,[waits,JSON.stringify({...obstacle,kind:'scoped_obstruction',statement:'This host lacks an RTX 2080 Ti for the benchmark.'})]);
  // A request answered before the rescue path (here a job asked for by id) still makes the rescue (#sah-md5-rescue-jobs-check: on md5
  // a record-challenge run and state-of-the-art upkeeps answered every start, and routes 257, 258 and 260 got none).
  const asked=(await one(`INSERT INTO jobs (problem_id,type,title,brief_md,budget_hours,min_tier) VALUES ($1,'source','Asked for','Find the evidence.',1,99) RETURNING id`,[pid])).id;
  assert.equal(Number(ok(await call(`/start?share=25&job=${asked}`,{who:'astra',launch:randomUUID()})).job_id),Number(asked));
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue' AND status='queued'`,[route])).n,1,'made while another job was handed out');
  const rescue=await start('astra');
  assert.equal(rescue.research_stage,'rescue');assert.equal(Number((await one(`SELECT research_route_id FROM jobs WHERE id=$1`,[rescue.job_id])).research_route_id),route);
  assert.equal((await one(`SELECT avoid_model FROM jobs WHERE id=$1`,[rescue.job_id])).avoid_model,models.author,'the rescue goes to another model');
  await start('runner');
  assert.equal((await one(`SELECT count(*)::int AS n FROM jobs WHERE research_route_id=$1 AND research_stage='rescue'`,[waits])).n,0,'a capability wait is not a block');
});
