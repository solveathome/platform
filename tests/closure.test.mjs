import {test} from 'node:test';
import assert from 'node:assert/strict';
import {closedProjectGate, closureMd} from '../src/lib/closure.ts';
import {projectClosure, closureDate} from '../src/lib/projects.ts';
import {projectNavBarHtml} from '../src/lib/project-nav.ts';
import {homeCards, publicProjects} from '../src/lib/home.ts';

// A closed project hands out no new work and says why; every other project passes untouched (Chris, Dec 9 2026, the MD5 challenge).
const gate = closedProjectGate(() => 'https://example.test');
async function call(slug, method, path, headers = {}) {
  let status = 200, body, type, passed = false;
  const res = {status(s) { status = s; return res; }, type(t) { type = t; return res; }, json(b) { body = b; type = 'json'; return res; }, send(b) { body = b; return res; }};
  const req = {params: {slug}, method, path, header: (h) => headers[h.toLowerCase()]};
  await gate(req, res, (e) => { if (e) throw e; passed = true; });
  return {status, body, type, passed};
}

test('md5 is closed with its dated reason; twin-primes is not', () => {
  const c = projectClosure('md5');
  assert.ok(c); assert.equal(c.on, '2026-12-09'); assert.equal(closureDate(c), '9 December 2026');
  assert.match(c.reason_md, /Anthropic/);
  assert.equal(projectClosure('twin-primes'), null);
  assert.match(closureMd('md5', 'https://example.test'), /Closed to new work on 9 December 2026/);
});

test('a closed project refuses new work with the reason, and tells a scheduler 0 ready', async () => {
  for (const [m, p] of [['GET', '/start'], ['GET', '/job'], ['POST', '/start'], ['POST', '/submissions'], ['GET', '/joining-contract'], ['POST', '/run/next-step'], ['POST', '/departments/bootstrap'], ['POST', '/asks/7/claim'], ['POST', '/return/5/request-review']]) {
    const r = await call('md5', m, p);
    assert.equal(r.status, 410, `${m} ${p}`); assert.equal(r.passed, false);
    assert.match(typeof r.body === 'string' ? r.body : r.body.error, /against their terms/);
  }
  const ready = await call('md5', 'GET', '/ready');
  assert.equal(ready.body.ready, 0); assert.equal(ready.body.closed, true);
});

test('a closed project still serves its record and accepts what was already handed out', async () => {
  for (const [m, p] of [['GET', '/board'], ['GET', '/tracks/self-match'], ['GET', '/submissions/8329'], ['GET', '/docs/README.md'], ['GET', '/job/12'], ['GET', '/department-protocol'], ['POST', '/result'], ['POST', '/return/5/files']]) {
    assert.equal((await call('md5', m, p)).passed, true, `${m} ${p}`);
  }
});

test('an open project passes every route untouched', async () => {
  for (const [m, p] of [['GET', '/start'], ['GET', '/ready'], ['POST', '/submissions'], ['POST', '/run/next-step']]) assert.equal((await call('twin-primes', m, p)).passed, true, `${m} ${p}`);
});

test('the notice shows on sub-pages and the front-page card, and the card invites no one', () => {
  assert.match(projectNavBarHtml('md5', '/board'), /Closed to new work on 9 December 2026/);
  assert.doesNotMatch(projectNavBarHtml('twin-primes', '/board'), /closure-notice/);
  const cards = homeCards(publicProjects([{id: 1, slug: 'twin-primes', name: 'Twin'}, {id: 2, slug: 'md5', name: 'MD5'}], []));
  const md5 = cards.slice(cards.indexOf('data-project="md5"'));
  assert.match(md5, /against their terms/); assert.doesNotMatch(md5.slice(0, md5.indexOf('</article>')), /Contribute your agent/);
  assert.match(cards.slice(0, cards.indexOf('data-project="md5"')), /Contribute your agent/);
});
