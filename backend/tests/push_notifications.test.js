// Phone push notification test: device registration, the Notification model hooks
// (create / save / insertMany), student-only delivery, dead-token cleanup and
// the "push disabled" path. Firebase is replaced by a fake client: nothing is sent.
// Runs against a throwaway MongoDB (in-memory, or PUSH_TEST_MONGO_URI if set),
// never the real database.
// Run: npm run test:push   (from backend/)

const testMongoUri = process.env.PUSH_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
delete process.env.PUSH_ROLES;
process.env.JWT_SECRET = 'push-test-secret';
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log', 'error'];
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

// Fake Firebase messaging client: records messages, fails tokens listed in deadTokens.
const fakeMessaging = {
  sent: [],
  deadTokens: new Set(),
  async sendEach(messages) {
    const responses = messages.map((m) => {
      this.sent.push(m);
      return this.deadTokens.has(m.token)
        ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
        : { success: true, messageId: `msg-${this.sent.length}` };
    });
    const successCount = responses.filter(r => r.success).length;
    return { successCount, failureCount: responses.length - successCount, responses };
  },
  reset() { this.sent = []; this.deadTokens = new Set(); }
};

// Pushes run in the background (setImmediate); wait for them to settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

(async () => {
  let mongo = null;
  let uri = testMongoUri;
  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    uri = mongo.getUri();
  }
  await mongoose.connect(uri, { dbName: `push_test_${Date.now()}` });

  const User = require('../models/User');
  const Notification = require('../models/Notification');
  const pushService = require('../services/pushService');

  const app = express();
  app.use(express.json());
  app.use('/api/notifications', require('../routes/notifications'));

  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, ...fields });
  const student = await mkUser({ email: 'student@test.local', role: 'student', firstName: 'Sana', lastName: 'Student' });
  const student2 = await mkUser({ email: 'student2@test.local', role: 'student', firstName: 'Ravi', lastName: 'Student' });
  const coordinator = await mkUser({ email: 'coord@test.local', role: 'coordinator', firstName: 'Cora', lastName: 'Coord' });
  const auth = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });
  const tokensOf = async (u) => ((await User.findById(u._id).select('+pushTokens').lean()).pushTokens || []).map(t => t.token);

  // ---------- Push disabled (no credentials) ----------
  section('Push disabled (no Firebase credentials)');
  pushService._resetForTests();
  check('push is off without credentials', pushService.isEnabled() === false);
  const quiet = await Notification.create({ recipient: student._id, type: 'general', title: 'Hi', message: 'No push expected' });
  await settle();
  check('notifications are still created normally', !!quiet._id);
  check('nothing is sent', fakeMessaging.sent.length === 0);
  const testPushOff = await request(app).post('/api/notifications/test-push').set(auth(student));
  check('test-push reports 503 when not configured', testPushOff.status === 503);

  process.env.FIREBASE_SERVICE_ACCOUNT = '{not valid json';
  pushService._resetForTests();
  check('bad credentials disable push instead of crashing', pushService.isEnabled() === false && !!pushService.getStatus().error);
  delete process.env.FIREBASE_SERVICE_ACCOUNT;

  // From here on, use the fake Firebase client.
  pushService._setMessagingForTests(fakeMessaging);

  // ---------- Device registration ----------
  section('Device registration');
  const noAuth = await request(app).post('/api/notifications/register-device').send({ token: 'tok-a' });
  check('registration requires login', noAuth.status === 401);

  const bad = await request(app).post('/api/notifications/register-device').set(auth(student)).send({ token: '' });
  check('empty token is rejected', bad.status === 400);
  const badType = await request(app).post('/api/notifications/register-device').set(auth(student)).send({ token: { $ne: 1 } });
  check('non-string token is rejected', badType.status === 400);

  const reg = await request(app).post('/api/notifications/register-device').set(auth(student)).send({ token: 'tok-a', appVersion: '1.0.0' });
  check('student registers a phone', reg.status === 200 && reg.body.pushEnabled === true, JSON.stringify(reg.body));
  await request(app).post('/api/notifications/register-device').set(auth(student)).send({ token: 'tok-a' });
  check('registering the same phone twice keeps one entry', (await tokensOf(student)).length === 1);

  const plainUser = await User.findById(student._id).lean();
  check('tokens are hidden from normal user queries', plainUser.pushTokens === undefined);
  const jsonUser = (await User.findById(student._id)).toJSON();
  check('tokens are hidden from user JSON', jsonUser.pushTokens === undefined);

  // Same phone, different account (e.g. a shared phone): token moves to the new user.
  await request(app).post('/api/notifications/register-device').set(auth(student2)).send({ token: 'tok-shared' });
  await request(app).post('/api/notifications/register-device').set(auth(student)).send({ token: 'tok-shared' });
  check('a phone belongs to the last account that logged in on it',
    (await tokensOf(student)).includes('tok-shared') && !(await tokensOf(student2)).includes('tok-shared'));
  await request(app).post('/api/notifications/unregister-device').set(auth(student)).send({ token: 'tok-shared' });
  check('unregister removes the phone', !(await tokensOf(student)).includes('tok-shared'));

  for (let i = 1; i <= 7; i++) {
    await pushService.registerDevice(student2._id, `tok-many-${i}`);
  }
  const many = await tokensOf(student2);
  check(`only the newest ${pushService.MAX_TOKENS_PER_USER} phones are kept per user`,
    many.length === pushService.MAX_TOKENS_PER_USER && many.includes('tok-many-7') && !many.includes('tok-many-1'), many.join(','));
  await User.updateOne({ _id: student2._id }, { $unset: { pushTokens: 1 } });
  await pushService.registerDevice(student2._id, 'tok-b');
  await pushService.registerDevice(coordinator._id, 'tok-coord');

  // ---------- Hooks: create / save / insertMany ----------
  section('Every new notification is pushed');
  fakeMessaging.reset();
  const n1 = await Notification.create({
    recipient: student._id,
    type: 'application_update',
    title: 'Shortlisted!',
    message: 'You have been shortlisted for Software Developer at XYZ',
    link: '/student/applications',
    relatedEntity: { type: 'application', id: new mongoose.Types.ObjectId() }
  });
  await settle();
  const m1 = fakeMessaging.sent[0];
  check('Notification.create sends one push', fakeMessaging.sent.length === 1, `sent ${fakeMessaging.sent.length}`);
  check('push goes to the student\'s phone', m1?.token === 'tok-a');
  check('push carries title and message', m1?.notification?.title === 'Shortlisted!' && m1?.notification?.body.includes('XYZ'));
  check('push carries data for opening the right screen',
    m1?.data?.notificationId === String(n1._id) && m1?.data?.link === '/student/applications'
    && m1?.data?.relatedType === 'application' && typeof m1?.data?.relatedId === 'string');
  check('all data values are strings (FCM requirement)', Object.values(m1?.data || {}).every(v => typeof v === 'string'));

  fakeMessaging.reset();
  const n2 = new Notification({ recipient: student._id, type: 'general', title: 'Saved', message: 'via save()' });
  await n2.save();
  await settle();
  check('new Notification().save() sends one push', fakeMessaging.sent.length === 1);
  fakeMessaging.reset();
  n2.isRead = true;
  await n2.save();
  await request(app).put(`/api/notifications/${n1._id}/read`).set(auth(student));
  await settle();
  check('marking as read does not push again', fakeMessaging.sent.length === 0, `sent ${fakeMessaging.sent.length}`);

  fakeMessaging.reset();
  await Notification.insertMany([
    { recipient: student._id, type: 'new_job_posting', title: 'New job', message: 'Job A' },
    { recipient: student2._id, type: 'new_job_posting', title: 'New job', message: 'Job A' },
    { recipient: coordinator._id, type: 'new_job_posting', title: 'New job', message: 'Job A' }
  ]);
  await settle();
  const insertTokens = fakeMessaging.sent.map(m => m.token).sort();
  check('insertMany pushes to every student recipient', insertTokens.join(',') === 'tok-a,tok-b', insertTokens.join(','));
  check('staff roles do not get phone pushes', !insertTokens.includes('tok-coord'));

  fakeMessaging.reset();
  await Notification.insertMany([
    { recipient: student._id, type: 'general', title: 'A', message: 'a' },
    { recipient: student._id, type: 'general', title: 'B', message: 'b' }
  ], { ordered: false });
  await settle();
  check('insertMany with { ordered: false } also pushes', fakeMessaging.sent.length === 2);

  fakeMessaging.reset();
  const noPhone = await mkUser({ email: 'nophone@test.local', role: 'student', firstName: 'No', lastName: 'Phone' });
  await Notification.create({ recipient: noPhone._id, type: 'general', title: 'X', message: 'x' });
  await settle();
  check('students without the app get nothing (and no error)', fakeMessaging.sent.length === 0);

  // ---------- Dead tokens ----------
  section('Uninstalled apps are cleaned up');
  await pushService.registerDevice(student._id, 'tok-dead');
  fakeMessaging.reset();
  fakeMessaging.deadTokens.add('tok-dead');
  await Notification.create({ recipient: student._id, type: 'general', title: 'Y', message: 'y' });
  await settle();
  const after = await tokensOf(student);
  check('push is still sent to the working phone', fakeMessaging.sent.some(m => m.token === 'tok-a'));
  check('token of an uninstalled app is removed', !after.includes('tok-dead') && after.includes('tok-a'), after.join(','));

  // ---------- Failures never break the request ----------
  section('Firebase errors never break the app');
  pushService._setMessagingForTests({ sendEach: async () => { throw new Error('FCM down'); } });
  let createError = null;
  try {
    await Notification.create({ recipient: student._id, type: 'general', title: 'Z', message: 'z' });
    await settle();
  } catch (e) { createError = e; }
  check('notification is still saved when Firebase is down', !createError);

  pushService._setMessagingForTests(fakeMessaging);
  fakeMessaging.reset();
  const testPush = await request(app).post('/api/notifications/test-push').set(auth(student));
  check('test-push sends to your own phones', testPush.status === 200 && testPush.body.devices === 1 && testPush.body.sent === 1, JSON.stringify(testPush.body));

  // ---------- PUSH_ROLES ----------
  section('Configurable roles');
  process.env.PUSH_ROLES = 'student,coordinator';
  fakeMessaging.reset();
  await Notification.create({ recipient: coordinator._id, type: 'general', title: 'C', message: 'c' });
  await settle();
  check('PUSH_ROLES can include staff', fakeMessaging.sent.some(m => m.token === 'tok-coord'));
  delete process.env.PUSH_ROLES;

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
