// "What's new" updates: every file in backend/announcements is valid, each role gets only
// its own card, the pop-up shows unseen recent updates and "seen" sticks.
// Runs against a throwaway in-memory MongoDB, never the real database.
// Run: npm run test:whats-new   (from backend/)

delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
process.env.JWT_SECRET = 'whats-new-test-secret';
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
const { loadUpdates, validateUpdate } = require('../announcements');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}`); }
  else { failed++; say(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};
const section = (t) => say(`\n${t}`);

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const card = (text) => ({ whatItIs: text, howItHelps: [`${text} helps`], steps: [`${text} step`] });

(async () => {
  section('Update files');
  let real = [];
  try {
    real = loadUpdates({ strict: true });
    check('every file in backend/announcements is valid', true);
  } catch (error) {
    check('every file in backend/announcements is valid', false, error.message);
  }
  check('at least one update exists', real.length > 0);
  check('ids are unique', new Set(real.map(u => u.id)).size === real.length);

  const good = { id: 'x', date: '2026-12-19', title: 'T', cards: { student: card('S') } };
  check('a valid update passes', validateUpdate(good, 'x').length === 0);
  const problems = (u) => validateUpdate(u, 'x').join(' | ');
  check('id must match the file name', /match the file name/.test(problems({ ...good, id: 'y' })));
  check('date must be a real date', /date/.test(problems({ ...good, date: '19-12-2026' })));
  check('unknown role is refused', /unknown role/.test(problems({ ...good, cards: { teacher: card('X') } })));
  check('whatItIs is required', /whatItIs/.test(problems({ ...good, cards: { student: { howItHelps: ['a'] } } })));
  check('howItHelps needs 1 to 5 points', /howItHelps/.test(problems({ ...good, cards: { student: { whatItIs: 'a', howItHelps: [] } } })));
  check('staff "Show me" needs a web path', /showMe.web/.test(problems({ ...good, cards: { coordinator: { ...card('C'), showMe: { label: 'Go', app: 'jobs' } } } })));
  check('app screen must exist', /showMe.app/.test(problems({ ...good, cards: { student: { ...card('S'), showMe: { label: 'Go', app: 'settings' } } } })));
  check('an update with no cards is refused', /at least one card/.test(problems({ ...good, cards: {} })));

  section('API');
  const mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  const User = require('../models/User');
  const FeatureUpdateView = require('../models/FeatureUpdateView');
  const { createWhatsNewRouter } = require('../routes/whatsNew');

  // Fixed fixtures so the test doesn't depend on today's real updates.
  const fixtures = [
    { id: 'new-both', date: daysAgo(1), title: 'New for both', cards: { student: card('Student text'), coordinator: card('Coordinator text') } },
    { id: 'new-coord', date: daysAgo(2), title: 'Coordinator only', cards: { coordinator: card('Only coordinators') } },
    { id: 'old-student', date: daysAgo(60), title: 'Old one', cards: { student: card('Old student text') } }
  ];
  const app = express();
  app.use(express.json());
  app.use('/api/whats-new', createWhatsNewRouter(fixtures));
  app.use('/api/real', require('../routes/whatsNew'));

  const mkUser = (fields) => User.create({ password: 'password123', authProvider: 'local', isActive: true, firstName: 'T', lastName: 'U', ...fields });
  const student = await mkUser({ email: 's@test.local', role: 'student' });
  const coordinator = await mkUser({ email: 'c@test.local', role: 'coordinator' });
  const manager = await mkUser({ email: 'm@test.local', role: 'manager' });
  const token = (u) => `Bearer ${jwt.sign({ userId: u._id }, process.env.JWT_SECRET)}`;
  const get = (u) => request(app).get('/api/whats-new').set('Authorization', token(u));
  const seen = (u, id) => request(app).post(`/api/whats-new/${id}/seen`).set('Authorization', token(u));

  check('signed-out request is refused', (await request(app).get('/api/whats-new')).status === 401);

  let res = await get(student);
  check('student list loads', res.status === 200, JSON.stringify(res.body));
  check('student gets only updates with a student card', JSON.stringify(res.body.updates.map(u => u.id)) === '["new-both","old-student"]', JSON.stringify(res.body.updates?.map(u => u.id)));
  check('student never receives coordinator text', !JSON.stringify(res.body).includes('Coordinator text'));
  check('each update carries only the role\'s card', res.body.updates[0].card.whatItIs === 'Student text');
  check('pop-up has the recent unseen update only', JSON.stringify(res.body.popup) === '["new-both"]', JSON.stringify(res.body.popup));
  check('older updates are listed but not popped up', res.body.updates.some(u => u.id === 'old-student'));
  check('unseen count includes older updates', res.body.unseenCount === 2);

  res = await get(coordinator);
  check('coordinator gets both coordinator updates, newest first', JSON.stringify(res.body.popup) === '["new-both","new-coord"]', JSON.stringify(res.body.popup));
  check('coordinator never receives student text', !JSON.stringify(res.body).includes('Student text'));

  res = await get(manager);
  check('a role with no cards gets nothing', res.body.updates.length === 0 && res.body.popup.length === 0);

  check('marking an update seen works', (await seen(student, 'new-both')).status === 200);
  check('marking it twice is fine', (await seen(student, 'new-both')).status === 200);
  check('one record per user and update', (await FeatureUpdateView.countDocuments({ user: student._id })) === 1);
  res = await get(student);
  check('seen update leaves the pop-up', res.body.popup.length === 0);
  check('seen update is still listed, marked seen', res.body.updates.find(u => u.id === 'new-both')?.seen === true);
  check('unseen count goes down', res.body.unseenCount === 1);
  res = await get(coordinator);
  check('one person seeing it does not hide it for others', res.body.popup.includes('new-both'));

  check('cannot mark an update the role has no card for', (await seen(student, 'new-coord')).status === 404);
  check('unknown update id is refused', (await seen(student, 'nope')).status === 404);

  res = await request(app).get('/api/real').set('Authorization', token(coordinator));
  check('real updates are served', res.status === 200 && res.body.updates.length > 0, JSON.stringify(res.body).slice(0, 200));

  await mongoose.disconnect();
  await mongo.stop();
  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  say('Test crashed:', error);
  process.exit(1);
});
