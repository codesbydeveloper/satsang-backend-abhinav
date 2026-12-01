const { query } = require('../db');
const { notFound, forbidden } = require('./errors');

// Who may read or act on a playable profile's own data (Sparks, Daily Spin, Streak, Dress Up). Shared by the
// /profiles routes.

/** A profile of the logged-in account; another account's profile → 404. */
async function ownedProfile(req, id) {
  const p = (await query('SELECT * FROM profiles WHERE id = ? AND account_id = ?', [id, req.account.id]))[0];
  if (!p) throw notFound('PROFILE_NOT_FOUND', 'Profile not found');
  return p;
}

/**
 * Reading a profile's data: an independent account its own profile; a parent each child from the parent area; a
 * child's session only that child (a sibling → 403 PARENT_MODE_REQUIRED).
 */
async function viewableProfile(req, id) {
  const p = await ownedProfile(req, id);
  if (req.account.account_type === 'parent' && req.profileId && req.profileId !== p.id) {
    throw forbidden('PARENT_MODE_REQUIRED', "Switch to the parent area to see another profile's Sparks");
  }
  return p;
}

/** Playing actions (spin, streak, buying, saving a look): only the session's active profile → else 403 PROFILE_NOT_ACTIVE. */
async function playingProfile(req, id) {
  const p = await ownedProfile(req, id);
  if (req.profileId !== p.id) throw forbidden('PROFILE_NOT_ACTIVE', 'Only the profile that is playing on this device can do this');
  return p;
}

module.exports = { ownedProfile, viewableProfile, playingProfile };
