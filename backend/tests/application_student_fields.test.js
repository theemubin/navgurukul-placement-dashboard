// Regression test: application endpoints must never send a student's password hash,
// aiApiKeys or exportPresets. GET /api/applications used to populate 'student' twice,
// and the second populate (no select) replaced the first and loaded the whole User.
// Runs against a throwaway in-memory MongoDB, never the real database.
// Run: npm run test:app-fields   (from backend/)

// Make sure nothing real is reachable from this process
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
process.env.JWT_SECRET = 'application-fields-test-secret';
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log', 'warn'];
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

// Walks the JSON body and reports every sensitive key or bcrypt-looking string.
const findLeaks = (body) => {
  const leaks = [];
  const walk = (value, path) => {
    if (typeof value === 'string') {
      if (value.startsWith('$2')) leaks.push(`${path} looks like a bcrypt hash`);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [k, v] of Object.entries(value)) {
      if (['password', 'aiApiKeys', 'exportPresets'].includes(k)) leaks.push(`${path}.${k}`);
      walk(v, `${path}.${k}`);
    }
  };
  walk(body, '$');
  return leaks;
};

(async () => {
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());

  const User = require('../models/User');
  const Campus = require('../models/Campus');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  require('../models/Skill'); // GET /:id populates studentProfile.skills.skill

  const app = express();
  app.use(express.json());
  app.use('/api/applications', require('../routes/applications'));

  check('test process cannot see the real database URL', !process.env.MONGODB_URI);

  // ---------- Seed ----------
  const campus = await Campus.create({ name: 'Test Campus', code: 'TST' });
  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });

  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'Coord' });
  const manager = await mkUser({ email: 'manager@test.local', role: 'manager', firstName: 'Mia', lastName: 'Manager' });
  const poc = await mkUser({ email: 'poc@test.local', role: 'campus_poc', firstName: 'Pia', lastName: 'Poc', campus: campus._id });
  const student = await mkUser({
    email: 'student@test.local', role: 'student', firstName: 'Sam', lastName: 'Student', campus: campus._id,
    aiApiKeys: [{ key: 'sk-secret-test-key', label: 'mine' }],
    exportPresets: [{ name: 'preset' }],
    studentProfile: { profileStatus: 'approved', currentSchool: 'School of Programming' },
    discord: { userId: '123456789012345678' }
  });

  const stored = await User.findById(student._id).select('password').lean();
  check('seeded student has a bcrypt password hash', String(stored.password || '').startsWith('$2'));

  const job = await Job.create({
    title: 'Data Analyst', company: { name: 'Acme' }, description: 'Analyse data', location: 'Pune',
    applicationDeadline: new Date(Date.now() + 7 * 24 * 3600 * 1000), status: 'application_stage',
    createdBy: coordinator._id, coordinator: coordinator._id
  });
  const application = await Application.create({ student: student._id, job: job._id, status: 'applied' });

  const token = (u) => jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET);
  const as = (u) => ({ Authorization: `Bearer ${token(u)}` });

  const expectClean = (label, res) => {
    const leaks = findLeaks(res.body);
    const raw = JSON.stringify(res.body);
    check(`${label}: 200`, res.status === 200, `status ${res.status} ${raw.slice(0, 200)}`);
    check(`${label}: no password / aiApiKeys / exportPresets`, leaks.length === 0, leaks.join(', '));
    check(`${label}: no secret values in the body`, !raw.includes('sk-secret-test-key') && !/"\$2[aby]?\$/.test(raw));
  };

  // ---------- GET /api/applications (default list) ----------
  for (const [role, user] of [['coordinator', coordinator], ['manager', manager], ['campus_poc', poc], ['student', student]]) {
    section(`GET /api/applications as ${role}`);
    const res = await request(app).get('/api/applications?page=1&limit=5').set(as(user));
    expectClean(role, res);
    const s = res.body.applications?.[0]?.student;
    check(`${role}: list still has the student's name, email and campus name`,
      s?.firstName === 'Sam' && s?.lastName === 'Student' && s?.email === 'student@test.local' && s?.campus?.name === 'Test Campus',
      JSON.stringify(s));
  }

  // ---------- Other read paths ----------
  section('GET /api/applications?summary=triage');
  let res = await request(app).get(`/api/applications?summary=triage&job=${job._id}`).set(as(coordinator));
  expectClean('triage', res);
  check('triage: still has the student name and campus', res.body.applications?.[0]?.student?.campus?.name === 'Test Campus');

  section('GET /api/applications?summary=lite');
  res = await request(app).get('/api/applications?summary=lite').set(as(coordinator));
  expectClean('lite', res);

  section('GET /api/applications/:id');
  res = await request(app).get(`/api/applications/${application._id}`).set(as(coordinator));
  expectClean('detail (coordinator)', res);
  check('detail: still has the student profile and campus',
    res.body.student?.studentProfile?.currentSchool === 'School of Programming' && res.body.student?.campus?.name === 'Test Campus',
    JSON.stringify(res.body.student));
  res = await request(app).get(`/api/applications/${application._id}`).set(as(student));
  expectClean('detail (student)', res);

  section('PUT /api/applications/:id/status');
  res = await request(app).put(`/api/applications/${application._id}/status`).set(as(coordinator)).send({ status: 'shortlisted' });
  expectClean('status update', res);
  check('status update: still loads discord.userId for the Discord mention',
    res.body.application?.student?.discord?.userId === '123456789012345678', JSON.stringify(res.body.application?.student));
  check('status update: status saved', res.body.application?.status === 'shortlisted', JSON.stringify(res.body).slice(0, 200));

  await mongoose.disconnect();
  await mongo.stop();
  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (err) => {
  originalConsole.log('Test crashed:', err);
  process.exit(1);
});
