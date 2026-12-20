// Student job notifications:
//  - a new job only notifies students whose role interests fit it (or who picked none),
//    and only on the job's campuses;
//  - applicants hear when a job moves stage (Interviews, On Hold, Filled), withdrawn and
//    rejected applicants don't, and internal stages are never announced;
//  - notification types the code sends (e.g. application_closed) are accepted by the model.
// Runs against a throwaway MongoDB (in-memory, or JOB_NOTIF_TEST_MONGO_URI if set).
// Run: npm run test:job-notifications   (from backend/)

const testMongoUri = process.env.JOB_NOTIF_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'job-notif-test-secret';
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
const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  let mongo = null;
  let uri = testMongoUri;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    uri = mongo.getUri();
  }
  await mongoose.connect(uri, { dbName: `job_notif_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const Campus = require('../models/Campus');
  const Application = require('../models/Application');
  const Notification = require('../models/Notification');
  const { jobMatchesInterests, notifyStudentsOfNewJob } = require('../services/jobNotificationService');

  const app = express();
  app.use(express.json());
  app.use('/api/jobs', require('../routes/jobs'));

  const campus = await Campus.create({ name: 'Test Campus', code: 'TST' });
  const otherCampus = await Campus.create({ name: 'Other Campus', code: 'OTH' });

  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });
  const mkStudent = (email, roles, c = campus) => mkUser({
    email, role: 'student', firstName: email.split('@')[0], lastName: 'S', campus: c._id,
    studentProfile: { openForRoles: roles }
  });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'C' });
  const dataFan = await mkStudent('data@test.local', ['Data Analyst', 'Business Analyst']);
  const webFan = await mkStudent('web@test.local', ['Web Developer']);
  const undecided = await mkStudent('undecided@test.local', []);
  const elsewhere = await mkStudent('elsewhere@test.local', ['Data Analyst'], otherCampus);
  const inactive = await mkUser({ email: 'gone@test.local', role: 'student', firstName: 'Gone', lastName: 'S', campus: campus._id, isActive: false, studentProfile: { openForRoles: ['Data Analyst'] } });

  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });
  const future = new Date(Date.now() + 7 * 864e5);
  const mkJob = (fields = {}) => Job.create({
    title: 'Data Analyst', company: { name: 'Acme' }, description: 'Analyse data', location: 'Pune',
    applicationDeadline: future, status: 'application_stage', createdBy: coordinator._id, coordinator: coordinator._id,
    roleCategory: 'Data Analyst', eligibility: { campuses: [campus._id] },
    ...fields
  });
  const notifsFor = (job, type) => Notification.find({ 'relatedEntity.id': job._id, type }).lean();
  const recipients = (list) => list.map(n => String(n.recipient));

  section('Matching rule');
  check('matches a picked role (case and spaces ignored)', jobMatchesInterests({ roleCategory: ' data analyst ' }, ['Data Analyst']));
  check('does not match other roles', !jobMatchesInterests({ roleCategory: 'Data Analyst' }, ['Web Developer']));
  check('students with no picked roles get every job', jobMatchesInterests({ roleCategory: 'Data Analyst' }, []));
  check('"Other" jobs go to everyone', jobMatchesInterests({ roleCategory: 'Other' }, ['Web Developer']));

  section('New job → only interested students on its campuses');
  const job = await mkJob();
  const notified = await notifyStudentsOfNewJob(job);
  const newJobNotifs = await notifsFor(job, 'new_job_posting');
  const got = recipients(newJobNotifs);
  check('student who picked the role is told', got.includes(String(dataFan._id)));
  check('student with no picked roles is told', got.includes(String(undecided._id)));
  check('student interested in other roles is not told', !got.includes(String(webFan._id)));
  check('student on another campus is not told', !got.includes(String(elsewhere._id)));
  check('inactive student is not told', !got.includes(String(inactive._id)));
  check('returns the notified students', notified.length === newJobNotifs.length && newJobNotifs.length === 2);
  const dataNotif = newJobNotifs.find(n => String(n.recipient) === String(dataFan._id));
  check('title says it fits their interest', dataNotif?.title === 'New Data Analyst job for you', dataNotif?.title);
  check('link opens the job', dataNotif?.link === `/student/jobs/${job._id}`);

  section('Job becomes visible via status change → same interest filter');
  const draft = await mkJob({ title: 'Web Intern', roleCategory: 'Web Developer', status: 'draft', eligibility: {} });
  let res = await request(app).patch(`/api/jobs/${draft._id}/status`).set(as(coordinator)).send({ status: 'application_stage' });
  check('status change accepted', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  await settle();
  const webGot = recipients(await notifsFor(draft, 'new_job_posting'));
  check('web student told', webGot.includes(String(webFan._id)));
  check('data student not told', !webGot.includes(String(dataFan._id)));
  check('no-campus job: interest filter still applies everywhere', webGot.includes(String(undecided._id)) && !webGot.includes(String(elsewhere._id)));

  section('Job moves stage → applicants are told');
  const applied = await Application.create({ job: job._id, student: dataFan._id, status: 'applied' });
  await Application.create({ job: job._id, student: webFan._id, status: 'withdrawn' });
  await Application.create({ job: job._id, student: undecided._id, status: 'rejected' });

  res = await request(app).patch(`/api/jobs/${job._id}/status`).set(as(coordinator)).send({ status: 'interviewing' });
  check('moved to interviewing', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  await settle();
  let statusNotifs = await notifsFor(job, 'job_status_update');
  check('active applicant told', recipients(statusNotifs).includes(String(dataFan._id)));
  check('withdrawn and rejected applicants not told', statusNotifs.length === 1, `got ${statusNotifs.length}`);
  check('uses the student label', /Interviews Ongoing/.test(statusNotifs[0]?.title || ''), statusNotifs[0]?.title);

  res = await request(app).patch(`/api/jobs/${job._id}/status`).set(as(coordinator)).send({ status: 'on_hold', notes: 'Company is reworking the role' });
  await settle();
  statusNotifs = await notifsFor(job, 'job_status_update');
  const hold = statusNotifs.find(n => /On Hold/.test(n.title));
  check('on hold is announced with the note', hold && /paused/.test(hold.message) && /reworking the role/.test(hold.message), hold?.message);

  res = await request(app).patch(`/api/jobs/${job._id}/status`).set(as(coordinator)).send({ status: 'draft' });
  await settle();
  check('internal stage (draft) is not announced', (await notifsFor(job, 'job_status_update')).length === 2);

  section('Edit form status change (PUT) → applicants are told');
  res = await request(app).put(`/api/jobs/${job._id}`).set(as(coordinator)).send({ status: 'hr_shortlisting' });
  check('PUT accepted', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  await settle();
  check('shortlisting announced', (await notifsFor(job, 'job_status_update')).some(n => /Shortlisting/.test(n.title)));

  section('Cancelling → "application closed" notification is saved');
  res = await request(app).patch(`/api/jobs/${job._id}/status`).set(as(coordinator)).send({ status: 'closed', notes: 'Company withdrew the opening' });
  check('cancel accepted', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  await settle();
  const closedNotifs = await Notification.find({ recipient: dataFan._id, type: 'application_closed' }).lean();
  check('application_closed notification exists (was rejected by the model before)', closedNotifs.length === 1);
  check('cancel does not also send a stage update', !(await notifsFor(job, 'job_status_update')).some(n => /Cancelled/.test(n.title)));
  check('application rejected with the reason', (await Application.findById(applied._id)).status === 'rejected');

  section('Other notification types the code sends are accepted');
  for (const type of ['job_readiness_comment', 'job_readiness_rating', 'job_ready_approved', 'job_ready_pending', 'job_assigned']) {
    let ok = true;
    try { await Notification.create({ recipient: dataFan._id, type, title: 't', message: 'm' }); } catch { ok = false; }
    check(`${type} saves`, ok);
  }

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
