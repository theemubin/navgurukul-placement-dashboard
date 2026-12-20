const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const {
  FINISHED_JOB_STATUSES,
  getJobStatuses,
  syncJobAnnouncementsSafely
} = require('../services/jobAnnouncementService');
const { auth, authorize } = require('../middleware/auth');
const User = require('../models/User');
const Job = require('../models/Job');
const AnnouncementRead = require('../models/AnnouncementRead');
const pushService = require('../services/pushService');

// Excludes announcements whose job is closed or filled (used by the dashboard feeds).
const finishedJobIdsAmong = async (jobIds) => (jobIds.length
  ? Job.distinct('_id', { _id: { $in: jobIds }, status: { $in: FINISHED_JOB_STATUSES } })
  : []);

/**
 * @swagger
 * tags:
 *   name: Notifications
 *   description: User notifications
 */

// Get user's notifications
/**
 * @swagger
 * /api/notifications:
 *   get:
 *     summary: Get user's notifications
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: unread
 *         schema:
 *           type: string
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: List of notifications
 */
router.get('/', auth, async (req, res) => {
  try {
    const { unread, type, activeJobsOnly } = req.query;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    let query = { recipient: req.userId };

    if (unread === 'true') {
      query.isRead = false;
    }
    if (typeof type === 'string' && type) {
      if (!Notification.schema.path('type').enumValues.includes(type)) {
        return res.status(400).json({ message: 'Invalid notification type' });
      }
      query.type = type;
      // Students who applied after an announcement was sent still get it.
      if (type === 'job_announcement' && req.user?.role === 'student') {
        await syncJobAnnouncementsSafely(req.userId);
      }
      if (type === 'job_announcement' && activeJobsOnly === 'true') {
        const jobIds = await Notification.distinct('relatedEntity.id', query);
        const finishedJobIds = await finishedJobIdsAmong(jobIds.filter(Boolean));
        if (finishedJobIds.length) query['relatedEntity.id'] = { $nin: finishedJobIds };
      }
    }

    const [notificationDocs, total, unreadCount, typeUnreadCount] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Notification.countDocuments(query),
      Notification.countDocuments({
        recipient: req.userId,
        isRead: false
      }),
      query.type ? Notification.countDocuments({ ...query, isRead: false }) : null
    ]);

    let notifications = notificationDocs;
    if (type === 'job_announcement') {
      // metadata.jobStatus is a snapshot from send time; also return the job's status now.
      const statuses = await getJobStatuses([
        ...new Set(notificationDocs.map((n) => n.relatedEntity?.id?.toString()).filter(Boolean))
      ]);
      notifications = notificationDocs.map((n) => ({
        ...n,
        liveJobStatus: statuses.get(n.relatedEntity?.id?.toString()) || null
      }));
    }

    res.json({
      notifications,
      typeUnreadCount,
      unreadCount,
      pagination: {
        current: page,
        pages: Math.ceil(total / limit),
        total
      }
    });
  } catch (error) {
    console.error('Get notifications error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/notifications/job-announcements/campus/read:
 *   put:
 *     summary: Mark campus job announcements as read for the current Campus PoC
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 */
router.put('/job-announcements/campus/read', auth, authorize('campus_poc'), async (req, res) => {
  try {
    const keys = Array.isArray(req.body?.announcementIds)
      ? [...new Set(req.body.announcementIds.filter((key) => typeof key === 'string' && key && key.length <= 2000))].slice(0, 100)
      : [];
    if (keys.length === 0) return res.status(400).json({ message: 'announcementIds is required' });

    const now = new Date();
    await AnnouncementRead.bulkWrite(keys.map((announcementKey) => ({
      updateOne: {
        filter: { user: req.userId, announcementKey },
        update: { $setOnInsert: { user: req.userId, announcementKey, readAt: now } },
        upsert: true
      }
    })), { ordered: false });

    res.json({ message: 'Announcements marked as read', count: keys.length });
  } catch (error) {
    console.error('Mark campus announcements read error:', error);
    res.status(500).json({ message: 'Unable to mark announcements as read' });
  }
});

// Get unread count
/**
 * @swagger
 * /api/notifications/unread-count:
 *   get:
 *     summary: Get unread notification count
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Unread count
 */
/**
 * @swagger
 * /api/notifications/job-announcements/campus:
 *   get:
 *     summary: Job announcements that reached students of the Campus PoC's campuses
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 */
router.get('/job-announcements/campus', auth, authorize('campus_poc'), async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const campusIds = [...new Set([
      ...(req.user.managedCampuses || []).map((id) => id.toString()),
      ...(req.user.campus ? [req.user.campus.toString()] : [])
    ])];
    if (campusIds.length === 0) return res.json({ announcements: [] });

    const students = await User.find({ role: 'student', campus: { $in: campusIds } })
      .select('_id firstName lastName')
      .lean();
    if (students.length === 0) return res.json({ announcements: [] });

    const studentsById = new Map(students.map((student) => [student._id.toString(), student]));

    const baseMatch = { type: 'job_announcement', recipient: { $in: students.map((student) => student._id) } };
    // Closed/filled jobs stay in the feed (shown with their status) unless the caller opts out.
    if (req.query.activeJobsOnly === 'true') {
      const jobIds = await Notification.distinct('relatedEntity.id', baseMatch);
      const finishedJobIds = await finishedJobIdsAmong(jobIds.filter(Boolean));
      if (finishedJobIds.length) baseMatch['relatedEntity.id'] = { $nin: finishedJobIds };
    }

    // Each student holds their own copy; collapse the copies back into one row per announcement.
    const grouped = await Notification.aggregate([
      { $match: baseMatch },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: {
            $ifNull: [
              { $toString: '$metadata.announcementId' },
              {
                $concat: [
                  { $toString: '$relatedEntity.id' }, '|',
                  { $ifNull: ['$metadata.announcedBy', ''] }, '|',
                  '$message'
                ]
              }
            ]
          },
          title: { $first: '$title' },
          message: { $first: '$message' },
          jobId: { $first: '$relatedEntity.id' },
          metadata: { $first: '$metadata' },
          createdAt: { $min: '$createdAt' },
          recipients: { $addToSet: '$recipient' }
        }
      },
      { $sort: { createdAt: -1 } },
      { $limit: limit }
    ]);

    const [statuses, reads] = await Promise.all([
      getJobStatuses([...new Set(grouped.map((a) => a.jobId?.toString()).filter(Boolean))]),
      AnnouncementRead.find({ user: req.userId, announcementKey: { $in: grouped.map((a) => a._id) } })
        .select('announcementKey')
        .lean()
    ]);
    const readKeys = new Set(reads.map((read) => read.announcementKey));

    res.json({
      announcements: grouped.map((announcement) => ({
        _id: announcement._id,
        isRead: readKeys.has(announcement._id),
        liveJobStatus: statuses.get(announcement.jobId?.toString()) || null,
        title: announcement.title,
        message: announcement.message,
        jobId: announcement.jobId,
        link: announcement.jobId ? `/campus-poc/jobs/${announcement.jobId}` : null,
        metadata: announcement.metadata,
        createdAt: announcement.createdAt,
        students: announcement.recipients
          .map((id) => studentsById.get(id.toString()))
          .filter(Boolean)
          .map((student) => ({
            _id: student._id,
            name: [student.firstName, student.lastName].filter(Boolean).join(' ') || 'Student'
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
      }))
    });
  } catch (error) {
    console.error('Get campus job announcements error:', error);
    res.status(500).json({ message: 'Unable to load placement announcements' });
  }
});

router.get('/unread-count', auth, async (req, res) => {
  try {
    const count = await Notification.countDocuments({
      recipient: req.userId,
      isRead: false
    });

    res.json({ count });
  } catch (error) {
    console.error('Get unread count error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark notification as read
/**
 * @swagger
 * /api/notifications/{id}/read:
 *   put:
 *     summary: Mark a notification as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Notification marked as read
 */
router.put('/:id/read', auth, async (req, res) => {
  try {
    const notification = await Notification.findOne({
      _id: req.params.id,
      recipient: req.userId
    });

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    notification.isRead = true;
    notification.readAt = new Date();
    await notification.save();

    res.json({ message: 'Notification marked as read' });
  } catch (error) {
    console.error('Mark read error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark all notifications as read
/**
 * @swagger
 * /api/notifications/read-all:
 *   put:
 *     summary: Mark all notifications as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: All notifications marked as read
 */
router.put('/read-all', auth, async (req, res) => {
  try {
    const filter = { recipient: req.userId, isRead: false };
    const { type } = req.query;
    if (typeof type === 'string' && type) {
      if (!Notification.schema.path('type').enumValues.includes(type)) {
        return res.status(400).json({ message: 'Invalid notification type' });
      }
      filter.type = type;
    }

    await Notification.updateMany(filter, { isRead: true, readAt: new Date() });

    res.json({ message: 'All notifications marked as read' });
  } catch (error) {
    console.error('Mark all read error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Delete notification
/**
 * @swagger
 * /api/notifications/{id}:
 *   delete:
 *     summary: Delete a notification
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Notification deleted
 */
router.delete('/:id', auth, async (req, res) => {
  try {
    const notification = await Notification.findOneAndDelete({
      _id: req.params.id,
      recipient: req.userId
    });

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    res.json({ message: 'Notification deleted' });
  } catch (error) {
    console.error('Delete notification error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Delete all read notifications
/**
 * @swagger
 * /api/notifications/clear/read:
 *   delete:
 *     summary: Clear all read notifications
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Read notifications cleared
 */
router.delete('/clear/read', auth, async (req, res) => {
  try {
    await Notification.deleteMany({
      recipient: req.userId,
      isRead: true
    });

    res.json({ message: 'Read notifications cleared' });
  } catch (error) {
    console.error('Clear notifications error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// ---------- Phone push (student Android app) ----------

/**
 * @swagger
 * /api/notifications/register-device:
 *   post:
 *     summary: Register this phone for push notifications
 *     description: Called by the Android app after login and whenever Firebase gives it a new token.
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string, description: Firebase Cloud Messaging device token }
 *               platform: { type: string, enum: [android, ios, web] }
 *               appVersion: { type: string }
 *     responses:
 *       200:
 *         description: Device registered
 */
router.post('/register-device', auth, async (req, res) => {
  try {
    const { token, platform, appVersion } = req.body || {};
    if (!pushService.validateToken(token)) {
      return res.status(400).json({ message: 'A valid device token is required' });
    }
    const cleanPlatform = ['android', 'ios', 'web'].includes(platform) ? platform : 'android';
    const cleanVersion = typeof appVersion === 'string' ? appVersion.slice(0, 32) : undefined;

    await pushService.registerDevice(req.userId, token, { platform: cleanPlatform, appVersion: cleanVersion });
    res.json({ message: 'Device registered', pushEnabled: pushService.isEnabled() });
  } catch (error) {
    console.error('Register device error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/notifications/unregister-device:
 *   post:
 *     summary: Stop push notifications to this phone (call on logout)
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string }
 *     responses:
 *       200:
 *         description: Device removed
 */
router.post('/unregister-device', auth, async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!pushService.validateToken(token)) {
      return res.status(400).json({ message: 'A valid device token is required' });
    }
    await pushService.unregisterDevice(req.userId, token);
    res.json({ message: 'Device removed' });
  } catch (error) {
    console.error('Unregister device error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/notifications/test-push:
 *   post:
 *     summary: Send a test push to your own registered phones
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Result of the test send
 *       503:
 *         description: Push notifications are not configured on the server
 */
router.post('/test-push', auth, async (req, res) => {
  try {
    if (!pushService.isEnabled()) {
      return res.status(503).json({ message: 'Push notifications are not configured on the server' });
    }
    const result = await pushService.sendTestPush(req.userId);
    res.json(result);
  } catch (error) {
    console.error('Test push error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
