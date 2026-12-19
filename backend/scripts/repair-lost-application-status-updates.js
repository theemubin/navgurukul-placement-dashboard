/**
 * Restores application status changes that coordinators made but that were never saved.
 *
 * From 331623f (28 Sep 2026) until the fix, PUT /api/applications/:id/status (the coordinator's
 * Applications page) did not save the application. Each call still created a notification for the
 * student, titled "Application Status Update", with the message
 * "Your application for <job> at <company> has been <status>", at the time the coordinator acted.
 * That title is used by no other code path, so these notifications are the log of the lost changes.
 *
 * For each application, the notifications newer than its last saved status-history entry are the
 * changes that were lost. They are added to the status history with their original date, and the
 * application status is set to the last of them. A change that a later saved update replaced
 * (an older notification) is left alone.
 *
 * What can't be restored: the coordinator's note (it was not in the notification) and who made the
 * change. Restored entries have an empty comment, so a rejection restored here has no reason. Those
 * applications are flagged needsRejectionReason, and coordinators are asked for the reason, job by
 * job and company by company, in a pop-up on their dashboard.
 *
 * Side effects of "selected" (job placement count, student marked Placed, post-placement record)
 * were saved at the time, so they are not repeated.
 *
 * Only ids, dates and counts are printed, never student details.
 *
 * Usage (dry run is the default):
 *   node scripts/repair-lost-application-status-updates.js
 *   node scripts/repair-lost-application-status-updates.js --apply
 *   node scripts/repair-lost-application-status-updates.js --since 2026-09-28
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Application = require('../models/Application');
const Notification = require('../models/Notification');

const apply = process.argv.includes('--apply');
const sinceArg = process.argv[process.argv.indexOf('--since') + 1];
// The bug shipped on 28 Sep 2026 (India time). Earlier notifications came from a working save.
const SINCE = new Date(process.argv.includes('--since') ? `${sinceArg}T00:00:00+05:30` : '2026-09-28T00:00:00+05:30');
const TITLE = 'Application Status Update';
const STATUS_IN_MESSAGE = /has been ([a-z_]+)\s*$/;

const run = async () => {
  if (Number.isNaN(SINCE.getTime())) throw new Error('--since must be a date like 2026-09-28');
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/placement_dashboard');
  console.log(apply ? 'Applying changes.' : 'Dry run: no changes will be written. Pass --apply to write.');
  console.log(`Looking at status-update notifications since ${SINCE.toISOString()}.`);

  const validStatuses = Application.schema.path('status').enumValues;
  const notifications = await Notification.find({
    title: TITLE,
    'relatedEntity.type': 'application',
    createdAt: { $gte: SINCE }
  }).select('relatedEntity message createdAt').sort({ createdAt: 1 }).lean();

  // application id -> [{ status, at }] in time order
  const changesByApplication = new Map();
  let unreadable = 0;
  for (const notification of notifications) {
    const status = notification.message?.match(STATUS_IN_MESSAGE)?.[1];
    const applicationId = notification.relatedEntity?.id?.toString();
    if (!status || !applicationId || (validStatuses?.length && !validStatuses.includes(status))) {
      unreadable++;
      continue;
    }
    if (!changesByApplication.has(applicationId)) changesByApplication.set(applicationId, []);
    changesByApplication.get(applicationId).push({ status, at: new Date(notification.createdAt) });
  }

  const summary = { notifications: notifications.length, unreadable, applications: changesByApplication.size, missing: 0, upToDate: 0, superseded: 0, toRestore: 0, restored: 0, rejectedWithoutReason: 0 };
  const byStatus = {};

  for (const [applicationId, changes] of changesByApplication) {
    const application = await Application.findById(applicationId);
    if (!application) { summary.missing++; continue; }

    const savedTimes = (application.statusHistory || []).map((entry) => new Date(entry.changedAt || 0).getTime());
    const lastSaved = savedTimes.length ? Math.max(...savedTimes) : new Date(application.createdAt || 0).getTime();

    // Only changes after the last saved one were lost; collapse repeats (double clicks).
    const lost = changes
      .filter((change) => change.at.getTime() > lastSaved)
      .filter((change, i, list) => i === 0 || change.status !== list[i - 1].status);
    if (lost.length === 0) { summary.superseded++; continue; }

    const finalStatus = lost[lost.length - 1].status;
    if (application.status === finalStatus) { summary.upToDate++; continue; }

    summary.toRestore++;
    byStatus[finalStatus] = (byStatus[finalStatus] || 0) + 1;
    const needsReason = finalStatus === 'rejected' && !(application.statusComment || application.feedback || '').trim();
    if (needsReason) summary.rejectedWithoutReason++;
    console.log(`- application ${applicationId}: ${application.status} -> ${finalStatus} (changed ${lost[lost.length - 1].at.toISOString()}${lost.length > 1 ? `, ${lost.length} lost changes` : ''})${needsReason ? ' [no rejection reason]' : ''}`);
    if (!apply) continue;

    application.statusHistory = application.statusHistory || [];
    lost.forEach((change) => application.statusHistory.push({ status: change.status, changedAt: change.at, comment: '' }));
    application.status = finalStatus;
    if (needsReason) application.needsRejectionReason = true;
    await application.save();
    summary.restored++;
  }

  console.log('\nSummary');
  console.log(`  status-update notifications found:   ${summary.notifications}${summary.unreadable ? ` (${summary.unreadable} unreadable, skipped)` : ''}`);
  console.log(`  applications they refer to:          ${summary.applications}`);
  console.log(`  already show the notified status:    ${summary.upToDate}`);
  console.log(`  replaced by a later saved change:    ${summary.superseded}`);
  console.log(`  application no longer exists:        ${summary.missing}`);
  console.log(`  to restore:                          ${summary.toRestore}${Object.keys(byStatus).length ? ` (${Object.entries(byStatus).map(([s, n]) => `${s}: ${n}`).join(', ')})` : ''}`);
  if (summary.rejectedWithoutReason) console.log(`  of which rejected with no reason:    ${summary.rejectedWithoutReason} (coordinators will be asked for it)`);
  if (apply) console.log(`  restored:                            ${summary.restored}`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error('Repair failed:', error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
