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
const { CANCELLED_STATUS, isFinishedJobStatus } = require('../utils/jobStatus');

const DEADLINE_REJECTION_REASON = 'PoC has not approved before deadline';
const RESUBMITTABLE_STATUSES = ['rejected', 'withdrawn'];
// Job statuses in which students can show interest and the PoC can approve it.
const OPEN_JOB_STATUSES = ['active', 'application_stage', 'hr_shortlisting', 'interviewing'];
// Reasons given when a job closes with requests still pending start with this (see describeApplicationStatus).
const JOB_CLOSED_REASON_PATTERN = /^Job (closed|cancelled)\b/i;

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

// Check the student agreed to every mandatory custom requirement of the job, as Apply does.
// Returns { error } or { responses } (the cleaned list to store on the request and the application).
function checkCustomResponses(job, customResponses) {
  const given = Array.isArray(customResponses) ? customResponses : [];
  const requirements = Array.isArray(job?.customRequirements) ? job.customRequirements : [];
  for (const requirement of requirements.filter(r => r.isMandatory)) {
    const response = given.find(r => r && r.requirement === requirement.requirement);
    if (!response || !response.response) {
      return { error: `You must agree to: "${requirement.requirement}"` };
    }
  }
  const responses = requirements
    .map(r => {
      const response = given.find(g => g && g.requirement === r.requirement);
      return { requirement: r.requirement, response: !!response?.response, isMandatory: !!r.isMandatory };
    });
  return { responses };
}

function jobClosedReason(job, note = '') {
  const text = String(note || '').trim();
  if (job?.status === CANCELLED_STATUS) {
    return text ? `Job cancelled: ${text}` : 'Job cancelled before your Campus PoC reviewed your interest request';
  }
  const how = job?.status === 'filled' ? 'all positions were filled' : 'it is no longer accepting applications';
  return `Job closed before your Campus PoC reviewed your interest request (${how})${text ? `. Note: ${text}` : ''}`;
}

/**
 * When a job is finished (cancelled, filled, closed without applications/selection) its pending
 * interest requests can never be approved, so close them now: request 'rejected' with a reason
 * that says the job closed, and the 'interested' application rejected with the same reason.
 * On hold is not finished: requests stay pending and approval is blocked until the job reopens.
 * Never throws; returns how many requests were closed.
 */
async function closeInterestRequestsForJob(job, { note = '', changedBy = null } = {}) {
  if (!job?._id || !isFinishedJobStatus(job.status)) return 0;
  let closed = 0;
  try {
    const reason = jobClosedReason(job, note);
    const now = new Date();
    const pending = await InterestRequest.find({ job: job._id, status: 'pending' }).select('_id student').lean();
    for (const req of pending) {
      const claimed = await InterestRequest.findOneAndUpdate(
        { _id: req._id, status: 'pending' },
        {
          $set: {
            status: 'rejected',
            rejectionReason: reason,
            reviewNotes: 'Automatically closed because the job was closed.',
            reviewedAt: now
          }
        },
        { new: true }
      );
      if (!claimed) continue;
      closed++;
      try {
        const result = await rejectInterestApplication({ studentId: req.student, jobId: job._id, reason, changedBy, now });
        // When the job-closing code already rejected the application (and told the student), don't tell them twice
        if (result?.modifiedCount) {
          await notify([req.student], {
            type: 'interest_rejected',
            title: 'Interest Request Closed',
            message: `Your interest request for ${jobLabel(job)} closed because the job was closed. ${reason}`,
            link: `/student/jobs/${job._id}`,
            relatedEntity: { type: 'interest_request', id: claimed._id }
          });
        }
      } catch (err) {
        console.error(`Interest request ${req._id}: could not close application:`, err.message);
      }
    }
  } catch (err) {
    console.error(`Job ${job._id}: could not close pending interest requests:`, err.message);
  }
  return closed;
}

/**
 * Keep a pending interest request in step after staff change the student's application directly
 * (coordinator status change or bulk update) instead of the PoC reviewing the request:
 *  - still 'interested'  -> nothing to do
 *  - 'withdrawn'         -> request withdrawn
 *  - 'rejected'          -> request rejected with the staff note; the application becomes a regular
 *                           rejected one, so (like a company rejection) the student can't re-submit interest
 *  - any other status    -> staff took the application forward: request approved and linked, and the
 *                           application becomes a regular one, the same as a PoC approval
 * The application type is only changed when changedBy is given (a staff action); without it the
 * request is just brought in step with what the application already says.
 * Never throws; returns the updated request or null.
 */
async function syncInterestRequestWithApplication(application, changedBy = null, note = '') {
  try {
    if (!application?.student || !application?.job || application.status === 'interested') return null;
    const studentId = application.student._id || application.student;
    const jobId = application.job._id || application.job;
    const now = new Date();
    const text = String(note || '').trim();
    let update;
    if (application.status === 'withdrawn') {
      update = { status: 'withdrawn', withdrawnAt: now };
    } else if (application.status === 'rejected') {
      update = {
        status: 'rejected',
        rejectionReason: text || application.feedback || application.statusComment || 'Not taken forward by the placement team',
        reviewNotes: 'Rejected by the placement team from the applications page.',
        reviewedAt: now
      };
    } else {
      update = {
        status: 'approved',
        reviewNotes: `Moved to "${application.status}" by the placement team from the applications page.`,
        reviewedAt: now,
        applicationCreated: application._id
      };
    }
    if (changedBy && update.status !== 'withdrawn') {
      update.reviewedBy = changedBy;
      const reviewer = await User.findById(changedBy).select('firstName lastName email').lean();
      if (reviewer) update.reviewedByName = [reviewer.firstName, reviewer.lastName].filter(Boolean).join(' ').trim() || reviewer.email;
    }
    const request = await InterestRequest.findOneAndUpdate(
      { student: studentId, job: jobId, status: 'pending' },
      { $set: update },
      { new: true }
    );
    if (request && changedBy && application.applicationType === 'interest' && application.status !== 'withdrawn') {
      await Application.updateOne({ _id: application._id }, { $set: { applicationType: 'regular' } });
      application.applicationType = 'regular';
    }
    return request;
  } catch (err) {
    console.error('Could not sync interest request with application:', err.message);
    return null;
  }
}

/**
 * The student withdrew their application: withdraw the interest request behind it too, whether it
 * was still pending or already approved, so the student can show interest again later
 * (just as a withdrawn direct application can be re-applied).
 */
async function withdrawInterestRequestForApplication(application, now = new Date()) {
  return InterestRequest.findOneAndUpdate(
    { student: application.student._id || application.student, job: application.job._id || application.job, status: { $in: ['pending', 'approved'] } },
    { $set: { status: 'withdrawn', withdrawnAt: now } },
    { new: true }
  );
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
      if (/before deadline/i.test(text)) return 'Not approved by PoC (deadline passed)';
      if (JOB_CLOSED_REASON_PATTERN.test((app.feedback || lastReject?.comment || '').trim())) return 'Closed (job closed before PoC review)';
      return 'Rejected by PoC';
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
  OPEN_JOB_STATUSES,
  checkCustomResponses,
  closeInterestRequestsForJob,
  syncInterestRequestWithApplication,
  withdrawInterestRequestForApplication,
  getJobCoordinatorIds,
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
