const express = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { viewableProfile, playingProfile } = require('../utils/profileAccess');
const D = require('../utils/dressup');
const svc = require('../services/dressup');

// Dress Up for the app (Milestone 2, chunk 2.5A, contract 6.1): the catalogue (public) and each playable profile's
// owned items and saved Shangars. Reading follows the Sparks rules (own profile; a parent sees each child from the
// parent area). Buying and saving / deleting a look: only the profile PLAYING on this device (403 PROFILE_NOT_ACTIVE).
const router = express.Router();

// Idols (active) → categories in layer order → active items with image + thumbnail URLs, versions, prices, offsets.
// Public (Explore mode too): the catalogue is not personal.
router.get('/dressup/idols', async (_req, res) => {
  res.json(await D.appCatalog());
});

const idParam = z.object({ id: z.coerce.number().int().positive() });
const pid = (req) => req.validated.params.id;

router.get('/profiles/:id/dressup', requireAuth, validate(idParam, 'params'), async (req, res) => {
  const p = await viewableProfile(req, pid(req));
  res.json(await svc.profileState(Number(p.id)));
});

// Spends the item's price through the Sparks ledger. Same transactionId again → 200 with the first result.
router.post('/profiles/:id/dressup/items/:itemId/buy', requireAuth,
  validate(idParam.extend({ itemId: z.coerce.number().int().positive() }), 'params'),
  validate(z.object({ transactionId: z.string().trim().min(1).max(64) })), async (req, res) => {
    const p = await playingProfile(req, pid(req));
    const r = await svc.buy(Number(p.id), req.validated.params.itemId, req.body.transactionId);
    res.status(r.duplicate ? 200 : 201).json(r);
  });

// Optional player-chosen name: trimmed, at most 40 characters, no control characters; '' or null = unnamed.
// Blocked words are checked by the service (400 SHANGAR_NAME_BLOCKED).
const shangarName = z.string().trim().max(40).refine((s) => !/\p{Cc}/u.test(s), 'No control characters').nullable();
const shangarBody = z.object({
  name: shangarName.optional(),
  idol: z.string().trim().min(1).max(20),
  items: z.record(z.string().trim().min(1).max(30), z.number().int().positive())
    .refine((o) => Object.keys(o).length > 0, 'Choose at least one item'),
});
router.post('/profiles/:id/dressup/shangars', requireAuth, validate(idParam, 'params'), validate(shangarBody), async (req, res) => {
  const p = await playingProfile(req, pid(req));
  res.status(201).json({ shangar: await svc.saveShangar(Number(p.id), req.body.idol, req.body.items, req.body.name ?? null) });
});

// Rename (only the playing profile): { name } — null or '' clears it. 404 SHANGAR_NOT_FOUND for another profile's look.
router.patch('/profiles/:id/dressup/shangars/:shangarId', requireAuth,
  validate(idParam.extend({ shangarId: z.coerce.number().int().positive() }), 'params'),
  validate(z.object({ name: shangarName })), async (req, res) => {
    const p = await playingProfile(req, pid(req));
    res.json({ shangar: await svc.renameShangar(Number(p.id), req.validated.params.shangarId, req.body.name) });
  });

router.delete('/profiles/:id/dressup/shangars/:shangarId', requireAuth,
  validate(idParam.extend({ shangarId: z.coerce.number().int().positive() }), 'params'), async (req, res) => {
    const p = await playingProfile(req, pid(req));
    await svc.deleteShangar(Number(p.id), req.validated.params.shangarId);
    res.json({ deleted: true, id: req.validated.params.shangarId });
  });

module.exports = router;
