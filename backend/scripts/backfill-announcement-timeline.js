/**
 * One-time backfill for job announcements sent before announcementId / Job Journey support:
 *   1. gives every legacy announcement (copies grouped by job + author + message) a shared announcementId
 *   2. adds an 'announcement' event to the job's timeline for every announcement that lacks one
 *
 * Safe to re-run. Usage:
 *   node scripts/backfill-announcement-timeline.js --dry-run
 *   node scripts/backfill-announcement-timeline.js
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Job = require('../models/Job');

const dryRun = process.argv.includes('--dry-run');

const assignLegacyIds = async () => {
  const legacy = await Notification.find({
    type: 'job_announcement',
    'metadata.announcementId': { $exists: false }
  }).select('_id message relatedEntity metadata').lean();

  const groups = new Map();
  legacy.forEach((notification) => {
    const key = `${notification.relatedEntity?.id}|${notification.metadata?.announcedBy || ''}|${notification.message}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(notification._id);
  });

  console.log(`Legacy announcements: ${groups.size} (${legacy.length} copies)`);
  if (dryRun) return;

  for (const ids of groups.values()) {
    await Notification.updateMany(
      { _id: { $in: ids } },
      { $set: { 'metadata.announcementId': new mongoose.Types.ObjectId() } }
    );
  }
};

const addTimelineEvents = async () => {
  const announcements = await Notification.aggregate([
    { $match: { type: 'job_announcement', 'metadata.announcementId': { $exists: true } } },
    {
      $group: {
        _id: '$metadata.announcementId',
        jobId: { $first: '$relatedEntity.id' },
        message: { $first: '$message' },
        announcedBy: { $first: '$metadata.announcedBy' },
        createdAt: { $min: '$createdAt' },
        recipientCount: { $sum: 1 }
      }
    }
  ]);

  let added = 0;
  for (const announcement of announcements) {
    if (!announcement.jobId) continue;
    const exists = await Job.exists({
      _id: announcement.jobId,
      timeline: { $elemMatch: { event: 'announcement', 'metadata.announcementId': announcement._id } }
    });
    if (exists) continue;

    added += 1;
    if (dryRun) continue;
    await Job.updateOne({ _id: announcement.jobId }, {
      $push: {
        timeline: {
          event: 'announcement',
          description: announcement.message,
          changedAt: announcement.createdAt,
          metadata: {
            announcementId: announcement._id,
            announcedBy: announcement.announcedBy || 'Placement Team',
            recipientCount: announcement.recipientCount
          }
        }
      }
    });
  }

  console.log(`Timeline events ${dryRun ? 'to add' : 'added'}: ${added}`);
};

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/placement_dashboard');
  console.log(dryRun ? 'Dry run: no changes will be written.' : 'Writing changes.');
  await assignLegacyIds();
  await addTimelineEvents();
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error('Backfill failed:', error);
  await mongoose.disconnect();
  process.exit(1);
});
