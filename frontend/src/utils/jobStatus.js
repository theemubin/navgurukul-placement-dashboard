// Job status ids with special rules. Mirrors backend/utils/jobStatus.js.
// 'closed' keeps its id for existing jobs and is shown as "Cancelled".
export const CANCELLED_STATUS = 'closed';
export const NO_APPLICATIONS_STATUS = 'closed_no_applications';
export const NO_SELECTION_STATUS = 'closed_no_selection';

export const FINISHED_JOB_STATUSES = ['closed', 'filled', NO_APPLICATIONS_STATUS, NO_SELECTION_STATUS];

export const isFinishedJobStatus = (status) => FINISHED_JOB_STATUSES.includes(status);

// Statuses in which students can apply or show interest (same list as the server and the app).
export const OPEN_JOB_STATUSES = ['active', 'application_stage', 'hr_shortlisting', 'interviewing'];

/** What to show a student instead of Apply / Show Interest when the job is not open (finished or on hold); null when open. */
export const jobClosedLabel = (job) => {
  if (!job || !job.status || OPEN_JOB_STATUSES.includes(job.status)) return null;
  if (job.status === 'on_hold') return 'On Hold';
  if (job.status === CANCELLED_STATUS) return 'Job Cancelled';
  if (job.status === 'filled') return 'Position Filled';
  return isFinishedJobStatus(job.status) ? 'Applications Closed' : 'Not accepting applications';
};

// Fallback names when the pipeline stage list isn't loaded.
const STATUS_LABELS = {
  closed: 'Cancelled',
  filled: 'Filled',
  on_hold: 'On Hold',
  [NO_APPLICATIONS_STATUS]: 'No Applications - Closed',
  [NO_SELECTION_STATUS]: 'No Selection - Closed'
};

export const jobStatusLabel = (status) => STATUS_LABELS[status] || (status || '').replace(/_/g, ' ');

/**
 * Whether a coordinator may pick this status for the job now. The two conditional closing
 * statuses need job.closureOptions from GET /jobs; the server checks again on save.
 */
export const canChooseJobStatus = (job, statusId) => {
  if (job?.status === statusId) return true;
  if (statusId === NO_APPLICATIONS_STATUS) return !!job?.closureOptions?.noApplications;
  if (statusId === NO_SELECTION_STATUS) return !!job?.closureOptions?.noSelection;
  return true;
};

/** Ask for the cancellation reason; returns the trimmed reason, or null if the coordinator gave none. */
export const promptCancelReason = () => {
  const reason = window.prompt('Why is this job being cancelled? The reason is sent to all remaining applicants.');
  return reason?.trim() ? reason.trim() : null;
};
