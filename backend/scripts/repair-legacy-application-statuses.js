/**
 * Replaces the job stages that older code copied onto applications with real application statuses.
 *
 * Before the fix in PR #47, some applications were saved with their job's stage:
 *  - "closed": the job was cancelled (the "closed" job stage is shown as Cancelled). Today the app
 *    rejects a cancelled job's open applications with the coordinator's reason, so these become
 *    "rejected". A rejection needs a reason from a coordinator, so none is made up here:
 *      - an application rejected before the job was cancelled gets that rejection back with its
 *        own note;
 *      - otherwise the reason the coordinator gave when cancelling the job is used;
 *      - with neither, it is flagged needsRejectionReason, and its job's coordinator is asked for
 *        the reason in the "Rejection reasons needed" pop-up on their dashboard
 *        (GET/PUT /api/applications/missing-reasons), which also tells the student.
 *  - "filled": copied onto applicants when the job was marked Filled. "filled" now means
 *    "selected", but "selected" counts as a placement, so an application only becomes "selected"
 *    when something tied to that application shows the student was hired: an earlier
 *    selected/offered step in its history, offer details, or a post-placement or featured-placement
 *    record. The rest are listed by id for review and left alone. After checking them, promote the
 *    ones that were hired with --also-select <id,id,...>.
 *
 * Only the status changes, with a status-history entry; this script sends no notifications
 * (these jobs ended long ago), and placement counts, student "Placed" status and post-placement
 * records are not touched. Each update only applies while the application still holds the old
 * value, so a change made in the app meanwhile is never overwritten.
 *
 * Only ids and counts are printed, never student details.
 *
 * Usage (dry run is the default):
 *   node scripts/repair-legacy-application-statuses.js
 *   node scripts/repair-legacy-application-statuses.js --apply
 *   node scripts/repair-legacy-application-statuses.js --apply --also-select <id>,<id>
 */
const path = require('path');
const mongoose = require('mongoose');
const Application = require('../models/Application');
const Job = require('../models/Job');
const PostPlacementTracking = require('../models/PostPlacementTracking');
const FeaturedPlacement = require('../models/FeaturedPlacement');

const HIRED_HISTORY_STATUSES = ['selected', 'offered'];

const lastEntry = (list, test) => [...(list || [])].reverse().find(test);

// The reason the job was cancelled with, if the coordinator gave one.
const cancellationNote = (job) => {
  const entry = job && lastEntry(job.statusHistory, (h) => h.status === 'closed');
  return ((entry && (entry.notes || entry.reason || entry.comment)) || '').toString().trim();
};

const hasOfferDetails = (application) => {
  const offer = application.offerDetails || {};
  return Boolean(offer.salary || offer.joiningDate || offer.offerLetter || offer.acceptedAt);
};

/**
 * Works out every change without writing anything.
 * Returns { toReject, toSelect, review, alsoSelectUnknown }.
 */
const planRepairs = async ({ alsoSelect = [] } = {}) => {
  const applications = await Application.find({ status: { $in: ['closed', 'filled'] } })
    .select('_id student job status statusHistory statusComment feedback offerDetails')
    .lean();

  const jobIds = [...new Set(applications.map((a) => String(a.job)))];
  const jobs = await Job.find({ _id: { $in: jobIds } }).select('_id status statusHistory').lean();
  const jobById = new Map(jobs.map((j) => [String(j._id), j]));

  const toReject = [];
  const toSelect = [];
  const review = [];

  const filled = applications.filter((a) => a.status === 'filled');
  const filledIds = filled.map((a) => a._id);
  const [tracking, featured] = filled.length ? await Promise.all([
    PostPlacementTracking.find({
      $or: [
        { application: { $in: filledIds } },
        ...filled.map((a) => ({ student: a.student, job: a.job }))
      ]
    }).select('application student job').lean(),
    FeaturedPlacement.find({ application: { $in: filledIds } }).select('application').lean()
  ]) : [[], []];
  const trackedApplications = new Set(tracking.filter((t) => t.application).map((t) => String(t.application)));
  const trackedPairs = new Set(tracking.map((t) => `${t.student}:${t.job}`));
  const featuredApplications = new Set(featured.map((f) => String(f.application)));
  const alsoSelectSet = new Set(alsoSelect.map(String));

  for (const application of applications) {
    const id = String(application._id);
    const job = jobById.get(String(application.job));

    if (application.status === 'closed') {
      const before = lastEntry(application.statusHistory, (h) => h.status && h.status !== 'closed');
      const wasRejected = Boolean(before && before.status === 'rejected');
      // Only a coordinator's own words count as a reason: the earlier rejection's note, or the
      // reason given when the job was cancelled. Other feedback (e.g. interview tips) is not one.
      const note = (wasRejected
        ? (application.statusComment || before.comment || application.feedback || '')
        : cancellationNote(job)).toString().trim();
      toReject.push({
        id,
        job: String(application.job),
        before: wasRejected ? 'was rejected before' : (before ? `was ${before.status}` : 'no earlier status'),
        note,
        reasonFrom: note ? (wasRejected ? 'earlier rejection' : 'job cancellation') : null,
        keepFeedback: Boolean((application.feedback || '').toString().trim())
      });
      continue;
    }

    // filled
    const evidence = [];
    if ((application.statusHistory || []).some((h) => HIRED_HISTORY_STATUSES.includes(h.status))) evidence.push('history');
    if (hasOfferDetails(application)) evidence.push('offer details');
    if (trackedApplications.has(id) || trackedPairs.has(`${application.student}:${application.job}`)) evidence.push('post-placement record');
    if (featuredApplications.has(id)) evidence.push('featured placement');

    if (evidence.length) {
      toSelect.push({ id, job: String(application.job), evidence });
    } else if (alsoSelectSet.has(id)) {
      toSelect.push({ id, job: String(application.job), evidence: ['--also-select'] });
    } else {
      review.push({ id, job: String(application.job), jobStatus: job ? job.status : '(job missing)' });
    }
  }

  const known = new Set(filled.map((a) => String(a._id)));
  const alsoSelectUnknown = [...alsoSelectSet].filter((id) => !known.has(id));
  return { toReject, toSelect, review, alsoSelectUnknown };
};

/** Writes a plan made by planRepairs. Returns { rejected, selected, changedMeanwhile }. */
const applyRepairs = async ({ toReject, toSelect }) => {
  const now = new Date();
  const result = { rejected: 0, selected: 0, changedMeanwhile: 0 };

  for (const change of toReject) {
    const set = { status: 'rejected' };
    if (change.note) {
      set.statusComment = change.note;
      if (!change.keepFeedback) set.feedback = change.note;
    } else {
      // Empty comment: the coordinator's reason fills it in (PUT /api/applications/missing-reasons).
      set.needsRejectionReason = true;
    }
    const { modifiedCount } = await Application.updateOne(
      { _id: change.id, status: 'closed' },
      { $set: set, $push: { statusHistory: { status: 'rejected', changedAt: now, comment: change.note } } }
    );
    if (modifiedCount) result.rejected++; else result.changedMeanwhile++;
  }

  for (const change of toSelect) {
    const comment = `Status "filled" (copied from the job) corrected to "selected" (${change.evidence.join(', ')}).`;
    const { modifiedCount } = await Application.updateOne(
      { _id: change.id, status: 'filled' },
      { $set: { status: 'selected' }, $push: { statusHistory: { status: 'selected', changedAt: now, comment } } }
    );
    if (modifiedCount) result.selected++; else result.changedMeanwhile++;
  }

  return result;
};

const parseAlsoSelect = (argv) => {
  const index = argv.indexOf('--also-select');
  if (index === -1) return [];
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error('--also-select needs a comma-separated list of application ids');
  const ids = value.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ids.filter((id) => !mongoose.Types.ObjectId.isValid(id));
  if (bad.length) throw new Error(`Not application ids: ${bad.join(', ')}`);
  return ids;
};

const countBy = (list, key) => list.reduce((acc, item) => {
  const k = typeof key === 'function' ? key(item) : item[key];
  acc[k] = (acc[k] || 0) + 1;
  return acc;
}, {});

const run = async () => {
  // Loaded here, not at the top, so tests that require this file never read backend/.env.
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const apply = process.argv.includes('--apply');
  const alsoSelect = parseAlsoSelect(process.argv);
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set in backend/.env');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(apply ? 'Applying changes.' : 'Dry run: no changes will be written. Pass --apply to write.');

  const plan = await planRepairs({ alsoSelect });
  if (plan.alsoSelectUnknown.length) {
    throw new Error(`--also-select ids that are not "filled" applications: ${plan.alsoSelectUnknown.join(', ')}`);
  }

  console.log('\n"closed" -> "rejected"');
  Object.entries(countBy(plan.toReject, 'before')).forEach(([before, n]) => console.log(`  ${before}: ${n}`));
  console.log('  reason:');
  console.log(`    earlier rejection's note:            ${plan.toReject.filter((c) => c.reasonFrom === 'earlier rejection').length}`);
  console.log(`    reason the job was cancelled with:   ${plan.toReject.filter((c) => c.reasonFrom === 'job cancellation').length}`);
  console.log(`    none: coordinator will be asked:     ${plan.toReject.filter((c) => !c.reasonFrom).length}`);
  const askJobs = new Set(plan.toReject.filter((c) => !c.reasonFrom).map((c) => c.job));
  if (askJobs.size) console.log(`    (across ${askJobs.size} jobs)`);

  console.log('\n"filled" -> "selected"');
  plan.toSelect.forEach((c) => console.log(`  - application ${c.id} (job ${c.job}): ${c.evidence.join(', ')}`));
  console.log('\n"filled" left alone, no proof of hiring found (check these, then use --also-select):');
  if (!plan.review.length) console.log('  none');
  plan.review.forEach((c) => console.log(`  - application ${c.id} (job ${c.job}, job ${c.jobStatus})`));

  let result = null;
  if (apply) result = await applyRepairs(plan);

  console.log('\nSummary');
  console.log(`  "closed" to become "rejected":  ${plan.toReject.length} (${plan.toReject.filter((c) => !c.reasonFrom).length} need a coordinator's reason)`);
  console.log(`  "filled" to become "selected":  ${plan.toSelect.length}`);
  console.log(`  "filled" left for review:       ${plan.review.length}`);
  if (result) {
    console.log(`  rejected:                       ${result.rejected}`);
    console.log(`  selected:                       ${result.selected}`);
    if (result.changedMeanwhile) console.log(`  changed in the app meanwhile, skipped: ${result.changedMeanwhile}`);
  } else {
    console.log('Nothing written (dry run).');
  }
  await mongoose.disconnect();
};

if (require.main === module) {
  run()
    .then(() => process.exit(0))
    .catch(async (error) => {
      console.error('Error:', error.message);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
}

module.exports = { planRepairs, applyRepairs, parseAlsoSelect };
