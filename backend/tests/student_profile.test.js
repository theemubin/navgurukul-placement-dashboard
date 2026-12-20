// Student profile save / approval flow:
//  - saving an approved profile with no real change keeps it approved; a real change → draft;
//  - council service is saved, and a student can never approve their own entry;
//  - a profile save with resumeLink '' never wipes uploaded resumes;
//  - the approval snapshot never nests the previous snapshot or Ghar data;
//  - bad CEFR / education levels are 400s, not 500s; Ghar-owned English is left alone;
//  - an approved or pending profile can't be resubmitted unchanged;
//  - Ghar sync stores the joining date as admissionDate and maps unknown genders;
//  - office skills count in the job match.
// Runs against a throwaway MongoDB (in-memory, or STUDENT_PROFILE_TEST_MONGO_URI if set).
// Run: npm run test:student-profile   (from backend/)

const testMongoUri = process.env.STUDENT_PROFILE_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
process.env.JWT_SECRET = 'student-profile-test-secret';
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
  await mongoose.connect(uri, { dbName: `student_profile_test_${Date.now()}` });

  const User = require('../models/User');
  const Campus = require('../models/Campus');
  require('../models/Skill');
  const { calculateSkillMatch } = require('../services/matchService');

  const app = express();
  app.use(express.json());
  app.use('/api/users', require('../routes/users'));

  const campus = await Campus.create({ name: 'Test Campus', code: 'TST' });
  const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: String(u._id) }, process.env.JWT_SECRET)}` });
  const manager = await User.create({ email: 'mgr@test.local', password: 'password123', role: 'manager', firstName: 'M', lastName: 'G' });

  const skillId = new mongoose.Types.ObjectId();
  let n = 0;
  const mkStudent = (profile = {}, extra = {}) => User.create({
    email: `s${++n}@test.local`, password: 'password123', role: 'student', firstName: 'Asha', lastName: 'K',
    phone: '9999999999', gender: 'female', campus: campus._id, isActive: true,
    studentProfile: {
      profileStatus: 'approved',
      currentSchool: 'School of Programming', currentModule: 'Advanced Python',
      joiningDate: new Date('2024-01-15T05:30:00Z'),
      tenthGrade: { passingYear: 2018, state: 'Bihar', board: 'CBSE', percentage: 80 },
      twelfthGrade: { passingYear: 2020, state: 'Bihar', board: 'State', percentage: 70 },
      higherEducation: [{ level: 'Bachelor', institution: 'X College', degree: 'BCA', department: 'CS', startYear: 2020, endYear: 2023 }],
      courses: [{ courseName: 'JS Basics', provider: 'Udemy', completionDate: new Date('2023-05-01') }],
      hometown: { pincode: '800001', village: 'V', district: 'Patna', state: 'Bihar' },
      openForRoles: ['Frontend Developer'],
      englishProficiency: { speaking: 'B1', writing: 'B1' },
      languages: [{ language: 'Hindi', speaking: 'C2', writing: 'C2', isNative: true }],
      technicalSkills: [{ skillId, skillName: 'JavaScript', selfRating: 2 }],
      softSkills: [{ skillName: 'Communication', selfRating: 3 }],
      councilService: [{ post: 'General Secretary', monthsServed: 6, status: 'approved', approvedBy: manager._id, approvedAt: new Date() }],
      skills: [{ skill: new mongoose.Types.ObjectId(), status: 'pending', selfRating: 2 }],
      resume: '/uploads/resumes/a.pdf', resumeLink: '/uploads/resumes/a.pdf',
      resumes: [{ role: 'Frontend', url: '/uploads/resumes/a.pdf' }],
      linkedIn: 'linkedin.com/in/asha', github: 'github.com/asha',
      ...profile
    },
    ...extra
  });

  // Mimic the website form: GET /auth/me → form state → PUT /profile with everything.
  const formFor = async (user) => {
    const me = JSON.parse(JSON.stringify(await User.findById(user._id).select('-password')));
    const sp = me.studentProfile;
    return {
      firstName: me.firstName, lastName: me.lastName, phone: me.phone, gender: me.resolvedProfile.gender,
      linkedIn: sp.linkedIn || '', github: sp.github || '', portfolio: sp.portfolio || '', about: sp.about || '',
      currentSchool: me.resolvedProfile.currentSchool,
      joiningDate: me.resolvedProfile.joiningDate ? new Date(me.resolvedProfile.joiningDate).toISOString().split('T')[0] : '',
      currentModule: me.resolvedProfile.currentModule, customModuleDescription: sp.customModuleDescription || '',
      tenthGrade: sp.tenthGrade, twelfthGrade: sp.twelfthGrade, higherEducation: sp.higherEducation, courses: sp.courses,
      hometown: sp.hometown, openForRoles: sp.openForRoles,
      englishProficiency: { speaking: me.resolvedProfile.englishSpeaking, writing: me.resolvedProfile.englishWriting },
      languages: sp.languages, softSkills: sp.softSkills, technicalSkills: sp.technicalSkills, officeSkills: sp.officeSkills,
      houseName: sp.houseName || '', councilService: sp.councilService, discord: { userId: '', username: '' },
      campus: String(campus._id)
    };
  };
  const save = (user, body) => request(app).put('/api/users/profile').set(as(user)).send(body);
  const reload = (user) => User.findById(user._id).lean();

  section('No-op save keeps an approved profile approved');
  const s1 = await mkStudent();
  let res = await save(s1, await formFor(s1));
  check('save accepted', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  let after = await reload(s1);
  check('still approved after saving the unchanged form', after.studentProfile.profileStatus === 'approved', after.studentProfile.profileStatus);
  check('higher-education entry kept its id', String(after.studentProfile.higherEducation[0]._id) === String((await formFor(s1)).higherEducation[0]._id));
  check('joining date timestamp untouched', after.studentProfile.joiningDate.toISOString() === '2024-01-15T05:30:00.000Z', after.studentProfile.joiningDate.toISOString());
  check('unset portfolio not turned into ""', after.studentProfile.portfolio === undefined, JSON.stringify(after.studentProfile.portfolio));
  check('pending legacy skill not copied into technicalSkills', after.studentProfile.technicalSkills.length === 1);

  section('Pending legacy skill sent with pendingApproval is not saved as own skill');
  res = await save(s1, { ...(await formFor(s1)), technicalSkills: [...(await formFor(s1)).technicalSkills, { skillId: new mongoose.Types.ObjectId(), skillName: 'React', selfRating: 2, pendingApproval: true }] });
  after = await reload(s1);
  check('still one technical skill', after.studentProfile.technicalSkills.length === 1);
  check('still approved', after.studentProfile.profileStatus === 'approved');

  section('A real change sends the profile back to draft');
  res = await save(s1, { ...(await formFor(s1)), about: 'I like building web apps' });
  after = await reload(s1);
  check('save accepted', res.status === 200);
  check('profile is draft after a real change', after.studentProfile.profileStatus === 'draft', after.studentProfile.profileStatus);

  const s1b = await mkStudent();
  const form1b = await formFor(s1b);
  form1b.higherEducation = [...form1b.higherEducation, { level: 'Master', institution: 'Y Univ', degree: 'MCA', startYear: 2023 }];
  await save(s1b, form1b);
  check('adding a higher-education entry → draft', (await reload(s1b)).studentProfile.profileStatus === 'draft');

  section('Council service is saved; students cannot approve themselves');
  const s2 = await mkStudent({ profileStatus: 'draft', councilService: [] });
  res = await save(s2, { ...(await formFor(s2)), councilService: [{ post: 'Sports Captain', monthsServed: 4, status: 'approved', approvedBy: String(s2._id) }] });
  after = await reload(s2);
  check('save accepted', res.status === 200, `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  check('council entry saved', after.studentProfile.councilService.length === 1 && after.studentProfile.councilService[0].post === 'Sports Captain');
  check('student-sent status ignored → pending', after.studentProfile.councilService[0].status === 'pending', after.studentProfile.councilService[0].status);
  check('student-sent approvedBy ignored', !after.studentProfile.councilService[0].approvedBy);

  const s3 = await mkStudent();
  const form3 = await formFor(s3);
  form3.councilService = form3.councilService.map(c => ({ ...c, status: 'rejected' }));
  await save(s3, form3);
  after = await reload(s3);
  check('unchanged approved entry keeps status approved', after.studentProfile.councilService[0].status === 'approved', after.studentProfile.councilService[0].status);
  check('unchanged council entry does not un-approve the profile', after.studentProfile.profileStatus === 'approved');
  const form3b = await formFor(s3);
  form3b.councilService = form3b.councilService.map(c => ({ ...c, monthsServed: 12 }));
  await save(s3, form3b);
  after = await reload(s3);
  check('edited entry goes back to pending', after.studentProfile.councilService[0].status === 'pending' && after.studentProfile.councilService[0].monthsServed === 12);
  check('edited entry kept its id', String(after.studentProfile.councilService[0]._id) === String(form3b.councilService[0]._id));
  check('edited council entry → profile draft', after.studentProfile.profileStatus === 'draft');
  res = await save(s3, { ...(await formFor(s3)), councilService: [{ post: '', monthsServed: 2 }] });
  check('council entry without post → 400', res.status === 400, `${res.status}`);

  res = await request(app).put(`/api/users/students/${s2._id}/profile/approve`).set(as(manager)).send({ status: 'approved' });
  after = await reload(s2);
  check('PoC approval accepted', res.status === 200, `${res.status}`);
  check('PoC approval approves pending council entries', after.studentProfile.councilService[0].status === 'approved' && String(after.studentProfile.councilService[0].approvedBy) === String(manager._id));

  section('Profile save with resumeLink "" keeps resumes');
  const s4 = await mkStudent();
  res = await save(s4, { ...(await formFor(s4)), resumeLink: '', resume: '' });
  after = await reload(s4);
  check('save accepted', res.status === 200);
  check('resumes kept', after.studentProfile.resumes.length === 1);
  check('resumeLink kept', after.studentProfile.resumeLink === '/uploads/resumes/a.pdf');
  check('still approved', after.studentProfile.profileStatus === 'approved');

  res = await request(app).delete(`/api/users/profile/resumes/${after.studentProfile.resumes[0]._id}`).set(as(s4));
  after = await reload(s4);
  check('explicit resume delete still works', res.status === 200 && after.studentProfile.resumes.length === 0, `${res.status}`);
  check('resume delete counts as a change → draft', after.studentProfile.profileStatus === 'draft');

  section('Approval snapshot does not nest');
  const s5 = await mkStudent({ profileStatus: 'pending_approval', lastApprovedSnapshot: { about: 'old', lastApprovedSnapshot: { about: 'older' } } });
  await User.syncGharData(s5.email, { Gender: 'Female', Joining_Date: '2024-02-01' });
  res = await request(app).put(`/api/users/students/${s5._id}/profile/approve`).set(as(manager)).send({ status: 'approved' });
  after = await reload(s5);
  const snap = after.studentProfile.lastApprovedSnapshot || {};
  check('approved', res.status === 200 && after.studentProfile.profileStatus === 'approved');
  check('snapshot has no nested lastApprovedSnapshot', snap.lastApprovedSnapshot === undefined);
  check('snapshot has no externalData', snap.externalData === undefined);
  check('snapshot keeps profile fields', snap.currentSchool === 'School of Programming' && Array.isArray(snap.languages));

  section('Invalid levels are 400, Ghar-owned English is left alone');
  const s6 = await mkStudent({ profileStatus: 'draft' });
  res = await save(s6, { ...(await formFor(s6)), englishProficiency: { speaking: 'Z9', writing: 'B1' } });
  check('invalid CEFR → 400', res.status === 400, `${res.status} ${res.body.message}`);
  check('message names the CEFR problem', /CEFR/.test(res.body.message || ''));
  res = await save(s6, { ...(await formFor(s6)), higherEducation: [{ level: 'PhD-ish', institution: 'Z' }] });
  check('unknown higher-education level → 400', res.status === 400, `${res.status} ${res.body.message}`);
  res = await save(s6, { ...(await formFor(s6)), languages: [{ language: 'Hindi', speaking: 'Q', writing: 'B1' }] });
  check('invalid language level → 400', res.status === 400, `${res.status}`);

  const s7 = await mkStudent();
  await User.syncGharData(s7.email, { Speak_Improve_Latest_Grade: 'Pre A1', Write_Improve_Latest_Grade: 'Pre A1' });
  const form7 = await formFor(s7);
  check('form pre-fills a non-CEFR Ghar value', form7.englishProficiency.speaking === 'PREA1', form7.englishProficiency.speaking);
  res = await save(s7, form7);
  after = await reload(s7);
  check('save with Ghar "Pre A1" English succeeds', res.status === 200, `${res.status} ${res.body.message}`);
  check('stored English unchanged', after.studentProfile.englishProficiency.speaking === 'B1');

  section('Resubmitting an approved / pending profile is rejected');
  const s8 = await mkStudent();
  res = await request(app).post('/api/users/profile/submit').set(as(s8)).send();
  check('resubmit approved → 400', res.status === 400, `${res.status}`);
  check('status unchanged', (await reload(s8)).studentProfile.profileStatus === 'approved');
  await User.updateOne({ _id: s8._id }, { 'studentProfile.profileStatus': 'pending_approval' });
  res = await request(app).post('/api/users/profile/submit').set(as(s8)).send();
  check('resubmit pending → 400', res.status === 400, `${res.status}`);
  await User.updateOne({ _id: s8._id }, { 'studentProfile.profileStatus': 'draft' });
  res = await request(app).post('/api/users/profile/submit').set(as(s8)).send();
  check('submit draft → 200', res.status === 200, `${res.status}`);
  check('draft now pending_approval', (await reload(s8)).studentProfile.profileStatus === 'pending_approval');

  section('Ghar sync: admission date and unknown gender');
  const s9 = await mkStudent({ joiningDate: new Date('2023-07-01') });
  let synced;
  let syncError = null;
  try {
    synced = await User.syncGharData(s9.email, { Joining_Date: '2024-03-10', Gender: 'Transgender', Placed_Date: '2025-06-01' });
  } catch (e) { syncError = e; }
  check('sync with gender "Transgender" does not fail', !syncError, syncError && syncError.message);
  after = await reload(s9);
  check('ghar admissionDate stored', after.studentProfile.externalData?.ghar?.admissionDate?.value?.toISOString().slice(0, 10) === '2024-03-10');
  check('local joiningDate follows Ghar', after.studentProfile.joiningDate.toISOString().slice(0, 10) === '2024-03-10');
  check('isJoiningDateVerified true', synced && synced.resolvedProfile.isJoiningDateVerified === true);
  check('gender mapped to other', after.gender === 'other', after.gender);
  check('raw Ghar gender kept', after.studentProfile.externalData.ghar.gender.value === 'Transgender');
  check('resolved gender is enum value', synced && synced.resolvedProfile.gender === 'other');
  check('ghar dateOfPlacement stored', after.studentProfile.externalData.ghar.dateOfPlacement?.value?.toISOString().slice(0, 10) === '2025-06-01');
  check('resolved dateOfPlacement from Ghar', synced && new Date(synced.resolvedProfile.dateOfPlacement).toISOString().slice(0, 10) === '2025-06-01');

  // After the sync the student's no-op save still keeps the profile approved.
  res = await save(s9, await formFor(s9));
  check('no-op save after Ghar sync keeps approved', (await reload(s9)).studentProfile.profileStatus === 'approved');

  section('Office skills count in the job match');
  const excelId = new mongoose.Types.ObjectId();
  const officeStudent = { studentProfile: { technicalSkills: [], softSkills: [], officeSkills: [{ skillId: excelId, skillName: 'MS Excel', selfRating: 3 }] } };
  let m = calculateSkillMatch(officeStudent, { requiredSkills: [{ skill: { _id: excelId, name: 'MS Excel' }, proficiencyLevel: 2, required: true }] });
  check('office skill matched by id', m.matched === 1 && m.percentage === 100, JSON.stringify(m));
  m = calculateSkillMatch(officeStudent, { requiredSkills: [{ skill: { _id: new mongoose.Types.ObjectId(), name: 'ms excel' }, proficiencyLevel: 2, required: true }] });
  check('office skill matched by name', m.matched === 1, JSON.stringify(m));
  m = calculateSkillMatch({ studentProfile: { officeSkills: [] } }, { requiredSkills: [{ skill: { _id: excelId, name: 'MS Excel' }, proficiencyLevel: 2, required: true }] });
  check('no office skill → not matched', m.matched === 0);

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
