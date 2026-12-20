// The statuses an application (a student's application to a job) can have.
// Job stages (draft, pending_approval, on_hold, closed, filled, ...) are a different list:
// see Settings.jobPipelineStages. Some names are shared (application_stage, hr_shortlisting,
// interviewing) because the coordinator triage moves applicants along with the job.
//
// Not a mongoose enum on purpose: live data may hold older values. Routes that write a status
// validate against this list (see normalizeApplicationStatus).
// Keep in step with frontend/src/utils/applicationStatusOptions.js.

const APPLICATION_STATUSES = [
  'interested',        // interest request waiting for Campus PoC approval
  'applied',
  'pending',           // legacy, still shown and filterable on the coordinator Applications page
  'under_review',      // legacy, set from the coordinator application detail modal
  'application_stage',
  'hr_shortlisting',
  'shortlisted',
  'interviewing',
  'in_progress',       // set when an interview round is passed / advanced
  'technical_round',   // legacy, read by the HR stage reports
  'offered',
  'selected',
  'rejected',
  'withdrawn'
];

// Old names written by earlier code, mapped to the status every report counts.
const APPLICATION_STATUS_ALIASES = {
  filled: 'selected' // the job stage "Filled" was copied onto promoted applicants
};

// Final outcomes: bulk actions leave these alone unless the caller sends force: true.
const FINAL_APPLICATION_STATUSES = ['selected', 'rejected', 'withdrawn'];

// Statuses that need a coordinator note.
const STATUSES_REQUIRING_NOTE = ['selected', 'rejected'];

const isApplicationStatus = (status) => APPLICATION_STATUSES.includes(status);

// Returns the canonical application status for a value sent by a client, or null when the
// value is not an application status (e.g. a job-only stage like "closed" or "on_hold").
const normalizeApplicationStatus = (value) => {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  const mapped = APPLICATION_STATUS_ALIASES[key] || key;
  return isApplicationStatus(mapped) ? mapped : null;
};

const invalidStatusMessage = (value) =>
  `"${value}" is not an application status. Use one of: ${APPLICATION_STATUSES.join(', ')}.`;

module.exports = {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_ALIASES,
  FINAL_APPLICATION_STATUSES,
  STATUSES_REQUIRING_NOTE,
  isApplicationStatus,
  normalizeApplicationStatus,
  invalidStatusMessage
};
