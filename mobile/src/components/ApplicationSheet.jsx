import { useNavigate } from 'react-router-dom';
import { Briefcase, CalendarClock, CheckCircle2, Circle, XCircle } from 'lucide-react';
import { useAppState } from '../lib/appState';
import { formatDate, formatDateTime } from '../lib/format';
import { Sheet, StatusChip } from './ui';

const ROUND_ICON = {
  passed: <CheckCircle2 className="h-4 w-4 text-green-600" />,
  failed: <XCircle className="h-4 w-4 text-red-500" />,
  scheduled: <CalendarClock className="h-4 w-4 text-amber-600" />
};

export default function ApplicationSheet({ application: a, onClose }) {
  const navigate = useNavigate();
  const { statusLabel } = useAppState();
  if (!a) return null;

  const history = [...(a.statusHistory || [])].sort((x, y) => new Date(y.changedAt) - new Date(x.changedAt));
  const rounds = a.roundResults || [];

  return (
    <Sheet open={!!a} onClose={onClose} title={a.job?.title || 'Application'}>
      <p className="-mt-2 mb-4 text-sm text-gray-500">{a.job?.company?.name}</p>

      <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-50 p-3.5">
        <div>
          <p className="text-xs text-gray-500">Current status</p>
          <p className="text-xs text-gray-400">Applied {formatDate(a.createdAt)}</p>
        </div>
        <StatusChip status={a.status} label={statusLabel(a.status)} />
      </div>

      {a.statusComment && (
        <div className="mb-4 rounded-2xl bg-blue-50 p-3.5 text-sm text-blue-900">
          <p className="mb-0.5 text-xs font-semibold text-blue-700">Note from the placement team</p>
          {a.statusComment}
        </div>
      )}

      {rounds.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-sm font-bold">Interview rounds</p>
          <div className="space-y-2">
            {rounds.map((r, i) => (
              <div key={r._id || i} className="flex items-start gap-3 rounded-xl border border-gray-100 p-3">
                {ROUND_ICON[r.status] || <Circle className="h-4 w-4 text-gray-300" />}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">{r.roundName || `Round ${(r.round ?? i) + 1}`}</p>
                  {r.scheduledDate && <p className="text-xs text-gray-500">Scheduled {formatDateTime(r.scheduledDate)}</p>}
                  {r.feedback && <p className="mt-1 text-xs text-gray-600">{r.feedback}</p>}
                </div>
                <span className="text-xs capitalize text-gray-500">{r.status || 'pending'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-sm font-bold">History</p>
          <ol className="relative ml-1.5 space-y-3 border-l border-gray-200 pl-4">
            {history.map((h, i) => (
              <li key={h._id || i} className="relative text-sm">
                <span className="absolute -left-[21.5px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary-500" />
                <p className="font-semibold">{statusLabel(h.status)}</p>
                <p className="text-xs text-gray-400">{formatDateTime(h.changedAt)}</p>
                {h.comment && <p className="mt-0.5 text-xs text-gray-600">{h.comment}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}

      {a.job?._id && (
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={() => { onClose(); navigate(`/jobs/${a.job._id}`); }}
        >
          <Briefcase className="h-4 w-4" /> View job details
        </button>
      )}
    </Sheet>
  );
}
