/**
 * Re-derives each student's studentProfile.currentStatus from the raw Ghar status stored at
 * studentProfile.externalData.ghar.currentStatus.value, using the fixed status matcher.
 *
 * Before the fix, Ghar statuses such as "In active", "Not active", "Not placed" and
 * "Completed-Opted out for placement" were saved as Active or Placed, and "Long Leave" was ignored.
 *
 * This only corrects currentStatus. It never changes isActive (login access). Students whose login
 * is enabled but whose corrected status is not Active are listed for manual review.
 *
 * Usage (dry run is the default):
 *   node scripts/recheck-student-status-from-ghar.js
 *   node scripts/recheck-student-status-from-ghar.js --apply
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const User = require('../models/User');

const apply = process.argv.includes('--apply');

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/placement_dashboard');
  console.log(apply ? 'Applying changes.' : 'Dry run: no changes will be written. Pass --apply to write.');

  const students = await User.find({
    role: 'student',
    'studentProfile.externalData.ghar.currentStatus.value': { $exists: true, $nin: [null, ''] }
  })
    .select('_id firstName lastName email isActive studentProfile.currentStatus studentProfile.externalData.ghar.currentStatus')
    .lean();

  const changes = [];
  const unrecognised = new Map();

  students.forEach((student) => {
    const raw = String(student.studentProfile.externalData.ghar.currentStatus.value).trim();
    const corrected = User.normalizeStudentPlacementStatus(raw);
    if (!corrected) {
      unrecognised.set(raw, (unrecognised.get(raw) || 0) + 1);
      return;
    }
    const current = student.studentProfile?.currentStatus || '';
    if (corrected !== current) changes.push({ student, raw, from: current, to: corrected });
  });

  const summary = new Map();
  changes.forEach(({ from, to }) => {
    const key = `${from || '(empty)'} -> ${to}`;
    summary.set(key, (summary.get(key) || 0) + 1);
  });

  console.log(`Students with a Ghar status: ${students.length}`);
  console.log(`Statuses to correct: ${changes.length}`);
  [...summary.entries()].sort((a, b) => b[1] - a[1]).forEach(([key, count]) => console.log(`  ${key}: ${count}`));

  if (unrecognised.size > 0) {
    console.log('Ghar statuses the matcher does not recognise (left unchanged):');
    [...unrecognised.entries()].sort((a, b) => b[1] - a[1]).forEach(([raw, count]) => console.log(`  "${raw}": ${count}`));
  }

  const loginReview = changes.filter(({ student, to }) => student.isActive && to !== 'Active');
  if (loginReview.length > 0) {
    console.log(`Login still enabled, corrected status is not Active (review manually, isActive is NOT changed): ${loginReview.length}`);
    loginReview.forEach(({ student, to }) => {
      console.log(`  ${student._id}  ${student.firstName || ''} ${student.lastName || ''}  ->  ${to}`);
    });
  }

  if (apply && changes.length > 0) {
    const result = await User.bulkWrite(changes.map(({ student, to }) => ({
      updateOne: {
        filter: { _id: student._id },
        update: { $set: { 'studentProfile.currentStatus': to } }
      }
    })), { ordered: false });
    console.log(`Updated ${result.modifiedCount} students.`);
  }

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error('Status recheck failed:', error);
  await mongoose.disconnect();
  process.exit(1);
});
