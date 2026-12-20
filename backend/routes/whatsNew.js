const express = require('express');
const { auth } = require('../middleware/auth');
const FeatureUpdateView = require('../models/FeatureUpdateView');
const { loadUpdates } = require('../announcements');

// The pop-up shows unseen updates from this many days back; older ones stay in the
// "What's new" list, so someone who joins later isn't shown every past update at once.
const POPUP_DAYS = Number(process.env.WHATS_NEW_POPUP_DAYS) || 30;
const POPUP_LIMIT = 3;

/** Builds the router for a list of updates (the files in backend/announcements by default). */
function createWhatsNewRouter(UPDATES) {
  const router = express.Router();
  const updatesFor = (role) => UPDATES.filter((update) => update.cards[role]);

  /**
   * GET /api/whats-new
   * Updates for the signed-in user's role, newest first, each with only that role's card.
   * `popup` lists the ids to show in the pop-up (unseen and recent, at most 3).
   */
  router.get('/', auth, async (req, res) => {
    try {
      const updates = updatesFor(req.user.role);
      const seen = await FeatureUpdateView.find({
        user: req.user._id,
        updateId: { $in: updates.map((update) => update.id) }
      }).select('updateId').lean();
      const seenIds = new Set(seen.map((view) => view.updateId));
      const popupFrom = new Date(Date.now() - POPUP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const list = updates.map((update) => ({
        id: update.id,
        date: update.date,
        title: update.cards[req.user.role].title || update.title,
        card: update.cards[req.user.role],
        seen: seenIds.has(update.id)
      }));

      res.json({
        updates: list,
        popup: list.filter((update) => !update.seen && update.date >= popupFrom).slice(0, POPUP_LIMIT).map((update) => update.id),
        unseenCount: list.filter((update) => !update.seen).length
      });
    } catch (error) {
      console.error('Error loading what\'s new:', error);
      res.status(500).json({ message: 'Could not load what\'s new' });
    }
  });

  /** POST /api/whats-new/:id/seen — marks one update as seen for the signed-in user. */
  router.post('/:id/seen', auth, async (req, res) => {
    try {
      const update = updatesFor(req.user.role).find((item) => item.id === req.params.id);
      if (!update) return res.status(404).json({ message: 'Update not found' });
      await FeatureUpdateView.updateOne(
        { user: req.user._id, updateId: update.id },
        { $setOnInsert: { seenAt: new Date() } },
        { upsert: true }
      );
      res.json({ success: true });
    } catch (error) {
      console.error('Error saving what\'s new seen state:', error);
      res.status(500).json({ message: 'Could not save' });
    }
  });

  return router;
}

// Updates are files in backend/announcements, so they only change with a deploy.
module.exports = createWhatsNewRouter(loadUpdates());
module.exports.createWhatsNewRouter = createWhatsNewRouter;
