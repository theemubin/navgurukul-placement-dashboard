import { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, Search, X } from 'lucide-react';
import { getWithCache } from '../lib/api';
import { useApi } from '../lib/useApi';
import { useAppState } from '../lib/appState';
import JobCard from '../components/JobCard';
import { CachedNotice, EmptyState, ErrorState, PageHeader, RefreshButton, Skeleton, Spinner } from '../components/ui';

const FILTERS = [
  { id: 'all', label: 'All', jobType: '' },
  { id: 'jobs', label: 'Jobs', jobType: 'full_time,part_time,contract' },
  { id: 'internship', label: 'Internships', jobType: 'internship' },
  { id: 'paid_project', label: 'Paid projects', jobType: 'paid_project' }
];
const PAGE_SIZE = 15;

export default function Jobs() {
  const { statusLabel } = useAppState();
  const [filter, setFilter] = useState(() => sessionStorage.getItem('jobs:filter') || 'all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ jobs: [], page: 1, pages: 1, total: 0, loading: true, loadingMore: false, error: null, fromCache: false });
  const timer = useRef();
  const requestId = useRef(0);

  // My applications, to mark jobs I already applied to
  const apps = useApi('/applications?page=1&limit=100');
  const appByJob = useMemo(() => {
    const map = new Map();
    (apps.data?.applications || []).forEach((a) => a.job?._id && map.set(a.job._id, a));
    return map;
  }, [apps.data]);

  const load = async (page = 1) => {
    const id = ++requestId.current;
    const jobType = FILTERS.find((f) => f.id === filter)?.jobType;
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), summary: 'lite' });
    if (jobType) params.set('jobType', jobType);
    if (query) params.set('search', query);
    setState((s) => ({ ...s, loading: page === 1, loadingMore: page > 1, error: null }));
    try {
      const { data, fromCache } = await getWithCache(`/jobs?${params}`);
      if (id !== requestId.current) return;
      setState((s) => ({
        jobs: page === 1 ? (data.jobs || []) : [...s.jobs, ...(data.jobs || [])],
        page: data.pagination?.current || page,
        pages: data.pagination?.pages || 1,
        total: data.pagination?.total || 0,
        loading: false,
        loadingMore: false,
        error: null,
        fromCache
      }));
    } catch (error) {
      if (id === requestId.current) setState((s) => ({ ...s, loading: false, loadingMore: false, error }));
    }
  };

  useEffect(() => {
    sessionStorage.setItem('jobs:filter', filter);
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, query]);

  const onSearch = (value) => {
    setSearch(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setQuery(value.trim()), 400);
  };

  return (
    <div>
      <PageHeader
        title="Open jobs"
        subtitle={state.loading ? 'Loading…' : `${state.total} open for you`}
        right={<RefreshButton onClick={() => { load(1); apps.reload(); }} loading={state.loading} />}
      />
      <div className="sticky top-[calc(var(--safe-top)+56px)] z-20 space-y-3 bg-[#f5f7fb] px-4 pb-3 pt-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            className="input pl-9 pr-9"
            placeholder="Search title, company, location"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            enterKeyHint="search"
          />
          {search && (
            <button type="button" aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 p-1" onClick={() => onSearch('')}>
              <X className="h-4 w-4 text-gray-400" />
            </button>
          )}
        </div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1 ${filter === f.id ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-gray-700 ring-gray-200'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4">
        <CachedNotice show={state.fromCache} />
        {state.error && !state.jobs.length ? <ErrorState error={state.error} onRetry={() => load(1)} />
          : state.loading ? <Skeleton rows={4} />
            : state.jobs.length === 0 ? (
              <EmptyState
                icon={Briefcase}
                title={query ? 'No jobs match your search' : 'No open jobs right now'}
                text="You will get a notification as soon as a new job is posted."
              />
            ) : (
              <div className="space-y-3">
                {state.jobs.map((job) => (
                  <JobCard key={job._id} job={job} application={appByJob.get(job._id)} statusLabel={statusLabel} />
                ))}
                {state.page < state.pages && (
                  <button type="button" className="btn-secondary w-full" disabled={state.loadingMore} onClick={() => load(state.page + 1)}>
                    {state.loadingMore ? <Spinner /> : 'Load more'}
                  </button>
                )}
              </div>
            )}
      </div>
    </div>
  );
}
