import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Briefcase, CheckCircle2, ChevronRight, Clock, FileText, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useAppState } from '../lib/appState';
import { useApi } from '../lib/useApi';
import { formatDate, timeAgo } from '../lib/format';
import { UpdateBanner } from '../components/UpdateGate';
import ApplicationSheet from '../components/ApplicationSheet';
import { Avatar, CachedNotice, EmptyState, ErrorState, RefreshButton, SectionTitle, Skeleton, StatusChip } from '../components/ui';

const PROFILE_STATUS = {
  approved: { text: 'Profile approved', tone: 'text-green-700 bg-green-50' },
  pending_approval: { text: 'Profile waiting for approval', tone: 'text-amber-700 bg-amber-50' },
  needs_revision: { text: 'Profile needs changes', tone: 'text-red-700 bg-red-50' },
  draft: { text: 'Profile not submitted yet', tone: 'text-gray-700 bg-gray-100' }
};

const StatTile = ({ icon: Icon, label, value, tone }) => (
  <div className="card p-3.5">
    <div className={`mb-2 flex h-8 w-8 items-center justify-center rounded-lg ${tone}`}>
      <Icon className="h-4 w-4" />
    </div>
    <p className="text-2xl font-extrabold text-gray-900">{value ?? '–'}</p>
    <p className="text-xs font-medium text-gray-500">{label}</p>
  </div>
);

export default function Home() {
  const { user } = useAuth();
  const { statusLabel, unreadCount } = useAppState();
  const navigate = useNavigate();
  const location = useLocation();
  const [selected, setSelected] = useState(null);

  const counts = useApi('/applications?summary=counts');
  const apps = useApi('/applications?page=1&limit=20');
  const notes = useApi('/notifications?page=1&limit=3');

  const reload = () => { counts.reload(); apps.reload(); notes.reload(); };

  useEffect(() => {
    const onResume = () => reload();
    window.addEventListener('app:resume', onResume);
    return () => window.removeEventListener('app:resume', onResume);
  });

  // Opened from a notification about an application: scroll to the list
  useEffect(() => {
    if (location.hash === '#applications') {
      document.getElementById('applications')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [location.hash, apps.data]);

  const c = counts.data?.counts || {};
  const applications = apps.data?.applications || [];
  const notifications = notes.data?.notifications || [];
  const profileStatus = PROFILE_STATUS[user?.studentProfile?.profileStatus] || null;
  const loading = counts.loading || apps.loading;

  return (
    <div className="px-4 pt-[calc(var(--safe-top)+1rem)]">
      <div className="mb-4 flex items-center gap-3">
        <Link to="/profile"><Avatar user={user} size="h-12 w-12" /></Link>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-gray-500">Welcome back</p>
          <h1 className="truncate text-xl font-extrabold text-gray-900">Hi, {user?.firstName || 'there'} 👋</h1>
        </div>
        <RefreshButton onClick={reload} loading={loading} />
      </div>

      <UpdateBanner />
      <CachedNotice show={apps.fromCache || counts.fromCache} />

      {profileStatus && (
        <button
          type="button"
          onClick={() => navigate('/profile')}
          className={`mb-4 flex w-full items-center justify-between rounded-2xl px-4 py-3 text-sm font-semibold ${profileStatus.tone}`}
        >
          {profileStatus.text}
          <ChevronRight className="h-4 w-4" />
        </button>
      )}

      <div className="grid grid-cols-2 gap-3">
        <StatTile icon={FileText} label="Applications" value={c.total} tone="bg-blue-50 text-blue-600" />
        <StatTile icon={Clock} label="In process" value={(c.shortlisted || 0) + (c.in_progress || 0)} tone="bg-amber-50 text-amber-600" />
        <StatTile icon={Sparkles} label="Interest pending" value={c.interested} tone="bg-pink-50 text-pink-600" />
        <StatTile icon={CheckCircle2} label="Selected" value={c.selected} tone="bg-green-50 text-green-600" />
      </div>

      <SectionTitle action={unreadCount > 0 && <Link to="/notifications" className="text-xs font-semibold text-primary-600">{unreadCount} unread</Link>}>
        Latest updates
      </SectionTitle>
      {notes.loading && !notes.data ? <Skeleton rows={1} /> : notifications.length === 0 ? (
        <div className="card p-4 text-sm text-gray-500">No updates yet. We will notify you here and on your phone.</div>
      ) : (
        <div className="card divide-y divide-gray-50">
          {notifications.map((n) => (
            <Link key={n._id} to="/notifications" className="flex items-start gap-3 p-3.5">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-brand-500'}`} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-gray-900">{n.title}</p>
                <p className="line-clamp-1 text-xs text-gray-500">{n.message}</p>
              </div>
              <span className="shrink-0 text-[11px] text-gray-400">{timeAgo(n.createdAt)}</span>
            </Link>
          ))}
        </div>
      )}

      <div id="applications" className="scroll-mt-4" />
      <SectionTitle action={<Link to="/jobs" className="text-xs font-semibold text-primary-600">Find jobs</Link>}>
        My applications
      </SectionTitle>
      {apps.error && !apps.data ? <ErrorState error={apps.error} onRetry={apps.reload} /> : apps.loading && !apps.data ? <Skeleton rows={3} /> : applications.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title="No applications yet"
          text="Open jobs are listed in the Jobs tab."
          action={<Link to="/jobs" className="btn-primary mt-2">Browse jobs</Link>}
        />
      ) : (
        <div className="space-y-2.5">
          {applications.map((a) => (
            <button key={a._id} type="button" onClick={() => setSelected(a)} className="card flex w-full items-center gap-3 p-3.5 text-left active:bg-gray-50">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-50 text-sm font-bold text-gray-500">
                {(a.job?.company?.name || '?')[0]}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-gray-900">{a.job?.title || 'Job'}</p>
                <p className="truncate text-xs text-gray-500">{a.job?.company?.name} · Applied {formatDate(a.createdAt)}</p>
              </div>
              <StatusChip status={a.status} label={statusLabel(a.status)} />
            </button>
          ))}
        </div>
      )}

      <p className="mb-2 mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-gray-400">
        <Bell className="h-3.5 w-3.5" /> You get a notification whenever your status changes.
      </p>

      <ApplicationSheet application={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
