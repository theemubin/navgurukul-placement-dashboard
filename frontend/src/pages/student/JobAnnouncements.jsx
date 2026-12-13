import { useCallback, useEffect, useState } from 'react';
import { notificationAPI } from '../../services/api';
import AnnouncementFeed from '../../components/common/AnnouncementFeed';

// Unread first, then newest. The order is fixed at load so rows don't jump when marked read.
const orderAnnouncements = (notifications) => notifications
  .map((notification) => ({ ...notification, isUnread: !notification.isRead }))
  .sort((a, b) => (Number(b.isUnread) - Number(a.isUnread)) || (new Date(b.createdAt) - new Date(a.createdAt)));

const JobAnnouncements = () => {
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchAnnouncements = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await notificationAPI.getJobAnnouncements();
      setAnnouncements(orderAnnouncements(response.data.notifications || []));
    } catch (fetchError) {
      console.error('Error fetching job announcements:', fetchError);
      setError(fetchError.response?.data?.message || 'Unable to load placement announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAnnouncements();
  }, [fetchAnnouncements]);

  const markSeen = useCallback(async (item) => {
    try {
      await notificationAPI.markAsRead(item._id);
      setAnnouncements((current) => current.map((announcement) => (
        announcement._id === item._id ? { ...announcement, isRead: true, isUnread: false } : announcement
      )));
    } catch (markError) {
      console.error('Error marking announcement as read:', markError);
    }
  }, []);

  return (
    <AnnouncementFeed
      items={announcements}
      loading={loading}
      error={error}
      onRetry={fetchAnnouncements}
      onSeen={markSeen}
    />
  );
};

export default JobAnnouncements;
