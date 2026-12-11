const { query, tx } = require('../db');
const { notFound } = require('../utils/errors');
const sparks = require('./sparks');

/**
 * Streak milestone bonuses (client request, Dec 2026; migrations 035 + 036), on top of the daily Streak Bonus.
 *
 * - Paid when COUNTING a game day makes the streak exactly a milestone day, at once, in the same DB transaction. So a
 *   milestone added or moved below a streak that already passed it is not paid retroactively.
 * - Once per profile ever: the unique key of profile_streak_milestones decides, not the ledger's transaction id
 *   (that one is random, so no id sent by a client can ever collide with it).
 * - Every paid milestone (check-in, claim or heartbeat) stays in milestoneCelebrationPending until the app says it was
 *   shown (markSeen sets seen_at), so a lost response never loses the celebration.
 */

const MIN_DAY = 2;
const MAX_DAY = 3650;
const MAX_SPARKS = 10000;
const MAX_MILESTONES = 100;

const configView = (r) => ({
  day: Number(r.day), sparks: Number(r.sparks), active: !!r.is_active,
  updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
});
const plain = ({ day, sparks: s, active }) => ({ day, sparks: s, active });

async function getMilestones() {
  return (await query('SELECT * FROM streak_milestones ORDER BY day')).map(configView);
}

/** Replaces the list (already validated: unique days, ranges). Unchanged rows keep who / when. Returns { from, to }. */
async function setMilestones(list, adminId) {
  return tx(async (c) => {
    const from = (await c.query('SELECT * FROM streak_milestones ORDER BY day FOR UPDATE')).map(configView).map(plain);
    const to = list.map(plain).sort((a, b) => a.day - b.day);
    const before = new Map(from.map((m) => [m.day, m]));
    for (const m of from) {
      if (!to.some((x) => x.day === m.day)) await c.query('DELETE FROM streak_milestones WHERE day = ?', [m.day]);
    }
    for (const m of to) {
      const old = before.get(m.day);
      if (old && old.sparks === m.sparks && old.active === m.active) continue;
      await c.query(
        `INSERT INTO streak_milestones (day, sparks, is_active, updated_by, updated_at) VALUES (?,?,?,?,UTC_TIMESTAMP())
         ON DUPLICATE KEY UPDATE sparks = VALUES(sparks), is_active = VALUES(is_active), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
        [m.day, m.sparks, m.active ? 1 : 0, adminId]);
    }
    return { from, to };
  });
}

/**
 * A day was just counted and the streak is now `streak`: pay its milestone, if there is one this profile never got.
 * Runs inside `c` with the profile locked. Returns { day, sparks } or null.
 */
async function award(c, profileId, streak) {
  const m = (await c.query('SELECT day, sparks FROM streak_milestones WHERE day = ? AND is_active = 1', [streak]))[0];
  if (!m) return null;
  const amount = Number(m.sparks);
  const r = await c.query(
    'INSERT IGNORE INTO profile_streak_milestones (profile_id, milestone_day, sparks, awarded_at) VALUES (?,?,?,UTC_TIMESTAMP())',
    [profileId, streak, amount]);
  if (!r.affectedRows) return null;   // paid before
  if (amount > 0) await sparks.credit({ profileId, amount, type: 'streak_milestone', reference: `streak:milestone:${streak}` }, c);
  return { day: streak, sparks: amount };
}

/** The milestone fields of the streak responses. `current` = the streak the app shows (0 when broken). */
async function view(c, profileId, current) {
  const config = await c.query('SELECT day, sparks FROM streak_milestones WHERE is_active = 1 ORDER BY day');
  const paid = await c.query('SELECT * FROM profile_streak_milestones WHERE profile_id = ? ORDER BY milestone_day', [profileId]);
  const paidByDay = new Map(paid.map((p) => [Number(p.milestone_day), p]));
  const next = config.find((m) => Number(m.day) > current && !paidByDay.has(Number(m.day)));
  const reached = (p) => ({ day: Number(p.milestone_day), sparks: Number(p.sparks), awardedAt: p.awarded_at });
  const pending = paid.find((p) => !p.seen_at);   // the lowest day first; the next one follows after "seen"
  return {
    // every active milestone; a reached one shows what this profile was paid, even if an admin changed the Sparks later
    milestones: config.map((m) => {
      const p = paidByDay.get(Number(m.day));
      return { day: Number(m.day), sparks: Number((p || m).sparks), reached: !!p, awardedAt: p ? p.awarded_at : null };
    }),
    nextMilestone: next ? { day: Number(next.day), sparks: Number(next.sparks), daysLeft: Number(next.day) - current } : null,
    milestonesReached: paid.map(reached),
    milestoneCelebrationPending: pending ? reached(pending) : null,
  };
}

/** The app showed the celebration. Repeating it changes nothing; a day this profile never reached → 404. */
async function markSeen(profileId, day) {
  const r = (await query('SELECT id FROM profile_streak_milestones WHERE profile_id = ? AND milestone_day = ?', [profileId, day]))[0];
  if (!r) throw notFound('MILESTONE_NOT_REACHED', 'This profile has not reached that streak milestone');
  await query('UPDATE profile_streak_milestones SET seen_at = UTC_TIMESTAMP() WHERE id = ? AND seen_at IS NULL', [r.id]);
}

module.exports = { MIN_DAY, MAX_DAY, MAX_SPARKS, MAX_MILESTONES, getMilestones, setMilestones, award, view, markSeen };
