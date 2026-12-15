// Interest request flow test: Show Interest -> PoC review -> application, plus withdraw,
// resubmit, deadline expiry and the regular Apply resume choice.
// Runs against a throwaway in-memory MongoDB, never the real database.
// Run: npm run test:interest   (from backend/)

// Make sure nothing real is reachable from this process
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
process.env.JWT_SECRET = 'interest-flow-test-secret';
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log'];
const originalConsole = {};
silence.forEach(k => { originalConsole[k] = console[k]; console[k] = () => {}; });
const say = (...a) => originalConsole.log(...a);

const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}`); }
  else { failed++; say(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const section = (t) => say(`\n${t}`);

(async () => {
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());

  const User = require('../models/User');
  const Campus = require('../models/Campus');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  const InterestRequest = require('../models/InterestRequest');
  const Notification = require('../models/Notification');
  const interestService = require('../services/interestRequestService');

  const app = express();
  app.use(express.json());
  app.use('/api/jobs', require('../routes/jobs'));
  app.use('/api/applications', require('../routes/applications'));

  check('test process cannot see the real database URL', !process.env.MONGODB_URI);

  // ---------- Seed ----------
  const campus = await Campus.create({ name: 'Test Campus', code: 'TST' });
  const otherCampus = await Campus.create({ name: 'Other Campus', code: 'OTH' });
  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });

  const poc = await mkUser({ email: 'poc@test.local', role: 'campus_poc', firstName: 'Pia', lastName: 'Poc', campus: campus._id });
  const otherPoc = await mkUser({ email: 'poc2@test.local', role: 'campus_poc', firstName: 'Omar', lastName: 'Other', campus: otherCampus._id });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'Coord' });
  const RESUME_A = 'https://files.test.local/resume-a.pdf';
  const RESUME_B = 'https://files.test.local/resume-b.pdf';
  const student = await mkUser({
    email: 'student@test.local', role: 'student', firstName: 'Sam', lastName: 'Student', campus: campus._id,
    studentProfile: {
      profileStatus: 'approved',
      resume: RESUME_A,
      resumes: [
        { resume: RESUME_A, fileName: 'General Resume', isPrimary: true },
        { resume: RESUME_B, fileName: 'Data Analyst Resume', isPrimary: false }
      ]
    }
  });

  const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const mkJob = (fields = {}) => Job.create({
    title: 'Data Analyst', company: { name: 'Acme' }, description: 'Analyse data', location: 'Pune',
    applicationDeadline: future, status: 'application_stage', createdBy: coordinator._id, coordinator: coordinator._id,
    eligibility: { readinessRequirement: 'yes' }, // student has no readiness -> cannot apply directly
    ...fields
  });
  const job = await mkJob();

  const token = (u) => jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET);
  const as = (u) => ({ Authorization: `Bearer ${token(u)}` });
  const REASON = 'I have built two dashboards in my projects and I am practising SQL daily to close the gap.';

  const submit = (jobId, body) => request(app).post(`/api/jobs/${jobId}/interest`).set(as(student)).send(body);
  const review = (reqId, user, body) => request(app).patch(`/api/jobs/interest-requests/${reqId}`).set(as(user)).send(body);
  const getReq = () => InterestRequest.findOne({ student: student._id, job: job._id });
  const getApp = (jobId = job._id) => Application.findOne({ student: student._id, job: jobId });
  const lastNote = (userId, type) => Notification.findOne({ recipient: userId, ...(type ? { type } : {}) }).sort({ createdAt: -1, _id: -1 });
  const label = async (jobId = job._id) => interestService.describeApplicationStatus(await getApp(jobId));
  const exportCsv = async (jobId) => {
    const r = await request(app).post(`/api/jobs/${jobId}/export`).set(as(coordinator))
      .send({ format: 'csv', fields: ['studentName', 'status', 'feedback'] });
    return { status: r.status, text: r.text || '' };
  };
  const coordinatorRow = async (jobId) => {
    const r = await request(app).get('/api/applications').set(as(coordinator)).query({ job: String(jobId), summary: 'lite' });
    return (r.body.applications || [])[0];
  };

  // ---------- 10: old route ----------
  section('Old interest route (#10)');
  let res = await request(app).post('/api/applications').set(as(student)).send({ jobId: job._id, type: 'interest' });
  check('POST /api/applications with type=interest is refused', res.status === 400, `status ${res.status}`);
  check('no application created by the old route', !(await getApp()));

  // ---------- Submit ----------
  section('Submit interest (#8 resume)');
  res = await submit(job._id, { reason: REASON, acknowledgedGaps: [] });
  check('submitting without a resume is refused', res.status === 400 && /resume/i.test(res.body.message), res.body.message);
  res = await submit(job._id, { reason: REASON, resume: 'https://evil.test/not-mine.pdf' });
  check('a resume that is not the student\'s is refused', res.status === 400, `status ${res.status}`);
  res = await submit(job._id, { reason: 'too short', resume: RESUME_B });
  check('a reason under 50 characters is refused', res.status === 400, `status ${res.status}`);

  res = await submit(job._id, { reason: REASON, acknowledgedGaps: ['SQL'], resume: RESUME_B });
  check('valid interest request is accepted', res.status === 201, `status ${res.status} ${res.body.message}`);
  let ir = await getReq();
  let appDoc = await getApp();
  check('request is pending', ir?.status === 'pending');
  check('request keeps the chosen resume', ir?.resume === RESUME_B && ir?.resumeSnapshot?.role === 'Data Analyst Resume');
  check('application is "interested" with the chosen resume', appDoc?.status === 'interested' && appDoc?.applicationType === 'interest' && appDoc?.resume === RESUME_B);
  let note = await lastNote(poc._id, 'interest_request');
  check('campus PoC is notified with a working link', !!note && note.link === '/campus-poc/interest-requests');
  check('PoC of another campus is not notified', !(await lastNote(otherPoc._id)));

  res = await submit(job._id, { reason: REASON, resume: RESUME_B });
  check('a second request while pending is refused', res.status === 400, `status ${res.status}`);
  check('label while pending: "Interest pending PoC approval"', (await label()) === 'Interest pending PoC approval', await label());
  let csv = await exportCsv(job._id);
  check('coordinator export lists the student as pending PoC approval', csv.status === 200 && csv.text.includes('Sam Student') && csv.text.includes('Interest pending PoC approval') && csv.text.includes('Pending'), csv.text.split('\n').slice(0, 2).join(' | '));

  // ---------- Reject ----------
  section('PoC rejects (#1, #4, #5)');
  res = await review(ir._id, otherPoc, { status: 'rejected', rejectionReason: 'x' });
  check('PoC of another campus cannot review', res.status === 403, `status ${res.status}`);
  res = await review(ir._id, poc, { status: 'rejected' });
  check('rejecting without a reason is refused', res.status === 400, `status ${res.status}`);
  res = await review(ir._id, poc, { status: 'rejected', rejectionReason: '   ' });
  check('a blank reason is refused', res.status === 400, `status ${res.status}`);

  const POC_REASON = 'Please build one SQL project first';
  res = await review(ir._id, poc, { status: 'rejected', rejectionReason: POC_REASON });
  check('PoC rejection is accepted', res.status === 200, `status ${res.status} ${res.body.message}`);
  ir = await getReq();
  appDoc = await getApp();
  check('request is rejected with the PoC reason', ir.status === 'rejected' && ir.rejectionReason === POC_REASON);
  check('PoC name is saved on the request', ir.reviewedByName === 'Pia Poc', ir.reviewedByName);
  check('application is rejected right away with the PoC reason', appDoc.status === 'rejected' && appDoc.feedback === POC_REASON && appDoc.statusComment === POC_REASON);
  const lastHistory = appDoc.statusHistory[appDoc.statusHistory.length - 1];
  check('application history records the PoC reason and reviewer', lastHistory?.comment === POC_REASON && String(lastHistory?.changedBy) === String(poc._id));
  note = await lastNote(student._id, 'interest_rejected');
  check('student is notified with the reason and a job link', !!note && note.message.includes(POC_REASON) && note.link === `/student/jobs/${job._id}`);

  res = await review(ir._id, poc, { status: 'approved' });
  check('a decided request cannot be reviewed again', res.status === 409, `status ${res.status}`);
  check('label after PoC rejection: "Rejected by PoC"', (await label()) === 'Rejected by PoC', await label());
  csv = await exportCsv(job._id);
  check('coordinator export shows "Rejected by PoC" with the PoC reason', csv.text.includes('Sam Student') && csv.text.includes('Rejected by PoC') && csv.text.includes(POC_REASON), csv.text.split('\n').slice(0, 2).join(' | '));
  const row = await coordinatorRow(job._id);
  check('coordinator application list carries what the screen needs to show "Rejected by PoC"', row?.applicationType === 'interest' && row?.status === 'rejected' && row?.feedback === POC_REASON, JSON.stringify(row && { t: row.applicationType, s: row.status }));

  // ---------- Resubmit ----------
  section('Student submits again after rejection (#4)');
  const REASON_2 = 'I finished an SQL project on sales data and published it on GitHub, please reconsider my request.';
  res = await submit(job._id, { reason: REASON_2, resume: RESUME_A });
  check('resubmission after rejection is accepted', res.status === 201, `status ${res.status} ${res.body.message}`);
  ir = await getReq();
  appDoc = await getApp();
  check('request is pending again with the new reason', ir.status === 'pending' && ir.reason === REASON_2 && !ir.rejectionReason);
  check('earlier attempt keeps the PoC name', ir.previousAttempts[0]?.reviewedByName === 'Pia Poc' && !ir.reviewedByName);
  {
    const sent = JSON.stringify(res.body);
    check('student\'s response does not include the PoC name', !sent.includes('Pia') && !sent.includes('reviewedBy'), sent.slice(0, 200));
  }
  check('earlier attempt is kept with the PoC reason', ir.previousAttempts.length === 1 && ir.previousAttempts[0].rejectionReason === POC_REASON);
  check('same application reused, back to "interested", reason cleared', appDoc.status === 'interested' && appDoc.feedback === '' && appDoc.resume === RESUME_A);
  check('still only one application for this job', (await Application.countDocuments({ student: student._id, job: job._id })) === 1);
  note = await lastNote(poc._id, 'interest_request');
  check('PoC is told it was submitted again', /again/i.test(note?.title || ''));

  // ---------- Withdraw ----------
  section('Student withdraws (#3)');
  res = await request(app).put(`/api/applications/${appDoc._id}/withdraw`).set(as(student));
  check('withdraw is accepted', res.status === 200, `status ${res.status}`);
  ir = await getReq();
  appDoc = await getApp();
  check('application is withdrawn', appDoc.status === 'withdrawn');
  check('request is withdrawn too', ir.status === 'withdrawn' && !!ir.withdrawnAt);
  note = await lastNote(poc._id, 'interest_request');
  check('PoC is told about the withdrawal', /withdrawn/i.test(note?.title || ''));
  res = await review(ir._id, poc, { status: 'approved' });
  check('PoC cannot approve a withdrawn request', res.status === 409, `status ${res.status}`);
  check('withdrawn application was not revived', (await getApp()).status === 'withdrawn');

  res = await submit(job._id, { reason: REASON_2, resume: RESUME_B });
  check('student can submit again after withdrawing', res.status === 201, `status ${res.status} ${res.body.message}`);
  ir = await getReq();
  check('both earlier attempts are kept', ir.previousAttempts.length === 2 && ir.previousAttempts[1].status === 'withdrawn');

  // ---------- Approve (with a failure first) ----------
  section('PoC approves (#7, #8, #5, #6)');
  const realSave = Application.prototype.save;
  Application.prototype.save = async function () { throw new Error('simulated database error'); };
  res = await review(ir._id, poc, { status: 'approved', reviewNotes: 'Good progress' });
  Application.prototype.save = realSave;
  ir = await getReq();
  check('if the application cannot be updated, approval fails with an error', res.status === 500, `status ${res.status}`);
  check('...and the request stays pending (no half-approved state)', ir.status === 'pending' && !ir.reviewedBy);
  check('...and the application is untouched', (await getApp()).status === 'interested');

  res = await review(ir._id, poc, { status: 'approved', reviewNotes: 'Good progress' });
  check('approval is accepted', res.status === 200, `status ${res.status} ${res.body.message}`);
  ir = await getReq();
  appDoc = await getApp();
  check('application is now a regular "applied" one', appDoc.status === 'applied' && appDoc.applicationType === 'regular');
  check('application uses the resume chosen for the request', appDoc.resume === RESUME_B && appDoc.resumeSnapshot?.url === RESUME_B && appDoc.resumeSnapshot?.role === 'Data Analyst Resume');
  check('application history notes the PoC approval', appDoc.statusHistory.some(h => /approved by Campus PoC/.test(h.comment || '')));
  check('request links to the application', String(ir.applicationCreated) === String(appDoc._id));
  note = await lastNote(student._id, 'interest_approved');
  check('student notification says it was submitted, with a working link', !!note && /submitted/i.test(note.message) && note.link === '/student/applications');
  note = await lastNote(coordinator._id, 'application_update');
  check('job coordinator is told about the new application', !!note && note.link === '/coordinator/applications');
  check('label after approval: "applied (interest approved by PoC)"', (await label()) === 'applied (interest approved by PoC)', await label());
  csv = await exportCsv(job._id);
  check('coordinator export shows it was approved by the PoC', csv.text.includes('interest approved by PoC') && csv.text.includes('Approved'), csv.text.split('\n').slice(0, 2).join(' | '));

  res = await review(ir._id, poc, { status: 'rejected', rejectionReason: 'changed my mind' });
  check('an approved request cannot be rejected later', res.status === 409, `status ${res.status}`);
  check('application stays applied', (await getApp()).status === 'applied');
  res = await submit(job._id, { reason: REASON_2, resume: RESUME_B });
  check('no new interest request after approval', res.status === 400, `status ${res.status}`);

  // ---------- Deadline ----------
  section('Deadline passes before the PoC decides (#5)');
  const job2 = await mkJob({ title: 'BI Intern' });
  res = await submit(job2._id, { reason: REASON, resume: RESUME_A });
  check('interest for a second job accepted', res.status === 201, `status ${res.status}`);
  await Job.updateOne({ _id: job2._id }, { applicationDeadline: new Date(Date.now() - 60 * 1000) });
  const expired = await interestService.expirePastDeadlineInterestRequests();
  const ir2 = await InterestRequest.findOne({ student: student._id, job: job2._id });
  const app2 = await getApp(job2._id);
  check('one request expired', expired === 1, `expired ${expired}`);
  check('request is rejected with the deadline reason', ir2.status === 'rejected' && /deadline/i.test(ir2.rejectionReason));
  check('application is rejected with the deadline reason', app2.status === 'rejected' && /deadline/i.test(app2.feedback));
  note = await lastNote(student._id, 'interest_rejected');
  check('student is notified that it closed at the deadline', /closed/i.test(note?.title || '') && note.link === `/student/jobs/${job2._id}`);
  res = await submit(job2._id, { reason: REASON, resume: RESUME_A });
  check('cannot resubmit once the deadline has passed', res.status === 400, `status ${res.status}`);
  check('label after deadline: "Not approved by PoC (deadline passed)"', (await label(job2._id)) === 'Not approved by PoC (deadline passed)', await label(job2._id));
  csv = await exportCsv(job2._id);
  check('coordinator export shows "Not approved by PoC (deadline passed)"', csv.text.includes('Sam Student') && csv.text.includes('Not approved by PoC (deadline passed)'), csv.text.split('\n').slice(0, 2).join(' | '));

  section('Closed jobs');
  const closedJob = await mkJob({ title: 'Closed role', status: 'closed' });
  res = await submit(closedJob._id, { reason: REASON, resume: RESUME_A });
  check('interest on a closed job is refused', res.status === 400, `status ${res.status}`);

  // ---------- Regular apply ----------
  section('Regular Apply uses the chosen resume (#8)');
  const openJob = await mkJob({ title: 'Open role', eligibility: { readinessRequirement: 'no' } });
  res = await request(app).post('/api/applications').set(as(student)).send({ jobId: openJob._id, resume: 'https://evil.test/x.pdf' });
  check('apply with a resume that is not the student\'s is refused', res.status === 400, `status ${res.status}`);
  res = await request(app).post('/api/applications').set(as(student)).send({ jobId: openJob._id, coverLetter: '', customResponses: [], resume: RESUME_B });
  let app3 = await getApp(openJob._id);
  check('apply succeeds', res.status === 201, `status ${res.status} ${res.body.message}`);
  check('application uses the chosen resume (was ignored before)', app3?.resume === RESUME_B && app3?.resumeSnapshot?.role === 'Data Analyst Resume');
  res = await request(app).put(`/api/applications/${app3._id}/withdraw`).set(as(student));
  res = await request(app).post('/api/applications').set(as(student)).send({ jobId: openJob._id, resume: RESUME_A });
  app3 = await getApp(openJob._id);
  check('student can apply again after withdrawing', res.status === 201 && app3.status === 'applied' && app3.resume === RESUME_A, `status ${res.status}`);
  check('re-application reuses the same record', (await Application.countDocuments({ student: student._id, job: openJob._id })) === 1);

  // ---------- Lists ----------
  section('PoC list');
  res = await request(app).get('/api/jobs/interest-requests/all').set(as(poc));
  check('list loads for the PoC', res.status === 200, `status ${res.status}`);
  check('counts include withdrawn', res.body.counts && 'withdrawn' in res.body.counts, JSON.stringify(res.body.counts));
  {
    const listed = (res.body.requests || []).find((r) => String(r.job?._id || r.job) === String(job._id));
    check('PoC list shows who approved', listed?.reviewedByName === 'Pia Poc' && listed?.reviewedBy?.firstName === 'Pia', JSON.stringify(listed && { n: listed.reviewedByName }));
  }
  res = await request(app).get(`/api/jobs/${job._id}/match`).set(as(student));
  check('student job page data does not include the PoC name', res.status === 200 && !JSON.stringify(res.body.interestRequest || {}).includes('Pia'), `status ${res.status}`);
  {
    const notes = await Notification.find({ recipient: student._id });
    check('student notifications never name the PoC', notes.length > 0 && notes.every((n) => !`${n.title} ${n.message}`.includes('Pia')), `${notes.length} notes`);
  }
  res = await request(app).get(`/api/jobs/${job._id}/interest-requests`).set(as(poc));
  check('unused per-job list route is gone', res.status === 404, `status ${res.status}`);

  await mongoose.disconnect();
  await mongo.stop();
  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (err) => {
  originalConsole.log('Test crashed:', err);
  process.exit(1);
});
