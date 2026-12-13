const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const { syncJobAnnouncementsSafely } = require('../services/jobAnnouncementService');
const { auth, authorize } = require('../middleware/auth');
const User = require('../models/User');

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
    const { unread, type } = req.query;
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
    }

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Notification.countDocuments(query),
      Notification.countDocuments({
        recipient: req.userId,
        isRead: false
      })
    ]);

    res.json({
      notifications,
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

    // Each student holds their own copy; collapse the copies back into one row per announcement.
    const grouped = await Notification.aggregate([
      { $match: { type: 'job_announcement', recipient: { $in: students.map((student) => student._id) } } },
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

    res.json({
      announcements: grouped.map((announcement) => ({
        _id: announcement._id,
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
    await Notification.updateMany(
      { recipient: req.userId, isRead: false },
      { isRead: true, readAt: new Date() }
    );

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

module.exports = router;
