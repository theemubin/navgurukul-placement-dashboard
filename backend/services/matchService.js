/**
 * Match Calculation Service
 * Calculates compatibility between a student's profile and job requirements
 */

const { studentSchoolMatches } = require('../utils/schoolEligibility');

// Module hierarchy for School of Programming (order matters for comparison)
const MODULE_HIERARCHY = [
  'Foundation',
  'Basics of Programming',
  'DSA',
  'Backend',
  'Full Stack',
  'Interview Prep'
];

// Proficiency level labels
const PROFICIENCY_LABELS = ['None', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];

// Highest score when a hard rule fails (mandatory eligibility or a required skill).
const MATCH_CAP = 59;

/**
 * The student's verified values: Ghar data first, then what the student entered.
 * Uses the User model's resolvedProfile virtual when it is there (mongoose documents);
 * lean objects fall back to the same rules here.
 */
function resolvedValues(student) {
  const profile = student.studentProfile || {};
  const ghar = profile.externalData?.ghar || {};
  const rp = student.resolvedProfile || {};
  const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const cefr = (v) => {
    const m = String(v || '').toUpperCase().replace(/[\s()-]/g, '').match(/(A1|A2|B1|B2|C1|C2)$/);
    return m ? m[1] : '';
  };
  return {
    currentSchool: rp.currentSchool || ghar.currentSchool?.value || profile.currentSchool || '',
    currentModule: rp.currentModule || ghar.currentModule?.value || profile.currentModule || '',
    attendance: num(rp.attendancePercentage || ghar.attendancePercentage?.value || profile.attendancePercentage),
    joiningDate: rp.joiningDate || ghar.admissionDate?.value || profile.dateOfJoining || profile.joiningDate || null,
    gender: String(rp.gender || ghar.gender?.value || student.gender || '').trim().toLowerCase(),
    englishSpeaking: cefr(rp.englishSpeaking || ghar.englishSpeaking?.value || profile.englishProficiency?.speaking),
    englishWriting: cefr(rp.englishWriting || ghar.englishWriting?.value || profile.englishProficiency?.writing),
    currentStatus: rp.currentStatus || ghar.currentStatus?.value || profile.currentStatus || 'Active',
    hometown: rp.hometown || ghar.hometown?.value || profile.hometown || {},
    readTheoryLevel: num(rp.readTheoryLevel || ghar.readTheoryLevel?.value || profile.readTheoryLevel),
    atCoderRating: num(rp.atCoderRating || ghar.atCoderRating?.value || profile.atCoderRating)
  };
}

const idOf = (value) => (value && value._id ? value._id : value)?.toString() || '';

// Degree names → short form, so "Bachelor of Computer Applications" and "B.C.A." both read "bca".
const DEGREE_ABBREVIATIONS = {
  'bachelor of computer application': 'bca',
  'bachelor of computer applications': 'bca',
  'bachelor of commerce': 'bcom',
  'bachelor of commerce honours': 'bcomhons',
  'bachelor of science': 'bsc',
  'bachelor of arts': 'ba',
  'bachelor of technology': 'btech',
  'bachelor of engineering': 'be',
  'bachelor of business administration': 'bba',
  'master of computer application': 'mca',
  'master of computer applications': 'mca',
  'master of business administration': 'mba',
  'master of technology': 'mtech',
  'master of engineering': 'me',
  'master of science': 'msc',
  'master of arts': 'ma',
  'master of commerce': 'mcom'
};

const degreeForms = (name) => {
  const words = String(name || '').toLowerCase().replace(/\./g, '').replace(/[^a-z0-9()\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const withoutBrackets = words.replace(/\(.*?\)/g, '').trim();
  const full = DEGREE_ABBREVIATIONS[withoutBrackets] || DEGREE_ABBREVIATIONS[words];
  const compact = (full || withoutBrackets).replace(/[^a-z0-9]/g, '');
  const firstWord = full || withoutBrackets.split(' ')[0] || '';
  return { compact, firstWord };
};

/**
 * Does a student's degree satisfy an accepted degree?
 * Exact short forms match ("B.Tech" = "Bachelor of Technology"); a longer student degree
 * matches when it starts with the accepted one ("B.Com Honours" for "B.Com", "BSc Nursing"
 * for "BSc"). A shorter name inside a longer one does not ("BA" is not "MBA").
 */
const degreeMatches = (studentDegree, acceptedDegree) => {
  const s = degreeForms(studentDegree);
  const a = degreeForms(acceptedDegree);
  if (!s.compact || !a.compact) return false;
  if (s.compact === a.compact) return true;
  if (s.firstWord && s.firstWord === a.compact) return true;
  return a.compact.length >= 4 && s.compact.startsWith(a.compact);
};

/**
 * Calculate overall match percentage between student and job
 * @param {Object} student - Student user object with studentProfile
 * @param {Object} job - Job object with eligibility and requirements
 * @returns {Object} Match details with percentage and breakdown
 */
function calculateMatch(student, job, options = {}) {
  const breakdown = {
    skills: calculateSkillMatch(student, job),
    eligibility: calculateEligibilityMatch(student, job, options),
    requirements: calculateRequirementsMatch(student, job)
  };

  // Weighted calculation: Skills 40%, Eligibility 40%, Requirements 20%
  const weights = {
    skills: 0.4,
    eligibility: 0.4,
    requirements: 0.2
  };

  // Hard rules: failing either one keeps the score at 59% at most, so the student
  // can't apply directly and uses Show Interest instead.
  //  1. every mandatory eligibility rule is met;
  //  2. every skill the job marks as required is at the required level.
  const failedEligibility = Object.values(breakdown.eligibility.details)
    .filter(detail => detail.required && !detail.meets);
  const missingRequiredSkills = breakdown.skills.details
    .filter(skill => skill.required && !skill.meets);

  let overallPercentage =
    (breakdown.skills.percentage * weights.skills) +
    (breakdown.eligibility.percentage * weights.eligibility) +
    (breakdown.requirements.percentage * weights.requirements);

  const capReasons = [];
  if (failedEligibility.length > 0) {
    capReasons.push({
      type: 'eligibility',
      message: `Eligibility not met: ${failedEligibility.map(d => d.message).join('; ')}`
    });
  }
  if (missingRequiredSkills.length > 0) {
    capReasons.push({
      type: 'required_skills',
      message: `Must-have skill${missingRequiredSkills.length > 1 ? 's' : ''} below the required level: ${missingRequiredSkills
        .map(skill => `${skill.skillName} (need ${skill.requiredLevelLabel}, you have ${skill.studentLevelLabel})`).join(', ')}`
    });
  }
  const uncapped = Math.round(overallPercentage);
  if (capReasons.length > 0) {
    overallPercentage = Math.min(overallPercentage, MATCH_CAP);
  }

  return {
    overallPercentage: Math.round(overallPercentage),
    canApply: overallPercentage >= 60,
    capped: capReasons.length > 0,
    uncappedPercentage: uncapped,
    capReasons,
    breakdown,
    summary: generateSummary(breakdown, overallPercentage)
  };
}

/**
 * Calculate skill match between student and job
 */
function calculateSkillMatch(student, job) {
  const requiredSkills = job.requiredSkills || [];
  if (requiredSkills.length === 0) {
    return { matched: 0, required: 0, percentage: 100, details: [] };
  }

  const studentSkills = student.studentProfile?.technicalSkills || [];
  let studentSoftSkills = student.studentProfile?.softSkills || {};
  const softSkillsById = Array.isArray(studentSoftSkills)
    ? studentSoftSkills.filter(s => s && s.skillId).map(s => [s.skillId.toString(), s.selfRating || 0])
    : [];

  // If softSkills is stored as array of objects, convert to mapping { key: rating }
  if (Array.isArray(studentSoftSkills)) {
    const toKey = (name) => {
      if (!name) return '';
      return name.split(/\s+/).map((w, i) => i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join('');
    };
    const mapObj = {};
    studentSoftSkills.forEach(s => {
      if (!s) return;
      const key = s.skillName ? toKey(s.skillName) : (s.skillId ? s.skillId.toString() : '');
      if (key) mapObj[key] = s.selfRating || 0;
    });
    studentSoftSkills = mapObj;
  }

  // Create map of student skills by name (case-insensitive) and by skill ID
  const studentSkillByName = new Map();
  const studentSkillById = new Map();

  // Add technical skills
  studentSkills.forEach(s => {
    const skillNameLower = (s.skillName || '').toLowerCase();
    const skillId = s.skillId?.toString() || '';

    if (skillNameLower) {
      studentSkillByName.set(skillNameLower, s.selfRating || 0);
    }
    if (skillId) {
      studentSkillById.set(skillId, s.selfRating || 0);
    }
  });

  // Office skills (Excel, Tally, ...) are stored like technical skills
  // ({ skillId, skillName, selfRating }) and match the same way, by id and name.
  (Array.isArray(student.studentProfile?.officeSkills) ? student.studentProfile.officeSkills : []).forEach(s => {
    if (!s) return;
    const level = s.selfRating || 0;
    const skillNameLower = (s.skillName || '').toLowerCase();
    const skillId = s.skillId?.toString() || '';
    if (skillNameLower && (!studentSkillByName.has(skillNameLower) || studentSkillByName.get(skillNameLower) < level)) {
      studentSkillByName.set(skillNameLower, level);
    }
    if (skillId && (!studentSkillById.has(skillId) || studentSkillById.get(skillId) < level)) {
      studentSkillById.set(skillId, level);
    }
  });

  // Soft skills saved with a skill id match the job's skill by id, like technical skills.
  softSkillsById.forEach(([id, level]) => {
    if (!studentSkillById.has(id) || studentSkillById.get(id) < level) studentSkillById.set(id, level);
  });

  // Add soft skills (from softSkills object)
  // Soft skills may come as keys like 'communication' (camelCase) or as names like 'Problem Solving'
  Object.entries(studentSoftSkills).forEach(([skillKey, level]) => {
    if (!skillKey || typeof level !== 'number') return;

    // Add direct lowercase key (e.g., 'communication' -> 'communication')
    studentSkillByName.set(skillKey.toLowerCase(), level);

    // If the key appears to be camelCase, also add a spaced name variant (e.g., 'problemSolving' -> 'problem solving')
    if (/[A-Z]/.test(skillKey)) {
      const spaced = skillKey.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
      studentSkillByName.set(spaced, level);
    }

    // Also add a compact no-space version (e.g., 'problem solving' -> 'problemsolving') to increase matching chances
    const compact = skillKey.toLowerCase().replace(/\s+/g, '');
    studentSkillByName.set(compact, level);
  });

  // Also check legacy skills (approved ones) - populate the maps
  const approvedSkills = (student.studentProfile?.skills || [])
    .filter(s => s.status === 'approved');

  approvedSkills.forEach(s => {
    const skill = s.skill;
    if (skill) {
      const skillId = skill._id?.toString() || skill.toString();
      const skillName = skill.name?.toLowerCase() || '';
      const rating = s.selfRating || 1; // Default to 1 if no rating, otherwise use selfRating

      // Set if not already in map or if this rating is higher than existing
      if (skillId && (!studentSkillById.has(skillId) || studentSkillById.get(skillId) < rating)) {
        studentSkillById.set(skillId, rating);
      }
      if (skillName && (!studentSkillByName.has(skillName) || studentSkillByName.get(skillName) < rating)) {
        studentSkillByName.set(skillName, rating);
      }
    }
  });

  let matchedCount = 0;
  let totalWeight = 0;
  let matchedWeight = 0;
  const details = [];

  for (const reqSkill of requiredSkills) {
    const skillId = reqSkill.skill?._id?.toString() || reqSkill.skill?.toString();
    const skillName = (reqSkill.skill?.name || '').toLowerCase();
    const requiredLevel = reqSkill.proficiencyLevel || 1;
    const weight = reqSkill.required ? 2 : 1; // Required skills have double weight
    totalWeight += weight;

    // Check if student has this skill - try ID first (most reliable), then name
    let studentLevel = 0;

    if (skillId) {
      studentLevel = studentSkillById.get(skillId) || 0;
    }

    // If not found by ID, try by name (various normalizations)
    if (studentLevel === 0 && skillName) {
      studentLevel = studentSkillByName.get(skillName) || studentSkillByName.get(skillName.toLowerCase()) || studentSkillByName.get(skillName.toLowerCase().replace(/\s+/g, '')) || 0;
    }

    // Special handling for English / language skills: use student's CEFR levels
    const skillNameLower = (skillName || '').toLowerCase();
    if ((skillNameLower && skillNameLower.includes('english')) || (reqSkill.skill && reqSkill.skill.category === 'language')) {
      const cefrMap = { 'A1': 1, 'A2': 1, 'B1': 2, 'B2': 3, 'C1': 4, 'C2': 4 };
      const resolved = resolvedValues(student);
      const cefrLevel = Math.max(cefrMap[resolved.englishSpeaking] || 0, cefrMap[resolved.englishWriting] || 0);
      // Map CEFR to numeric 0-4
      studentLevel = Math.max(studentLevel, cefrLevel);
    }

    const meets = studentLevel >= requiredLevel;
    if (meets) {
      matchedCount++;
      matchedWeight += weight;
    }

    details.push({
      skillId,
      skillName: reqSkill.skill?.name || 'Unknown',
      required: reqSkill.required,
      requiredLevel,
      requiredLevelLabel: PROFICIENCY_LABELS[requiredLevel],
      studentLevel,
      studentLevelLabel: PROFICIENCY_LABELS[studentLevel] || 'None',
      meets,
      gap: meets ? 0 : requiredLevel - studentLevel
    });
  }

  return {
    matched: matchedCount,
    required: requiredSkills.length,
    percentage: totalWeight > 0 ? Math.round((matchedWeight / totalWeight) * 100) : 100,
    details
  };
}

/**
 * Calculate eligibility match
 */
function calculateEligibilityMatch(student, job, options = {}) {
  const profile = student.studentProfile || {};
  const resolved = resolvedValues(student);
  const eligibility = job.eligibility || {};
  const details = {};
  let passedCount = 0;
  let totalRequired = 0;

  // 10th Grade
  if (eligibility.tenthGrade?.required) {
    totalRequired++;
    const studentPct = profile.tenthGrade?.percentage || 0;
    const minPct = eligibility.tenthGrade.minPercentage || 0;
    const meets = studentPct >= minPct;
    if (meets) passedCount++;
    details.tenthGrade = {
      required: true,
      meets,
      studentValue: studentPct,
      jobRequirement: minPct,
      message: meets
        ? `10th: ${studentPct}% (meets ${minPct}% requirement)`
        : `10th: ${studentPct}% (requires ${minPct}%)`
    };
  } else {
    details.tenthGrade = { required: false, meets: true };
  }

  // 12th Grade
  if (eligibility.twelfthGrade?.required) {
    totalRequired++;
    const studentPct = profile.twelfthGrade?.percentage || 0;
    const minPct = eligibility.twelfthGrade.minPercentage || 0;
    const meets = studentPct >= minPct;
    if (meets) passedCount++;
    details.twelfthGrade = {
      required: true,
      meets,
      studentValue: studentPct,
      jobRequirement: minPct,
      message: meets
        ? `12th: ${studentPct}% (meets ${minPct}% requirement)`
        : `12th: ${studentPct}% (requires ${minPct}%)`
    };
  } else {
    details.twelfthGrade = { required: false, meets: true };
  }

  // Higher Education
  if (eligibility.higherEducation?.required) {
    totalRequired++;
    const acceptedDegrees = (eligibility.higherEducation.acceptedDegrees || [])
      .map(d => String(d || '').trim())
      .filter(Boolean);
    const studentDegrees = (profile.higherEducation || [])
      .map(h => String(h?.degree || '').trim())
      .filter(Boolean);

    // An empty list, or "Any Graduate", means any degree is accepted: the student needs at
    // least one higher-education entry with a degree filled in (a blank entry doesn't count).
    const anyDegree = acceptedDegrees.length === 0 ||
      acceptedDegrees.some(d => d.toLowerCase() === 'any graduate');
    const meets = anyDegree
      ? studentDegrees.length > 0
      : acceptedDegrees.some(deg => studentDegrees.some(sd => degreeMatches(sd, deg)));
    const requirementLabel = anyDegree ? 'Any graduate degree' : acceptedDegrees.join('/');

    if (meets) passedCount++;
    details.higherEducation = {
      required: true,
      meets,
      studentValue: studentDegrees.join(', ') || 'None',
      jobRequirement: anyDegree ? 'Any Graduate' : acceptedDegrees.join(', '),
      message: meets
        ? `Education: Matches requirement`
        : `Education: Requires ${requirementLabel}`
    };
  } else {
    details.higherEducation = { required: false, meets: true };
  }

  // School (child batches resolve to parent schools via schoolParents config)
  const requiredSchools = eligibility.schools || [];
  if (requiredSchools.length > 0) {
    totalRequired++;
    const studentSchool = String(resolved.currentSchool || '').trim();
    const meets = studentSchoolMatches(studentSchool, requiredSchools, options.schoolParents);
    if (meets) passedCount++;
    details.school = {
      required: true,
      meets,
      studentValue: studentSchool || 'Not specified',
      jobRequirement: requiredSchools.join(', '),
      message: meets
        ? `School: ${studentSchool} (eligible)`
        : `School: Requires ${requiredSchools.join('/')}`
    };
  } else {
    details.school = { required: false, meets: true };
  }

  // Campus
  const requiredCampuses = eligibility.campuses || [];
  if (requiredCampuses.length > 0) {
    totalRequired++;
    // student.campus and the job's campuses may be ids or populated documents.
    const studentCampus = idOf(student.campus);
    const meets = !!studentCampus && requiredCampuses.some(c => idOf(c) === studentCampus);
    if (meets) passedCount++;
    details.campus = {
      required: true,
      meets,
      studentValue: student.campus?.name || studentCampus,
      jobRequirement: `${requiredCampuses.length} campuses`,
      message: meets
        ? `Campus: Eligible`
        : `Campus: Not in eligible list`
    };
  } else {
    details.campus = { required: false, meets: true };
  }

  // Module (for School of Programming)
  if (eligibility.minModule) {
    totalRequired++;
    const studentModule = String(resolved.currentModule || '').trim();
    const lowerHierarchy = MODULE_HIERARCHY.map(m => m.toLowerCase());
    const studentModuleIndex = lowerHierarchy.indexOf(studentModule.toLowerCase());
    const requiredModuleIndex = lowerHierarchy.indexOf(String(eligibility.minModule).trim().toLowerCase());
    // Ordered modules compare by position; anything else (tracks, renamed modules) must match by name.
    const meets = requiredModuleIndex >= 0 && studentModuleIndex >= 0
      ? studentModuleIndex >= requiredModuleIndex
      : !!studentModule && studentModule.toLowerCase() === String(eligibility.minModule).trim().toLowerCase();
    if (meets) passedCount++;
    details.module = {
      required: true,
      meets,
      studentValue: studentModule || 'Not specified',
      jobRequirement: eligibility.minModule,
      message: meets
        ? `Module: ${studentModule} (meets ${eligibility.minModule} requirement)`
        : `Module: Requires ${eligibility.minModule} or higher`
    };
  } else {
    details.module = { required: false, meets: true };
  }

  // Legacy CGPA
  if (eligibility.minCgpa) {
    totalRequired++;
    // Check if student has any CGPA equivalent
    const avgPct = ((profile.tenthGrade?.percentage || 0) + (profile.twelfthGrade?.percentage || 0)) / 2;
    const estimatedCgpa = avgPct / 10; // Rough conversion
    const meets = estimatedCgpa >= eligibility.minCgpa;
    if (meets) passedCount++;
    details.cgpa = {
      required: true,
      meets,
      studentValue: estimatedCgpa.toFixed(1),
      jobRequirement: eligibility.minCgpa,
      message: meets
        ? `CGPA: Meets requirement`
        : `CGPA: Requires ${eligibility.minCgpa}`
    };
  } else {
    details.cgpa = { required: false, meets: true };
  }

  // Gender (Female-only jobs)
  if (eligibility.femaleOnly) {
    totalRequired++;
    const studentGender = resolved.gender;
    const meets = studentGender === 'female';
    if (meets) passedCount++;
    details.gender = {
      required: true,
      meets,
      studentValue: studentGender || 'Not specified',
      jobRequirement: 'Female only',
      message: meets
        ? `Gender: Eligible (Female-only job)`
        : `Gender: This job is for female candidates only`
    };
  } else {
    details.gender = { required: false, meets: true };
  }

  // Minimum Attendance (Consolidated)
  const requiredAttendance = eligibility.minGharAttendance || eligibility.minAttendance;
  if (requiredAttendance) {
    totalRequired++;
    const studentAttendance = resolved.attendance;
    const meets = studentAttendance >= requiredAttendance;
    if (meets) passedCount++;
    details.attendance = {
      required: true,
      meets,
      studentValue: studentAttendance,
      jobRequirement: requiredAttendance,
      message: meets
        ? `Attendance: ${studentAttendance}% (meets ${requiredAttendance}% requirement)`
        : `Attendance: ${studentAttendance}% (requires ${requiredAttendance}% verified)`
    };
  } else {
    details.attendance = { required: false, meets: true };
  }

  // Minimum Months at Navgurukul
  if (eligibility.minMonthsAtNavgurukul) {
    totalRequired++;
    const joiningDate = resolved.joiningDate;
    let monthsAtNavgurukul = 0;

    if (joiningDate) {
      const joinDate = new Date(joiningDate);
      const now = new Date();
      monthsAtNavgurukul = Math.floor((now - joinDate) / (1000 * 60 * 60 * 24 * 30));
    }

    const meets = monthsAtNavgurukul >= eligibility.minMonthsAtNavgurukul;
    if (meets) passedCount++;
    details.monthsAtNavgurukul = {
      required: true,
      meets,
      studentValue: monthsAtNavgurukul,
      jobRequirement: eligibility.minMonthsAtNavgurukul,
      message: meets
        ? `Time at Navgurukul: ${monthsAtNavgurukul} months (meets ${eligibility.minMonthsAtNavgurukul} months requirement)`
        : `Time at Navgurukul: ${monthsAtNavgurukul} months (requires ${eligibility.minMonthsAtNavgurukul} months)`
    };
  } else {
    details.monthsAtNavgurukul = { required: false, meets: true };
  }

  // House Specific (Navgurukul)
  const requiredHouses = eligibility.houses || [];
  if (requiredHouses.length > 0) {
    totalRequired++;
    const studentHouse = profile.houseName || '';
    const meets = requiredHouses.includes(studentHouse);
    if (meets) passedCount++;
    details.house = {
      required: true,
      meets,
      studentValue: studentHouse || 'Not specified',
      jobRequirement: requiredHouses.join(', '),
      message: meets
        ? `House: Eligible (${studentHouse})`
        : `House: Requires ${requiredHouses.join('/')}`
    };
  } else {
    details.house = { required: false, meets: true };
  }

  // Geographic Filters (Ghar Dashboard)
  if (eligibility.homestate) {
    totalRequired++;
    const studentState = String(resolved.hometown?.state || '').trim();
    const meets = studentState.toLowerCase() === eligibility.homestate.toLowerCase();
    if (meets) passedCount++;
    details.homestate = {
      required: true,
      meets,
      studentValue: studentState || 'Not specified',
      jobRequirement: eligibility.homestate,
      message: meets ? `Home State: ${studentState} (eligible)` : `Home State: Requires ${eligibility.homestate}`
    };
  }

  if (eligibility.hometown) {
    totalRequired++;
    const studentDistrict = String(resolved.hometown?.district || '').trim();
    const meets = studentDistrict.toLowerCase() === eligibility.hometown.toLowerCase();
    if (meets) passedCount++;
    details.hometown = {
      required: true,
      meets,
      studentValue: studentDistrict || 'Not specified',
      jobRequirement: eligibility.hometown,
      message: meets ? `Hometown: ${studentDistrict} (eligible)` : `Hometown: Requires ${eligibility.hometown}`
    };
  }

  // Ghar Dashboard Statuses
  if (eligibility.requiredGharStatuses && eligibility.requiredGharStatuses.length > 0) {
    totalRequired++;
    const studentStatus = String(resolved.currentStatus || 'Active');
    const meets = eligibility.requiredGharStatuses.some(s => s.toLowerCase() === studentStatus.toLowerCase());
    if (meets) passedCount++;
    details.gharStatus = {
      required: true,
      meets,
      studentValue: studentStatus,
      jobRequirement: eligibility.requiredGharStatuses.join(', '),
      message: meets ? `Status: ${studentStatus} (verified eligible)` : `Status: Requires ${eligibility.requiredGharStatuses.join('/')}`
    };
  }

  // Academic Dashboard Metrics
  if (eligibility.minReadTheoryLevel) {
    totalRequired++;
    const studentLevel = resolved.readTheoryLevel;
    const reqLevel = parseFloat(eligibility.minReadTheoryLevel) || 0;
    const meets = studentLevel >= reqLevel;
    if (meets) passedCount++;
    details.readTheory = {
      required: true,
      meets,
      studentValue: studentLevel,
      jobRequirement: reqLevel,
      message: meets ? `ReadTheory: Level ${studentLevel} (meets req)` : `ReadTheory: Requires Level ${reqLevel}`
    };
  }

  if (eligibility.minAtCoderRating) {
    totalRequired++;
    const studentRating = resolved.atCoderRating;
    const reqRating = parseFloat(eligibility.minAtCoderRating) || 0;
    const meets = studentRating >= reqRating;
    if (meets) passedCount++;
    details.atCoder = {
      required: true,
      meets,
      studentValue: studentRating,
      jobRequirement: reqRating,
      message: meets ? `AtCoder: Rating ${studentRating} (meets req)` : `AtCoder: Requires Rating ${reqRating}`
    };
  }

  // Council posts: the student needs an APPROVED council service entry for one of the posts,
  // served for at least that post's minimum months.
  const requiredPosts = (eligibility.councilPosts || [])
    .filter(cp => cp && String(cp.post || '').trim());
  if (requiredPosts.length > 0) {
    totalRequired++;
    const approvedService = (profile.councilService || []).filter(cs => cs?.status === 'approved' && cs.post);
    const matching = approvedService.find(cs => requiredPosts.some(cp =>
      String(cp.post).trim().toLowerCase() === String(cs.post).trim().toLowerCase() &&
      (Number(cs.monthsServed) || 0) >= (Number(cp.minMonths) || 0)
    ));
    const meets = !!matching;
    if (meets) passedCount++;
    const postLabel = (cp) => (Number(cp.minMonths) > 0 ? `${cp.post} (${cp.minMonths}+ months)` : cp.post);
    details.councilPost = {
      required: true,
      meets,
      studentValue: approvedService.map(cs => cs.post).join(', ') || 'None approved',
      jobRequirement: requiredPosts.map(postLabel).join(', '),
      message: meets
        ? `Council: ${matching.post} (eligible)`
        : `Council: Requires approved ${requiredPosts.map(postLabel).join('/')}`
    };
  }

  // English CEFR Level
  const cefrOrder = ['', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  if (eligibility.englishWriting) {
    totalRequired++;
    const studentLevel = resolved.englishWriting;
    const reqIndex = cefrOrder.indexOf(eligibility.englishWriting);
    const stuIndex = cefrOrder.indexOf(studentLevel);
    const meets = stuIndex >= reqIndex;
    if (meets) passedCount++;
    details.englishWriting = {
      required: true,
      meets,
      studentValue: studentLevel,
      jobRequirement: eligibility.englishWriting,
      message: meets ? `Writing: ${studentLevel} (eligible)` : `Writing: ${studentLevel || 'Not assessed'} (requires ${eligibility.englishWriting} or higher)`
    };
  }

  if (eligibility.englishSpeaking) {
    totalRequired++;
    const studentLevel = resolved.englishSpeaking;
    const reqIndex = cefrOrder.indexOf(eligibility.englishSpeaking);
    const stuIndex = cefrOrder.indexOf(studentLevel);
    const meets = stuIndex >= reqIndex;
    if (meets) passedCount++;
    details.englishSpeaking = {
      required: true,
      meets,
      studentValue: studentLevel,
      jobRequirement: eligibility.englishSpeaking,
      message: meets ? `Speaking: ${studentLevel} (eligible)` : `Speaking: ${studentLevel || 'Not assessed'} (requires ${eligibility.englishSpeaking} or higher)`
    };
  }

  return {
    passed: passedCount,
    total: totalRequired,
    percentage: totalRequired > 0 ? Math.round((passedCount / totalRequired) * 100) : 100,
    details
  };
}

/**
 * Calculate custom requirements match
 * Note: This is based on what student has acknowledged/selected
 */
function calculateRequirementsMatch(student, job, studentResponses) {
  const customReqs = job.customRequirements || [];
  if (customReqs.length === 0) {
    return { met: 0, total: 0, percentage: 100, details: [] };
  }

  // Before applying, the student hasn't answered these yet: they confirm them in the
  // apply form, which blocks sending until every mandatory one is ticked. Don't count
  // unanswered questions against the match score.
  if (!studentResponses) {
    return {
      met: 0,
      total: customReqs.length,
      percentage: 100,
      pending: true,
      details: customReqs.map(req => ({
        requirement: req.requirement,
        isMandatory: req.isMandatory,
        studentResponse: null,
        meets: null
      }))
    };
  }

  let metCount = 0;
  const details = [];

  for (let i = 0; i < customReqs.length; i++) {
    const req = customReqs[i];
    const studentResponse = studentResponses[i] || false;
    const meets = studentResponse === true;

    if (meets || !req.isMandatory) {
      metCount++;
    }

    details.push({
      requirement: req.requirement,
      isMandatory: req.isMandatory,
      studentResponse,
      meets
    });
  }

  return {
    met: metCount,
    total: customReqs.length,
    percentage: customReqs.length > 0 ? Math.round((metCount / customReqs.length) * 100) : 100,
    details
  };
}

/**
 * Generate human-readable summary
 */
function generateSummary(breakdown, overallPercentage) {
  const messages = [];

  // Skills summary - show specific missing skills
  if (breakdown.skills.required > 0) {
    if (breakdown.skills.matched === breakdown.skills.required) {
      messages.push(`✅ All ${breakdown.skills.required} required skills matched`);
    } else {
      const missingSkills = breakdown.skills.details
        .filter(s => !s.meets)
        .map(s => `${s.skillName} (need ${s.requiredLevelLabel})`)
        .slice(0, 3); // Show up to 3

      const missing = breakdown.skills.required - breakdown.skills.matched;
      if (missingSkills.length > 0) {
        messages.push(`⚠️ ${missing} skill${missing > 1 ? 's' : ''} need improvement: ${missingSkills.join(', ')}${breakdown.skills.details.filter(s => !s.meets).length > 3 ? '...' : ''}`);
      } else {
        messages.push(`⚠️ ${missing} of ${breakdown.skills.required} skills need improvement`);
      }
    }
  }

  // Eligibility summary
  const failedEligibility = Object.entries(breakdown.eligibility.details)
    .filter(([_, detail]) => detail.required && !detail.meets)
    .map(([key, detail]) => detail.message);

  if (failedEligibility.length > 0) {
    messages.push(`❌ Eligibility gaps: ${failedEligibility.join('; ')}`);
  } else if (breakdown.eligibility.total > 0) {
    messages.push(`✅ All eligibility criteria met`);
  }

  // Must-have skills
  const missingRequired = breakdown.skills.details.filter(s => s.required && !s.meets);
  if (missingRequired.length > 0) {
    messages.push(`🔒 Score kept at ${MATCH_CAP}% until you reach the required level in: ${missingRequired.map(s => s.skillName).join(', ')}`);
  }

  // Overall status
  if (overallPercentage >= 80) {
    messages.unshift('🎯 Excellent match!');
  } else if (overallPercentage >= 60) {
    messages.unshift('👍 Good match');
  } else {
    messages.unshift('💡 Some requirements not met - Consider showing interest');
  }

  return messages;
}

/**
 * Get all jobs with match percentage for a student
 */
async function getJobsWithMatch(student, jobs, options = {}) {
  return jobs.map(job => ({
    ...job.toObject ? job.toObject() : job,
    matchDetails: calculateMatch(student, job, options)
  }));
}

module.exports = {
  resolvedValues,
  calculateMatch,
  calculateSkillMatch,
  calculateEligibilityMatch,
  calculateRequirementsMatch,
  getJobsWithMatch,
  MODULE_HIERARCHY,
  PROFICIENCY_LABELS,
  MATCH_CAP
};
