import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Users } from 'lucide-react';
import { notificationAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import AnnouncementFeed from '../../components/common/AnnouncementFeed';

const PREVIEW_NAMES = 3;

// PoCs don't get their own notification copies, so "seen" is tracked per browser.
const MAX_SEEN_IDS = 300;
const seenKey = (userId) => `poc-announcements-seen:${userId}`;
const readSeenIds = (userId) => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(seenKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const addSeenId = (userId, id) => {
  const ids = readSeenIds(userId).filter((seenId) => seenId !== id);
  ids.push(id);
  try {
    window.localStorage.setItem(seenKey(userId), JSON.stringify(ids.slice(-MAX_SEEN_IDS)));
  } catch {
    // Storage full or blocked: the row just shows as new again next time.
  }
};

const StudentRecipients = ({ students }) => {
  const [open, setOpen] = useState(false);
  if (!students?.length) return null;

  const preview = students.slice(0, PREVIEW_NAMES).map((student) => student.name).join(', ');
  const remaining = students.length - PREVIEW_NAMES;

  return (
    <div className="mt-2.5 rounded-lg border border-gray-100 bg-gray-50/80 px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left text-xs text-gray-600"
      >
        <Users size={14} className="shrink-0 text-primary-600" />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-bold text-gray-800">
            Sent to {students.length} of your student{students.length === 1 ? '' : 's'}
          </span>
          {!open && <span className="text-gray-500"> · {preview}{remaining > 0 ? ` +${remaining} more` : ''}</span>}
        </span>
        <ChevronDown size={14} className={`shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {students.map((student) => (
            <li key={student._id}>
              <Link
                to={`/campus-poc/students/${student._id}`}
                className="inline-block rounded-full border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:border-primary-300 hover:text-primary-700"
              >
                {student.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const CampusJobAnnouncements = () => {
  const { user } = useAuth();
  const userId = user?._id || user?.id || 'me';
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchAnnouncements = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await notificationAPI.getCampusJobAnnouncements();
      const seenIds = new Set(readSeenIds(userId));
      const items = (response.data.announcements || [])
        .map((announcement) => ({ ...announcement, isUnread: !seenIds.has(announcement._id) }))
        .sort((a, b) => (Number(b.isUnread) - Number(a.isUnread)) || (new Date(b.createdAt) - new Date(a.createdAt)));
      setAnnouncements(items);
    } catch (fetchError) {
      console.error('Error fetching campus announcements:', fetchError);
      setError(fetchError.response?.data?.message || 'Unable to load placement announcements.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchAnnouncements();
  }, [fetchAnnouncements]);

  const markSeen = useCallback((item) => {
    addSeenId(userId, item._id);
    setAnnouncements((current) => current.map((announcement) => (
      announcement._id === item._id ? { ...announcement, isUnread: false } : announcement
    )));
  }, [userId]);

  return (
    <AnnouncementFeed
      items={announcements}
      loading={loading}
      error={error}
      onRetry={fetchAnnouncements}
      onSeen={markSeen}
      renderExtra={(item) => <StudentRecipients students={item.students} />}
      subtitle="Coordinator updates sent to students from your campuses"
    />
  );
};

export default CampusJobAnnouncements;
