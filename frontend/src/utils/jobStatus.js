// Job status ids with special rules. Mirrors backend/utils/jobStatus.js.
// 'closed' keeps its id for existing jobs and is shown as "Cancelled".
export const CANCELLED_STATUS = 'closed';
export const NO_APPLICATIONS_STATUS = 'closed_no_applications';
export const NO_SELECTION_STATUS = 'closed_no_selection';

export const FINISHED_JOB_STATUSES = ['closed', 'filled', NO_APPLICATIONS_STATUS, NO_SELECTION_STATUS];

export const isFinishedJobStatus = (status) => FINISHED_JOB_STATUSES.includes(status);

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
