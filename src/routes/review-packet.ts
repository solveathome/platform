import {Router} from 'express';
import {one} from '../db/index.js';
import {bearer} from '../lib/auth.js';
import {reviewPacket} from '../lib/review-packet.js';

export const reviewPackets = Router({mergeParams:true});

/** Everything the review this session holds rests on, in one read (src/lib/review-packet.ts). Only the holding session gets it. */
reviewPackets.get('/job/:id/review-packet', bearer, async (req: any, res) => {
  const project = await one<{id: number; slug: string}>('SELECT id,slug FROM problems WHERE slug=$1', [req.params.slug]);
  if (!project) { res.status(404).json({error: 'unknown project'}); return; }
  const id = Number(req.params.id);
  const j = Number.isInteger(id) && id > 0 && id < 2 ** 31 ? await one<any>(`SELECT j.*, a.assignment_payload->>'brief_md' AS issued_brief FROM jobs j LEFT JOIN assignment_attempts a ON a.id=j.attempt_id WHERE j.id=$1 AND j.problem_id=$2`, [id, project.id]) : null;
  if (!j) { res.status(404).json({error: `There is no job #${String(req.params.id).slice(0, 20)} in this project.`}); return; }
  if (j.type !== 'review' || !j.parent_return_id) { res.status(409).json({error: `Job #${id} is ${j.type} work: a packet is made for a review of a return.`}); return; }
  const session = String(req.header('x-session') ?? '').trim();
  if (j.status !== 'assigned' || Number(j.assigned_to) !== Number(req.user!.id) || !session || j.assigned_session !== session) {
    res.status(403).json({error: `The packet goes to the session that holds job #${id}. Take it with GET /start and send X-Session.`}); return;
  }
  res.set('Cache-Control', 'private, no-store').json(await reviewPacket(project, {...j, brief_md: j.issued_brief ?? j.brief_md}, req.model));
});
