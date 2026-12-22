/**
 * Attendance app link: when someone signs in to the NavGurukul attendance app (a separate Firebase
 * project), the app calls POST /api/attendance/link with that person's Firebase ID token. This route
 * checks the token, finds that one email here, and saves their name, school and campus in the
 * attendance app's Firestore (users/{email}), with Ghar's attendance rate. If that student's Ghar data is over a
 * day old it is first refreshed from Ghar (the same sync a dashboard login runs), waiting at most 10 seconds.
 *
 * Off until credentials are configured (the route then answers 503 and the rest of the backend is untouched):
 *   ATTENDANCE_FIREBASE_SERVICE_ACCOUNT       service-account JSON of the attendance Firebase project, raw or base64
 *   ATTENDANCE_FIREBASE_SERVICE_ACCOUNT_PATH  or a path to that file (e.g. a Render Secret File)
 * Optional:
 *   ATTENDANCE_CENTRE_MAP   campus code=centre id pairs, comma-separated, e.g. "DHARAMSHALA=dharamashala".
 *                           Without an entry the centre id is the campus code in lower case.
 *   ATTENDANCE_ACTIVE_STATUSES  statuses counted as at the campus (default: Active,Intern (In Campus))
 *
 * Kept apart from FIREBASE_SERVICE_ACCOUNT, which is this dashboard's own project for phone push.
 *
 * POST /api/attendance/push: a centre manager's phone sends one day of marks here, and this forwards it to Ghar
 * with NAVGURUKUL_API_TOKEN (gharApiService.attendanceURL), so no phone holds Ghar's token.
 */
const express = require('express');
const fs = require('fs');
const User = require('../models/User');
const Campus = require('../models/Campus');
const gharApi = require('../services/gharApiService');

const router = express.Router();
const APP_NAME = 'attendance-link';

let firebaseApp; // undefined = not tried yet, null = not configured
const firebase = () => {
  if (firebaseApp !== undefined) return firebaseApp;
  firebaseApp = null;
  try {
    const path = process.env.ATTENDANCE_FIREBASE_SERVICE_ACCOUNT_PATH;
    const raw = path ? fs.readFileSync(path, 'utf8') : (process.env.ATTENDANCE_FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (!raw) return null;
    const json = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    const admin = require('firebase-admin');
    firebaseApp = admin.apps.find((a) => a && a.name === APP_NAME)
      || admin.initializeApp({ credential: admin.credential.cert(json) }, APP_NAME);
    console.log(`🗓️  Attendance link enabled (Firebase project: ${json.project_id})`);
  } catch (error) {
    console.error('🗓️  Attendance link disabled: could not load its Firebase credentials:', error.message);
  }
  return firebaseApp;
};

/** For tests: use a fake Firebase app (auth().verifyIdToken, firestore()). */
router.setFirebaseForTests = (app) => { firebaseApp = app; };

const centreMap = () => Object.fromEntries((process.env.ATTENDANCE_CENTRE_MAP || '')
  .split(',').map((p) => p.split('=').map((s) => s.trim())).filter(([k, v]) => k && v)
  .map(([k, v]) => [k.toUpperCase(), v.toLowerCase()]));

const centreId = (campus) => {
  const code = String(campus?.code || '').toUpperCase();
  if (!code) return '';
  return centreMap()[code] || code.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
};

const activeStatuses = () => (process.env.ATTENDANCE_ACTIVE_STATUSES || 'Active,Intern (In Campus)')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const gharSyncedAt = (user) => {
  const g = user?.studentProfile?.externalData?.ghar || {};
  const d = g.attendancePercentage?.lastUpdated || g.lastSyncedAt;
  return d ? new Date(d) : null;
};

/** Refreshes [user] from Ghar when its data is over a day old: waits at most [ms], then goes on with what is here. */
const freshFromGhar = async (user, ms = 10_000) => {
  if (user?.role !== 'student') return false;
  const at = gharSyncedAt(user);
  if (at && Date.now() - at.getTime() < 24 * 3600_000) return false;
  let timer;
  const done = await Promise.race([
    gharApi.syncStudentData(user.email).then(() => true, () => false),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
  ]);
  clearTimeout(timer);
  return done;
};

const day = (d) => (d instanceof Date && !isNaN(d) ? d.toISOString().slice(0, 10) : '');

const USER_CAMPUS = [
  { path: 'campus', select: 'name code isActive' },
  { path: 'managedCampuses', select: 'name code' },
];

/**
 * The campus [user] belongs to: their own campus, or the first of the campuses they manage, by name.
 * The Staff screen and the POC's own screen only ever set managedCampuses, so a Campus POC assigned there
 * has no campus and would otherwise get no centre. Sorted by name on purpose: save() writes a "moved" note
 * whenever the chosen centre changes, so taking the array in the order it was saved would move a manager to
 * another centre every time it is re-saved.
 */
const campusOf = (user) => {
  if (!user) return null;
  if (user.campus) return user.campus;
  const managed = (user.managedCampuses || []).filter((c) => c && c.code);
  if (!managed.length) return null;
  return [...managed].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))[0];
};

/** What the attendance app should know about [user], or null if they don't belong in it. */
const profileFor = (user, campus = user?.campus) => {
  if (!user || !campus) return null;
  const centre = centreId(campus);
  if (!/^[a-z0-9-]{2,30}$/.test(centre)) return null;
  const name = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email;
  if (user.role === 'campus_poc') {
    return { centre, centreName: campus.name, name, school: '', role: 'MANAGER', active: user.isActive !== false, counted: false, joined: '' };
  }
  if (user.role !== 'student') return null;
  const p = user.resolvedProfile || {};
  const name2 = `${p.firstName || ''} ${p.lastName || ''}`.trim() || name;
  const status = String(p.currentStatus || 'Active').toLowerCase();
  const rate = Number(p.attendancePercentage);
  return {
    centre, centreName: campus.name, name: name2, school: p.currentSchool || '', role: 'STUDENT',
    active: user.isActive !== false && activeStatuses().includes(status), counted: true, joined: day(p.joiningDate),
    // Ghar's attendance rate, as the dashboard last synced it.
    gharAttendance: Number.isFinite(rate) && p.attendancePercentage != null ? rate : null,
    gharAttendanceAt: day(gharSyncedAt(user)),
  };
};

/**
 * Writes [p] to the attendance Firestore for [email]. Name, school, centre and active follow this dashboard;
 * role, counted, council and joined are only set when the person is first added (managers change them in the app),
 * except that a campus POC is always a manager. A manager's centre is only set when they first become one: after
 * that it is theirs (a POC's campus here can be wrong, or one of several), and they change it in the app.
 * Writes nothing when nothing changed.
 */
const save = async (db, admin, email, p) => {
  const ref = db.collection('users').doc(email);
  const snap = await ref.get();
  const old = snap.exists ? snap.data() : null;
  if (!old && !p.active) return 'not-added';

  const now = admin.firestore.FieldValue.serverTimestamp();
  const keepCentre = old?.role === 'MANAGER' && !!old.centre;
  const centreId = keepCentre ? old.centre : p.centre;
  const fields = { name: p.name, school: p.school || old?.school || '', centre: centreId, active: p.active };
  if (p.role === 'STUDENT') Object.assign(fields, { gharAttendance: p.gharAttendance ?? null, gharAttendanceAt: p.gharAttendanceAt || '' });
  if (p.role === 'MANAGER') fields.role = 'MANAGER';
  const changed = !old || Object.entries(fields).some(([k, v]) => old[k] !== v);
  if (!changed) return 'unchanged';

  const batch = db.batch();
  if (!old) {
    batch.set(ref, { ...fields, role: p.role, counted: p.counted, council: false, joined: p.joined, updatedAt: now });
  } else {
    batch.set(ref, { ...fields, updatedAt: now }, { merge: true });
    // Moved campus: the old centre's phones drop them from their lists (same note the app's own move leaves).
    if (old.centre && old.centre !== centreId) {
      batch.set(db.collection('centres').doc(old.centre).collection('moved').doc(email), { to: centreId, updatedAt: now });
    }
  }
  // A manager kept at their own centre creates no centre for the dashboard's campus.
  const centre = db.collection('centres').doc(centreId);
  if (!keepCentre && !(await centre.get()).exists) batch.set(centre, { name: p.centreName || p.centre }, { merge: true });
  await batch.commit();
  return old ? 'updated' : 'added';
};

/**
 * @swagger
 * /api/attendance/link:
 *   post:
 *     summary: Save the signed-in attendance-app user's school and campus in the attendance app
 *     tags: [Attendance]
 *     description: Bearer token is a Firebase ID token from the attendance app's Firebase project.
 *     responses:
 *       200: { description: "Saved (or already up to date): { result, centre, school, active, role }" }
 *       401: { description: Missing or invalid token }
 *       404: { description: This email is not a student or campus POC with a campus here }
 *       503: { description: Attendance link not configured }
 */
/** The signed-in attendance-app email from the request's Firebase ID token, or sends 401 and gives null. */
const signedIn = async (app, req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) { res.status(401).json({ message: 'Sign in first.' }); return null; }
  try {
    const claims = await app.auth().verifyIdToken(token);
    // TEMPORARY: the attendance app's test accounts (email and password, made only in its Firebase console with
    // sign-up turned off) count as checked. Remove with the app's test sign-in.
    const testAccount = claims.firebase?.sign_in_provider === 'password';
    if (!claims.email || (claims.email_verified !== true && !testAccount)) {
      res.status(401).json({ message: 'That account has no verified email.' });
      return null;
    }
    return claims.email.trim().toLowerCase();
  } catch (error) {
    res.status(401).json({ message: 'Sign-in could not be checked.' });
    return null;
  }
};

router.post('/link', async (req, res) => {
  const app = firebase();
  if (!app) return res.status(503).json({ message: 'Attendance link is not set up.' });
  const email = await signedIn(app, req, res);
  if (!email) return;

  try {
    let user = await User.findOne({ email }).populate(USER_CAMPUS);
    if (await freshFromGhar(user)) user = await User.findOne({ email }).populate(USER_CAMPUS);
    // No campus link, but Ghar gave a campus name: find the campus by that name (as the Ghar sync does).
    let campus = campusOf(user);
    if (user && !campus) {
      const name = String(user.resolvedProfile?.campus || '').trim();
      if (name) campus = await Campus.findOne({ name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    }
    const p = profileFor(user, campus);
    if (!p) console.log(`Attendance link: ${email} not added (${!user ? 'no such user' : !campus ? 'no campus' : `role ${user.role}`})`);
    if (!p) return res.status(404).json({ message: 'Not found in the placement dashboard.' });
    const admin = require('firebase-admin');
    const result = await save(app.firestore(), admin, email, p);
    res.json({ result, centre: p.centre, school: p.school, active: p.active, role: p.role, gharAttendance: p.gharAttendance ?? null });
  } catch (error) {
    console.error('Attendance link error:', error.message);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/attendance/push:
 *   post:
 *     summary: Send one day of the attendance app's marks to Ghar
 *     tags: [Attendance]
 *     description: Bearer token is a Firebase ID token of a manager of the day's centre. The body is the app's
 *       "navgurukul.attendance.day/1" JSON; it goes to Ghar as it is, with NAVGURUKUL_API_TOKEN.
 *     responses:
 *       200: { description: "Sent: { result: 'sent' }" }
 *       400: { description: Not a day from the attendance app }
 *       401: { description: Missing or invalid token }
 *       403: { description: Not a manager of that centre }
 *       502: { description: Ghar did not take it }
 *       503: { description: Not set up (no Firebase credentials, no Ghar address or no token) }
 */
router.post('/push', async (req, res) => {
  const app = firebase();
  if (!app) return res.status(503).json({ message: 'Attendance link is not set up.' });
  const email = await signedIn(app, req, res);
  if (!email) return;

  const day = req.body || {};
  const centre = day.centre?.id;
  if (day.format !== 'navgurukul.attendance.day/1' || typeof centre !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date || '')) {
    return res.status(400).json({ message: 'That is not a day from the attendance app.' });
  }
  try {
    const me = (await app.firestore().collection('users').doc(email).get());
    const u = me.exists ? me.data() : null;
    if (!u || u.role !== 'MANAGER' || u.active === false || u.centre !== centre) {
      return res.status(403).json({ message: 'Only a manager of this centre can send its attendance.' });
    }
  } catch (error) {
    console.error('Attendance push: could not read the manager:', error.message);
    return res.status(500).json({ message: 'Server error' });
  }
  if (!gharApi.attendanceURL) return res.status(503).json({ message: "Ghar's attendance address is not set yet." });
  if (!gharApi.token) return res.status(503).json({ message: 'The Ghar token is not set on the server.' });

  try {
    await gharApi.sendAttendance(day);
    console.log(`Attendance push: ${centre} ${day.date} sent by ${email} (${(day.records || []).length} records)`);
    res.json({ result: 'sent' });
  } catch (error) {
    const status = error.response?.status;
    const said = error.response?.data?.message || error.message;
    console.error(`Attendance push: Ghar refused ${centre} ${day.date}:`, status, said);
    res.status(502).json({ message: `Ghar did not take it${status ? ` (${status})` : ''}: ${String(said).slice(0, 150)}` });
  }
});

router._internals = { profileFor, centreId, save, freshFromGhar };
module.exports = router;
