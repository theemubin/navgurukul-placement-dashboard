const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Application = require('../models/Application');
const Job = require('../models/Job');

// Announcements for these jobs drop off the dashboard feeds (they stay on the Notifications page).
const FINISHED_JOB_STATUSES = ['closed', 'filled'];

// Same rule the coordinator "Send message" flow uses to pick recipients.
const INACTIVE_APPLICATION_STATUSES = ['rejected', 'withdrawn'];

/**
 * Announcements are stored as one notification per student. Copies of a single send share
 * metadata.announcementId; older sends (before that field existed) are grouped by job, author and text.
 */
const announcementKey = (notification) => {
  const announcementId = notification.metadata?.announcementId;
  if (announcementId) return `id:${announcementId}`;
  return `legacy:${notification.relatedEntity?.id}|${notification.metadata?.announcedBy || ''}|${notification.message}`;
};

/**
 * Give a student every announcement already made for the jobs they are actively applied to,
 * so students who apply after an announcement still see it. Safe to call repeatedly.
 *
 * @param {string|ObjectId} studentId
 * @param {{ jobIds?: Array<string|ObjectId> }} [options] limit the sync to these jobs
 * @returns {Promise<number>} number of announcements copied to the student
 */
const syncJobAnnouncementsForStudent = async (studentId, { jobIds } = {}) => {
  const applicationQuery = {
    student: studentId,
    status: { $nin: INACTIVE_APPLICATION_STATUSES }
  };
  if (jobIds?.length) applicationQuery.job = { $in: jobIds };

  const activeJobIds = await Application.distinct('job', applicationQuery);
  if (activeJobIds.length === 0) return 0;

  const [jobAnnouncements, studentAnnouncements] = await Promise.all([
    Notification.find({
      type: 'job_announcement',
      'relatedEntity.type': 'job',
      'relatedEntity.id': { $in: activeJobIds }
    })
      .select('title message link relatedEntity metadata createdAt')
      .sort({ createdAt: 1 })
      .lean(),
    Notification.find({
      recipient: studentId,
      type: 'job_announcement',
      'relatedEntity.id': { $in: activeJobIds }
    })
      .select('message relatedEntity metadata')
      .lean()
  ]);

  const alreadyReceived = new Set(studentAnnouncements.map(announcementKey));
  const missing = new Map();
  jobAnnouncements.forEach((announcement) => {
    const key = announcementKey(announcement);
    if (!alreadyReceived.has(key) && !missing.has(key)) missing.set(key, announcement);
  });

  if (missing.size === 0) return 0;

  await Notification.insertMany([...missing.values()].map((announcement) => ({
    recipient: studentId,
    type: 'job_announcement',
    title: announcement.title,
    message: announcement.message,
    link: announcement.link,
    relatedEntity: announcement.relatedEntity,
    metadata: announcement.metadata,
    // Keep the original announcement time so the student sees when it was posted.
    createdAt: announcement.createdAt
  })));

  return missing.size;
};

/** Same as syncJobAnnouncementsForStudent, but never throws: a failed sync must not break the caller. */
const syncJobAnnouncementsSafely = async (studentId, options) => {
  try {
    return await syncJobAnnouncementsForStudent(studentId, options);
  } catch (error) {
    console.error('Failed to sync job announcements for student:', error);
    return 0;
  }
};

const newAnnouncementId = () => new mongoose.Types.ObjectId();

/** Current status of each job, as a Map of jobId string -> status. */
const getJobStatuses = async (jobIds) => {
  if (!jobIds?.length) return new Map();
  const jobs = await Job.find({ _id: { $in: jobIds } }).select('status').lean();
  return new Map(jobs.map((job) => [job._id.toString(), job.status]));
};

const isFinishedJobStatus = (status) => FINISHED_JOB_STATUSES.includes(status);

module.exports = {
  FINISHED_JOB_STATUSES,
  announcementKey,
  getJobStatuses,
  isFinishedJobStatus,
  syncJobAnnouncementsForStudent,
  syncJobAnnouncementsSafely,
  newAnnouncementId
};
