import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Briefcase, CalendarClock, CheckCheck, FileText, Sparkles, UserRound } from 'lucide-react';
import { api, getWithCache } from '../lib/api';
import { useAppState } from '../lib/appState';
import { timeAgo } from '../lib/format';
import { getPushPermission } from '../lib/push';
import { isNative } from '../lib/native';
import { CachedNotice, EmptyState, ErrorState, PageHeader, RefreshButton, Skeleton, Spinner } from '../components/ui';

const PAGE_SIZE = 20;

const iconFor = (type = '') => {
  if (type.includes('job') || type === 'job_announcement') return { Icon: Briefcase, tone: 'bg-blue-50 text-blue-600' };
  if (type.includes('interview')) return { Icon: CalendarClock, tone: 'bg-amber-50 text-amber-600' };
  if (type.includes('interest')) return { Icon: Sparkles, tone: 'bg-pink-50 text-pink-600' };
  if (type.includes('profile') || type.includes('skill') || type.includes('criterion')) return { Icon: UserRound, tone: 'bg-purple-50 text-purple-600' };
  if (type.includes('application') || type.includes('placement') || type === 'status_update') return { Icon: FileText, tone: 'bg-green-50 text-green-600' };
  return { Icon: Bell, tone: 'bg-gray-100 text-gray-600' };
};

export default function Notifications({ onOpen }) {
  const { refreshUnread, setUnreadCount, unreadCount } = useAppState();
  const [state, setState] = useState({ items: [], page: 1, pages: 1, loading: true, loadingMore: false, error: null, fromCache: false });
  const [filter, setFilter] = useState('all');
  const [permission, setPermission] = useState('granted');

  const load = useCallback(async (page = 1) => {
    setState((s) => ({ ...s, loading: page === 1 && !s.items.length, loadingMore: page > 1, error: null }));
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (filter === 'unread') params.set('unread', 'true');
    try {
      const { data, fromCache } = await getWithCache(`/notifications?${params}`);
      setState((s) => ({
        items: page === 1 ? data.notifications || [] : [...s.items, ...(data.notifications || [])],
        page: data.pagination?.current || page,
        pages: data.pagination?.pages || 1,
        loading: false,
        loadingMore: false,
        error: null,
        fromCache
      }));
      if (typeof data.unreadCount === 'number' && !fromCache) setUnreadCount(data.unreadCount);
    } catch (error) {
      setState((s) => ({ ...s, loading: false, loadingMore: false, error }));
    }
  }, [filter, setUnreadCount]);

  useEffect(() => { load(1); }, [load]);
  useEffect(() => {
    getPushPermission().then(setPermission);
    const onResume = () => { load(1); getPushPermission().then(setPermission); };
    window.addEventListener('app:resume', onResume);
    return () => window.removeEventListener('app:resume', onResume);
  }, [load]);

  const open = async (n) => {
    if (!n.isRead) {
      setState((s) => ({ ...s, items: s.items.map((x) => (x._id === n._id ? { ...x, isRead: true } : x)) }));
      setUnreadCount((c) => Math.max(0, c - 1));
      api.put(`/notifications/${n._id}/read`).then(() => refreshUnread(), () => refreshUnread());
    }
    onOpen?.({ link: n.link, relatedType: n.relatedEntity?.type, relatedId: n.relatedEntity?.id }, { refresh: false });
  };

  const markAll = async () => {
    setState((s) => ({ ...s, items: s.items.map((x) => ({ ...x, isRead: true })) }));
    setUnreadCount(0);
    try {
      await api.put('/notifications/read-all');
    } catch {
      refreshUnread();
    }
  };

  return (
    <div>
      <PageHeader
        title="Notifications"
        subtitle={unreadCount ? `${unreadCount} unread` : 'All caught up'}
        right={(
          <div className="flex items-center">
            {unreadCount > 0 && (
              <button type="button" onClick={markAll} className="rounded-full p-2 text-primary-600 active:bg-gray-100" aria-label="Mark all as read">
                <CheckCheck className="h-5 w-5" />
              </button>
            )}
            <RefreshButton onClick={() => load(1)} loading={state.loading} />
          </div>
        )}
      />

      <div className="px-4 pt-3">
        {isNative && permission !== 'granted' && (
          <div className="mb-3 flex gap-3 rounded-2xl bg-amber-50 p-3.5 text-sm text-amber-900">
            <BellOff className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              <b>Phone notifications are off.</b> To get alerts for new jobs and status changes, open
              Settings → Apps → NG Placements → Notifications and turn them on.
            </p>
          </div>
        )}

        <div className="mb-3 flex gap-2">
          {['all', 'unread'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-semibold capitalize ring-1 ${filter === f ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-gray-700 ring-gray-200'}`}
            >
              {f}
            </button>
          ))}
        </div>

        <CachedNotice show={state.fromCache} />
        {state.error && !state.items.length ? <ErrorState error={state.error} onRetry={() => load(1)} />
          : state.loading ? <Skeleton rows={5} />
            : state.items.length === 0 ? (
              <EmptyState icon={Bell} title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'} text="New jobs and updates on your applications will show up here." />
            ) : (
              <div className="card divide-y divide-gray-50 overflow-hidden">
                {state.items.map((n) => {
                  const { Icon, tone } = iconFor(n.type);
                  return (
                    <button key={n._id} type="button" onClick={() => open(n)} className={`flex w-full items-start gap-3 p-3.5 text-left active:bg-gray-50 ${n.isRead ? '' : 'bg-primary-50/40'}`}>
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon className="h-[18px] w-[18px]" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2">
                          <p className={`flex-1 text-sm ${n.isRead ? 'font-medium text-gray-700' : 'font-bold text-gray-900'}`}>{n.title}</p>
                          {!n.isRead && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />}
                        </div>
                        <p className="mt-0.5 line-clamp-3 text-[13px] text-gray-600">{n.message}</p>
                        <p className="mt-1 text-[11px] text-gray-400">{timeAgo(n.createdAt)}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
        {state.page < state.pages && !state.loading && (
          <button type="button" className="btn-secondary mt-3 w-full" disabled={state.loadingMore} onClick={() => load(state.page + 1)}>
            {state.loadingMore ? <Spinner /> : 'Load more'}
          </button>
        )}
      </div>
    </div>
  );
}
