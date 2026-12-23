const express = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { viewableProfile, playingProfile } = require('../utils/profileAccess');
const svc = require('../services/thakorjiShangar');

// Thakorji Shangar for the app (client request, Dec 2026; Dress Up, contract 6.1): the catalogue of the app's local
// Shangar items by catalog key, buying and saved looks. Same access rules as the rest of Dress Up: reading follows the
// Sparks rules (own profile; a parent sees each child from the parent area); buying, saving and deleting a look only
// the profile PLAYING on this device (403 PROFILE_NOT_ACTIVE).
const router = express.Router();
const base = '/profiles/:id/dressup/thakorji-shangar';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const pid = (req) => req.validated.params.id;
const catalogKey = z.string().trim().regex(svc.CATALOG_KEY, 'A catalog key looks like "top:lotus"');

router.get(base, requireAuth, validate(idParam, 'params'), async (req, res) => {
  const p = await viewableProfile(req, pid(req));
  res.json(await svc.appCatalog(Number(p.id)));
});

// Spends the item's price through the Sparks ledger. Same transactionId again → 200 with the first result.
router.post(`${base}/buy`, requireAuth, validate(idParam, 'params'), validate(z.object({
  catalogKey, transactionId: z.string().trim().min(1).max(64),
})), async (req, res) => {
  const p = await playingProfile(req, pid(req));
  const r = await svc.buy(Number(p.id), req.body.catalogKey, req.body.transactionId);
  res.status(r.duplicate ? 200 : 201).json(r);
});

router.get(`${base}/looks`, requireAuth, validate(idParam, 'params'), async (req, res) => {
  const p = await viewableProfile(req, pid(req));
  res.json({ looks: await svc.listLooks(Number(p.id)) });
});

// Optional player-chosen name: as for the other saved Shangars (≤ 40 characters, blocked words checked).
const lookName = z.string().trim().max(40).refine((s) => !/\p{Cc}/u.test(s), 'No control characters').nullable();
router.post(`${base}/looks`, requireAuth, validate(idParam, 'params'), validate(z.object({
  name: lookName.optional(),
  catalogKeys: z.array(catalogKey).min(1, 'Choose at least one item').max(svc.GROUPS.length),
})), async (req, res) => {
  const p = await playingProfile(req, pid(req));
  res.status(201).json({ look: await svc.saveLook(Number(p.id), req.body.catalogKeys, req.body.name ?? null) });
});

router.delete(`${base}/looks/:lookId`, requireAuth,
  validate(idParam.extend({ lookId: z.coerce.number().int().positive() }), 'params'), async (req, res) => {
    const p = await playingProfile(req, pid(req));
    await svc.deleteLook(Number(p.id), req.validated.params.lookId);
    res.json({ deleted: true, id: req.validated.params.lookId });
  });

module.exports = router;
