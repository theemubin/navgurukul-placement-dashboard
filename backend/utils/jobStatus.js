// Job status ids with special rules, and the checks behind them.
// Stage labels and colours live in Settings.jobPipelineStages; the ids below are fixed.
const mongoose = require('mongoose');

// 'closed' keeps its id so existing jobs and links keep working; it is shown as "Cancelled".
const CANCELLED_STATUS = 'closed';
const FILLED_STATUS = 'filled';
const ON_HOLD_STATUS = 'on_hold';
const NO_APPLICATIONS_STATUS = 'closed_no_applications';
const NO_SELECTION_STATUS = 'closed_no_selection';

// Jobs in these statuses are over: no applications, no announcements of new activity.
const FINISHED_JOB_STATUSES = [CANCELLED_STATUS, FILLED_STATUS, NO_APPLICATIONS_STATUS, NO_SELECTION_STATUS];
const CONDITIONAL_CLOSE_STATUSES = [NO_APPLICATIONS_STATUS, NO_SELECTION_STATUS];

const isFinishedJobStatus = (status) => FINISHED_JOB_STATUSES.includes(status);

// Stages every database must have (added if missing, see ensureJobStatusStages).
const REQUIRED_STATUS_STAGES = [
  { id: ON_HOLD_STATUS, label: 'On Hold', description: 'Temporarily paused; not accepting applications', color: 'orange', isDefault: true, visibleToStudents: true, studentLabel: 'On Hold' },
  { id: NO_APPLICATIONS_STATUS, label: 'No Applications - Closed', description: 'Deadline passed with no applications', color: 'gray', isDefault: true, visibleToStudents: true, studentLabel: 'Closed' },
  { id: NO_SELECTION_STATUS, label: 'No Selection - Closed', description: 'All applicants were rejected with a reason', color: 'pink', isDefault: true, visibleToStudents: true, studentLabel: 'Closed - No Selection' }
];

/**
 * Bring a settings document's pipeline stages up to date: "Closed" is shown as "Cancelled",
 * and On Hold plus the two conditional closing stages exist. Returns true if anything changed.
 */
const ensureJobStatusStages = (stages) => {
  let changed = false;
  const cancelled = stages.find((stage) => stage.id === CANCELLED_STATUS);
  if (cancelled && cancelled.label === 'Closed') {
    cancelled.label = 'Cancelled';
    cancelled.description = 'Cancelled by the placement team; the reason is sent to remaining applicants';
    if (!cancelled.studentLabel || cancelled.studentLabel === 'Closed') cancelled.studentLabel = 'Cancelled';
    changed = true;
  }

  let nextOrder = stages.reduce((max, stage) => Math.max(max, stage.order ?? 0), 0) + 1;
  REQUIRED_STATUS_STAGES.forEach((required) => {
    const existing = stages.find((stage) => stage.id === required.id);
    if (!existing) {
      stages.push({ ...required, order: nextOrder++ });
      changed = true;
    } else if (!existing.isDefault) {
      existing.isDefault = true; // required stages can't be deleted
      changed = true;
    }
  });
  return changed;
};

const nonEmpty = (expr) => ({
  $gt: [{ $strLenCP: { $trim: { input: { $toString: { $ifNull: [expr, ''] } } } } }, 0]
});

/**
 * Which conditional closing statuses each job may move to.
 *  - No Applications - Closed: the deadline has passed and the job has no applications
 *    (withdrawn ones don't count).
 *  - No Selection - Closed: the job has applications (withdrawn ones don't count) and every one
 *    is rejected with a rejection reason.
 *
 * @param {Array<{_id, applicationDeadline}>} jobs
 * @returns {Promise<Map<string, {noApplications: boolean, noSelection: boolean, applications: number, rejected: number, rejectedWithoutReason: number}>>}
 */
const getClosureOptions = async (jobs) => {
  const Application = mongoose.model('Application');
  const result = new Map();
  if (!jobs?.length) return result;
  const jobIds = jobs.map((job) => job._id);

  const [counts, missingReasons] = await Promise.all([
    Application.aggregate([
      { $match: { job: { $in: jobIds }, status: { $ne: 'withdrawn' } } },
      {
        $group: {
          _id: '$job',
          applications: { $sum: 1 },
          rejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } }
        }
      }
    ]),
    Application.aggregate([
      { $match: { job: { $in: jobIds }, status: 'rejected' } },
      {
        $project: {
          job: 1,
          hasReason: {
            $or: [
              nonEmpty('$statusComment'),
              nonEmpty('$feedback'),
              {
                $gt: [{
                  $size: {
                    $filter: {
                      input: { $ifNull: ['$statusHistory', []] },
                      as: 'entry',
                      cond: { $and: [{ $eq: ['$$entry.status', 'rejected'] }, nonEmpty('$$entry.comment')] }
                    }
                  }
                }, 0]
              }
            ]
          }
        }
      },
      { $match: { hasReason: false } },
      { $group: { _id: '$job', count: { $sum: 1 } } }
    ])
  ]);

  const countsByJob = new Map(counts.map((row) => [row._id.toString(), row]));
  const missingByJob = new Map(missingReasons.map((row) => [row._id.toString(), row.count]));
  const now = new Date();

  jobs.forEach((job) => {
    const key = job._id.toString();
    const applications = countsByJob.get(key)?.applications || 0;
    const rejected = countsByJob.get(key)?.rejected || 0;
    const rejectedWithoutReason = missingByJob.get(key) || 0;
    const deadlinePassed = !!job.applicationDeadline && new Date(job.applicationDeadline) < now;
    result.set(key, {
      noApplications: deadlinePassed && applications === 0,
      noSelection: applications > 0 && rejected === applications && rejectedWithoutReason === 0,
      applications,
      rejected,
      rejectedWithoutReason
    });
  });
  return result;
};

/**
 * Why a job can't move to newStatus, or null if it can.
 * Only the conditional closing statuses have rules here.
 */
const closureStatusError = async (job, newStatus) => {
  if (!CONDITIONAL_CLOSE_STATUSES.includes(newStatus) || job.status === newStatus) return null;
  const options = (await getClosureOptions([job])).get(job._id.toString());

  if (newStatus === NO_APPLICATIONS_STATUS && !options.noApplications) {
    if (options.applications > 0) {
      return `"No Applications - Closed" is only for jobs without applications; this job has ${options.applications}.`;
    }
    return '"No Applications - Closed" is available once the application deadline has passed.';
  }
  if (newStatus === NO_SELECTION_STATUS && !options.noSelection) {
    if (options.applications === 0) return '"No Selection - Closed" needs at least one application; this job has none.';
    const pending = options.applications - options.rejected;
    if (pending > 0) {
      return `"No Selection - Closed" needs every applicant rejected; ${pending} of ${options.applications} are not rejected yet.`;
    }
    return `"No Selection - Closed" needs a rejection reason for every applicant; ${options.rejectedWithoutReason} rejected applicant(s) have no reason.`;
  }
  return null;
};

module.exports = {
  CANCELLED_STATUS,
  FILLED_STATUS,
  ON_HOLD_STATUS,
  NO_APPLICATIONS_STATUS,
  NO_SELECTION_STATUS,
  FINISHED_JOB_STATUSES,
  CONDITIONAL_CLOSE_STATUSES,
  REQUIRED_STATUS_STAGES,
  isFinishedJobStatus,
  ensureJobStatusStages,
  getClosureOptions,
  closureStatusError
};
