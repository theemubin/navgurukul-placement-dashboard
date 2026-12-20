// Student notifications about jobs: a new job that fits their role interests, and
// changes to the status of a job they applied to. Every notification created here
// also goes to the student's phone (see the push hooks in models/Notification.js).
const User = require('../models/User');
const Application = require('../models/Application');
const Notification = require('../models/Notification');
const Settings = require('../models/Settings');
const { CANCELLED_STATUS, isFinishedJobStatus } = require('../utils/jobStatus');

const norm = (value) => String(value || '').trim().toLowerCase();

// Jobs with no real category ("Other" or empty) go to everyone on the eligible campuses.
const GENERIC_CATEGORIES = ['', 'other'];

/**
 * Does this job fit the roles the student marked as "open for"?
 * Students who haven't picked any roles yet get every job, so nobody misses out
 * just because their profile is incomplete.
 */
const jobMatchesInterests = (job, openForRoles = []) => {
  const category = norm(job.roleCategory);
  if (GENERIC_CATEGORIES.includes(category)) return true;
  const roles = (openForRoles || []).map(norm).filter(Boolean);
  if (roles.length === 0) return true;
  return roles.includes(category);
};

const campusFilter = (job) => (job.eligibility?.campuses?.length > 0
  ? { $in: job.eligibility.campuses }
  : { $exists: true });

/**
 * Tell students about a job that has just opened.
 * Only active students on the job's campuses whose role interests fit the job are told.
 * Returns the students who were notified.
 */
const notifyStudentsOfNewJob = async (job) => {
  const students = await User.find({
    role: 'student',
    isActive: true,
    campus: campusFilter(job)
  }).select('_id studentProfile.openForRoles').lean();

  const companyName = job.company?.name || 'A company';
  const category = String(job.roleCategory || '').trim();
  const specific = !GENERIC_CATEGORIES.includes(norm(category));

  const recipients = students.filter((student) => jobMatchesInterests(job, student.studentProfile?.openForRoles));
  const notifications = recipients.map((student) => {
    const picked = (student.studentProfile?.openForRoles || []).length > 0;
    return {
      recipient: student._id,
      type: 'new_job_posting',
      title: specific && picked ? `New ${category} job for you` : 'New Job Opportunity',
      message: `${companyName} is hiring for ${job.title}. Apply now!`,
      link: `/student/jobs/${job._id}`,
      relatedEntity: { type: 'job', id: job._id }
    };
  });

  if (notifications.length > 0) await Notification.insertMany(notifications);
  return recipients;
};

// Statuses where an application no longer follows the job.
const DONE_APPLICATION_STATUSES = ['withdrawn', 'rejected'];

/**
 * Tell a job's applicants that the job moved to another stage (e.g. Interviews Ongoing,
 * On Hold, Position Filled). Cancelling is not handled here: it already rejects pending
 * applications and sends the coordinator's reason.
 */
const notifyApplicantsOfJobStatus = async (job, previousStatus, newStatus, notes = '') => {
  if (!newStatus || newStatus === previousStatus || newStatus === CANCELLED_STATUS) return 0;

  const settings = await Settings.getSettings();
  const stage = settings.jobPipelineStages.find((s) => s.id === newStatus);
  // Internal stages (Draft, Pending Approval) are not shown to students.
  if (!stage || !stage.visibleToStudents) return 0;

  const applications = await Application.find({
    job: job._id,
    status: { $nin: DONE_APPLICATION_STATUSES }
  }).select('_id student').lean();
  if (applications.length === 0) return 0;

  const label = stage.studentLabel || stage.label || newStatus;
  const companyName = job.company?.name ? `${job.company.name} · ` : '';
  const note = String(notes || '').trim();
  let message;
  if (newStatus === 'on_hold') {
    message = `${job.title} is paused for now. Your application is kept and you'll hear when it moves again.`;
  } else if (isFinishedJobStatus(newStatus)) {
    message = `${job.title} is now closed: ${label}.`;
  } else {
    message = `${job.title} has moved to: ${label}.`;
  }
  if (note) message += ` Note from the placement team: ${note}`;

  const seen = new Set();
  const notifications = applications
    .filter((a) => a.student && !seen.has(String(a.student)) && seen.add(String(a.student)))
    .map((a) => ({
      recipient: a.student,
      type: 'job_status_update',
      title: `${companyName}${job.title}: ${label}`,
      message,
      link: `/student/jobs/${job._id}`,
      relatedEntity: { type: 'job', id: job._id }
    }));

  if (notifications.length > 0) await Notification.insertMany(notifications);
  return notifications.length;
};

module.exports = {
  jobMatchesInterests,
  notifyStudentsOfNewJob,
  notifyApplicantsOfJobStatus
};
