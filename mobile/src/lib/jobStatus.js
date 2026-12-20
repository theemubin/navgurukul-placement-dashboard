// Job status rules for the app. Mirrors frontend/src/utils/jobStatus.js and backend/utils/jobStatus.js.
// 'closed' keeps its id for existing jobs and is shown as "Cancelled".
export const OPEN_JOB_STATUSES = ['active', 'application_stage', 'hr_shortlisting', 'interviewing'];
export const FINISHED_JOB_STATUSES = ['closed', 'filled', 'closed_no_applications', 'closed_no_selection'];

const LABELS = {
  closed: 'Cancelled',
  filled: 'Filled',
  on_hold: 'On hold',
  closed_no_applications: 'Closed – no applications',
  closed_no_selection: 'Closed – no selection'
};

export const isFinishedJob = (job) => FINISHED_JOB_STATUSES.includes(job?.status);
export const isOpenJob = (job) => !job?.status || OPEN_JOB_STATUSES.includes(job.status);
export const isPastDeadline = (job) => !!job?.applicationDeadline && new Date(job.applicationDeadline) < new Date();

/** Label for a job that is not open (finished or on hold), or null for open jobs. */
export const jobClosedLabel = (job) => {
  if (!job || isOpenJob(job)) return null;
  return LABELS[job.status] || 'Not accepting applications';
};

/** Tailwind tone for the closed label chip. */
export const jobClosedTone = (job) => (job?.status === 'on_hold'
  ? 'bg-amber-50 text-amber-700 ring-amber-200'
  : 'bg-gray-100 text-gray-600 ring-gray-200');

/** True when this application blocks a new one (same rule as the server). */
export const isActiveApplication = (app) => {
  if (!app) return false;
  if (app.status === 'withdrawn') return false;
  if (app.applicationType === 'interest' && ['interested', 'rejected'].includes(app.status)) return false;
  return true;
};

/** The student's resumes, as the website lists them. */
export const studentResumes = (user) => {
  const profile = user?.studentProfile || {};
  const list = (profile.resumes || []).filter((r) => r.resume || r.url);
  if (list.length) return list.map((r) => ({ id: r._id, url: r.resume || r.url, name: r.fileName || 'Resume', isPrimary: !!r.isPrimary, uploadedAt: r.uploadedAt }));
  const legacy = profile.resume || '';
  if (legacy && !legacy.includes('duxtmfi5t')) return [{ id: null, url: legacy, name: 'Current resume', isPrimary: true, legacy: true }];
  return [];
};

export const defaultResume = (resumes) => (resumes.find((r) => r.isPrimary) || resumes[0])?.url || null;

/** Whether the student meets the job's readiness rule. */
export const meetsReadiness = (job, readinessPct) => {
  const rule = job?.eligibility?.readinessRequirement || 'no';
  if (rule === 'yes') return readinessPct === 100;
  if (rule === 'in_progress') return readinessPct >= 30;
  return true;
};

export const readinessLabel = (job) => {
  const rule = job?.eligibility?.readinessRequirement;
  return rule === 'yes' ? 'Job Ready (100%)' : rule === 'in_progress' ? 'In progress (30% or more)' : '';
};

/** Same rule as the website's Apply button. */
export const canApplyDirectly = (job, matchDetails, readinessPct) => {
  if (!meetsReadiness(job, readinessPct)) return false;
  if (!matchDetails) return true;
  if (matchDetails.canApply) return true;
  const b = matchDetails.breakdown || {};
  return (b.skills?.percentage || 0) === 100 && (b.eligibility?.percentage || 0) === 100 && (b.requirements?.percentage ?? 100) < 100;
};

/** Unmet skills and eligibility rules, sent with an interest request. */
export const gapsFromMatch = (matchDetails) => {
  const gaps = [];
  const b = matchDetails?.breakdown || {};
  (b.skills?.details || []).filter((s) => !s.meets).forEach((s) => gaps.push(`${s.skillName} (Required: ${s.requiredLevelLabel})`));
  Object.values(b.eligibility?.details || {}).filter((d) => d.required && !d.meets)
    .forEach((d) => gaps.push(d.message || d.requirement || 'Eligibility requirement unmet'));
  return gaps;
};
