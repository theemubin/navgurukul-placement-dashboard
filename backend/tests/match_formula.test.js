// Profile match formula (services/matchService.js):
//  - eligibility reads verified Ghar values (module, attendance, gender, English,
//    joining date, status) before what the student typed;
//  - campus works when the student's campus is populated;
//  - degree matching is exact on short forms ("BA" is not "MBA");
//  - unanswered custom requirements don't lower the score before applying;
//  - the overall weighting (skills 40 / eligibility 40 / requirements 20, 59% cap) holds.
// Uses a throwaway MongoDB (in-memory, or MATCH_TEST_MONGO_URI if set) so documents
// behave exactly like the API's (populated campus, resolvedProfile virtual).
// Run: npm run test:match   (from backend/)

const testMongoUri = process.env.MATCH_TEST_MONGO_URI;
delete process.env.MONGODB_URI;
delete process.env.REDIS_URL;
process.env.NODE_ENV = 'test';

const silence = ['debug', 'log', 'error', 'warn'];
const originalConsole = {};
silence.forEach(k => { originalConsole[k] = console[k]; console[k] = () => {}; });
const say = (...a) => originalConsole.log(...a);

const mongoose = require('mongoose');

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
  await mongoose.connect(uri, { dbName: `match_test_${Date.now()}` });

  const User = require('../models/User');
  const Job = require('../models/Job');
  const Campus = require('../models/Campus');
  const Skill = require('../models/Skill');
  const { calculateMatch } = require('../services/matchService');

  const pune = await Campus.create({ name: 'Pune', code: 'PUN' });
  const delhi = await Campus.create({ name: 'Delhi', code: 'DEL' });
  const react = await Skill.create({ name: 'React', category: 'technical' });
  const sql = await Skill.create({ name: 'SQL', category: 'technical' });
  const teamwork = await Skill.create({ name: 'Teamwork', category: 'soft_skill' });
  const english = await Skill.create({ name: 'English Communication', category: 'language' });

  const joined = new Date(Date.now() - 400 * 864e5); // ~13 months ago
  const created = await User.create({
    email: 'asha@test.local', password: 'password123', role: 'student', firstName: 'Asha', lastName: 'K',
    campus: pune._id, gender: '',
    studentProfile: {
      currentModule: '', attendancePercentage: 0, englishProficiency: { speaking: 'A2', writing: 'A2' },
      higherEducation: [{ degree: 'B.Com (Honours)' }],
      technicalSkills: [{ skillId: react._id, skillName: 'React', selfRating: 3 }],
      softSkills: [{ skillId: teamwork._id, skillName: 'Team Work', selfRating: 2 }],
      externalData: { ghar: {
        currentModule: { value: 'Backend' }, attendancePercentage: { value: '88' }, gender: { value: 'Female' },
        englishSpeaking: { value: 'B2' }, englishWriting: { value: 'B1' }, admissionDate: { value: joined },
        currentStatus: { value: 'Active' }
      } }
    }
  });
  // Load it the way GET /jobs/:id/match does.
  const student = await User.findById(created._id).populate('studentProfile.skills.skill').populate('campus');

  const base = { title: 'Analyst', company: { name: 'Acme' }, description: 'd', location: 'Pune', applicationDeadline: new Date(Date.now() + 864e5), createdBy: created._id };
  const match = async (fields) => {
    const job = await Job.findById((await Job.create({ ...base, ...fields }))._id).populate('requiredSkills.skill').populate('eligibility.campuses', 'name code');
    return calculateMatch(student, job, {});
  };
  const elig = (m, key) => m.breakdown.eligibility.details[key];

  section('Campus');
  let m = await match({ eligibility: { campuses: [pune._id] } });
  check('student on an eligible campus passes (campus populated)', elig(m, 'campus').meets && m.overallPercentage === 100, JSON.stringify(elig(m, 'campus')).slice(0, 160));
  check('shows the campus name, not a raw object', elig(m, 'campus').studentValue === 'Pune', String(elig(m, 'campus').studentValue).slice(0, 80));
  m = await match({ eligibility: { campuses: [delhi._id] } });
  check('student on another campus fails and is capped at 59%', !elig(m, 'campus').meets && m.overallPercentage <= 59 && !m.canApply);

  section('Verified (Ghar) values are used');
  m = await match({ eligibility: { minModule: 'DSA' } });
  check('module: Ghar "Backend" meets minimum "DSA"', elig(m, 'module').meets, JSON.stringify(elig(m, 'module')));
  m = await match({ eligibility: { minModule: 'Full Stack' } });
  check('module: Ghar "Backend" does not meet "Full Stack"', !elig(m, 'module').meets);
  m = await match({ eligibility: { minModule: 'Finance' } });
  check('module track not held: fails instead of passing everyone', !elig(m, 'module').meets);
  m = await match({ eligibility: { minAttendance: 80 } });
  check('attendance: Ghar 88% meets 80%', elig(m, 'attendance').meets && elig(m, 'attendance').studentValue === 88);
  m = await match({ eligibility: { minAttendance: 90 } });
  check('attendance: Ghar 88% does not meet 90%', !elig(m, 'attendance').meets);
  m = await match({ eligibility: { femaleOnly: true } });
  check('female-only: Ghar "Female" passes', elig(m, 'gender').meets);
  m = await match({ eligibility: { englishSpeaking: 'B2', englishWriting: 'B1' } });
  check('English: Ghar B2 speaking / B1 writing meet B2 / B1', elig(m, 'englishSpeaking').meets && elig(m, 'englishWriting').meets);
  m = await match({ eligibility: { englishWriting: 'B2' } });
  check('English: B1 writing does not meet B2', !elig(m, 'englishWriting').meets);
  m = await match({ eligibility: { minMonthsAtNavgurukul: 12 } });
  check('months at NavGurukul from Ghar admission date (~13) meet 12', elig(m, 'monthsAtNavgurukul').meets, JSON.stringify(elig(m, 'monthsAtNavgurukul')));
  m = await match({ eligibility: { requiredGharStatuses: ['Active'] } });
  check('Ghar status Active passes', elig(m, 'gharStatus').meets);

  section('Degrees');
  const deg = async (accepted) => elig(await match({ eligibility: { higherEducation: { required: true, acceptedDegrees: accepted } } }), 'higherEducation').meets;
  check('"B.Com (Honours)" meets "B.Com"', await deg(['B.Com']));
  check('"B.Com (Honours)" meets "Bachelor of Commerce"', await deg(['Bachelor of Commerce']));
  check('"B.Com (Honours)" does not meet "MBA"', !(await deg(['MBA'])));
  check('"B.Com (Honours)" does not meet "BCA"', !(await deg(['BCA'])));
  check('"any graduate" (any case) accepts any degree', await deg(['any graduate']));

  section('Skills');
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 2, required: true }] });
  check('React 3 meets required Intermediate (2)', m.breakdown.skills.percentage === 100);
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 4, required: true }] });
  check('React 3 does not meet Expert (4); gap shown', m.breakdown.skills.details[0].gap === 1 && m.breakdown.skills.percentage === 0);
  m = await match({ requiredSkills: [{ skill: teamwork._id, proficiencyLevel: 2, required: false }] });
  check('soft skill matched by id even when names differ ("Team Work" vs "Teamwork")', m.breakdown.skills.percentage === 100);
  m = await match({ requiredSkills: [{ skill: english._id, proficiencyLevel: 3, required: true }] });
  check('English skill uses Ghar CEFR (B2 → Advanced)', m.breakdown.skills.details[0].studentLevel === 3 && m.breakdown.skills.details[0].meets);
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 1, required: true }, { skill: sql._id, proficiencyLevel: 1, required: false }] });
  check('required skills weigh double: has React (2), missing SQL (1) → 67%', m.breakdown.skills.percentage === 67, String(m.breakdown.skills.percentage));

  section('Custom requirements and weighting');
  m = await match({ customRequirements: [{ requirement: 'Own laptop', isMandatory: true }, { requirement: 'Can relocate', isMandatory: true }] });
  check('unanswered requirements do not lower the score', m.breakdown.requirements.percentage === 100 && m.breakdown.requirements.pending === true && m.overallPercentage === 100);
  m = await match({ requiredSkills: [{ skill: sql._id, proficiencyLevel: 1, required: false }] });
  check('missing an optional skill, eligible: 0×40% + 100×40% + 100×20% = 60% (can apply)', m.overallPercentage === 60 && m.canApply && !m.capped, String(m.overallPercentage));

  section('Must-have (required) skills keep the score at 59%');
  m = await match({ requiredSkills: [{ skill: sql._id, proficiencyLevel: 1, required: true }] });
  check('missing a required skill: 60% becomes 59%, cannot apply directly', m.overallPercentage === 59 && !m.canApply && m.uncappedPercentage === 60, `${m.overallPercentage} / ${m.uncappedPercentage}`);
  check('says why: names the skill, the level needed and the student\'s level', m.capped && m.capReasons.length === 1 && m.capReasons[0].type === 'required_skills'
    && /SQL \(need Beginner, you have None\)/.test(m.capReasons[0].message), JSON.stringify(m.capReasons));
  check('summary tells the student the score stays at 59%', m.summary.some(line => /kept at 59%/.test(line) && /SQL/.test(line)), JSON.stringify(m.summary));
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 4, required: true }, { skill: sql._id, proficiencyLevel: 1, required: false }] });
  check('required skill below level (React 3, need 4) also caps', m.overallPercentage <= 59 && m.capReasons.some(r => r.type === 'required_skills'));
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 2, required: true }, { skill: sql._id, proficiencyLevel: 1, required: false }] });
  check('required skill met, optional one missing: not capped (87%)', !m.capped && m.overallPercentage === 87, `${m.overallPercentage}`);
  m = await match({ requiredSkills: [{ skill: sql._id, proficiencyLevel: 1, required: true }], eligibility: { campuses: [delhi._id] } });
  check('both rules failing give both reasons', m.capReasons.map(r => r.type).join(',') === 'eligibility,required_skills', JSON.stringify(m.capReasons.map(r => r.type)));
  m = await match({ requiredSkills: [{ skill: react._id, proficiencyLevel: 1, required: true }], eligibility: { campuses: [delhi._id] } });
  check('all skills but a failed eligibility rule is capped at 59%', m.overallPercentage === 59 && !m.canApply, String(m.overallPercentage));

  section('Lean objects (no virtuals) give the same result');
  const lean = await User.findById(created._id).populate('campus').lean();
  const jobLean = await Job.create({ ...base, eligibility: { campuses: [pune._id], minModule: 'DSA', minAttendance: 80, femaleOnly: true } });
  const ml = calculateMatch(lean, jobLean.toObject(), {});
  check('lean student passes the same Ghar-based rules', ml.overallPercentage === 100, JSON.stringify(ml.summary));

  say(`\n${passed} passed, ${failed} failed`);
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  process.exit(failed ? 1 : 0);
})().catch(async (error) => {
  originalConsole.error(error);
  process.exit(1);
});
