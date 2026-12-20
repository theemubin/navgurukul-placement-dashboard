// Application screens (coordinator Applications page, Campus PoC student page / dashboard, student views):
//  - searches with regex characters ("c++", "(") do not 500;
//  - GET /applications?summary=counts returns raw per-status counts that match the list (incl. interested);
//  - lite list carries the application's chosen resume and the student's resolved (Ghar-first) profile;
//  - a Campus PoC's ?student= filter is kept (own campus) and empty for other campuses; GET /:id is campus-checked;
//  - students never get intervention notes / PoC recommendation / changedBy;
//  - stats treat hr_shortlisting / application_stage / interviewing as in progress, withdrawn is not "rejected",
//    company tracking has no NaN counts;
//  - jobs bulk-update clears the affected students' cached application data.
// Runs against a throwaway in-memory MongoDB.
// Run: npm run test:application-screens   (from backend/)

delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'application-screens-test-secret';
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
const show = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
const hasKeyDeep = (value, key) => {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(v => hasKeyDeep(v, key));
  return Object.keys(value).some(k => k === key || hasKeyDeep(value[k], key));
};

(async () => {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri(), { dbName: `application_screens_test_${Date.now()}` });

  const User = require('../models/User');
  const Campus = require('../models/Campus');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  require('../models/Skill');
  const cacheService = require('../services/redisCacheService');

  const invalidated = [];
  const originalInvalidate = cacheService.invalidateApplicationCache.bind(cacheService);
  cacheService.invalidateApplicationCache = async (studentId) => {
    invalidated.push(String(studentId));
    return originalInvalidate(studentId);
  };

  const app = express();
  app.use(express.json());
  app.use('/api/applications', require('../routes/applications'));
  app.use('/api/jobs', require('../routes/jobs'));
  app.use('/api/users', require('../routes/users'));
  app.use('/api/stats', require('../routes/stats'));

  check('test process cannot see the real database URL', !process.env.MONGODB_URI);

  // ---------- Seed ----------
  const campusA = await Campus.create({ name: 'Campus A', code: 'CA' });
  const campusB = await Campus.create({ name: 'Campus B', code: 'CB' });
  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'Coord' });
  const manager = await mkUser({ email: 'manager@test.local', role: 'manager', firstName: 'Mia', lastName: 'Manager' });
  const poc = await mkUser({ email: 'poc@test.local', role: 'campus_poc', firstName: 'Pia', lastName: 'Poc', campus: campusA._id });
  const profile = (extra = {}) => ({ profileStatus: 'approved', currentSchool: 'School of Programming', ...extra });
  const s1 = await mkUser({
    email: 's1@test.local', role: 'student', firstName: 'Asha', lastName: 'One', campus: campusA._id,
    studentProfile: profile({
      resume: '/uploads/profile-resume.pdf',
      currentModule: 'Local Module',
      externalData: { ghar: { currentSchool: { value: 'School of Business' }, currentModule: { value: 'Ghar Module' } } }
    })
  });
  const s2 = await mkUser({ email: 's2@test.local', role: 'student', firstName: 'Bina', lastName: 'Two', campus: campusA._id, studentProfile: profile() });
  const s3 = await mkUser({ email: 's3@test.local', role: 'student', firstName: 'Chet', lastName: 'Three', campus: campusA._id, studentProfile: profile() });
  const s4 = await mkUser({ email: 's4@test.local', role: 'student', firstName: 'Dev', lastName: 'Four', campus: campusB._id, studentProfile: profile() });

  const deadline = new Date(Date.now() + 7 * 864e5);
  const mkJob = (title, company) => Job.create({
    title, company: { name: company }, description: 'd', location: 'Pune', applicationDeadline: deadline,
    status: 'interviewing', createdBy: coordinator._id, coordinator: coordinator._id, maxPositions: 5
  });
  const job1 = await mkJob('Data Analyst', 'Acme');
  const job2 = await mkJob('Developer', 'Beta');
  const job3 = await mkJob('Tester', 'Gamma');

  const app1 = await Application.create({
    student: s1._id, job: job1._id, status: 'hr_shortlisting',
    resume: '/uploads/chosen-resume.pdf',
    resumeSnapshot: { role: 'Data Resume', url: '/uploads/chosen-resume.pdf' },
    feedback: 'Good profile',
    statusHistory: [{ status: 'hr_shortlisting', changedAt: new Date(), changedBy: coordinator._id, comment: 'moved' }],
    interventions: [{ actionType: 'poc_counseling', note: 'SECRET-INTERNAL-NOTE', createdBy: poc._id }],
    specialRecommendation: { isRecommended: true, recommendedBy: poc._id, reason: 'Strong candidate' },
    roundResults: [{ round: 0, roundName: 'Screening', status: 'pending', evaluatedBy: coordinator._id }]
  });
  await Application.create({ student: s1._id, job: job2._id, status: 'application_stage' });
  await Application.create({ student: s1._id, job: job3._id, status: 'interested' });
  const app2 = await Application.create({ student: s2._id, job: job1._id, status: 'interviewing' });
  await Application.create({ student: s3._id, job: job1._id, status: 'withdrawn' });
  const app4 = await Application.create({ student: s4._id, job: job1._id, status: 'applied' });

  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });

  // ---------- Search escaping ----------
  section('Searches with regex characters');
  let res = await request(app).get('/api/applications').query({ search: 'c++' }).set(as(coordinator));
  check('applications search "c++" → 200', res.status === 200, show(res));
  res = await request(app).get('/api/applications').query({ search: '(intern' }).set(as(coordinator));
  check('applications search "(intern" → 200', res.status === 200, show(res));
  res = await request(app).get('/api/applications').query({ search: 'Asha', summary: 'lite' }).set(as(coordinator));
  check('applications search still finds a student by name', res.status === 200 && res.body.applications?.length === 2, show(res));
  res = await request(app).get('/api/jobs').query({ search: 'c++', company: '[' }).set(as(coordinator));
  check('jobs search "c++" / company "[" → 200', res.status === 200, show(res));
  res = await request(app).get('/api/users').query({ search: 'c++' }).set(as(manager));
  check('users search "c++" → 200', res.status === 200, show(res));

  // ---------- Status counts ----------
  section('Status counts match the list');
  res = await request(app).get('/api/applications').query({ summary: 'counts' }).set(as(coordinator));
  const by = res.body.byStatus || {};
  check('counts → 200 with byStatus', res.status === 200 && !!res.body.byStatus, show(res));
  check('total excludes interested like the default list (5)', res.body.counts?.total === 5, show(res));
  check('raw triage statuses are counted on their own',
    by.hr_shortlisting === 1 && by.application_stage === 1 && by.interviewing === 1 && by.withdrawn === 1 && by.applied === 1, JSON.stringify(by));
  check('interested count is reported for staff (1)', by.interested === 1, JSON.stringify(by));
  const listInterested = await request(app).get('/api/applications').query({ status: 'interested', summary: 'lite' }).set(as(coordinator));
  check('interested pill count = interested list size', listInterested.body.pagination?.total === by.interested, show(listInterested));
  const listAll = await request(app).get('/api/applications').query({ summary: 'lite' }).set(as(coordinator));
  check('"All" pill count = default list size', listAll.body.pagination?.total === res.body.counts?.total, show(listAll));
  res = await request(app).get('/api/applications').query({ summary: 'counts', job: String(job1._id) }).set(as(coordinator));
  check('counts respect the job filter', res.body.counts?.total === 4, show(res));

  // ---------- Lite list fields ----------
  section('Lite list carries resume and resolved profile');
  res = await request(app).get('/api/applications').query({ summary: 'lite', job: String(job1._id) }).set(as(coordinator));
  const liteApp1 = (res.body.applications || []).find(a => String(a._id) === String(app1._id));
  check('lite: application resume + snapshot', liteApp1?.resume === '/uploads/chosen-resume.pdf' && liteApp1?.resumeSnapshot?.url === '/uploads/chosen-resume.pdf', JSON.stringify(liteApp1));
  check('lite: studentProfile (not profile) with the profile resume', liteApp1?.student?.studentProfile?.resume === '/uploads/profile-resume.pdf');
  check('lite: resolvedProfile prefers Ghar school / module',
    liteApp1?.student?.resolvedProfile?.currentSchool === 'School of Business' && liteApp1?.student?.resolvedProfile?.currentModule === 'Ghar Module',
    JSON.stringify(liteApp1?.student?.resolvedProfile));
  res = await request(app).get(`/api/applications/${app1._id}`).set(as(coordinator));
  check('detail (coordinator): resolvedProfile + specialRecommendation + roundResults',
    res.body.student?.resolvedProfile?.currentSchool === 'School of Business'
      && res.body.specialRecommendation?.isRecommended === true
      && res.body.roundResults?.[0]?.roundName === 'Screening', show(res));

  // ---------- Campus PoC scope ----------
  section('Campus PoC student filter and detail access');
  res = await request(app).get('/api/applications').query({ student: String(s1._id), summary: 'lite' }).set(as(poc));
  check('PoC ?student=own student → only that student (3)',
    res.status === 200 && res.body.applications?.length === 3 && res.body.applications.every(a => String(a.student?._id) === String(s1._id)), show(res));
  res = await request(app).get('/api/applications').query({ student: String(s4._id), summary: 'lite' }).set(as(poc));
  check('PoC ?student=other campus student → empty', res.status === 200 && res.body.applications?.length === 0, show(res));
  res = await request(app).get('/api/applications').query({ student: 'not-an-id' }).set(as(poc));
  check('PoC ?student=junk → empty, not 500', res.status === 200 && res.body.applications?.length === 0, show(res));
  res = await request(app).get('/api/applications').query({ summary: 'lite' }).set(as(poc));
  check('PoC without filter → own campus only (5)', res.body.applications?.length === 5, show(res));
  res = await request(app).get(`/api/applications/${app4._id}`).set(as(poc));
  check('PoC GET /:id of another campus → 403', res.status === 403, show(res));
  res = await request(app).get(`/api/applications/${app1._id}`).set(as(poc));
  check('PoC GET /:id of own campus → 200', res.status === 200, show(res));

  // ---------- Student views ----------
  section('Students do not get staff-only fields');
  res = await request(app).get(`/api/applications/${app1._id}`).set(as(s1));
  check('student GET /:id → 200', res.status === 200, show(res));
  check('student GET /:id: no interventions / note text', !hasKeyDeep(res.body, 'interventions') && !JSON.stringify(res.body).includes('SECRET-INTERNAL-NOTE'));
  check('student GET /:id: no specialRecommendation / changedBy / evaluatedBy / feedbackBy',
    !('specialRecommendation' in res.body) && !hasKeyDeep(res.body, 'changedBy') && !hasKeyDeep(res.body, 'evaluatedBy') && !('feedbackBy' in res.body));
  check('student GET /:id: keeps feedback and status history comments', res.body.feedback === 'Good profile' && res.body.statusHistory?.[0]?.comment === 'moved');
  res = await request(app).get(`/api/applications/${app2._id}`).set(as(s1));
  check("student GET /:id of someone else's application → 403", res.status === 403, show(res));
  res = await request(app).get('/api/applications').set(as(s1));
  check('student default list: no intervention notes', res.status === 200 && res.body.applications?.length === 3 && !JSON.stringify(res.body).includes('SECRET-INTERNAL-NOTE'), show(res));
  res = await request(app).get('/api/applications').query({ summary: 'lite' }).set(as(s1));
  check('student lite list: no changedBy', res.status === 200 && !hasKeyDeep(res.body, 'changedBy'), show(res));
  res = await request(app).get('/api/stats/student').set(as(s1));
  check('/stats/student: inProgress counts hr_shortlisting + application_stage (2)', res.body.stats?.inProgress === 2, show(res));
  check('/stats/student: recentApplications without intervention notes',
    Array.isArray(res.body.recentApplications) && !JSON.stringify(res.body).includes('SECRET-INTERNAL-NOTE') && !hasKeyDeep(res.body.recentApplications, 'interventions'), show(res));

  // ---------- PoC stats ----------
  section('Campus PoC stats use one in-progress set');
  res = await request(app).get('/api/stats/campus-poc/school-tracking').set(as(poc));
  const schoolStudents = (res.body || []).flatMap(s => s.students || []);
  const statusOf = (u) => schoolStudents.find(s => String(s.studentId) === String(u._id))?.status;
  check('school tracking → 200', res.status === 200, show(res));
  check('school tracking: interviewing-only student is in progress', statusOf(s2) === 'in_progress', JSON.stringify(schoolStudents));
  check('school tracking: withdrawn-only student is not rejected', statusOf(s3) && statusOf(s3) !== 'rejected', JSON.stringify(schoolStudents));
  check('school tracking: no school counts a rejection', (res.body || []).every(s => s.rejected === 0));

  res = await request(app).get('/api/stats/campus-poc/student-summary').set(as(poc));
  const summaryOf = (u) => (res.body.students || []).find(s => String(s.studentId) === String(u._id));
  check('student summary → 200', res.status === 200, show(res));
  check('student summary: interviewing-only student is in progress', summaryOf(s2)?.placementStatus === 'in_progress', JSON.stringify(summaryOf(s2)));
  check('student summary: withdrawn-only student is not rejected', summaryOf(s3)?.placementStatus === 'not_applied', JSON.stringify(summaryOf(s3)));
  check('student summary: hr_shortlisting student has 2 active applications', summaryOf(s1)?.activeApplications === 2, JSON.stringify(summaryOf(s1)));

  res = await request(app).get('/api/stats/campus-poc/company-tracking').set(as(poc));
  const acme = (res.body || []).find(c => c.company === 'Acme');
  check('company tracking → 200', res.status === 200, show(res));
  check('company tracking: every status count is a number', (res.body || []).every(c => Object.values(c.statusCounts).every(v => typeof v === 'number')), JSON.stringify((res.body || []).map(c => c.statusCounts)));
  check('company tracking: hr_shortlisting + interviewing count as in progress', acme?.statusCounts?.in_progress === 2 && acme?.statusCounts?.withdrawn === 1, JSON.stringify(acme?.statusCounts));

  res = await request(app).get('/api/stats/campus-poc/eligible-jobs').set(as(poc));
  const jobs = res.body.jobs || res.body;
  const eligibleJob1 = (Array.isArray(jobs) ? jobs : []).find(j => String(j._id) === String(job1._id));
  check('eligible jobs → 200', res.status === 200, show(res));
  check('eligible jobs: hr_shortlisting + interviewing are in progress', eligibleJob1?.statusCounts?.in_progress === 2, JSON.stringify(eligibleJob1?.statusCounts));

  // ---------- Bulk update cache ----------
  section('Bulk update clears student caches');
  invalidated.length = 0;
  res = await request(app).post(`/api/jobs/${job1._id}/bulk-update`).set(as(coordinator))
    .send({ applicationIds: [String(app2._id)], action: 'set_status', status: 'shortlisted' });
  check('bulk-update → 200', res.status === 200 && res.body.updated === 1, show(res));
  check('bulk-update invalidates the affected student cache', invalidated.includes(String(s2._id)), JSON.stringify(invalidated));

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
