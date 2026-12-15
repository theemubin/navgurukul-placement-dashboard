import { resolveResumeUrl } from '../../services/api';
import { formatDisplayDate } from '../../utils/dateFormat';

// The resume the student chose to send with their interest request.
export const SelectedResumeLink = ({ request }) => {
  const url = request?.resumeSnapshot?.url || request?.resume;
  if (!url) {
    return <p className="text-sm text-gray-500">No resume attached (older request).</p>;
  }
  return (
    <a
      href={resolveResumeUrl(url)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-2 text-sm font-semibold text-primary-600 hover:underline"
    >
      View selected resume{request?.resumeSnapshot?.role ? ` (${request.resumeSnapshot.role})` : ''} →
    </a>
  );
};

// "Attempt 2" chip for requests the student submitted again.
export const AttemptBadge = ({ request }) => {
  const previous = request?.previousAttempts?.length || 0;
  if (!previous) return null;
  return (
    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-purple-100 text-purple-700">
      Attempt {previous + 1}
    </span>
  );
};

const ATTEMPT_LABELS = { rejected: 'Not approved', withdrawn: 'Withdrawn by student', approved: 'Approved', pending: 'Pending' };

// Earlier attempts (oldest first) with the decision and reason on each.
export const PreviousAttempts = ({ request }) => {
  const attempts = request?.previousAttempts || [];
  if (!attempts.length) return null;
  return (
    <div>
      <h4 className="font-semibold text-gray-900 mb-2">Earlier attempts ({attempts.length})</h4>
      <div className="space-y-2">
        {attempts.map((attempt, i) => (
          <div key={attempt._id || i} className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-gray-800">
                Attempt {i + 1}: {ATTEMPT_LABELS[attempt.status] || attempt.status}
              </span>
              <span className="text-xs text-gray-500">
                Submitted {formatDisplayDate(attempt.submittedAt)}
                {attempt.reviewedAt ? ` · Reviewed ${formatDisplayDate(attempt.reviewedAt)}` : ''}
                {attempt.withdrawnAt ? ` · Withdrawn ${formatDisplayDate(attempt.withdrawnAt)}` : ''}
              </span>
            </div>
            {attempt.rejectionReason && (
              <p className="mt-1 text-red-700"><strong>Reason:</strong> {attempt.rejectionReason}</p>
            )}
            {getReviewerName(attempt) && (
              <p className="mt-1 text-xs text-gray-500">By {getReviewerName(attempt)}</p>
            )}
            {attempt.reason && (
              <p className="mt-1 text-gray-600 line-clamp-2"><strong>Student said:</strong> {attempt.reason}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * Name of the PoC who decided a request (staff pages only; never shown to students).
 * Prefers the live account name, falls back to the name saved at decision time.
 */
export const getReviewerName = (request) => {
  if (!request) return '';
  const live = [request.reviewedBy?.firstName, request.reviewedBy?.lastName].filter(Boolean).join(' ').trim();
  if (live) return live;
  if (request.reviewedByName) return request.reviewedByName;
  if (request.status === 'rejected' && request.reviewedAt && !request.reviewedBy) return 'System (deadline passed)';
  return '';
};
