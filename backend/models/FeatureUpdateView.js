const mongoose = require('mongoose');

/** Which "What's new" updates (backend/announcements) each user has already seen. */
const featureUpdateViewSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updateId: { type: String, required: true },
  seenAt: { type: Date, default: Date.now }
});

featureUpdateViewSchema.index({ user: 1, updateId: 1 }, { unique: true });

module.exports = mongoose.model('FeatureUpdateView', featureUpdateViewSchema);
