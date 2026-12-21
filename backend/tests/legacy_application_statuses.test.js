// scripts/repair-legacy-application-statuses.js:
//  - "closed" (copied from a cancelled job) becomes "rejected": an earlier rejection is restored with
//    its own note, otherwise the job's cancellation reason (or a generic note) is used;
//  - "filled" becomes "selected" only with proof of hiring tied to that application
//    (history, offer details, post-placement or featured-placement record) or --also-select;
//    the rest are only listed;
//  - planning writes nothing; applying only touches applications that still hold the old value,
//    adds one history entry each and keeps an existing coordinator note.
// Runs against a throwaway in-memory MongoDB, never the real database.
// Run: npm run test:legacy-statuses   (from backend/)

// Empty, not deleted: dotenv never overrides a variable that is already set.
process.env.MONGODB_URI = '';
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log', 'error', 'warn'];
const originalConsole = {};
silence.forEach(k => { originalConsole[k] = console[k]; console[k] = () => {}; });
const say = (...a) => originalConsole.log(...a);

const mongoose = require('mongoose');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}`); }
  else { failed++; say(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const section = (t) => say(`\n${t}`);

(async () => {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri(), { dbName: `legacy_statuses_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  const PostPlacementTracking = require('../models/PostPlacementTracking');
  const FeaturedPlacement = require('../models/FeaturedPlacement');
  const {
    planRepairs, applyRepairs, parseAlsoSelect, GENERIC_CANCEL_NOTE, RESTORED_REJECTION_NOTE
  } = require('../scripts/repair-legacy-application-statuses');

  check('test process cannot see the real database URL', !process.env.MONGODB_URI);

  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'C' });
  let n = 0;
  const mkStudent = () => { n++; return mkUser({ email: `s${n}@test.local`, role: 'student', firstName: `S${n}`, lastName: 'T' }); };
  const mkJob = (status, statusHistory = []) => Job.create({
    title: `Job ${status}`, company: { name: 'Acme' }, description: 'Work', location: 'Pune',
    applicationDeadline: new Date(Date.now() - 30 * 864e5), status, maxPositions: 5,
    createdBy: coordinator._id, coordinator: coordinator._id, statusHistory
  });
  const mkApp = async (job, fields) => Application.create({ student: (await mkStudent())._id, job: job._id, ...fields });
  const reload = (a) => Application.findById(a._id).lean();
  const day = (d) => new Date(Date.UTC(2026, 5, d));

  const cancelledWithReason = await mkJob('closed', [{ status: 'closed', changedAt: day(10), notes: 'Company paused hiring' }]);
  const cancelledNoReason = await mkJob('closed', [{ status: 'closed', changedAt: day(10) }]);
  const filledJob = await mkJob('filled');

  // "closed" applications
  const wasRejected = await mkApp(cancelledWithReason, {
    status: 'closed', feedback: 'Weak SQL',
    statusHistory: [{ status: 'rejected', changedAt: day(1), comment: 'Weak SQL' }, { status: 'closed', changedAt: day(10) }]
  });
  const wasInPipeline = await mkApp(cancelledWithReason, {
    status: 'closed', statusHistory: [{ status: 'hr_shortlisting', changedAt: day(2) }, { status: 'closed', changedAt: day(10) }]
  });
  const noHistory = await mkApp(cancelledNoReason, { status: 'closed' });
  const withOwnNote = await mkApp(cancelledNoReason, { status: 'closed', feedback: 'Coordinator note' });

  // "filled" applications
  const filledHistory = await mkApp(filledJob, { status: 'filled', statusHistory: [{ status: 'offered', changedAt: day(3) }] });
  const filledOffer = await mkApp(filledJob, { status: 'filled', offerDetails: { salary: 300000 } });
  const filledTracked = await mkApp(filledJob, { status: 'filled' });
  await PostPlacementTracking.collection.insertOne({ student: filledTracked.student, job: filledJob._id });
  const filledFeatured = await mkApp(filledJob, { status: 'filled' });
  await FeaturedPlacement.create({ application: filledFeatured._id, student: filledFeatured.student, job: filledJob._id });
  const filledNoProof = await mkApp(filledJob, { status: 'filled' });
  const filledManual = await mkApp(filledJob, { status: 'filled' });

  // Untouched
  const normal = await mkApp(filledJob, { status: 'applied' });

  section('Plan (writes nothing)');
  const before = await Application.find().lean();
  const plan = await planRepairs({ alsoSelect: [String(filledManual._id)] });
  const after = await Application.find().lean();
  check('planning changed no document', JSON.stringify(before) === JSON.stringify(after));
  check('all 4 "closed" applications planned as rejected', plan.toReject.length === 4, JSON.stringify(plan.toReject));
  const selectIds = plan.toSelect.map(c => c.id).sort();
  const expectedSelect = [filledHistory, filledOffer, filledTracked, filledFeatured, filledManual].map(a => String(a._id)).sort();
  check('"filled" with proof (and --also-select) planned as selected', JSON.stringify(selectIds) === JSON.stringify(expectedSelect), JSON.stringify(plan.toSelect));
  check('"filled" without proof only listed for review',
    plan.review.length === 1 && plan.review[0].id === String(filledNoProof._id), JSON.stringify(plan.review));
  check('evidence is named', plan.toSelect.find(c => c.id === String(filledTracked._id)).evidence.includes('post-placement record'));
  check('applied application not in the plan', ![...plan.toReject, ...plan.toSelect, ...plan.review].some(c => c.id === String(normal._id)));

  const unknown = await planRepairs({ alsoSelect: [String(normal._id)] });
  check('--also-select of a non-"filled" application is reported', unknown.alsoSelectUnknown.length === 1);
  check('--also-select parses a list', parseAlsoSelect(['--also-select', `${filledManual._id}, ${filledNoProof._id}`]).length === 2);
  let threw = false;
  try { parseAlsoSelect(['--also-select', 'nope']); } catch (e) { threw = true; }
  check('--also-select refuses values that are not ids', threw);

  section('Apply');
  // A coordinator changes one application between the dry run and --apply.
  await Application.updateOne({ _id: noHistory._id }, { $set: { status: 'withdrawn' } });
  const result = await applyRepairs(plan);
  check('3 rejected, 5 selected, 1 skipped as changed meanwhile',
    result.rejected === 3 && result.selected === 5 && result.changedMeanwhile === 1, JSON.stringify(result));

  let doc = await reload(wasRejected);
  check('earlier rejection restored with its own note',
    doc.status === 'rejected' && doc.statusComment === 'Weak SQL' && doc.feedback === 'Weak SQL', JSON.stringify(doc));
  check('restored rejection: history says so', doc.statusHistory.at(-1).comment === RESTORED_REJECTION_NOTE);

  doc = await reload(wasInPipeline);
  check("in-pipeline application rejected with the job's cancellation reason",
    doc.status === 'rejected' && doc.statusComment === 'Company paused hiring' && doc.feedback === 'Company paused hiring', JSON.stringify(doc));
  check('one history entry added', doc.statusHistory.length === 3 && doc.statusHistory.at(-1).status === 'rejected');

  doc = await reload(withOwnNote);
  check('job without a reason: generic note, coordinator feedback kept',
    doc.status === 'rejected' && doc.statusComment === GENERIC_CANCEL_NOTE && doc.feedback === 'Coordinator note', JSON.stringify(doc));

  check('application changed meanwhile was not overwritten', (await reload(noHistory)).status === 'withdrawn');

  doc = await reload(filledOffer);
  check('"filled" with offer details is now selected, history explains why',
    doc.status === 'selected' && /offer details/.test(doc.statusHistory.at(-1).comment), JSON.stringify(doc));
  check('"filled" without proof left as is', (await reload(filledNoProof)).status === 'filled');
  check('applied application untouched', (await reload(normal)).status === 'applied');

  const again = await applyRepairs(plan);
  check('applying the same plan twice changes nothing', again.rejected === 0 && again.selected === 0);

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
