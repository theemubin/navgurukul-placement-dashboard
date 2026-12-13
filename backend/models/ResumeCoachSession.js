const mongoose = require('mongoose');

/**
 * A Socratic coaching chat built on one ResumeFeedback run.
 * Private to the student: only the owning student can read or write it.
 */
const focusItemSchema = new mongoose.Schema({
  id: { type: String, required: true },          // 'g1', 'e1', ...
  kind: { type: String, enum: ['gap', 'edit'], required: true },
  title: { type: String, required: true },       // what to work on
  context: { type: String, default: '' },        // why it matters / current resume line
  status: { type: String, enum: ['todo', 'in_progress', 'done'], default: 'todo' },
  outcome: { type: String, enum: ['', 'line', 'build_later'], default: '' }, // how a done item ended
  weakAttempts: { type: Number, default: 0 },    // drafts judged weak
  hintsGiven: { type: Number, default: 0 },      // support messages given
  maxSupport: { type: Number, default: 1 },      // highest support level used (1 = hint ... 4 = pinpoint)
  pendingFinal: { type: String, default: '' },   // final bullet shown, awaiting the student's confirmation
  studentTurns: { type: Number, default: 0 }      // student messages on this item
}, { _id: false });

const messageSchema = new mongoose.Schema({
  role: { type: String, enum: ['coach', 'student'], required: true },
  content: { type: String, required: true },      // coach: reply text; student: what they wrote
  question: { type: String, default: '' },        // coach: the one question for this turn
  hint: { type: String, default: '' },            // coach: hint (older sessions)
  supportLevel: { type: String, default: 'none' },// coach: none | hint | fill_in_blank | parallel_examples | pinpoint
  supportText: { type: String, default: '' },     // coach: the support content
  finalBullet: { type: String, default: '' },     // coach: polished bullet shown for confirmation
  focusId: { type: String, default: '' },
  nonEnglish: { type: Boolean, default: false },  // student wrote in Hinglish/another language
  createdAt: { type: Date, default: Date.now }
}, { _id: false });

const bulletSchema = new mongoose.Schema({
  focusId: { type: String, default: '' },
  text: { type: String, required: true },         // final bullet the student confirmed as accurate
  createdAt: { type: Date, default: Date.now }
}, { _id: false });

const resumeCoachSessionSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  feedback: { type: mongoose.Schema.Types.ObjectId, ref: 'ResumeFeedback', required: true },
  status: { type: String, enum: ['active', 'completed'], default: 'active' },

  // Snapshot so every turn has the same context without re-downloading the resume.
  resumeText: { type: String, default: '', select: false },

  focusItems: [focusItemSchema],
  messages: [messageSchema],
  bullets: [bulletSchema],
  studentTurns: { type: Number, default: 0 }
}, { timestamps: true });

resumeCoachSessionSchema.index({ student: 1, feedback: 1, createdAt: -1 });

module.exports = mongoose.model('ResumeCoachSession', resumeCoachSessionSchema);
