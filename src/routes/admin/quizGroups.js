const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { badRequest, conflict, forbidden, notFound } = require('../../utils/errors');
const Q = require('../../utils/questions');

// Quiz groups of the Question Bank (Milestone 3, chunk 3.1A): Satsang = Sabha ranges, Sanatan = topics, ordered per
// mode. Full Admin + Content Editor; deleting is Full Admin only and only for a group no question uses (else 409:
// deactivate it instead). Every change is audited.
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const idParam = z.object({ id: z.coerce.number().int().positive() });
const nameEn = z.string().trim().min(1).max(Q.MAX.groupName).transform((s) => s.normalize('NFC'));
const nameGu = z.string().trim().max(Q.MAX.groupName).transform((s) => s.normalize('NFC') || null);

const view = (g, n = {}) => ({
  ...Q.groupView(g), active: !!g.is_active, sortOrder: Number(g.sort_order),
  questions: Number(n.total || 0), published: Number(n.published || 0),
  createdAt: g.created_at, updatedBy: g.updated_by == null ? null : Number(g.updated_by), updatedAt: g.updated_at,
});
async function withCounts(groups) {
  const n = await query(`SELECT qg.quiz_group_id AS id, COUNT(*) AS total, SUM(q.status = 'published') AS published
    FROM question_quiz_groups qg JOIN questions q ON q.id = qg.question_id GROUP BY qg.quiz_group_id`);
  return groups.map((g) => view(g, n.find((x) => x.id === g.id)));
}
const load = async (id, q = query) => {
  const g = (await q('SELECT * FROM quiz_groups WHERE id = ?', [id]))[0];
  if (!g) throw notFound('QUIZ_GROUP_NOT_FOUND', 'Quiz group not found');
  return g;
};
const nameTaken = (e) => e.code === 'ER_DUP_ENTRY' && conflict('QUIZ_GROUP_EXISTS', 'A quiz group with this name already exists in this mode');

router.get('/', validate(z.object({ mode: z.enum(Q.MODES).optional() }), 'query'), async (req, res) => {
  const { mode } = req.validated.query;
  const rows = await query(`SELECT * FROM quiz_groups ${mode ? 'WHERE mode = ?' : ''} ORDER BY mode, sort_order, id`, mode ? [mode] : []);
  res.json({ quizGroups: await withCounts(rows) });
});

router.post('/', validate(z.object({
  mode: z.enum(Q.MODES), nameEn, nameGu: nameGu.nullable().optional(), type: z.enum(Q.GROUP_TYPES).optional(), active: z.boolean().optional(),
})), async (req, res) => {
  const b = req.body;
  const order = Number((await query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM quiz_groups WHERE mode = ?', [b.mode]))[0].n);
  let r;
  try {
    r = await query('INSERT INTO quiz_groups (mode, name_en, name_gu, group_type, sort_order, is_active, created_by) VALUES (?,?,?,?,?,?,?)',
      [b.mode, b.nameEn, b.nameGu ?? null, b.type || Q.defaultGroupType(b.mode), order, b.active === false ? 0 : 1, req.admin.id]);
  } catch (e) { throw nameTaken(e) || e; }
  const g = await load(r.insertId);
  await audit(req, 'quiz_group.created', { entityType: 'quiz_group', entityId: g.id, details: { mode: g.mode, nameEn: g.name_en, nameGu: g.name_gu, type: g.group_type } });
  res.status(201).json({ quizGroup: (await withCounts([g]))[0] });
});

// The order of one mode's groups: every group id of that mode exactly once.
router.put('/order', validate(z.object({ mode: z.enum(Q.MODES), ids: z.array(z.number().int().positive()).min(1).max(500) })), async (req, res) => {
  const { mode, ids } = req.body;
  const before = await tx(async (c) => {
    const cur = (await c.query('SELECT id FROM quiz_groups WHERE mode = ? ORDER BY sort_order, id FOR UPDATE', [mode])).map((r) => Number(r.id));
    if (ids.length !== cur.length || new Set(ids).size !== ids.length || ids.some((x) => !cur.includes(x))) {
      throw badRequest('ORDER_INVALID', 'Send every quiz group of this mode exactly once', { ids: cur });
    }
    for (const [i, id] of ids.entries()) await c.query('UPDATE quiz_groups SET sort_order = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [i + 1, req.admin.id, id]);
    return cur;
  });
  if (before.join() !== ids.join()) await audit(req, 'quiz_group.reordered', { entityType: 'quiz_group', entityId: mode, details: { from: before, to: ids } });
  res.json({ mode, ids });
});

router.patch('/:id', validate(idParam, 'params'), validate(z.object({
  nameEn: nameEn.optional(), nameGu: nameGu.nullable().optional(), type: z.enum(Q.GROUP_TYPES).optional(), active: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'Send at least one field')), async (req, res) => {
  const before = await load(req.validated.params.id);
  const b = req.body;
  const cols = { nameEn: 'name_en', nameGu: 'name_gu', type: 'group_type', active: 'is_active' };
  const keys = Object.keys(b);
  const val = (k) => (k === 'active' ? (b[k] ? 1 : 0) : b[k]);
  try {
    await query(`UPDATE quiz_groups SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [...keys.map(val), req.admin.id, before.id]);
  } catch (e) { throw nameTaken(e) || e; }
  const after = await load(before.id);
  const pick = (g) => ({ nameEn: g.name_en, nameGu: g.name_gu ?? null, type: g.group_type, active: !!g.is_active });
  const changed = Object.fromEntries(keys.filter((k) => pick(before)[k] !== pick(after)[k]).map((k) => [k, { from: pick(before)[k], to: pick(after)[k] }]));
  if (Object.keys(changed).length) await audit(req, 'quiz_group.updated', { entityType: 'quiz_group', entityId: before.id, details: changed });
  res.json({ quizGroup: (await withCounts([after]))[0] });
});

router.delete('/:id', validate(idParam, 'params'), async (req, res) => {
  if (req.admin.role !== 'full_admin') throw forbidden('ROLE_FORBIDDEN', 'Only a Full Admin can delete quiz groups');
  const g = await load(req.validated.params.id);
  const n = Number((await query('SELECT COUNT(*) AS n FROM question_quiz_groups WHERE quiz_group_id = ?', [g.id]))[0].n);
  if (n) throw conflict('QUIZ_GROUP_IN_USE', `${n} question(s) use this quiz group: move them or deactivate the group instead`);
  try {
    await query('DELETE FROM quiz_groups WHERE id = ?', [g.id]);
  } catch (e) {
    if (e.code === 'ER_ROW_IS_REFERENCED_2') throw conflict('QUIZ_GROUP_IN_USE', 'Questions use this quiz group: move them or deactivate the group instead');
    throw e;
  }
  await audit(req, 'quiz_group.deleted', { entityType: 'quiz_group', entityId: g.id, details: { mode: g.mode, nameEn: g.name_en } });
  res.json({ deleted: true, id: Number(g.id) });
});

module.exports = router;
