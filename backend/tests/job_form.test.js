// Coordinator job form → API:
//  - POST / PUT only accept statuses that are pipeline stages (no "draft text-gray-600" etc.);
//  - PUT keeps server/student-owned data (questions, timeline, placementsCount) and the company PoC;
//  - blank custom requirement rows are dropped instead of failing with a 500;
//  - an empty max positions saves as 1;
//  - higher education with no accepted degrees means "any degree";
//  - council post eligibility needs an approved council service entry.
// Runs against a throwaway MongoDB (in-memory, or JOB_FORM_TEST_MONGO_URI if set).
// Run: npm run test:job-form   (from backend/)

const testMongoUri = process.env.JOB_FORM_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'job-form-test-secret';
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
  let mongo = null;
  let uri = testMongoUri;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    uri = mongo.getUri();
  }
  await mongoose.connect(uri, { dbName: `job_form_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const { calculateEligibilityMatch } = require('../services/matchService');

  const app = express();
  app.use(express.json());
  app.use('/api/jobs', require('../routes/jobs'));

  const coordinator = await User.create({
    email: 'coord@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'coordinator', firstName: 'Cora', lastName: 'C'
  });
  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });
  const future = new Date(Date.now() + 7 * 864e5).toISOString();
  const base = (fields = {}) => ({
    title: 'Data Analyst',
    company: { name: 'Acme', pocName: 'Priya', pocContact: '9999999999', pocEmail: 'priya@acme.test' },
    description: 'Analyse data', location: 'Pune', roleCategory: 'Data Analyst',
    applicationDeadline: future, status: 'draft',
    ...fields
  });

  section('Status must be a pipeline stage');
  let res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({ status: 'draft text-gray-600' }));
  check('POST rejects a junk status with 400', res.status === 400, show(res));
  res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({ status: 'published' }));
  check('POST rejects "published" (not a stage)', res.status === 400, show(res));
  res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({ status: 'draft' }));
  check('POST accepts a real stage', res.status === 201, show(res));
  const created = res.body.job;

  res = await request(app).put(`/api/jobs/${created._id}`).set(as(coordinator)).send({ status: 'filled text-purple-600' });
  check('PUT rejects a junk status with 400', res.status === 400, show(res));
  check('job status unchanged', (await Job.findById(created._id)).status === 'draft');
  res = await request(app).put(`/api/jobs/${created._id}`).set(as(coordinator)).send({ status: 'on_hold' });
  check('PUT accepts on_hold', res.status === 200, show(res));

  section('Max positions');
  check('blank maxPositions on POST saves as 1', created.maxPositions === 1, String(created.maxPositions));
  res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({ maxPositions: '' }));
  check('maxPositions "" → 1', res.status === 201 && res.body.job.maxPositions === 1, show(res));
  res = await request(app).put(`/api/jobs/${created._id}`).set(as(coordinator)).send({ maxPositions: null });
  check('PUT maxPositions null → 1', res.status === 200 && res.body.job.maxPositions === 1, show(res));
  res = await request(app).put(`/api/jobs/${created._id}`).set(as(coordinator)).send({ maxPositions: '3' });
  check('PUT maxPositions "3" → 3', res.status === 200 && res.body.job.maxPositions === 3, show(res));

  section('Blank custom requirement rows');
  res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({
    customRequirements: [{ requirement: '', isMandatory: true }, { requirement: '  Own a laptop ', isMandatory: false }],
    requirements: ['', 'SQL'], responsibilities: ['  ']
  }));
  check('POST with a blank row succeeds (not 500)', res.status === 201, show(res));
  check('blank custom requirement dropped, real one kept',
    res.body.job?.customRequirements?.length === 1 && res.body.job.customRequirements[0].requirement === 'Own a laptop');
  check('blank requirement / responsibility bullets dropped',
    res.body.job?.requirements?.length === 1 && res.body.job?.responsibilities?.length === 0);
  res = await request(app).post('/api/jobs').set(as(coordinator)).send(base({ jobType: 'not_a_type' }));
  check('schema validation error on POST → 400', res.status === 400, show(res));

  section('PUT keeps newer server / student data');
  const job = await Job.findById(created._id);
  job.questions.push({ question: 'Is it remote?', askedBy: coordinator._id });
  job.timeline.push({ event: 'custom', description: 'Company call done' });
  job.placementsCount = 2;
  await job.save();
  const timelineBefore = job.timeline.length;

  // The form sends back the copy it loaded earlier: no questions, an old timeline, placements 0,
  // and a company object rebuilt by the form.
  res = await request(app).put(`/api/jobs/${job._id}`).set(as(coordinator)).send({
    _id: String(job._id), title: 'Senior Data Analyst',
    questions: [], timeline: [], statusHistory: [], placementsCount: 0,
    createdBy: String(new mongoose.Types.ObjectId()), discordThreadId: 'stale',
    company: { name: 'Acme', website: 'https://acme.test', description: '', logo: '',
      pocName: 'Priya', pocContact: '9999999999', pocEmail: 'priya@acme.test' }
  });
  check('PUT accepted', res.status === 200, show(res));
  const after = await Job.findById(job._id);
  check('title updated', after.title === 'Senior Data Analyst');
  check('questions kept', after.questions.length === 1);
  check('timeline kept', after.timeline.length === timelineBefore, `${after.timeline.length} vs ${timelineBefore}`);
  check('placementsCount kept', after.placementsCount === 2);
  check('createdBy kept', String(after.createdBy) === String(coordinator._id));
  check('discordThreadId not overwritten', after.discordThreadId !== 'stale');
  check('company PoC kept', after.company.pocName === 'Priya' && after.company.pocEmail === 'priya@acme.test' && after.company.pocContact === '9999999999');

  section('Higher education rule');
  const heJob = (acceptedDegrees) => ({ eligibility: { higherEducation: { required: true, acceptedDegrees } } });
  const student = (higherEducation) => ({ studentProfile: { higherEducation } });
  const he = (job, s) => calculateEligibilityMatch(s, job).details.higherEducation;

  let d = he(heJob([]), student([{ degree: 'BCA' }]));
  check('empty accepted list + a degree → passes', d.meets === true);
  d = he(heJob([]), student([]));
  check('empty accepted list + no degree → fails', d.meets === false);
  check('message names the requirement (no dangling "Requires ")', /Requires \S/.test(d.message) && !/Requires\s*$/.test(d.message), d.message);
  d = he(heJob([]), student([{ degree: '  ' }]));
  check('empty list: a blank degree entry does not count', d.meets === false);
  d = he(heJob(['Any Graduate']), student([{ degree: '' }]));
  check('"Any Graduate": a blank degree entry does not count', d.meets === false);
  d = he(heJob(['Any Graduate']), student([{ degree: 'B.A' }]));
  check('"Any Graduate": a real degree passes', d.meets === true);
  d = he(heJob(['MBA']), student([{ degree: 'B.A' }]));
  check('specific list still enforced', d.meets === false && /MBA/.test(d.message), d.message);

  section('Council post rule');
  const councilJob = { eligibility: { councilPosts: [{ post: 'General Secretary', minMonths: 3 }] } };
  const cs = (entries) => ({ studentProfile: { councilService: entries } });
  const council = (s) => calculateEligibilityMatch(s, councilJob);
  let r = council(cs([{ post: 'General Secretary', monthsServed: 4, status: 'approved' }]));
  check('approved matching post passes', r.details.councilPost?.meets === true && r.total === 1 && r.passed === 1);
  r = council(cs([{ post: 'General Secretary', monthsServed: 6, status: 'pending' }]));
  check('pending entry does not count', r.details.councilPost?.meets === false);
  r = council(cs([{ post: 'Sports Captain', monthsServed: 6, status: 'approved' }]));
  check('approved but other post fails', r.details.councilPost?.meets === false && /General Secretary/.test(r.details.councilPost.message));
  r = council(cs([{ post: 'General Secretary', monthsServed: 1, status: 'approved' }]));
  check('too few months fails', r.details.councilPost?.meets === false);
  r = council(cs([]));
  check('no council service fails', r.details.councilPost?.meets === false);
  r = calculateEligibilityMatch(cs([]), { eligibility: { councilPosts: [{ post: '' }] } });
  check('blank council rows are not a rule', !r.details.councilPost && r.total === 0);

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
