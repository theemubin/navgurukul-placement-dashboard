import { useEffect, useState } from 'react';
import { AlertTriangle, CloudOff, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { onSlowChange } from '../lib/api';
import { TONE_CLASSES, formatDateTime, humanize, statusTone } from '../lib/format';

export const Spinner = ({ className = '' }) => (
  <Loader2 className={`h-5 w-5 animate-spin text-primary-600 ${className}`} />
);

export const FullScreenLoader = ({ label = 'Loading…' }) => (
  <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-gray-500">
    <Spinner className="h-7 w-7" />
    {label}
  </div>
);

export const Skeleton = ({ rows = 3 }) => (
  <div className="space-y-3">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="card animate-pulse p-4">
        <div className="mb-2 h-4 w-2/3 rounded bg-gray-200" />
        <div className="h-3 w-1/2 rounded bg-gray-100" />
      </div>
    ))}
  </div>
);

export const ErrorState = ({ error, onRetry }) => (
  <div className="card flex flex-col items-center gap-3 p-6 text-center">
    {error?.status ? <AlertTriangle className="h-8 w-8 text-amber-500" /> : <WifiOff className="h-8 w-8 text-gray-400" />}
    <p className="text-sm text-gray-600">{error?.message || 'Something went wrong.'}</p>
    {onRetry && (
      <button type="button" className="btn-secondary" onClick={() => onRetry()}>
        <RefreshCw className="h-4 w-4" /> Try again
      </button>
    )}
  </div>
);

export const EmptyState = ({ icon: Icon, title, text, action }) => (
  <div className="card flex flex-col items-center gap-2 px-6 py-10 text-center">
    {Icon && <Icon className="h-9 w-9 text-gray-300" />}
    <p className="font-semibold text-gray-800">{title}</p>
    {text && <p className="text-sm text-gray-500">{text}</p>}
    {action}
  </div>
);

export const CachedNotice = ({ show }) => (show ? (
  <div className="mb-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
    <CloudOff className="h-4 w-4 shrink-0" /> Showing saved data. Tap refresh when you are back online.
  </div>
) : null);

export const StatusChip = ({ status, label }) => (
  <span className={`chip ${TONE_CLASSES[statusTone(status)]}`}>{label || humanize(status)}</span>
);

// Shown while a request takes long, usually because the free server is waking up.
export const SlowServerBanner = () => {
  const [slow, setSlow] = useState(false);
  useEffect(() => onSlowChange(setSlow), []);
  if (!slow) return null;
  return (
    <div className="fixed inset-x-3 top-[calc(var(--safe-top)+0.75rem)] z-50 flex items-center gap-2 rounded-xl bg-gray-900/90 px-3.5 py-2.5 text-xs text-white shadow-lg">
      <Spinner className="h-4 w-4 text-white" />
      The server is waking up. This can take up to a minute…
    </div>
  );
};

export const SectionTitle = ({ children, action }) => (
  <div className="mb-2 mt-6 flex items-center justify-between px-1">
    <h2 className="text-[15px] font-bold text-gray-900">{children}</h2>
    {action}
  </div>
);

export const PageHeader = ({ title, subtitle, right, onBack }) => (
  <header className="sticky top-0 z-30 border-b border-gray-100 bg-white/95 pt-safe backdrop-blur">
    <div className="flex min-h-[56px] items-center gap-2 px-4">
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-2 rounded-full p-2 active:bg-gray-100" aria-label="Back">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-bold text-gray-900">{title}</h1>
        {subtitle && <p className="truncate text-xs text-gray-500">{subtitle}</p>}
      </div>
      {right}
    </div>
  </header>
);

export const RefreshButton = ({ onClick, loading }) => (
  <button type="button" onClick={onClick} className="rounded-full p-2 text-gray-600 active:bg-gray-100" aria-label="Refresh">
    <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
  </button>
);

export const Avatar = ({ user, size = 'h-11 w-11', src }) => {
  const [failed, setFailed] = useState(false);
  const url = src || user?.avatar;
  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase() || '?';
  if (url && !failed) {
    return <img src={url} alt="" onError={() => setFailed(true)} className={`${size} shrink-0 rounded-full object-cover ring-2 ring-white`} />;
  }
  return (
    <div className={`${size} flex shrink-0 items-center justify-center rounded-full bg-primary-100 text-sm font-bold text-primary-700 ring-2 ring-white`}>
      {initials}
    </div>
  );
};

export const Sheet = ({ open, onClose, title, children }) => {
  // Android back button closes the sheet (see App.jsx)
  useEffect(() => {
    if (!open) return undefined;
    const close = () => onClose();
    window.addEventListener('app:close-sheet', close);
    return () => window.removeEventListener('app:close-sheet', close);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" data-sheet-open="true">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative max-h-[85vh] overflow-y-auto rounded-t-3xl bg-white px-5 pb-[calc(var(--safe-bottom)+1.5rem)] pt-3 shadow-2xl">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-gray-200" />
        {title && <h3 className="mb-3 text-lg font-bold text-gray-900">{title}</h3>}
        {children}
      </div>
    </div>
  );
};

export const Toast = ({ toast, onClose }) => {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onClose, toast.duration || 3500);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  const tone = toast.tone === 'error' ? 'bg-red-600' : 'bg-gray-900';
  return (
    <button
      type="button"
      onClick={() => { toast.onClick?.(); onClose(); }}
      className={`fixed inset-x-3 top-[calc(var(--safe-top)+0.75rem)] z-[60] rounded-2xl ${tone} px-4 py-3 text-left text-sm text-white shadow-xl`}
    >
      {toast.title && <p className="font-semibold">{toast.title}</p>}
      {toast.message && <p className="mt-0.5 text-white/85">{toast.message}</p>}
    </button>
  );
};

export const Updated = ({ at }) => <span className="text-xs text-gray-400">{formatDateTime(at)}</span>;
