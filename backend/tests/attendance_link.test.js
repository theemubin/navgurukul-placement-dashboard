// Attendance app link test: token checks, who gets in, what is written to the attendance Firestore.
// Firebase and the User lookup are replaced by fakes: no database, nothing sent anywhere.
// Run: npm run test:attendance-link   (from backend/)

delete process.env.ATTENDANCE_FIREBASE_SERVICE_ACCOUNT;
delete process.env.ATTENDANCE_FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.ATTENDANCE_CENTRE_MAP = 'DHARAMSHALA=dharamashala';

const express = require('express');
const request = require('supertest');
const User = require('../models/User');
// Fake Ghar: records who was refreshed, changes nothing.
const gharApi = require('../services/gharApiService');
const gharSynced = [];
gharApi.syncStudentData = async (email) => { gharSynced.push(email); };
const router = require('../routes/attendanceLink');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

// ---- fakes
const docs = new Map(); // path -> data
const docRef = (path) => ({
  path,
  async get() { return { exists: docs.has(path), data: () => docs.get(path) }; },
  collection: (name) => collection(`${path}/${name}`),
});
const collection = (path) => ({ doc: (id) => docRef(`${path}/${id}`) });
const STAMP = '<server time>';
const fakeDb = {
  collection,
  batch() {
    const ops = [];
    return {
      set(ref, data, opts) { ops.push([ref.path, data, opts]); },
      async commit() { ops.forEach(([p, d, o]) => docs.set(p, o?.merge ? { ...(docs.get(p) || {}), ...d } : { ...d })); },
    };
  },
};
require.cache[require.resolve('firebase-admin')] = {
  exports: { firestore: { FieldValue: { serverTimestamp: () => STAMP } } },
};
const tokens = {
  'tok-asha': { email: 'Asha@NavGurukul.org', email_verified: true },
  'tok-poc': { email: 'poc@navgurukul.org', email_verified: true },
  'tok-gone': { email: 'gone@navgurukul.org', email_verified: true },
  'tok-unverified': { email: 'asha@navgurukul.org', email_verified: false },
  'tok-test-account': { email: 'stranger@gmail.com', email_verified: false, firebase: { sign_in_provider: 'password' } },
  'tok-stranger': { email: 'stranger@gmail.com', email_verified: true },
};
const fakeApp = {
  auth: () => ({ async verifyIdToken(t) { if (!tokens[t]) throw new Error('bad token'); return tokens[t]; } }),
  firestore: () => fakeDb,
};

const dharamshala = { name: 'Dharamshala', code: 'DHARAMSHALA' };
const pune = { name: 'Pune', code: 'PUNE' };
const people = {
  'asha@navgurukul.org': { email: 'asha@navgurukul.org', role: 'student', firstName: 'Asha', lastName: 'K', isActive: true, campus: dharamshala,
    resolvedProfile: { firstName: 'Asha', lastName: 'Kumari', currentSchool: 'Programming', currentStatus: 'Active', joiningDate: new Date('2026-07-01'), attendancePercentage: 91.5 },
    studentProfile: { externalData: { ghar: { attendancePercentage: { value: 91.5, lastUpdated: new Date() } } } } },
  'poc@navgurukul.org': { email: 'poc@navgurukul.org', role: 'campus_poc', firstName: 'Meera', lastName: 'S', isActive: true, campus: dharamshala },
  'gone@navgurukul.org': { email: 'gone@navgurukul.org', role: 'student', firstName: 'Ravi', lastName: 'P', isActive: true, campus: pune,
    resolvedProfile: { currentSchool: 'Business', currentStatus: 'Dropout' } },
};
User.findOne = ({ email }) => ({ populate: async () => people[email] || null });
const Campus = require('../models/Campus');
Campus.findOne = async ({ name }) => [dharamshala, pune].find((c) => name.test(c.name)) || null;
people['nolink@navgurukul.org'] = { email: 'nolink@navgurukul.org', role: 'student', firstName: 'Sita', lastName: 'R', isActive: true, campus: null,
  resolvedProfile: { campus: 'dharamshala', currentSchool: 'Programming', currentStatus: 'Active' } };
tokens['tok-nolink'] = { email: 'nolink@navgurukul.org', email_verified: true };

const app = express();
app.use(express.json());
app.use('/api/attendance', router);
const link = (token) => request(app).post('/api/attendance/link').set('Authorization', token ? `Bearer ${token}` : '');

(async () => {
  console.log('\nNot set up');
  check('503 without credentials', (await link('tok-asha')).status === 503);

  router.setFirebaseForTests(fakeApp);

  console.log('\nSign-in checks');
  check('401 without a token', (await link('')).status === 401);
  check('401 for a bad token', (await link('nope')).status === 401);
  check('401 for an unverified email', (await link('tok-unverified')).status === 401);
  check('404 for someone not in the dashboard', (await link('tok-stranger')).status === 404);
  check('a console-made test account is let through (404: not in the dashboard)', (await link('tok-test-account')).status === 404);

  console.log('\nStudent');
  let r = await link('tok-asha');
  const asha = docs.get('users/asha@navgurukul.org');
  check('added', r.status === 200 && r.body.result === 'added', JSON.stringify(r.body));
  check('centre from the map, school, name', asha?.centre === 'dharamashala' && asha.school === 'Programming' && asha.name === 'Asha Kumari', JSON.stringify(asha));
  check('student, counted, active, joined, stamped', asha.role === 'STUDENT' && asha.counted === true && asha.active === true && asha.joined === '2026-07-01' && asha.updatedAt === STAMP);
  check('Ghar attendance and its date saved', asha.gharAttendance === 91.5 && asha.gharAttendanceAt === new Date().toISOString().slice(0, 10), JSON.stringify(asha));
  check('fresh Ghar data is not refreshed', !gharSynced.includes('asha@navgurukul.org'));
  check('centre created with the campus name', docs.get('centres/dharamashala')?.name === 'Dharamshala');
  r = await link('tok-asha');
  check('second sign-in writes nothing', r.body.result === 'unchanged');

  console.log('\nManager edits are kept, dashboard fields follow');
  docs.set('users/asha@navgurukul.org', { ...docs.get('users/asha@navgurukul.org'), counted: false, council: true, updatedAt: 'old' });
  people['asha@navgurukul.org'].campus = pune;
  people['asha@navgurukul.org'].resolvedProfile.currentSchool = 'Business';
  r = await link('tok-asha');
  const moved = docs.get('users/asha@navgurukul.org');
  check('updated to the new campus and school', r.body.result === 'updated' && moved.centre === 'pune' && moved.school === 'Business');
  check('counted and council kept', moved.counted === false && moved.council === true);
  check('old centre gets a moved note', docs.get('centres/dharamashala/moved/asha@navgurukul.org')?.to === 'pune');

  console.log('\nCampus POC and inactive students');
  r = await link('tok-poc');
  const poc = docs.get('users/poc@navgurukul.org');
  check('POC is a manager, not counted', poc?.role === 'MANAGER' && poc.counted === false && poc.centre === 'dharamashala');
  // Once a manager, the dashboard never moves them: a POC's campus here may be wrong or one of several.
  docs.set('users/poc@navgurukul.org', { ...docs.get('users/poc@navgurukul.org'), centre: 'dharamshala' });
  r = await link('tok-poc');
  const kept = docs.get('users/poc@navgurukul.org');
  check('a manager keeps their own centre', kept.centre === 'dharamshala' && kept.role === 'MANAGER', JSON.stringify(kept));
  check('no moved note for them', !docs.has('centres/dharamshala/moved/poc@navgurukul.org') && !docs.has('centres/dharamashala/moved/poc@navgurukul.org'));
  r = await link('tok-gone');
  check('a dropout who was never added is not added', r.body.result === 'not-added' && !docs.has('users/gone@navgurukul.org'));
  docs.set('users/gone@navgurukul.org', { name: 'Ravi P', school: 'Business', centre: 'pune', active: true, role: 'STUDENT' });
  await link('tok-gone');
  check('a dropout already in the app is switched off', docs.get('users/gone@navgurukul.org').active === false);

  console.log('\nNo campus link, Ghar campus name');
  r = await link('tok-nolink');
  check('stale Ghar data is refreshed first', gharSynced.includes('nolink@navgurukul.org'));
  check('no Ghar rate is saved as null', docs.get('users/nolink@navgurukul.org')?.gharAttendance === null);
  console.log('\nGhar slow');
  gharApi.syncStudentData = () => new Promise(() => {});
  const t0 = Date.now();
  const late = await router._internals.freshFromGhar({ role: 'student', email: 'x@y.org' }, 200);
  check('a slow Ghar is not waited on past the limit', late === false && Date.now() - t0 < 1000);
  check('found by the Ghar campus name', r.status === 200 && docs.get('users/nolink@navgurukul.org')?.centre === 'dharamashala', JSON.stringify(r.body));

  console.log('\nPush to Ghar');
  const sent = [];
  gharApi.sendAttendance = async (d) => { sent.push(d); };
  const push = (token, body) => request(app).post('/api/attendance/push').set('Authorization', token ? `Bearer ${token}` : '').send(body);
  const day = { format: 'navgurukul.attendance.day/1', centre: { id: 'dharamshala', name: 'Dharamshala' }, date: '2026-12-21', records: [{ email: 'asha@navgurukul.org', status: 'present' }] };
  check('401 without a token', (await push('', day)).status === 401);
  check('400 for something else', (await push('tok-poc', { hello: 1 })).status === 400);
  check('403 for a student', (await push('tok-asha', day)).status === 403);
  check('403 for a manager of another centre', (await push('tok-poc', { ...day, centre: { id: 'pune' } })).status === 403);
  gharApi.attendanceURL = '';
  r = await push('tok-poc', day);
  check('503 until Ghar\'s address is set', r.status === 503 && sent.length === 0, JSON.stringify(r.body));
  gharApi.attendanceURL = 'https://ghar.example/attendance';
  gharApi.token = 'ghar-token';
  r = await push('tok-poc', day);
  check('a manager\'s day is sent to Ghar as it is', r.status === 200 && sent.length === 1 && sent[0].records[0].email === 'asha@navgurukul.org', JSON.stringify(r.body));
  gharApi.sendAttendance = async () => { const e = new Error('bad'); e.response = { status: 422, data: { message: 'unknown student' } }; throw e; };
  r = await push('tok-poc', day);
  check('Ghar refusing is passed on', r.status === 502 && /422.*unknown student/.test(r.body.message), JSON.stringify(r.body));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
