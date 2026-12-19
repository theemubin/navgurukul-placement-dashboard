import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Ban, CalendarDays, Check, CheckCheck, Megaphone, RefreshCw, UserRound } from 'lucide-react';
import { formatDisplayDateTime } from '../../utils/dateFormat';

const COLLAPSED_COUNT = 3;

const formatDateLabel = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : formatDisplayDateTime(date);
};

const AnnouncementMessage = ({ id, message }) => {
  const textRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || expanded) return undefined;

    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [message, expanded]);

  const textId = `announcement-message-${id}`;

  return (
    <div>
      <p
        id={textId}
        ref={textRef}
        className={`whitespace-pre-line break-words text-sm leading-relaxed text-gray-700 ${expanded ? '' : 'line-clamp-2'}`}
      >
        {message}
      </p>
      {(overflowing || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={textId}
          className="mt-1 text-xs font-bold text-primary-700 hover:text-primary-800 hover:underline"
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
};

const FINISHED_JOB_LABELS = {
  closed: 'Job cancelled',
  filled: 'Positions filled',
  closed_no_applications: 'Closed - no applications',
  closed_no_selection: 'Closed - no selection'
};

const AnnouncementRow = ({ item, onMarkRead, renderExtra }) => {
  const metadata = item.metadata || {};
  const rawJobStatus = item.liveJobStatus || metadata.jobStatus;
  const finishedLabel = FINISHED_JOB_LABELS[rawJobStatus];
  const jobStatus = finishedLabel || rawJobStatus?.replace(/_/g, ' ');
  const [marking, setMarking] = useState(false);

  const markRead = async () => {
    setMarking(true);
    try {
      await onMarkRead(item);
    } finally {
      setMarking(false);
    }
  };

  return (
    <li
      className={`relative px-4 py-3.5 sm:px-5 ${item.isUnread ? 'bg-primary-50/50' : ''}`}
    >
      {item.isUnread && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-primary-500" />}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {item.isUnread && (
              <span className="rounded-full bg-primary-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                New
              </span>
            )}
            <span className="text-sm font-extrabold text-gray-900">{metadata.companyName || 'Company'}</span>
            <span className="text-gray-300" aria-hidden="true">/</span>
            <span className="text-sm font-bold text-primary-800">{metadata.jobTitle || item.title}</span>
            {jobStatus && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold capitalize ${
                  finishedLabel ? 'bg-red-100 text-red-700' : 'bg-primary-100 text-primary-700'
                }`}
              >
                {jobStatus}
              </span>
            )}
          </div>
          {finishedLabel && (
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-700">
              <Ban size={13} aria-hidden="true" />
              This job is no longer accepting applications.
            </p>
          )}
          <AnnouncementMessage id={item._id} message={item.message} />
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-gray-500">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays size={13} className="text-primary-600" />
              {formatDateLabel(item.createdAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <UserRound size={13} className="text-primary-600" />
              {metadata.announcedBy || 'Placement Team'}
            </span>
          </div>
          {renderExtra?.(item)}
        </div>
        <div className="flex shrink-0 flex-row gap-2 self-start sm:flex-col sm:items-stretch">
          {item.link && (
            <Link
              to={item.link}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-white px-3 py-1.5 text-xs font-bold text-primary-700 transition hover:border-primary-300 hover:bg-primary-50"
            >
              {item.linkLabel || 'View job'}
              <ArrowUpRight size={14} />
            </Link>
          )}
          {item.isUnread && onMarkRead && (
            <button
              type="button"
              onClick={markRead}
              disabled={marking}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 disabled:opacity-60"
            >
              <Check size={14} />
              Mark as read
            </button>
          )}
        </div>
      </div>
    </li>
  );
};

/**
 * Stacked list of placement announcements, unread first. Shows three, with "Show all" for the rest.
 *
 * items: [{ _id, title, message, link, linkLabel?, metadata, createdAt, isUnread }]
 * onMarkRead(item) / onMarkAllRead(): optional; show "Mark as read" and "Mark all as read".
 * renderExtra(item): optional, extra content under a row (e.g. which students received it).
 */
const AnnouncementFeed = ({
  items,
  loading,
  error,
  onRetry,
  onMarkRead,
  onMarkAllRead,
  renderExtra,
  title = 'Placement announcements',
  subtitle = 'Updates from your placement team',
  hideWhenEmpty = true,
  emptyMessage = 'No announcements yet.'
}) => {
  const [showAll, setShowAll] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  if (loading && items.length === 0) {
    return <div className="h-28 animate-pulse rounded-2xl border border-primary-100 bg-primary-50/60" aria-label="Loading announcements" />;
  }

  if (error) {
    return (
      <div role="alert" className="flex items-center justify-between gap-4 rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
        <span>{error}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold hover:bg-red-100"
          >
            <RefreshCw size={14} />
            Retry
          </button>
        )}
      </div>
    );
  }

  if (items.length === 0 && hideWhenEmpty) return null;

  const unreadCount = items.filter((item) => item.isUnread).length;
  const visibleItems = showAll ? items : items.slice(0, COLLAPSED_COUNT);
  const hiddenCount = items.length - COLLAPSED_COUNT;

  return (
    <section aria-label={title} className="overflow-hidden rounded-2xl border border-primary-100 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-primary-100/80 bg-gradient-to-r from-primary-50 via-white to-indigo-50 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm shadow-primary-600/20">
            <Megaphone size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-gray-900">{title}</h2>
            <p className="text-xs font-medium text-gray-500">{subtitle}</p>
          </div>
        </div>
        {unreadCount > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="rounded-full bg-primary-600 px-2.5 py-1 text-[11px] font-bold text-white">
              {unreadCount} new
            </span>
            {onMarkAllRead && (
              <button
                type="button"
                disabled={markingAll}
                onClick={async () => {
                  setMarkingAll(true);
                  try {
                    await onMarkAllRead();
                  } finally {
                    setMarkingAll(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-primary-700 hover:bg-primary-100 disabled:opacity-60"
              >
                <CheckCheck size={14} />
                <span className="hidden sm:inline">Mark all as read</span>
                <span className="sm:hidden">All read</span>
              </button>
            )}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-gray-500">{emptyMessage}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {visibleItems.map((item) => (
            <AnnouncementRow key={item._id} item={item} onMarkRead={onMarkRead} renderExtra={renderExtra} />
          ))}
        </ul>
      )}

      {hiddenCount > 0 && (
        <div className="border-t border-gray-100 px-4 py-2 text-center sm:px-5">
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            aria-expanded={showAll}
            className="text-xs font-bold text-primary-700 hover:text-primary-800 hover:underline"
          >
            {showAll ? 'Show fewer' : `Show all (${items.length})`}
          </button>
        </div>
      )}
    </section>
  );
};

export default AnnouncementFeed;
