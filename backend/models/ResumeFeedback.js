const mongoose = require('mongoose');

/**
 * One AI feedback run: a student's resume (and optional cover letter) reviewed
 * against a job description, either pasted or taken from a posted job.
 * `result` holds the sanitized AI output (see services/ats/jdFeedback.js).
 */
const resumeFeedbackSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  resumeId: { type: String, required: true },
  resumeLabel: { type: String, default: '' },
  resumeHash: { type: String, default: '' },

  jdSource: { type: String, enum: ['job', 'pasted'], required: true },
  job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', default: null },
  jobTitle: { type: String, default: '' },
  companyName: { type: String, default: '' },
  jdText: { type: String, default: '' },

  coverLetter: {
    provided: { type: Boolean, default: false },
    source: { type: String, enum: ['pdf', 'text', null], default: null },
    fileName: { type: String, default: '' },
    text: { type: String, default: '' }
  },

  // Deterministic check of the job's required skills against the resume text
  // (only when a posted job with required skills was chosen).
  skillCoverage: {
    matched: [{ type: String }],
    missing: [{ type: String }]
  },

  result: { type: mongoose.Schema.Types.Mixed, required: true },
  aiModel: { type: String, default: '' },
  promptVersion: { type: String, default: '' }
}, { timestamps: true });

resumeFeedbackSchema.index({ student: 1, createdAt: -1 });

module.exports = mongoose.model('ResumeFeedback', resumeFeedbackSchema);
