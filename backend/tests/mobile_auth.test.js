// Android app sign-in test: POST /api/auth/google/mobile and GET /api/auth/mobile/config.
// Google token verification is replaced by a fake; nothing is sent to Google.
// Runs against a throwaway MongoDB (in-memory, or PUSH_TEST_MONGO_URI if set).
// Run: npm run test:mobile-auth   (from backend/)

const testMongoUri = process.env.PUSH_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.GOOGLE_CLIENT_SECRET; // keep Passport's strategy off; not needed here
process.env.GOOGLE_CLIENT_ID = 'web-client-id.apps.googleusercontent.com';
process.env.JWT_SECRET = 'mobile-auth-test-secret';
process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://dashboard.test.local/';
// The live-update manifest is on GitHub: answer "not published" instead of calling the network.
const realFetch = global.fetch;
global.fetch = async (url, ...rest) => (String(url).includes('live-manifest.json')
  ? { ok: false, status: 404, json: async () => ({}) }
  : realFetch(url, ...rest));
// Old Render variables left behind must not change what the app is told.
process.env.MOBILE_APP_LATEST_VERSION = '0.0.1';
process.env.MOBILE_APP_DOWNLOAD_URL = 'https://stale.test.local/app.apk';

const silence = ['debug', 'log', 'error', 'warn', 'info'];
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

// Fake Google verifier: the "ID token" is a JSON string of the payload we want.
let lastAudience = null;
const fakeVerifier = async ({ idToken, audience }) => {
  lastAudience = audience;
  if (idToken === 'bad-token') throw new Error('Invalid token signature');
  const payload = JSON.parse(idToken);
  return { getPayload: () => payload };
};
const googleToken = (fields) => JSON.stringify({ sub: `g-${fields.email}`, email_verified: true, ...fields });

(async () => {
  let mongo = null;
  let uri = testMongoUri;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    uri = mongo.getUri();
  }
  await mongoose.connect(uri, { dbName: `mobile_auth_test_${Date.now()}` });

  const User = require('../models/User');
  const authRoutes = require('../routes/auth');
  authRoutes._setGoogleTokenVerifierForTests(fakeVerifier);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);

  const existing = await User.create({
    email: 'asha@navgurukul.org', role: 'student', firstName: 'Asha', lastName: 'K',
    password: 'password123', authProvider: 'google', isActive: true
  });
  await User.create({
    email: 'inactive@navgurukul.org', role: 'student', firstName: 'In', lastName: 'Active',
    password: 'password123', authProvider: 'google', isActive: false
  });

  section('App config');
  const cfg = await request(app).get('/api/auth/mobile/config');
  check('config is public and returns the sign-in client ID', cfg.status === 200 && cfg.body.googleClientId === process.env.GOOGLE_CLIENT_ID);
  const MOBILE_APP = require('../constants/mobileApp');
  check('config returns version info from constants/mobileApp.js, not environment variables',
    cfg.body.latestVersion === MOBILE_APP.LATEST_VERSION && cfg.body.minVersion === MOBILE_APP.MIN_VERSION
      && cfg.body.downloadUrl === MOBILE_APP.DOWNLOAD_URL, JSON.stringify(cfg.body));
  check('latest version looks like a version number', /^\d+\.\d+\.\d+$/.test(MOBILE_APP.LATEST_VERSION));
  check('download link is the latest release APK', /\/releases\/latest\/download\/ng-placements\.apk$/.test(MOBILE_APP.DOWNLOAD_URL));
  check('config returns the dashboard URL without trailing slash', cfg.body.dashboardUrl === 'https://dashboard.test.local');

  section('Sign in');
  const missing = await request(app).post('/api/auth/google/mobile').send({});
  check('missing token is rejected', missing.status === 400);
  const notString = await request(app).post('/api/auth/google/mobile').send({ idToken: { a: 1 } });
  check('non-string token is rejected', notString.status === 400);
  const bad = await request(app).post('/api/auth/google/mobile').send({ idToken: 'bad-token' });
  check('invalid Google token is rejected', bad.status === 401);

  const ok = await request(app).post('/api/auth/google/mobile')
    .send({ idToken: googleToken({ email: 'asha@navgurukul.org', given_name: 'Asha', family_name: 'K' }) });
  check('existing student signs in', ok.status === 200 && ok.body.user?.email === 'asha@navgurukul.org' && ok.body.user?.role === 'student', JSON.stringify(ok.body));
  check('token is checked against the website client ID', Array.isArray(lastAudience) && lastAudience.includes(process.env.GOOGLE_CLIENT_ID));
  const decoded = ok.body.token && jwt.verify(ok.body.token, process.env.JWT_SECRET);
  check('returns a JWT for the same user, accepted by the API', decoded && String(decoded.userId) === String(existing._id));
  check('JWT lasts 30 days', decoded && Math.round((decoded.exp - decoded.iat) / 86400) === 30);
  check('response does not leak the password hash', !JSON.stringify(ok.body).includes('$2'));

  const created = await request(app).post('/api/auth/google/mobile')
    .send({ idToken: googleToken({ email: 'New.Student@navgurukul.org', given_name: 'New', family_name: 'Student' }) });
  const createdUser = await User.findOne({ email: 'new.student@navgurukul.org' });
  check('new @navgurukul.org user is created as an active student', created.status === 200 && createdUser?.role === 'student' && createdUser?.isActive === true);

  const outsider = await request(app).post('/api/auth/google/mobile')
    .send({ idToken: googleToken({ email: 'someone@gmail.com', given_name: 'Some', family_name: 'One' }) });
  check('new non-NavGurukul account is refused', outsider.status === 403 && outsider.body.code === 'domain_not_allowed');
  check('no account is created for it', !(await User.findOne({ email: 'someone@gmail.com' })));

  const unverified = await request(app).post('/api/auth/google/mobile')
    .send({ idToken: googleToken({ email: 'asha@navgurukul.org', email_verified: false }) });
  check('unverified Google email is refused', unverified.status === 401);

  const inactive = await request(app).post('/api/auth/google/mobile')
    .send({ idToken: googleToken({ email: 'inactive@navgurukul.org' }) });
  check('deactivated account is refused', inactive.status === 403 && inactive.body.code === 'pending_approval');

  delete process.env.GOOGLE_CLIENT_ID;
  const off = await request(app).post('/api/auth/google/mobile').send({ idToken: googleToken({ email: 'asha@navgurukul.org' }) });
  check('returns 503 when Google sign-in is not configured', off.status === 503);

  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();

  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  say('Test run crashed:', error);
  try { await mongoose.disconnect(); } catch (e) { /* ignore */ }
  process.exit(1);
});
