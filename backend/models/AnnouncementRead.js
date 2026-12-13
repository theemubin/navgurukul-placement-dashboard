const mongoose = require('mongoose');

/**
 * Read receipts for job announcements viewed by staff (Campus PoCs), who do not hold their own
 * notification copies. `announcementKey` is the announcementId, or the legacy grouping key for
 * announcements sent before announcementId existed.
 */
const announcementReadSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  announcementKey: { type: String, required: true },
  readAt: { type: Date, default: Date.now }
});

announcementReadSchema.index({ user: 1, announcementKey: 1 }, { unique: true });

module.exports = mongoose.model('AnnouncementRead', announcementReadSchema);
