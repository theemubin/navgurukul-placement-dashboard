// Application statuses that mean "still in the running". Triage and bulk updates write
// application_stage / hr_shortlisting / interviewing next to the older applied / shortlisted /
// in_progress values, so every summary that asks "is this application still active?" uses this list.
// (Placement counts stay 'selected'-based and are not affected.)
const IN_PROGRESS_APPLICATION_STATUSES = [
  'applied',
  'pending',
  'under_review',
  'application_stage',
  'hr_shortlisting',
  'shortlisted',
  'interviewing',
  'in_progress'
];

const isInProgressApplicationStatus = (status) => IN_PROGRESS_APPLICATION_STATUSES.includes(status);

// Buckets used by the Campus PoC company / job cards: applied, shortlisted, in_progress, selected,
// rejected, withdrawn, interested (anything else keeps its own key).
const STATUS_BUCKETS_KEPT = ['applied', 'shortlisted', 'selected', 'rejected', 'withdrawn', 'interested'];
const applicationStatusBucket = (status) => {
  if (STATUS_BUCKETS_KEPT.includes(status)) return status;
  if (isInProgressApplicationStatus(status)) return 'in_progress';
  return status || 'unknown';
};

// Fields students must not see on their own applications: staff intervention notes, the PoC's
// internal recommendation, who changed / evaluated what, and internal repair flags.
const toStudentApplicationView = (application) => {
  if (!application) return application;
  const view = typeof application.toObject === 'function'
    ? application.toObject({ virtuals: true })
    : { ...application };
  delete view.interventions;
  delete view.specialRecommendation;
  delete view.feedbackBy;
  delete view.needsRejectionReason;
  if (Array.isArray(view.statusHistory)) {
    view.statusHistory = view.statusHistory.map(({ changedBy, ...entry }) => entry);
  }
  if (Array.isArray(view.roundResults)) {
    view.roundResults = view.roundResults.map(({ evaluatedBy, ...round }) => round);
  }
  return view;
};

module.exports = {
  IN_PROGRESS_APPLICATION_STATUSES,
  isInProgressApplicationStatus,
  applicationStatusBucket,
  toStudentApplicationView
};
