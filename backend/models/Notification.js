const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  type: {
    type: String,
    enum: [
      'skill_approval_needed',
      'skill_approved',
      'skill_rejected',
      'new_job_posting',
      'application_update',
      'job_announcement',
      'interview_scheduled',
      'feedback_received',
      'recommendation_received',
      'placement_confirmed',
      'profile_approval_needed',
      'profile_approved',
      'profile_approval_needed',
      'profile_approved',
      'profile_needs_revision',
      'self_application',
      'self_application_update',
      'self_application_verified',
      'job_question',
      'question_answered',
      'role_changed',
      'role_request',
      'user_approval_required',
      'account_approved',
      'role_request_rejected',
      'status_update',
      'interest_request',
      'interest_approved',
      'interest_rejected',
      'criterion_verified',
      'criterion_rejected',
      'general'
    ],
    required: true
  },
  title: {
    type: String,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  link: String,
  relatedEntity: {
    type: {
      type: String,
      enum: ['job', 'application', 'user', 'skill', 'self_application', 'interest_request', 'job_readiness']
    },
    id: mongoose.Schema.Types.ObjectId
  },
  metadata: {
    // Shared by every copy of one coordinator announcement (used to de-duplicate copies).
    announcementId: mongoose.Schema.Types.ObjectId,
    companyName: String,
    jobTitle: String,
    jobStatus: String,
    announcedBy: String
  },
  isRead: {
    type: Boolean,
    default: false
  },
  readAt: Date,
  // Discord Integration Tracking
  discord: {
    sent: {
      type: Boolean,
      default: false
    },
    sentAt: {
      type: Date
    },
    messageId: {
      type: String
    },      // Discord message ID
    threadId: {
      type: String
    },       // Discord thread ID (if applicable)
    channelId: {
      type: String
    },      // Discord channel ID where sent
    error: {
      type: String
    }           // Error message if failed to send
  }
}, {
  timestamps: true
});

// Index for efficient querying
notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, type: 1, createdAt: -1 });
// Lets late applicants receive earlier announcements for a job.
notificationSchema.index({ type: 1, 'relatedEntity.id': 1, createdAt: 1 });

module.exports = mongoose.model('Notification', notificationSchema);
