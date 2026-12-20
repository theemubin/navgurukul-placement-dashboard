// Human label for an application's status, making the Campus PoC's part visible.
// Keep in step with describeApplicationStatus in backend/services/interestRequestService.js.

const APPROVED_BY_POC_NOTE = 'Interest request approved by Campus PoC';

// Returns { key, label, tone } where tone is one of: amber, red, gray, green, blue, default.
export const getApplicationStatusInfo = (app) => {
  const status = app?.status || '';
  const history = Array.isArray(app?.statusHistory) ? app.statusHistory : [];

  if (app?.applicationType === 'interest') {
    if (status === 'interested') return { key: 'interest_pending', label: 'Interest pending PoC approval', tone: 'amber' };
    if (status === 'withdrawn') return { key: 'interest_withdrawn', label: 'Interest withdrawn', tone: 'gray' };
    if (status === 'rejected') {
      const lastReject = [...history].reverse().find(h => h.status === 'rejected');
      const text = `${app.feedback || ''} ${lastReject?.comment || ''}`;
      if (/before deadline/i.test(text)) return { key: 'poc_deadline', label: 'Not approved by PoC (deadline passed)', tone: 'red' };
      if (/^Job (closed|cancelled)\b/i.test((app.feedback || lastReject?.comment || '').trim())) {
        return { key: 'interest_job_closed', label: 'Closed (job closed before PoC review)', tone: 'gray' };
      }
      return { key: 'poc_rejected', label: 'Rejected by PoC', tone: 'red' };
    }
  }

  if (status === 'applied' && history.some(h => (h.comment || '').startsWith(APPROVED_BY_POC_NOTE))) {
    return { key: 'applied_via_interest', label: 'Applied (interest approved by PoC)', tone: 'blue' };
  }

  return { key: status, label: status.replace(/_/g, ' '), tone: 'default' };
};

// True when the rejection/notes on this application came from the Campus PoC, not the company.
export const isPocDecision = (app) => app?.applicationType === 'interest';

export const STATUS_TONE_CLASSES = {
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-800',
  gray: 'bg-gray-100 text-gray-700',
  green: 'bg-green-100 text-green-800',
  blue: 'bg-blue-100 text-blue-800',
  default: 'bg-gray-100 text-gray-600'
};
