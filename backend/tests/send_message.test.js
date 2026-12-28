// Coordinator "Send Message" (POST /api/jobs/:id/send-message):
//  - a Discord that never answers no longer holds the request open: the server replies within the
//    time limit, with the update already posted to student dashboards and the job timeline;
//  - a working Discord still reports success;
//  - when Discord fails, the dashboards are still saved (posted first).
// Runs against a throwaway MongoDB (in-memory, or SEND_MESSAGE_TEST_MONGO_URI if set).
// Run: npm run test:send-message   (from backend/)

const testMongoUri = process.env.SEND_MESSAGE_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'send-message-test-secret';
process.env.NODE_ENV = 'test';
process.env.DISCORD_SEND_TIMEOUT_MS = '400';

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
  await mongoose.connect(uri, { dbName: `send_message_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const Application = require('../models/Application');
  const Notification = require('../models/Notification');
  const discordService = require('../services/discordService');

  const app = express();
  app.use(express.json());
  app.use('/api/jobs', require('../routes/jobs'));

  const coordinator = await User.create({
    email: 'coord@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'coordinator', firstName: 'Cora', lastName: 'C'
  });
  const student = await User.create({
    email: 'stu@test.local', password: 'password123', authProvider: 'local', isActive: true,
    role: 'student', firstName: 'Sam', lastName: 'S'
  });
  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });
  const job = await Job.create({
    title: 'Business Development Executive', company: { name: 'Acme' }, description: 'BDE role',
    location: 'Noida', applicationDeadline: new Date(Date.now() + 7 * 864e5), status: 'hr_shortlisting',
    createdBy: coordinator._id, coordinator: coordinator._id
  });
  await Application.create({ student: student._id, job: job._id, status: 'hr_shortlisting' });
  const message = 'Important: please take this feedback positively. '.repeat(20).slice(0, 1001);

  section('Discord never answers');
  const originalSend = discordService.sendCoordinatorMessage;
  discordService.sendCoordinatorMessage = () => new Promise(() => {}); // hangs forever
  let started = Date.now();
  let res = await request(app).post(`/api/jobs/${job._id}/send-message`).set(as(coordinator)).send({ message }).timeout(5000);
  const took = Date.now() - started;
  check('server replies instead of hanging', res.status === 200, show(res));
  check('replies about when the time limit runs out', took >= 350 && took < 3000, `${took} ms`);
  check('says Discord timed out', res.body.discordTimedOut === true && res.body.discordFailed === true, show(res));
  check('update posted to the student dashboard', res.body.announcementSaved === true && res.body.announcementRecipientCount === 1, show(res));
  let notes = await Notification.find({ recipient: student._id, type: 'job_announcement' });
  check('notification saved with the full message', notes.length === 1 && notes[0].message === message.trim());
  let saved = await Job.findById(job._id);
  check('job timeline records the announcement', (saved.timeline || []).some((t) => t.event === 'announcement'));

  section('Discord works');
  discordService.sendCoordinatorMessage = async () => ({ deliveries: [{ channelId: 'general', messageId: 'm1' }], threadDelivery: { channelId: null, error: 'Job has no Discord thread configured' }, recipientCount: 1 });
  started = Date.now();
  res = await request(app).post(`/api/jobs/${job._id}/send-message`).set(as(coordinator)).send({ message: 'Interview on Monday' });
  check('success reply', res.status === 200 && res.body.discordFailed === false && res.body.discordTimedOut === false, show(res));
  check('no waiting for the time limit', Date.now() - started < 350, `${Date.now() - started} ms`);

  section('Discord fails quickly');
  discordService.sendCoordinatorMessage = async () => ({ error: 'Discord bot is not ready', deliveries: [] });
  res = await request(app).post(`/api/jobs/${job._id}/send-message`).set(as(coordinator)).send({ message: 'Second update' });
  check('still 200: dashboards posted', res.status === 200 && res.body.discordFailed === true && res.body.announcementSaved === true, show(res));
  notes = await Notification.find({ recipient: student._id, type: 'job_announcement' });
  check('three announcements on the dashboard in total', notes.length === 3, String(notes.length));

  section('Validation');
  res = await request(app).post(`/api/jobs/${job._id}/send-message`).set(as(coordinator)).send({ message: '   ' });
  check('empty message refused (400)', res.status === 400, show(res));
  res = await request(app).post(`/api/jobs/${job._id}/send-message`).set(as(student)).send({ message: 'hi' });
  check('students cannot send (403)', res.status === 403, show(res));

  discordService.sendCoordinatorMessage = originalSend;
  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
