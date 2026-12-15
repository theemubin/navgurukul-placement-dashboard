// Interest request rules shared by the routes and the scheduler.
// Flow: student submits (request 'pending' + application 'interested')
//   -> PoC approves (application becomes a regular 'applied' one)
//   -> or PoC rejects / deadline passes (application 'rejected' with the reason)
//   -> or student withdraws (request 'withdrawn', application 'withdrawn').
// After a rejection or withdrawal the student may submit again while the job is open.

const InterestRequest = require('../models/InterestRequest');
const Application = require('../models/Application');
const Notification = require('../models/Notification');
const User = require('../models/User');

const DEADLINE_REJECTION_REASON = 'PoC has not approved before deadline';
const RESUBMITTABLE_STATUSES = ['rejected', 'withdrawn'];

// Find the resume the student picked among their own resumes.
// `choice` can be a resume id or its URL. Returns { url, snapshot } or null when it is not theirs.
function resolveStudentResume(student, choice) {
  const profile = student?.studentProfile || {};
  const resumes = Array.isArray(profile.resumes) ? profile.resumes : [];
  const value = choice ? String(choice).trim() : '';

  const toResult = (r) => ({
    url: r.resume || r.resumeLink || '',
    snapshot: {
      role: r.fileName || (r.isPrimary ? 'Primary' : 'Resume'),
      url: r.resume || r.resumeLink || '',
      publicId: '',
      uploadedAt: r.uploadedAt || new Date()
    }
  });

  if (value) {
    const match = resumes.find(r =>
      (r._id && String(r._id) === value) || r.resume === value || r.resumeLink === value
    );
    if (match && (match.resume || match.resumeLink)) return toResult(match);
    if ((profile.resume && profile.resume === value) || (profile.resumeLink && profile.resumeLink === value)) {
      return { url: value, snapshot: { role: 'Primary', url: value, publicId: '', uploadedAt: new Date() } };
    }
    return null;
  }

  const fallback = resumes.find(r => r.isPrimary) || resumes[0];
  if (fallback && (fallback.resume || fallback.resumeLink)) return toResult(fallback);
  const legacy = profile.resume || profile.resumeLink || '';
  return { url: legacy, snapshot: { role: 'Primary', url: legacy, publicId: '', uploadedAt: new Date() } };
}

// Can this existing application be reused for a fresh attempt?
// Withdrawn applications can always be reused; rejections only when the PoC (not the company) rejected the interest.
function isReusableApplication(app) {
  if (!app) return false;
  if (app.status === 'withdrawn') return true;
  return app.applicationType === 'interest' && app.status === 'rejected';
}

// Mark the student's open interest application rejected, with the reason shown to them.
async function rejectInterestApplication({ studentId, jobId, reason, changedBy = null, now = new Date() }) {
  return Application.updateMany(
    { student: studentId, job: jobId, applicationType: 'interest', status: { $in: ['interested', 'pending', 'applied'] } },
    {
      $set: { status: 'rejected', feedback: reason, statusComment: reason },
      $push: { statusHistory: { status: 'rejected', changedAt: now, changedBy, comment: reason } }
    }
  );
}

async function getCampusPocIds(campusId) {
  if (!campusId) return [];
  const pocs = await User.find({
    role: 'campus_poc',
    isActive: true,
    $or: [{ campus: campusId }, { managedCampuses: campusId }]
  }).select('_id').lean();
  return pocs.map(p => p._id);
}

// Coordinators to tell about a new application: the job's coordinator, otherwise all active coordinators.
async function getJobCoordinatorIds(job) {
  const assigned = job?.coordinator?._id || job?.coordinator;
  if (assigned) return [assigned];
  const coordinators = await User.find({ role: 'coordinator', isActive: true }).select('_id').lean();
  return coordinators.map(c => c._id);
}

async function notify(recipients, payload) {
  const docs = (recipients || []).filter(Boolean).map(recipient => ({ recipient, ...payload }));
  if (docs.length) await Notification.insertMany(docs);
  return docs.length;
}

const jobLabel = (job) => `${job?.title || 'the job'} at ${job?.company?.name || 'the company'}`;
const studentName = (student) => [student?.firstName, student?.lastName].filter(Boolean).join(' ') || 'A student';

const notifyPocsOfSubmission = async (request, student, job, { resubmitted = false } = {}) => notify(
  await getCampusPocIds(student?.campus?._id || student?.campus),
  {
    type: 'interest_request',
    title: resubmitted ? 'Interest Request Submitted Again' : 'New Interest Request',
    message: `${studentName(student)} has ${resubmitted ? 'again ' : ''}shown interest in ${jobLabel(job)} (${request.matchDetails?.overallPercentage ?? 0}% match)`,
    link: '/campus-poc/interest-requests',
    relatedEntity: { type: 'interest_request', id: request._id }
  }
);

const notifyPocsOfWithdrawal = async (request, student, job) => notify(
  await getCampusPocIds(student?.campus?._id || student?.campus),
  {
    type: 'interest_request',
    title: 'Interest Request Withdrawn',
    message: `${studentName(student)} withdrew their interest request for ${jobLabel(job)}`,
    link: '/campus-poc/interest-requests',
    relatedEntity: { type: 'interest_request', id: request._id }
  }
);

const notifyStudentApproved = (request, job, applicationId) => notify([request.student?._id || request.student], {
  type: 'interest_approved',
  title: 'Interest Request Approved!',
  message: `Your interest in ${jobLabel(job)} was approved by your Campus PoC. Your application has been submitted with your selected resume.`,
  link: '/student/applications',
  relatedEntity: { type: 'application', id: applicationId }
});

const notifyStudentRejected = (request, job, reason, { automatic = false } = {}) => notify([request.student?._id || request.student], {
  type: 'interest_rejected',
  title: automatic ? 'Interest Request Closed' : 'Interest Request Not Approved',
  message: automatic
    ? `Your interest request for ${jobLabel(job)} closed because the application deadline passed before your Campus PoC approved it.`
    : `Your interest in ${jobLabel(job)} was not approved. Reason: ${reason}. You can update your reason and submit again while the job is open.`,
  link: `/student/jobs/${job?._id || request.job}`,
  relatedEntity: { type: 'interest_request', id: request._id }
});

const notifyCoordinatorsOfApproval = async (student, job, applicationId) => notify(
  await getJobCoordinatorIds(job),
  {
    type: 'application_update',
    title: 'New Application (Interest Approved)',
    message: `${studentName(student)} applied for ${jobLabel(job)} after their Campus PoC approved their interest request`,
    link: '/coordinator/applications',
    relatedEntity: { type: 'application', id: applicationId }
  }
);

// Close pending requests whose job deadline has passed. Safe to run often: each request is claimed atomically.
async function expirePastDeadlineInterestRequests(filterJobId = null) {
  const now = new Date();
  const query = { status: 'pending' };
  if (filterJobId) query.job = filterJobId;

  const pending = await InterestRequest.find(query)
    .populate('job', 'title company applicationDeadline')
    .select('student job')
    .lean();

  let expired = 0;
  for (const req of pending) {
    if (!req.job?.applicationDeadline || new Date(req.job.applicationDeadline) >= now) continue;

    const claimed = await InterestRequest.findOneAndUpdate(
      { _id: req._id, status: 'pending' },
      {
        status: 'rejected',
        rejectionReason: DEADLINE_REJECTION_REASON,
        reviewNotes: 'Automatically rejected because Campus PoC did not approve before the application deadline.',
        reviewedAt: now
      },
      { new: true }
    );
    if (!claimed) continue;
    expired++;

    try {
      await rejectInterestApplication({ studentId: req.student, jobId: req.job._id, reason: DEADLINE_REJECTION_REASON, now });
    } catch (err) {
      console.error(`Interest request ${req._id}: could not mark application rejected:`, err.message);
    }
    try {
      await notifyStudentRejected(claimed, req.job, DEADLINE_REJECTION_REASON, { automatic: true });
    } catch (err) {
      console.error(`Interest request ${req._id}: could not notify student:`, err.message);
    }
  }
  return expired;
}

// Human label for an application's status, making the PoC's part visible.
// Keep in step with frontend/src/utils/applicationStatus.js.
const APPROVED_BY_POC_NOTE = 'Interest request approved by Campus PoC';
function describeApplicationStatus(app) {
  if (!app) return '';
  const status = app.status || '';
  const history = Array.isArray(app.statusHistory) ? app.statusHistory : [];
  if (app.applicationType === 'interest') {
    if (status === 'interested') return 'Interest pending PoC approval';
    if (status === 'withdrawn') return 'Interest withdrawn by student';
    if (status === 'rejected') {
      const lastReject = [...history].reverse().find(h => h.status === 'rejected');
      const text = `${app.feedback || ''} ${lastReject?.comment || ''}`;
      return /before deadline/i.test(text) ? 'Not approved by PoC (deadline passed)' : 'Rejected by PoC';
    }
  }
  const label = status.replace(/_/g, ' ');
  if (status === 'applied' && history.some(h => (h.comment || '').startsWith(APPROVED_BY_POC_NOTE))) {
    return 'applied (interest approved by PoC)';
  }
  return label;
}

/**
 * The copy of an interest request that is safe to send to the student.
 * Leaves out who reviewed it: PoC names are for staff only.
 */
function toStudentInterestRequest(request) {
  if (!request) return request;
  const plain = typeof request.toObject === 'function' ? request.toObject() : { ...request };
  delete plain.reviewedBy;
  delete plain.reviewedByName;
  if (Array.isArray(plain.previousAttempts)) {
    plain.previousAttempts = plain.previousAttempts.map(({ reviewedBy, reviewedByName, ...rest }) => rest);
  }
  return plain;
}

module.exports = {
  describeApplicationStatus,
  DEADLINE_REJECTION_REASON,
  RESUBMITTABLE_STATUSES,
  resolveStudentResume,
  isReusableApplication,
  rejectInterestApplication,
  expirePastDeadlineInterestRequests,
  notifyPocsOfSubmission,
  notifyPocsOfWithdrawal,
  notifyStudentApproved,
  notifyStudentRejected,
  notifyCoordinatorsOfApproval,
  toStudentInterestRequest
};
