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
      // These were sent by the code but missing here, so saving them failed and
      // students never received them.
      'application_closed',
      'job_assigned',
      'job_readiness_comment',
      'job_readiness_rating',
      'job_ready_approved',
      'job_ready_pending',
      'job_status_update',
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

// Phone push: every new notification is also sent to the recipient's registered phones.
// Covers Notification.create, new Notification().save() and Notification.insertMany.
// Runs after the write, in the background; a push failure never affects the request.
notificationSchema.pre('save', function (next) {
  this.$locals.wasNew = this.isNew;
  next();
});

notificationSchema.post('save', function (doc) {
  if (doc.$locals?.wasNew) {
    require('../services/pushService').schedulePush([doc]);
  }
});

notificationSchema.post('insertMany', function (docs) {
  if (Array.isArray(docs) && docs.length) {
    require('../services/pushService').schedulePush(docs);
  }
});

module.exports = mongoose.model('Notification', notificationSchema);
