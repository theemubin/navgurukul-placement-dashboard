// Application statuses (a student's application to a job). Job stages (draft, on_hold, closed,
// filled, ...) are a different list and must not be written onto applications.
// Keep in step with backend/constants/applicationStatuses.js.

export const APPLICATION_STATUSES = [
  'interested', 'applied', 'pending', 'under_review', 'application_stage', 'hr_shortlisting',
  'shortlisted', 'interviewing', 'in_progress', 'technical_round', 'offered', 'selected',
  'rejected', 'withdrawn'
];

// Statuses a coordinator can move applications to from a bulk action.
// interested (PoC approval) and withdrawn (student's own action) are not offered.
export const COORDINATOR_APPLICATION_STATUS_OPTIONS = [
  { id: 'applied', label: 'Applied' },
  { id: 'under_review', label: 'Under Review' },
  { id: 'hr_shortlisting', label: 'HR Shortlisting' },
  { id: 'shortlisted', label: 'Shortlisted' },
  { id: 'interviewing', label: 'Interviewing' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'offered', label: 'Offered' },
  { id: 'selected', label: 'Selected' },
  { id: 'rejected', label: 'Rejected' }
];

// The application status for applicants promoted when a job moves to `jobStage`, or null when
// the stage has no applicant equivalent (draft, on_hold, closed, custom stages, ...).
// A job moving to "Filled" means its promoted applicants were selected.
export const jobStageToApplicationStatus = (jobStage) => {
  if (jobStage === 'filled') return 'selected';
  if (['application_stage', 'hr_shortlisting', 'interviewing'].includes(jobStage)) return jobStage;
  return null;
};
