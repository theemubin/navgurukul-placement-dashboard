// Application statuses are not job stages:
//  - PUT /api/applications/:id/status and POST /api/jobs/:id/bulk-update only accept
//    application statuses (400 otherwise); 'filled' is saved as 'selected';
//  - PUT without a status is refused (it used to save status undefined and say "has been undefined");
//  - bulk-update checks every note before saving anything (no half-applied batch);
//  - bulk-update leaves selected / rejected / withdrawn alone unless force: true is sent;
//  - a rejection saved with a note clears needsRejectionReason;
//  - PUT only sends the "has been <status>" notification when the status really changed.
// Runs against a throwaway in-memory MongoDB, never the real database.
// Run: npm run test:application-statuses   (from backend/)

delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'application-statuses-test-secret';
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log', 'error', 'warn'];
const originalConsole = {};
silence.forEach(k => { originalConsole[k] = console[k]; console[k] = () => {}; });
const say = (...a) => originalConsole.log(...a);

const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const request = require('supertest');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}`); }
  else { failed++; say(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const section = (t) => say(`\n${t}`);
const show = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`;

(async () => {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri(), { dbName: `application_statuses_test_${Date.now()}` });

  const {
    APPLICATION_STATUSES, normalizeApplicationStatus, FINAL_APPLICATION_STATUSES
  } = require('../constants/applicationStatuses');
  const User = require('../models/User');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  const Notification = require('../models/Notification');

  const app = express();
  app.use(express.json());
  app.use('/api/applications', require('../routes/applications'));
  app.use('/api/jobs', require('../routes/jobs'));

  section('Status list and normalizer');
  check('test process cannot see the real database URL', !process.env.MONGODB_URI);
  check("'filled' normalizes to 'selected'", normalizeApplicationStatus('filled') === 'selected');
  check('job-only stages are not application statuses',
    ['closed', 'on_hold', 'draft', 'pending_approval', 'closed_no_selection', 'active'].every(s => normalizeApplicationStatus(s) === null));
  check('every listed status normalizes to itself', APPLICATION_STATUSES.every(s => normalizeApplicationStatus(s) === s));
  check('blank / non-string values are refused', [undefined, null, '', '  ', 5].every(v => normalizeApplicationStatus(v) === null));
  check('final statuses are selected, rejected, withdrawn',
    JSON.stringify([...FINAL_APPLICATION_STATUSES].sort()) === JSON.stringify(['rejected', 'selected', 'withdrawn']));

  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'C' });
  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });

  let studentN = 0;
  const mkStudent = () => {
    studentN++;
    return mkUser({ email: `s${studentN}@test.local`, role: 'student', firstName: `S${studentN}`, lastName: 'T' });
  };
  const job = await Job.create({
    title: 'Data Analyst', company: { name: 'Acme' }, description: 'Analyse data', location: 'Pune',
    applicationDeadline: new Date(Date.now() + 7 * 864e5), status: 'hr_shortlisting', maxPositions: 50,
    createdBy: coordinator._id, coordinator: coordinator._id
  });
  const mkApp = async (fields = {}) => Application.create({ student: (await mkStudent())._id, job: job._id, status: 'applied', ...fields });
  const statusNotes = (app) => Notification.countDocuments({ 'relatedEntity.id': app._id, title: 'Application Status Update' });
  const reload = (app) => Application.findById(app._id).lean();

  // ---------- PUT /api/applications/:id/status ----------
  section('PUT /api/applications/:id/status');
  const a1 = await mkApp();
  let res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ feedback: 'just a note' });
  check('no status → 400', res.status === 400, show(res));
  check('no status: application unchanged', (await reload(a1)).status === 'applied');
  check('no status: no "has been undefined" notification',
    (await Notification.countDocuments({ message: /undefined/ })) === 0);

  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'closed' });
  check("job-only stage 'closed' → 400", res.status === 400 && /not an application status/.test(res.body.message), show(res));
  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'on_hold' });
  check("job-only stage 'on_hold' → 400", res.status === 400, show(res));
  check('refused statuses saved nothing', (await reload(a1)).status === 'applied');

  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'shortlisted' });
  check('valid status → 200', res.status === 200, show(res));
  check('valid status saved', (await reload(a1)).status === 'shortlisted');
  check('status change notifies the student once', (await statusNotes(a1)) === 1);

  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'shortlisted' });
  check('same status again → 200', res.status === 200, show(res));
  check('same status again: no second status notification', (await statusNotes(a1)) === 1);
  check('same status, no note: no extra history entry', (await reload(a1)).statusHistory.length === 1);

  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'shortlisted', feedback: 'Good portfolio' });
  check('same status with feedback → 200', res.status === 200, show(res));
  check('same status with feedback: still no second status notification', (await statusNotes(a1)) === 1);
  check('same status with feedback: a feedback notification instead',
    (await Notification.countDocuments({ 'relatedEntity.id': a1._id, title: 'New Feedback on Your Application' })) === 1);

  res = await request(app).put(`/api/applications/${a1._id}/status`).set(as(coordinator)).send({ status: 'rejected' });
  check('rejected without a note → 400', res.status === 400, show(res));

  const a2 = await mkApp({ status: 'rejected', needsRejectionReason: true });
  res = await request(app).put(`/api/applications/${a2._id}/status`).set(as(coordinator)).send({ status: 'rejected', comment: 'Did not clear the test' });
  check('rejected with a note → 200', res.status === 200, show(res));
  let doc = await reload(a2);
  check('rejected with a note clears needsRejectionReason', doc.needsRejectionReason === undefined, JSON.stringify(doc.needsRejectionReason));
  check('rejected with a note: reason saved', doc.statusComment === 'Did not clear the test');

  const a3 = await mkApp({ status: 'interviewing' });
  res = await request(app).put(`/api/applications/${a3._id}/status`).set(as(coordinator)).send({ status: 'filled', comment: 'Offer accepted' });
  check("'filled' → 200", res.status === 200, show(res));
  check("'filled' is saved as 'selected'", (await reload(a3)).status === 'selected');

  // ---------- POST /api/jobs/:id/bulk-update ----------
  section('POST /api/jobs/:id/bulk-update: status must be an application status');
  const b1 = await mkApp();
  const b2 = await mkApp();
  const bulk = (body) => request(app).post(`/api/jobs/${job._id}/bulk-update`).set(as(coordinator)).send(body);

  res = await bulk({ applicationIds: [b1._id, b2._id], action: 'set_status', status: 'on_hold' });
  check("job-only stage 'on_hold' → 400", res.status === 400 && /not an application status/.test(res.body.message), show(res));
  res = await bulk({ applicationIds: [b1._id], action: 'set_status', status: 'whatever' });
  check('junk status → 400', res.status === 400, show(res));
  check('refused bulk saved nothing', (await reload(b1)).status === 'applied' && (await reload(b2)).status === 'applied');

  res = await bulk({ applicationIds: [b1._id, b2._id], action: 'set_status', status: 'filled', perApplicationFeedbacks: { [b1._id]: 'Offer', [b2._id]: 'Offer' } });
  check("'filled' → 200", res.status === 200, show(res));
  check("'filled' saved as 'selected' for both", (await reload(b1)).status === 'selected' && (await reload(b2)).status === 'selected');

  section('bulk-update: notes are checked before anything is saved');
  const c1 = await mkApp();
  const c2 = await mkApp();
  res = await bulk({ applicationIds: [c1._id, c2._id], action: 'set_status', status: 'rejected', perApplicationFeedbacks: { [c1._id]: 'Not a fit' } });
  check('missing note for one → 400', res.status === 400, show(res));
  check('400 names the application missing a note', (res.body.missingNoteFor || []).map(String).includes(String(c2._id)), show(res));
  check('nothing saved: the first application (with a note) is untouched', (await reload(c1)).status === 'applied');
  check('no notifications sent for the refused batch',
    (await Notification.countDocuments({ 'relatedEntity.id': { $in: [c1._id, c2._id] } })) === 0);

  section('bulk-update: rejection with a note clears needsRejectionReason');
  const d1 = await mkApp({ needsRejectionReason: true });
  res = await bulk({ applicationIds: [d1._id], action: 'set_status', status: 'rejected', generalFeedback: 'Position closed for this profile' });
  check('rejected with general note → 200', res.status === 200, show(res));
  doc = await reload(d1);
  check('rejected + note: status rejected, needsRejectionReason cleared', doc.status === 'rejected' && doc.needsRejectionReason === undefined, JSON.stringify(doc));

  section('bulk-update: final statuses are skipped unless force: true');
  const e1 = await mkApp();
  const eW = await mkApp({ status: 'withdrawn' });
  const eR = await mkApp({ status: 'rejected' });
  const eS = await mkApp({ status: 'selected' });
  res = await bulk({ applicationIds: [e1._id, eW._id, eR._id, eS._id], action: 'set_status', status: 'shortlisted' });
  check('mixed batch → 200', res.status === 200, show(res));
  check('response reports 1 updated, 3 skipped', res.body.updated === 1 && res.body.skipped === 3, show(res));
  check('in-pipeline application moved', (await reload(e1)).status === 'shortlisted');
  check('withdrawn / rejected / selected unchanged',
    (await reload(eW)).status === 'withdrawn' && (await reload(eR)).status === 'rejected' && (await reload(eS)).status === 'selected');

  res = await bulk({ applicationIds: [eR._id], action: 'set_status', status: 'rejected' });
  check('re-rejecting a rejected application without a note is not blocked (it is skipped)', res.status === 200 && res.body.skipped === 1, show(res));

  res = await bulk({ applicationIds: [eR._id], action: 'set_status', status: 'shortlisted', force: 'yes' });
  check('force must be the boolean true ("yes" does not override)', res.status === 200 && (await reload(eR)).status === 'rejected', show(res));
  res = await bulk({ applicationIds: [eR._id], action: 'set_status', status: 'shortlisted', force: true });
  check('force: true moves a rejected application back', res.status === 200 && (await reload(eR)).status === 'shortlisted', show(res));

  section('bulk-update: feedback only');
  const f1 = await mkApp({ status: 'interviewing' });
  res = await bulk({ applicationIds: [f1._id], action: 'set_status', perApplicationFeedbacks: { [f1._id]: 'Prepare SQL' } });
  check('feedback only → 200', res.status === 200, show(res));
  doc = await reload(f1);
  check('feedback only: status unchanged, feedback saved', doc.status === 'interviewing' && doc.feedback === 'Prepare SQL', JSON.stringify(doc));
  check('no notification ever says "undefined"', (await Notification.countDocuments({ message: /undefined/ })) === 0);

  res = await bulk({ applicationIds: ['not-an-id', f1._id], action: 'set_status', status: 'interviewing' });
  check('a malformed id in the list does not cause a 500', res.status === 200 && res.body.updated === 1, show(res));

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
