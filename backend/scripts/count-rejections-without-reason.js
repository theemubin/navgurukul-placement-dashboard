/**
 * Read-only: counts rejected applications that have no reason anywhere
 * (not in feedback, statusComment, or the latest "rejected" status-history entry).
 * Prints counts only, never student details. Writes nothing.
 *
 * Usage: node scripts/count-rejections-without-reason.js
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

const isEmpty = (value) => value == null || String(value).trim() === '';
const lastRejected = (application) =>
  [...(application.statusHistory || [])].reverse().find((entry) => entry.status === 'rejected');

const run = async () => {
  if (isEmpty(process.env.MONGODB_URI)) throw new Error('MONGODB_URI is not set in backend/.env');
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const applications = await db.collection('applications')
    .find({ status: 'rejected' })
    .project({ feedback: 1, statusComment: 1, statusHistory: 1, job: 1, updatedAt: 1 })
    .toArray();

  const withoutReason = applications.filter((application) => {
    const entry = lastRejected(application);
    return isEmpty(application.feedback) && isEmpty(application.statusComment) && isEmpty(entry && entry.comment);
  });

  const jobIds = [...new Set(withoutReason.map((a) => String(a.job)))].map((id) => new mongoose.Types.ObjectId(id));
  const jobs = await db.collection('jobs').find({ _id: { $in: jobIds } }).project({ coordinator: 1 }).toArray();
  const jobsWithCoordinator = new Set(jobs.filter((job) => job.coordinator).map((job) => String(job._id)));
  const coordinators = new Set(jobs.filter((job) => job.coordinator).map((job) => String(job.coordinator)));

  const byMonth = {};
  withoutReason.forEach((application) => {
    const entry = lastRejected(application);
    const month = new Date((entry && entry.changedAt) || application.updatedAt).toISOString().slice(0, 7);
    byMonth[month] = (byMonth[month] || 0) + 1;
  });

  console.log('Database:', db.databaseName);
  console.log('Rejected applications:            ', applications.length);
  console.log('With no reason anywhere:          ', withoutReason.length);
  console.log('  on jobs that have a coordinator:', withoutReason.filter((a) => jobsWithCoordinator.has(String(a.job))).length);
  console.log('  across jobs:                    ', jobs.length);
  console.log('  coordinators involved:          ', coordinators.size);
  console.log('By month rejected:');
  Object.entries(byMonth).sort().forEach(([month, count]) => console.log(`  ${month}: ${count}`));
};

run()
  .then(() => process.exit(0))
  .catch((error) => { console.error('Error:', error.message); process.exit(1); });
