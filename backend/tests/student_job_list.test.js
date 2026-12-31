// Student job lists (GET /api/jobs and GET /api/jobs/matching):
//  - a job saved without a campus or house list (older or imported jobs) is open to everyone and
//    shows in the list and in Matching (it used to be hidden: `$size: 0` doesn't match a missing field);
//  - campus- and house-restricted jobs still show only to those students;
//  - Active holds running jobs; a finished job goes to Past even before its deadline;
//  - campus and female-only rules block both Apply and Show Interest on the server (no waiver).
// Runs against a throwaway MongoDB (in-memory, or STUDENT_JOBS_TEST_MONGO_URI if set).
// Run: npm run test:student-jobs   (from backend/)

const testMongoUri = process.env.STUDENT_JOBS_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
process.env.JWT_SECRET = 'student-jobs-test-secret';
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

(async () => {
  let mongo = null;
  let uri = testMongoUri;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    uri = mongo.getUri();
  }
  await mongoose.connect(uri, { dbName: `student_jobs_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const Campus = require('../models/Campus');

  const app = express();
  app.use(express.json());
  app.use('/api/jobs', require('../routes/jobs'));
  app.use('/api/applications', require('../routes/applications'));

  const RESUME = 'https://files.test.local/cv.pdf';
  const [jashpur, pune] = await Campus.create([{ name: 'Jashpur', code: 'JSP' }, { name: 'Pune', code: 'PUN' }]);
  const coordinator = await User.create({
    email: 'coord@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'coordinator', firstName: 'Cora', lastName: 'C'
  });
  const student = await User.create({
    email: 'stu@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'student', firstName: 'Sam', lastName: 'S', campus: jashpur._id,
    gender: 'male',
    studentProfile: { profileStatus: 'approved', houseName: 'Bageshree', resume: RESUME, resumes: [{ resume: RESUME, fileName: 'CV', isPrimary: true }] }
  });
  const female = await User.create({
    email: 'fem@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'student', firstName: 'Fia', lastName: 'F', campus: jashpur._id, gender: 'female',
    studentProfile: { profileStatus: 'approved', houseName: 'Bageshree', resume: RESUME, resumes: [{ resume: RESUME, fileName: 'CV', isPrimary: true }] }
  });
  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });

  const future = new Date(Date.now() + 7 * 864e5);
  const pastDate = new Date(Date.now() - 3 * 864e5);
  const base = (title, extra = {}) => ({
    title, company: { name: 'Acme' }, description: 'Role', location: 'Pune', jobType: 'full_time',
    applicationDeadline: future, status: 'application_stage', createdBy: coordinator._id,
    requiredSkills: [], ...extra
  });

  await Job.create(base('Open to all'));
  await Job.create(base('Jashpur only', { eligibility: { campuses: [jashpur._id] } }));
  await Job.create(base('Pune only', { eligibility: { campuses: [pune._id] } }));
  await Job.create(base('Bageshree only', { eligibility: { houses: ['Bageshree'] } }));
  await Job.create(base('Other house only', { eligibility: { houses: ['Malhar'] } }));
  await Job.create(base('Filled early', { status: 'filled' }));
  await Job.create(base('Deadline passed', { applicationDeadline: pastDate }));
  // Saved without campus / house lists, as older or imported jobs are
  const legacy = base('Legacy no lists');
  await Job.collection.insertOne({ ...legacy, eligibility: { openForAll: true }, createdAt: new Date(), updatedAt: new Date() });

  const titles = (res) => (res.body.jobs || res.body || []).map((j) => j.title).sort();

  section('Active list');
  let res = await request(app).get('/api/jobs?summary=lite&jobType=full_time').set(as(student));
  const active = titles(res);
  check('200', res.status === 200, `${res.status}`);
  check('job without campus/house lists is shown', active.includes('Legacy no lists'), active.join(', '));
  check('open and own-campus jobs shown', active.includes('Open to all') && active.includes('Jashpur only'), active.join(', '));
  check('other campus hidden', !active.includes('Pune only'));
  check('own house shown, other house hidden', active.includes('Bageshree only') && !active.includes('Other house only'));
  check('finished job not under Active', !active.includes('Filled early'));
  check('expired job not under Active', !active.includes('Deadline passed'));

  section('Past list');
  res = await request(app).get('/api/jobs?summary=lite&jobType=full_time&past=true').set(as(student));
  const past = titles(res);
  check('finished job (deadline ahead) is under Past', past.includes('Filled early'), past.join(', '));
  check('expired job is under Past', past.includes('Deadline passed'));
  check('running jobs not under Past', !past.includes('Open to all') && !past.includes('Legacy no lists'));
  check('other campus still hidden in Past', !past.includes('Pune only'));

  section('Matching');
  res = await request(app).get('/api/jobs/matching').set(as(student));
  const matching = titles(res);
  check('job without lists appears in Matching', matching.includes('Legacy no lists'), matching.join(', '));
  check('other campus not in Matching', !matching.includes('Pune only'));

  section('Campus and female-only rules (no waiver)');
  const femaleOnly = await Job.create(base('Female only role', { eligibility: { femaleOnly: true } }));
  const puneJob = await Job.findOne({ title: 'Pune only' });
  const openJob = await Job.findOne({ title: 'Open to all' });
  const REASON = 'I have built two dashboards in my projects and I am practising SQL daily to close the gap.';
  const apply = (u, job) => request(app).post('/api/applications').set(as(u)).send({ jobId: String(job._id), resume: RESUME });
  const interest = (u, job) => request(app).post(`/api/jobs/${job._id}/interest`).set(as(u)).send({ reason: REASON, resume: RESUME });

  res = await apply(student, femaleOnly);
  check('male student cannot apply to a female-only job', res.status === 403 && res.body.code === 'not_eligible_gender', `${res.status} ${JSON.stringify(res.body)}`);
  res = await interest(student, femaleOnly);
  check('male student cannot show interest in a female-only job', res.status === 403 && res.body.code === 'not_eligible_gender', `${res.status} ${JSON.stringify(res.body)}`);
  res = await apply(student, puneJob);
  check('other-campus job: apply refused', res.status === 403 && res.body.code === 'not_eligible_campus', `${res.status} ${JSON.stringify(res.body)}`);
  res = await interest(student, puneJob);
  check('other-campus job: interest refused', res.status === 403 && res.body.code === 'not_eligible_campus', `${res.status} ${JSON.stringify(res.body)}`);
  res = await apply(female, femaleOnly);
  check('female student can apply to a female-only job', res.status === 201 || res.status === 200, `${res.status} ${JSON.stringify(res.body)}`);
  res = await apply(student, openJob);
  check('open job: apply still works', res.status === 201 || res.status === 200, `${res.status} ${JSON.stringify(res.body)}`);

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
