/**
 * Restores the Campus PoC's rejection reason on applications where it was overwritten.
 *
 * Before the fix, rejecting an interest request did not update the student's application.
 * A background job then marked the application rejected with
 * "PoC has not approved before deadline (reconciled)", hiding the reason the PoC actually gave.
 *
 * For each interest request rejected by a person (reviewedBy is set) whose application shows the
 * deadline text while the PoC gave a different reason, this sets the application's feedback and
 * statusComment to the PoC's reason and fixes the matching status-history entry.
 *
 * Only ids and counts are printed, never student details.
 *
 * Usage (dry run is the default):
 *   node scripts/repair-interest-rejection-reasons.js
 *   node scripts/repair-interest-rejection-reasons.js --apply
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const InterestRequest = require('../models/InterestRequest');
const Application = require('../models/Application');

const apply = process.argv.includes('--apply');
const DEADLINE_TEXT = /before deadline/i;

const run = async () => {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/placement_dashboard');
  console.log(apply ? 'Applying changes.' : 'Dry run: no changes will be written. Pass --apply to write.');

  const requests = await InterestRequest.find({
    status: 'rejected',
    reviewedBy: { $exists: true, $ne: null },
    rejectionReason: { $exists: true, $nin: [null, ''] }
  }).select('student job rejectionReason reviewedBy reviewedAt').lean();

  let candidates = 0;
  let fixed = 0;
  for (const request of requests) {
    if (DEADLINE_TEXT.test(request.rejectionReason)) continue; // the PoC's own reason was the deadline

    const app = await Application.findOne({ student: request.student, job: request.job });
    if (!app || app.status !== 'rejected' || !DEADLINE_TEXT.test(app.feedback || '')) continue;

    candidates++;
    console.log(`- application ${app._id} (interest request ${request._id}): restore PoC reason (${request.rejectionReason.length} chars)`);
    if (!apply) continue;

    app.feedback = request.rejectionReason;
    app.statusComment = request.rejectionReason;
    const entry = [...app.statusHistory].reverse().find(h => h.status === 'rejected' && DEADLINE_TEXT.test(h.comment || ''));
    if (entry) {
      entry.comment = request.rejectionReason;
      entry.changedBy = request.reviewedBy;
      if (request.reviewedAt) entry.changedAt = request.reviewedAt;
    }
    await app.save();
    fixed++;
  }

  console.log(`\nApplications with the wrong reason: ${candidates}`);
  console.log(apply ? `Fixed: ${fixed}` : 'Nothing written (dry run).');
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error('Repair failed:', err.message);
  await mongoose.disconnect();
  process.exit(1);
});
