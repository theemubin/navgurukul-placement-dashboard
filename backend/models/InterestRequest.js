const mongoose = require('mongoose');

// Schema for Interest Requests (for students with <60% match who want to apply)
const interestRequestSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  job: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Job',
    required: true
  },
  // Match details at time of request
  matchDetails: {
    overallPercentage: {
      type: Number,
      required: true
    },
    skillMatch: {
      matched: Number,
      required: Number,
      percentage: Number
    },
    eligibilityMatch: {
      tenthGrade: { meets: Boolean, required: Boolean },
      twelfthGrade: { meets: Boolean, required: Boolean },
      higherEducation: { meets: Boolean, required: Boolean },
      school: { meets: Boolean, required: Boolean },
      campus: { meets: Boolean, required: Boolean },
      module: { meets: Boolean, required: Boolean }
    },
    requirementsMatch: {
      met: Number,
      total: Number,
      percentage: Number
    }
  },
  // Student's reason for wanting to apply despite low match
  reason: {
    type: String,
    required: true,
    minlength: 50 // Require a meaningful explanation
  },
  // Missing skills/requirements the student acknowledges
  acknowledgedGaps: [{
    type: String // What the student is missing
  }],
  // How student plans to address the gaps
  improvementPlan: String,
  // The specific resume the student chose to apply with (URL) and a copy of its details
  resume: String,
  resumeSnapshot: {
    role: String,
    url: String,
    publicId: String,
    uploadedAt: Date
  },
  // Answers to the job's custom requirements (same shape as Application.customResponses).
  // Copied to the application, so an approved interest carries them like a direct application.
  customResponses: [{
    requirement: String,
    response: Boolean,
    isMandatory: Boolean
  }],
  // Request status. 'withdrawn' = the student withdrew before the PoC decided.
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'withdrawn'],
    default: 'pending'
  },
  withdrawnAt: Date,
  // When the student submits again after a rejection or withdrawal, the earlier attempt is kept here
  previousAttempts: [{
    reason: String,
    improvementPlan: String,
    resume: String,
    status: String,
    rejectionReason: String,
    reviewNotes: String,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: String,
    reviewedAt: Date,
    withdrawnAt: Date,
    submittedAt: Date
  }],
  submittedAt: { type: Date, default: Date.now },
  // Campus PoC review
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  // Name of the PoC who decided, saved at decision time so it stays even if the account changes.
  // Staff-only: never send this to students.
  reviewedByName: String,
  reviewedAt: Date,
  reviewNotes: String,
  rejectionReason: String,
  // If approved, this creates an Application
  applicationCreated: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Application',
    default: null
  }
}, {
  timestamps: true
});

// Compound index to ensure one request per student per job
interestRequestSchema.index({ student: 1, job: 1 }, { unique: true });
interestRequestSchema.index({ status: 1, createdAt: -1 });
interestRequestSchema.index({ job: 1, status: 1 });

module.exports = mongoose.model('InterestRequest', interestRequestSchema);
