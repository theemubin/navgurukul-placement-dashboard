/**
 * Closes interest requests that were left "pending" although they can no longer be reviewed.
 *
 * Before the fix, two things left a request pending in the Campus PoC's queue while approving it
 * failed with an error every time:
 *  1. The job was cancelled or closed (closed, filled, closed_no_applications, closed_no_selection).
 *     The job-closing code rejected the student's application but not the request.
 *  2. A coordinator changed the student's "interested" application directly (rejected, shortlisted…).
 * Later the deadline job rejected these requests with the wrong reason ("PoC has not approved before
 * deadline").
 *
 * What this does, using the same code the app now runs:
 *  1. Requests on a finished job are rejected with "Job cancelled: <reason>" or
 *     "Job closed before your Campus PoC reviewed…". The student is notified only if their
 *     application was not already rejected (and so they were not told already).
 *  2. Requests whose application a coordinator already moved are brought in step with it:
 *     withdrawn → withdrawn, rejected → rejected with the coordinator's note, anything else → approved.
 * Requests on jobs that are on hold are only counted: they stay pending until the job reopens.
 *
 * Only ids and counts are printed, never student details.
 *
 * Usage (dry run is the default):
 *   node scripts/repair-stuck-interest-requests.js
 *   node scripts/repair-stuck-interest-requests.js --apply
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const InterestRequest = require('../models/InterestRequest');
const Application = require('../models/Application');
const Job = require('../models/Job');
const {
  closeInterestRequestsForJob,
  syncInterestRequestWithApplication
} = require('../services/interestRequestService');

const apply = process.argv.includes('--apply');
const FINISHED_JOB_STATUSES = ['closed', 'filled', 'closed_no_applications', 'closed_no_selection'];

// The note the job was closed with, if the coordinator gave one.
const closingNote = (job) => {
  const entry = [...(job.statusHistory || [])].reverse().find((h) => h.status === job.status);
  return (entry && (entry.notes || entry.reason || entry.comment)) || '';
};

const run = async () => {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(apply ? 'Applying changes.' : 'Dry run: no changes will be written. Pass --apply to write.');

  const pending = await InterestRequest.find({ status: 'pending' }).select('_id student job').lean();
  const jobIds = [...new Set(pending.map((r) => String(r.job)))];
  const jobs = await Job.find({ _id: { $in: jobIds } }).select('title company status statusHistory').lean();
  const jobById = new Map(jobs.map((j) => [String(j._id), j]));

  const summary = { pending: pending.length, finishedJob: 0, finishedJobs: 0, coordinatorMoved: 0, onHold: 0, missingJob: 0, closed: 0, synced: 0 };
  const finishedJobs = new Map();
  const moved = [];

  for (const request of pending) {
    const job = jobById.get(String(request.job));
    if (!job) { summary.missingJob++; continue; }
    if (FINISHED_JOB_STATUSES.includes(job.status)) {
      summary.finishedJob++;
      finishedJobs.set(String(job._id), job);
      continue;
    }
    if (job.status === 'on_hold') summary.onHold++;
    const application = await Application.findOne({ student: request.student, job: request.job });
    if (application && application.status !== 'interested') {
      summary.coordinatorMoved++;
      moved.push({ request, application });
      console.log(`- interest request ${request._id}: application is "${application.status}" → request will follow it`);
    }
  }
  summary.finishedJobs = finishedJobs.size;
  for (const job of finishedJobs.values()) {
    const count = pending.filter((r) => String(r.job) === String(job._id)).length;
    console.log(`- job ${job._id} (${job.status}): ${count} pending interest request${count === 1 ? '' : 's'} to close`);
  }

  if (apply) {
    for (const job of finishedJobs.values()) {
      summary.closed += await closeInterestRequestsForJob(job, { note: closingNote(job) });
    }
    for (const { application } of moved) {
      const note = application.feedback || application.statusComment || '';
      if (await syncInterestRequestWithApplication(application, null, note)) summary.synced++;
    }
  }

  console.log('\nSummary');
  console.log(`  pending interest requests:              ${summary.pending}`);
  console.log(`  on a cancelled/closed job:              ${summary.finishedJob} (across ${summary.finishedJobs} jobs)`);
  console.log(`  application already moved by coordinator: ${summary.coordinatorMoved}`);
  console.log(`  on hold (left pending):                 ${summary.onHold}`);
  if (summary.missingJob) console.log(`  job no longer exists (left alone):      ${summary.missingJob}`);
  if (apply) {
    console.log(`  closed:                                 ${summary.closed}`);
    console.log(`  brought in step:                        ${summary.synced}`);
  } else {
    console.log('Nothing written (dry run).');
  }
};

run()
  .then(() => process.exit(0))
  .catch((error) => { console.error('Error:', error.message); process.exit(1); });
