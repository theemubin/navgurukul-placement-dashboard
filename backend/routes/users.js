const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const InterestRequest = require('../models/InterestRequest');

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const EDUCATION_LEVELS = ['Diploma', 'Bachelor', 'Master', 'Doctorate', 'Other'];
const cefrLevelsAtOrAbove = (level) => {
  const index = CEFR_LEVELS.indexOf(String(level || '').toUpperCase());
  return index === -1 ? [] : CEFR_LEVELS.slice(index);
};
const Notification = require('../models/Notification');
const discordService = require('../services/discordService');
const { auth, authorize, sameCampus } = require('../middleware/auth');
const upload = require('../middleware/upload');
const cacheService = require('../services/redisCacheService');
const { escapeRegex } = require('../utils/escapeRegex');
const { cacheMiddleware, invalidateCache } = require('../middleware/cache');

const normalizeCefrLevel = (value) => {
  if (typeof value !== 'string') return '';

  const compact = value.trim().toUpperCase().replace(/[\s()]/g, '').replace(/-/g, '');
  const match = compact.match(/^(MINUS)?(A1|A2|B1|B2|C1|C2)$/);

  if (match) {
    return match[2];
  }

  return compact;
};

// A 400-level error thrown from inside the profile update handler.
const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

// Student-editable profile fields that decide whether an approved profile has
// really changed (and must go back to 'draft' for PoC re-approval).
const PROFILE_CHANGE_FIELDS = [
  'linkedIn', 'github', 'portfolio', 'about',
  'currentSchool', 'currentModule', 'customModuleDescription', 'houseName', 'joiningDate',
  'tenthGrade', 'twelfthGrade', 'higherEducation', 'courses', 'hometown', 'openForRoles',
  'englishProficiency', 'languages', 'softSkills', 'technicalSkills', 'officeSkills',
  'councilService', 'resume', 'resumeLink', 'resumes'
];
// Bookkeeping keys that never count as a student change.
const PROFILE_CHANGE_IGNORED_KEYS = new Set([
  '_id', 'id', '__v', 'addedAt', 'createdAt', 'updatedAt', 'approvedBy', 'approvedAt', 'status'
]);

const toDayString = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

// Normalise a value so equivalent forms compare equal: ''/null/undefined/[]/{}
// and false are "empty", dates compare by day, ObjectIds as strings.
const normalizeForCompare = (value) => {
  if (value === null || value === undefined || value === false) return undefined;
  if (value instanceof Date) return toDayString(value) || undefined;
  if (value?._bsontype === 'ObjectId' || value?._bsontype === 'ObjectID') return String(value);
  if (value instanceof Map) value = Object.fromEntries(value);
  if (Array.isArray(value)) {
    const arr = value.map(normalizeForCompare).filter((v) => v !== undefined);
    return arr.length ? arr : undefined;
  }
  if (typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach((key) => {
      if (PROFILE_CHANGE_IGNORED_KEYS.has(key)) return;
      const v = normalizeForCompare(value[key]);
      if (v !== undefined) out[key] = v;
    });
    return Object.keys(out).length ? out : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
};

const buildProfileChangeSnapshot = (user) => {
  const obj = user.toObject({ depopulate: true, virtuals: false, getters: false });
  const sp = obj.studentProfile || {};
  const picked = {};
  PROFILE_CHANGE_FIELDS.forEach((field) => { picked[field] = sp[field]; });
  // fieldOfStudy is a legacy alias the save fills from department; only a
  // different value is a change.
  if (Array.isArray(picked.higherEducation)) {
    picked.higherEducation = picked.higherEducation.map((entry) => {
      if (!entry || !entry.fieldOfStudy || entry.fieldOfStudy !== entry.department) return entry;
      const { fieldOfStudy, ...rest } = entry;
      return rest;
    });
  }
  return JSON.stringify(normalizeForCompare({
    firstName: obj.firstName,
    lastName: obj.lastName,
    phone: obj.phone,
    gender: obj.gender,
    profile: picked
  }) || {});
};

// Snapshot stored on approval for the PoC diff view. Never nest the previous
// snapshot or the (large, Ghar-owned) externalData inside it.
const buildApprovalSnapshot = (student) => {
  const snapshot = JSON.parse(JSON.stringify(student.studentProfile || {}));
  delete snapshot.lastApprovedSnapshot;
  delete snapshot.externalData;
  snapshot.phone = student.phone || '';
  snapshot.gender = student.gender || '';
  return snapshot;
};

/**
 * @swagger
 * tags:
 *   name: Users
 *   description: User profile and student management
 */

/**
 * @swagger
 * /api/users/sync-student:
 *   post:
 *     summary: Sync student data from Ghar/Zoho integration
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               email:
 *                 type: string
 *               userId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Student data synced
 */
// Sync student data from Ghar API (External Zoho integration)
router.post('/sync-student', auth, authorize('campus_poc', 'coordinator', 'manager'), async (req, res) => {
  try {
    const { email, userId } = req.body;
    const gharApiService = require('../services/gharApiService');

    console.log(`[StudentSync] Sync request received for email: "${email}" or ID: "${userId}"`);

    if (!email && !userId) {
      return res.status(400).json({ success: false, message: 'Email or userId is required' });
    }

    // Find student (case-insensitive search by email or direct ID)
    const student = userId
      ? await User.findById(userId)
      : await User.findOne({
        email: new RegExp(`^${escapeRegex((email || '').trim())}$`, 'i'),
        role: 'student'
      });

    if (!student) {
      console.warn(`[StudentSync] No student found with email: "${email}" or ID: "${userId}"`);
      return res.status(400).json({ success: false, message: `Student with email ${email} not found in our database.` });
    }

    // Sync data from Ghar API
    const externalData = await gharApiService.syncStudentData(student.email);

    if (externalData) {
      // Re-fetch student to get updated virtuals/resolved data
      const updatedStudent = await User.findById(student._id);

      await invalidateCache('cache:students:*');
      res.json({
        success: true,
        message: 'Student data synced from Ghar successfully and updated in MongoDB',
        data: {
          student: updatedStudent,
          resolvedProfile: updatedStudent.resolvedProfile,
          externalData
        }
      });
    } else {
      res.status(404).json({
        success: false,
        message: `No data found for ${student.email} in the external Ghar system (Zoho).`
      });
    }
  } catch (error) {
    console.error('Error in student sync:', error);
    res.status(500).json({ success: false, message: 'Internal server error during sync' });
  }
});

// Get all students (for Campus POCs, Coordinators, Managers)
/**
 * @swagger
 * /api/users/students:
 *   get:
 *     summary: Get all students with filtering and pagination
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: campus
 *         schema:
 *           type: string
 *       - in: query
 *         name: school
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: List of students
 */
router.get('/students', auth, authorize('campus_poc', 'coordinator', 'manager'), cacheMiddleware({ type: 'student', keyPrefix: 'students' }), async (req, res) => {
  try {
    // Accept pagination, filters and sorting
    const {
      campus, school, batch, page = 1, limit = 20, search, status,
      sortField, sortOrder, gharAttendanceMin, gharStatus,
      graduation, educationType, educationLevel, location, language, languageLevel, englishLevel, interest
    } = req.query;

    let query = {
      role: 'student'
    };

    // Ghar Dashboard Filters
    if (gharAttendanceMin) {
      query['studentProfile.externalData.ghar.attendancePercentage.value'] = { $gte: parseFloat(gharAttendanceMin) };
    }
    if (gharStatus) {
      query['studentProfile.externalData.ghar.currentStatus.value'] = gharStatus;
    }

    // Default: show only Active students if status not provided, but allow 'all' to show everything
    const statusFilter = status;

    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'never_logged_in') {
        query.lastLogin = null;
      } else {
        query.$and = query.$and || [];
        const normalizedStatus = User.normalizeStudentPlacementStatus(statusFilter) || statusFilter;
        const statusAliases = User.getStudentPlacementStatusAliases(normalizedStatus);
        query.$and.push({
          $or: [
            { 'studentProfile.currentStatus': { $in: statusAliases } },
            { 'studentProfile.externalData.ghar.currentStatus.value': { $in: statusAliases } }
          ]
        });
      }
    } else if (!statusFilter && req.user.role === 'student') {
      // Students see active peers by default
      query['studentProfile.currentStatus'] = 'Active';
    }
    // Note: If statusFilter is undefined and role is staff/poc/coordinator/manager, we show all students.
    // Campus POCs can see students from their primary campus and managed campuses
    if (req.user.role === 'campus_poc') {
      const allowedCampuses = [];
      if (req.user.campus) allowedCampuses.push(req.user.campus.toString());
      if (req.user.managedCampuses && req.user.managedCampuses.length > 0) {
        req.user.managedCampuses.forEach(c => {
          const cid = c.toString();
          if (!allowedCampuses.includes(cid)) allowedCampuses.push(cid);
        });
      }
      if (allowedCampuses.length > 0) {
        query.campus = { $in: allowedCampuses };
      }
    } else if (campus) {
      query.campus = campus;
    }

    if (school) {
      query['studentProfile.currentSchool'] = school;
    }
    if (graduation) query['studentProfile.higherEducation.degree'] = graduation;
    if (educationType) query['studentProfile.higherEducation.level'] = educationType;
    if (educationLevel) {
      query.$and = query.$and || [];
      query.$and.push({
        $or: [
          { 'studentProfile.higherEducation.department': { $regex: escapeRegex(educationLevel), $options: 'i' } },
          { 'studentProfile.higherEducation.fieldOfStudy': { $regex: escapeRegex(educationLevel), $options: 'i' } },
          { 'studentProfile.higherEducation.degree': { $regex: escapeRegex(educationLevel), $options: 'i' } }
        ]
      });
    }
    if (location) {
      query.$and = query.$and || [];
      query.$and.push({
        $or: [
          { 'studentProfile.hometown.state': { $regex: escapeRegex(location), $options: 'i' } },
          { 'studentProfile.hometown.district': { $regex: escapeRegex(location), $options: 'i' } },
          { 'studentProfile.hometown.village': { $regex: escapeRegex(location), $options: 'i' } },
          { 'studentProfile.higherEducation.district': { $regex: escapeRegex(location), $options: 'i' } }
        ]
      });
    }
    if (language) query['studentProfile.languages.language'] = { $regex: escapeRegex(language), $options: 'i' };
    if (languageLevel) {
      const levels = cefrLevelsAtOrAbove(languageLevel);
      if (levels.length > 0) query['studentProfile.languages'] = {
        $elemMatch: {
          ...(language ? { language: { $regex: escapeRegex(language), $options: 'i' } } : {}),
          $or: [
            { speaking: { $in: levels } },
            { writing: { $in: levels } },
            { reading: { $in: levels } },
            { listening: { $in: levels } }
          ]
        }
      };
    }
    if (englishLevel) {
      const levels = cefrLevelsAtOrAbove(englishLevel);
      query.$and = query.$and || [];
      query.$and.push({
        $or: [
          { 'studentProfile.englishProficiency.speaking': { $in: levels } },
          { 'studentProfile.englishProficiency.writing': { $in: levels } },
          { 'studentProfile.externalData.ghar.englishSpeaking.value': { $in: levels } },
          { 'studentProfile.externalData.ghar.englishWriting.value': { $in: levels } }
        ]
      });
    }
    if (interest === 'yes' || interest === 'no') {
      const interestedStudentIds = await InterestRequest.distinct('student');
      query._id = interest === 'yes'
        ? { $in: interestedStudentIds }
        : { $nin: interestedStudentIds };
    }

    if (batch) {
      const year = parseInt(batch, 10);
      if (!isNaN(year)) {
        const startDate = new Date(`${year}-01-01T00:00:00.000Z`);
        const endDate = new Date(`${year}-12-31T23:59:59.999Z`);
        // joiningDate is now always promoted from Ghar sync, so one query covers all students
        query['studentProfile.joiningDate'] = { $gte: startDate, $lte: endDate };
      } else {
        query['studentProfile.batch'] = batch;
      }
    }

    if (search) {
      query.$or = [
        { firstName: { $regex: escapeRegex(search), $options: 'i' } },
        { lastName: { $regex: escapeRegex(search), $options: 'i' } },
        { email: { $regex: escapeRegex(search), $options: 'i' } }
      ];
    }

    // Sorting: support sortField and sortOrder; default to oldest joining active student first
    let sortObj = {};
    if (sortField) {
      sortObj[sortField] = sortOrder === 'desc' ? -1 : 1;
    } else {
      // Default order: ascending by joining date, then by createdAt as tiebreaker
      sortObj = { 'studentProfile.joiningDate': 1, createdAt: 1 };
    }

    // Support a lightweight summary mode to return minimal fields for list views
    if (req.query.summary === 'true') {
      const students = await User.find(query)
        .select('firstName lastName email campus studentProfile.currentStatus studentProfile.joiningDate')
        .populate('campus', 'name')
        .skip((page - 1) * limit)
        .limit(parseInt(limit))
        .sort(sortObj);

      const total = await User.countDocuments(query);

      return res.json({
        students,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total
        }
      });
    }

    if (req.query.summary === 'communication') {
      const students = await User.find(query)
        .select('firstName lastName email role campus gender phone studentProfile.currentStatus studentProfile.currentSchool studentProfile.joiningDate studentProfile.dateOfPlacement studentProfile.englishProficiency studentProfile.readTheoryLevel studentProfile.externalData.ghar')
        .populate('campus', 'name')
        .skip((page - 1) * limit)
        .limit(parseInt(limit))
        .sort(sortObj);

      const total = await User.countDocuments(query);

      return res.json({
        students,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total
        }
      });
    }

    if (req.query.summary === 'export') {
      const students = await User.find(query)
        .select('firstName lastName email phone gender campus studentProfile.currentSchool studentProfile.higherEducation studentProfile.hometown studentProfile.languages studentProfile.englishProficiency')
        .populate('campus', 'name')
        .skip((page - 1) * limit)
        .limit(parseInt(limit))
        .sort(sortObj)
        .lean();

      const total = await User.countDocuments(query);
      return res.json({
        students,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / limit),
          total
        }
      });
    }

    // Full student payload (used when opening student detail)
    const students = await User.find(query)
      .select('-password')
      .populate('campus')
      .populate('studentProfile.skills.skill')
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .sort(sortObj);

    const total = await User.countDocuments(query);

    res.json({
      students,
      pagination: {
        current: parseInt(page),
        pages: Math.ceil(total / limit),
        total
      }
    });
  } catch (error) {
    console.error('Get students error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

router.get('/students/export-options', auth, authorize('coordinator'), async (req, res) => {
  try {
    const [campuses, schools, degrees, educationTypes, departments, fields, languages, states, districts] = await Promise.all([
      User.distinct('campus', { role: 'student', campus: { $ne: null } }),
      User.distinct('studentProfile.currentSchool', { role: 'student' }),
      User.distinct('studentProfile.higherEducation.degree', { role: 'student' }),
      User.distinct('studentProfile.higherEducation.level', { role: 'student' }),
      User.distinct('studentProfile.higherEducation.department', { role: 'student' }),
      User.distinct('studentProfile.higherEducation.fieldOfStudy', { role: 'student' }),
      User.distinct('studentProfile.languages.language', { role: 'student' }),
      User.distinct('studentProfile.hometown.state', { role: 'student' }),
      User.distinct('studentProfile.hometown.district', { role: 'student' })
    ]);
    const campusDocs = await require('../models/Campus').find({ _id: { $in: campuses } }).select('_id name').sort({ name: 1 }).lean();
    const clean = (values) => [...new Set(values.flat().filter(value => typeof value === 'string' && value.trim()))].sort((a, b) => a.localeCompare(b));
    res.json({
      campuses: campusDocs,
      schools: clean(schools),
      graduations: clean(degrees),
      educationTypes: clean([...EDUCATION_LEVELS, ...educationTypes]),
      educationLevels: clean([...departments, ...fields]),
      locations: clean([...states, ...districts]),
      languages: clean(languages),
      proficiencyLevels: CEFR_LEVELS
    });
  } catch (error) {
    console.error('Get student export options error:', error);
    res.status(500).json({ message: 'Failed to load student export options' });
  }
});

router.get('/students/export', auth, authorize('coordinator'), async (req, res) => {
  try {
    const {
      campus, school, graduation, educationType, educationLevel, location,
      language, languageLevel, englishLevel, interest, ids
    } = req.query;
    const query = { role: 'student' };
    const andFilters = [];

    if (campus) query.campus = campus;
    if (school) query['studentProfile.currentSchool'] = school;
    if (graduation) query['studentProfile.higherEducation.degree'] = graduation;
    if (educationType) query['studentProfile.higherEducation.level'] = educationType;
    if (educationLevel) {
      andFilters.push({
        $or: [
          { 'studentProfile.higherEducation.department': { $regex: escapeRegex(educationLevel), $options: 'i' } },
          { 'studentProfile.higherEducation.fieldOfStudy': { $regex: escapeRegex(educationLevel), $options: 'i' } },
          { 'studentProfile.higherEducation.degree': { $regex: escapeRegex(educationLevel), $options: 'i' } }
        ]
      });
    }
    if (location) {
      const locationRegex = { $regex: escapeRegex(location), $options: 'i' };
      andFilters.push({ $or: [
        { 'studentProfile.hometown.state': locationRegex },
        { 'studentProfile.hometown.district': locationRegex },
        { 'studentProfile.hometown.village': locationRegex },
        { 'studentProfile.higherEducation.district': locationRegex }
      ] });
    }
    if (language) query['studentProfile.languages.language'] = { $regex: escapeRegex(language), $options: 'i' };
    if (languageLevel) {
      const levels = cefrLevelsAtOrAbove(languageLevel);
      andFilters.push({ $or: [
        { 'studentProfile.languages': { $elemMatch: { ...(language ? { language: { $regex: escapeRegex(language), $options: 'i' } } : {}), speaking: { $in: levels } } } },
        { 'studentProfile.languages': { $elemMatch: { ...(language ? { language: { $regex: escapeRegex(language), $options: 'i' } } : {}), writing: { $in: levels } } } },
        { 'studentProfile.languages': { $elemMatch: { ...(language ? { language: { $regex: escapeRegex(language), $options: 'i' } } : {}), reading: { $in: levels } } } },
        { 'studentProfile.languages': { $elemMatch: { ...(language ? { language: { $regex: escapeRegex(language), $options: 'i' } } : {}), listening: { $in: levels } } } }
      ] });
    }
    if (englishLevel) {
      const levels = cefrLevelsAtOrAbove(englishLevel);
      andFilters.push({ $or: [
        { 'studentProfile.englishProficiency.speaking': { $in: levels } },
        { 'studentProfile.englishProficiency.writing': { $in: levels } },
        { 'studentProfile.externalData.ghar.englishSpeaking.value': { $in: levels } },
        { 'studentProfile.externalData.ghar.englishWriting.value': { $in: levels } }
      ] });
    }

    if (interest === 'yes' || interest === 'no') {
      const interestedStudentIds = await InterestRequest.distinct('student');
      query._id = interest === 'yes'
        ? { $in: interestedStudentIds }
        : { $nin: interestedStudentIds };
    }

    if (ids) {
      const selectedIds = String(ids).split(',').filter(Boolean);
      query._id = { $in: selectedIds };
    }
    if (andFilters.length > 0) query.$and = andFilters;

    const students = await User.find(query)
      .select([
        'firstName', 'lastName', 'email', 'phone', 'gender', 'campus',
        'studentProfile.currentSchool', 'studentProfile.higherEducation',
        'studentProfile.hometown', 'studentProfile.languages',
        'studentProfile.englishProficiency',
        'studentProfile.externalData.ghar.englishSpeaking',
        'studentProfile.externalData.ghar.englishWriting',
        'studentProfile.resumeLink', 'studentProfile.resume',
        'studentProfile.resumes', 'studentProfile.linkedIn',
        'studentProfile.github', 'studentProfile.portfolio'
      ].join(' '))
      .populate('campus', 'name')
      .sort({ lastName: 1, firstName: 1 })
      .lean();

    const escapeCsv = (value) => {
      const text = Array.isArray(value) ? value.join('; ') : String(value ?? '');
      return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    };
    const headers = [
      'Name', 'Email', 'Phone', 'Gender', 'Campus', 'School',
      'Graduation', 'Education Level', 'Location', 'Languages',
      'Language Levels', 'English Level', 'Interest Requests',
      'Resume Links', 'Portfolio', 'LinkedIn', 'GitHub'
    ];
    const rows = students.map((student) => {
      const profile = student.studentProfile || {};
      const education = profile.higherEducation || [];
      const languages = profile.languages || [];
      const locationValue = [
        profile.hometown?.village,
        profile.hometown?.district,
        profile.hometown?.state
      ].filter(Boolean).join(', ');
      const languageNames = languages.map(item => item.language).filter(Boolean);
      const languageLevels = languages
        .map(item => `${item.language}: ${[item.speaking, item.writing, item.reading, item.listening].filter(Boolean).join('/')}`)
        .filter(Boolean);
      const degrees = education.map(item => item.degree).filter(Boolean);
      const educationLevels = education.map(item => item.fieldOfStudy || item.department).filter(Boolean);
      const englishLevels = [
        profile.englishProficiency?.speaking,
        profile.englishProficiency?.writing,
        profile.externalData?.ghar?.englishSpeaking?.value,
        profile.externalData?.ghar?.englishWriting?.value
      ].filter(Boolean);
      const resumeLinks = [
        profile.resumeLink,
        profile.resume,
        ...(profile.resumes || []).flatMap(item => [item.url, item.resumeLink, item.resume])
      ].filter(Boolean);

      return [
        `${student.firstName || ''} ${student.lastName || ''}`.trim(),
        student.email,
        student.phone,
        student.gender,
        student.campus?.name,
        profile.currentSchool,
        degrees,
        educationLevels,
        locationValue,
        languageNames,
        languageLevels,
        [...new Set(englishLevels)],
        interest === 'yes' ? 'Yes' : interest === 'no' ? 'No' : 'Any',
        resumeLinks,
        profile.portfolio,
        profile.linkedIn,
        profile.github
      ].map(escapeCsv).join(',');
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="coordinator-students.csv"');
    res.send([headers.map(escapeCsv).join(','), ...rows].join('\n'));
  } catch (error) {
    console.error('Export coordinator students error:', error);
    res.status(500).json({ message: 'Failed to export students' });
  }
});

// Get student by ID
/**
 * @swagger
 * /api/users/students/{studentId}:
 *   get:
 *     summary: Get specific student profile
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Student details
 */
router.get('/students/:studentId', auth, authorize('campus_poc', 'coordinator', 'manager'), sameCampus, async (req, res) => {
  try {
    const student = await User.findOne({ _id: req.params.studentId, role: 'student' })
      .select('-password')
      .populate('campus')
      .populate('studentProfile.skills.skill')
      .populate('studentProfile.skills.approvedBy', 'firstName lastName');

    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    res.json(student);
  } catch (error) {
    console.error('Get student error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/users/students/{studentId}/status:
 *   put:
 *     summary: Update student placement status
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *     responses:
 *       200:
 *         description: Status updated
 *       404:
 *         description: Student not found
 */
// Update student status (placed, unplaced, etc.)
router.put('/students/:studentId/status', auth, authorize('campus_poc', 'coordinator', 'manager'), sameCampus, async (req, res) => {
  try {
    const { status } = req.body;
    const { studentId } = req.params;

    if (!status) {
      return res.status(400).json({ message: 'Status is required' });
    }
    if (!User.STUDENT_PLACEMENT_STATUSES.includes(status)) {
      return res.status(400).json({ message: 'Invalid student status' });
    }

    const student = await User.findById(studentId);
    if (!student || student.role !== 'student') {
      return res.status(404).json({ message: 'Student not found' });
    }

    student.studentProfile.currentStatus = status;
    await student.save();

    // Notify student
    await Notification.create({
      recipient: studentId,
      type: 'status_update',
      title: 'Status Updated',
      message: `Your placement status has been updated to ${status.replace(/_/g, ' ')}.`,
      link: '/profile',
      relatedEntity: { type: 'user', id: studentId }
    });

    await invalidateCache('cache:students:*');
    res.json({
      message: 'Student status updated successfully',
      status: student.studentProfile.currentStatus
    });
  } catch (error) {
    console.error('Update student status error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * PUT /api/users/profile/avatar
 * Upload profile picture
 */
/**
 * @swagger
 * /api/users/profile/avatar:
 *   put:
 *     summary: Upload profile avatar
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Avatar updated
 */
router.put('/profile/avatar', auth, upload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Save path (Cloudinary URL or local relative path)
    if (req.file.path.startsWith('http')) {
      user.avatar = req.file.path;
    } else {
      user.avatar = `/uploads/avatars/${req.file.filename}`;
    }
    await user.save();

    await invalidateCache('cache:students:*');
    res.json({
      success: true,
      message: 'Profile picture updated successfully',
      avatar: user.avatar
    });
  } catch (error) {
    console.error('Avatar upload error:', error);
    res.status(500).json({ message: 'Error uploading profile picture' });
  }
});

// Update profile (students and staff) - allow coordinators/managers/campus_poc to update their own discord and basic info
/**
 * @swagger
 * /api/users/profile:
 *   put:
 *     summary: Update own profile
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile updated
 */
router.put('/profile', auth, authorize('student', 'coordinator', 'manager', 'campus_poc'), upload.single('resume'), async (req, res) => {
  try {
    const updates = req.body;
    const user = await User.findById(req.userId);

    // If file was uploaded for resume (handled by 'resume' fieldname in middleware)
    if (req.file && req.file.fieldname === 'resume') {
      // If using Cloudinary, path is the URL. If local, we need to construct the relative URL.
      let fileUrl = '';
      if (req.file.path.startsWith('http')) {
        fileUrl = req.file.path;
      } else {
        fileUrl = `/uploads/resumes/${req.file.filename}`;
      }
      user.studentProfile.resumeLink = user.studentProfile.resume;
      user.studentProfile.resumeAccessible = true;
      user.studentProfile.resumeAccessibilityRemark = 'Uploaded via dashboard';
    }

    const isStudent = user.role === 'student';
    if (isStudent && !user.studentProfile) user.studentProfile = {};
    // Fields Ghar owns (shown locked in the form) are never taken from a student
    // save: the form pre-fills them from Ghar, and copying them back would both
    // look like a change and, for English, can fail validation ("Pre A1").
    const gharFields = isStudent ? (user.studentProfile?.externalData?.ghar || {}) : {};
    const gharOwns = (key) => {
      const v = gharFields?.[key]?.value;
      return v !== undefined && v !== null && v !== '';
    };
    const profileBefore = isStudent ? buildProfileChangeSnapshot(user) : null;

    // Update basic info
    if (updates.firstName && !gharOwns('firstName')) user.firstName = updates.firstName;
    if (updates.lastName && !gharOwns('lastName')) user.lastName = updates.lastName;
    if (updates.phone && !gharOwns('phone')) user.phone = updates.phone;
    if (updates.gender && !gharOwns('gender')) user.gender = updates.gender;

    // Update Discord info
    if (updates.discord) {
      if (!user.discord) user.discord = { userId: '', username: '', verified: false };

      // If ID changes, reset verification
      if (updates.discord.userId !== undefined) {
        if (user.discord.userId !== updates.discord.userId) {
          user.discord.verified = false;
          user.discord.verifiedAt = null;
        }
        user.discord.userId = updates.discord.userId;
      }

      if (updates.discord.username !== undefined) {
        user.discord.username = updates.discord.username;
      }
    }

    // Update campus
    if (updates.campus) {
      user.campus = updates.campus;
    }

    // Update student profile
    if (user.role === 'student') {
      const profileUpdates = [
        'linkedIn', 'github', 'portfolio', 'about',
        'currentSchool', 'currentModule', 'customModuleDescription', 'resumeLink', 'houseName', 'resume'
      ].filter((field) => !(field === 'currentSchool' && gharOwns('currentSchool'))
        && !(field === 'currentModule' && gharOwns('currentModule')));

      // Validate resume link if present before applying
      if (updates.resumeLink !== undefined && updates.resumeLink !== '') {
        const isUploaded = updates.resumeLink.startsWith('/uploads/') || updates.resumeLink.includes('cloudinary.com');
        if (!isUploaded) {
          const { checkUrlAccessible } = require('../utils/urlChecker');
          const check = await checkUrlAccessible(updates.resumeLink);
          if (!check.ok) {
            return res.status(400).json({ message: 'Resume link is not accessible', reason: check.reason || 'inaccessible' });
          }
        }
      }

      profileUpdates.forEach(field => {
        if (updates[field] === undefined) return;
        // An empty resume/resumeLink in a profile save never clears resumes:
        // a stale form or browser draft must not wipe uploads. Resumes are
        // removed only through DELETE /profile/resumes/:id.
        if ((field === 'resume' || field === 'resumeLink') && !String(updates[field] || '').trim()) return;
        // Don't turn an unset optional field into '' (would look like a change).
        if (updates[field] === '' && !user.studentProfile[field]) return;
        user.studentProfile[field] = updates[field];
      });

      // Handle joining date (Ghar admission date wins when present). Keep the
      // stored timestamp if the day is unchanged — the form only sends YYYY-MM-DD.
      if (updates.joiningDate && !gharOwns('admissionDate')) {
        const joiningDate = new Date(updates.joiningDate);
        if (Number.isNaN(joiningDate.getTime())) {
          throw badRequest('Invalid joining date.');
        }
        const current = user.studentProfile.joiningDate;
        if (!current || toDayString(current) !== toDayString(joiningDate)) {
          user.studentProfile.joiningDate = joiningDate;
        }
      }

      // Handle nested objects for academic details
      if (updates.tenthGrade) {
        user.studentProfile.tenthGrade = {
          ...user.studentProfile.tenthGrade,
          ...updates.tenthGrade
        };
      }

      if (updates.twelfthGrade) {
        user.studentProfile.twelfthGrade = {
          ...user.studentProfile.twelfthGrade,
          ...updates.twelfthGrade
        };
      }

      // Handle hometown
      if (updates.hometown) {
        user.studentProfile.hometown = {
          ...user.studentProfile.hometown,
          ...updates.hometown
        };
      }

      // Handle open for roles
      if (updates.openForRoles) {
        user.studentProfile.openForRoles = updates.openForRoles;
      }

      if (updates.englishProficiency) {
        const cefrLevels = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
        const incoming = {
          ...user.studentProfile.englishProficiency,
          ...updates.englishProficiency
        };

        // Ghar-owned English levels are kept as stored (Ghar values such as
        // "Pre A1" are not CEFR levels and are shown read-only in the form).
        const stored = user.studentProfile.englishProficiency || {};
        if (gharOwns('englishSpeaking')) incoming.speaking = stored.speaking || '';
        if (gharOwns('englishWriting')) incoming.writing = stored.writing || '';

        const speaking = normalizeCefrLevel(incoming.speaking);
        const writing = normalizeCefrLevel(incoming.writing);

        if (incoming.speaking && incoming.speaking !== '' && !cefrLevels.has(speaking)) {
          throw badRequest('Invalid English speaking level. Choose a valid CEFR level (A1–C2).');
        }

        if (incoming.writing && incoming.writing !== '' && !cefrLevels.has(writing)) {
          throw badRequest('Invalid English writing level. Choose a valid CEFR level (A1–C2).');
        }

        user.studentProfile.englishProficiency = {
          speaking,
          writing
        };
      }

      if (updates.languages !== undefined) {
        if (!Array.isArray(updates.languages)) {
          return res.status(400).json({ message: 'Languages must be an array' });
        }

        const cefrLevels = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
        const existingLanguageIds = new Set((user.studentProfile.languages || []).map((l) => String(l._id)));
        const normalizedLanguages = updates.languages.map((language, index) => {
          const normalized = {
            language: typeof language?.language === 'string' ? language.language.trim() : '',
            speaking: normalizeCefrLevel(language?.speaking),
            writing: normalizeCefrLevel(language?.writing),
            isNative: Boolean(language?.isNative)
          };

          if (!normalized.language || !cefrLevels.has(normalized.speaking) || !cefrLevels.has(normalized.writing)) {
            throw badRequest(`Invalid language entry at position ${index + 1}. Choose a language and valid speaking and writing levels.`);
          }

          ['reading', 'listening'].forEach((field) => {
            const value = normalizeCefrLevel(language?.[field]);
            if (value) {
              if (!cefrLevels.has(value)) {
                throw badRequest(`Invalid ${field} level at language entry ${index + 1}.`);
              }
              normalized[field] = value;
            }
          });

          // Keep the existing subdocument id so a resave isn't a "new" entry.
          if (language?._id && existingLanguageIds.has(String(language._id))) {
            normalized._id = language._id;
          }

          return normalized;
        });

        user.studentProfile.languages = normalizedLanguages;
      }

      if (updates.softSkills !== undefined) {
        user.studentProfile.softSkills = Array.isArray(updates.softSkills) ? updates.softSkills : [];
      }

      if (updates.technicalSkills !== undefined) {
        // Pending legacy skills are shown in the form but are not the student's
        // own self-assessment until they rate them; never save them as such.
        user.studentProfile.technicalSkills = Array.isArray(updates.technicalSkills)
          ? updates.technicalSkills.filter((skill) => skill && !skill.pendingApproval)
          : [];
      }

      if (updates.officeSkills !== undefined) {
        user.studentProfile.officeSkills = Array.isArray(updates.officeSkills) ? updates.officeSkills : [];
      }

      // Handle higher education
      if (updates.higherEducation !== undefined) {
        if (!Array.isArray(updates.higherEducation)) {
          return res.status(400).json({ message: 'Higher education must be an array' });
        }

        const validLevels = new Set(['', 'Diploma', 'Bachelor', 'Master', 'Doctorate', 'Other']);
        const existingEducationIds = new Set((user.studentProfile.higherEducation || []).map((e) => String(e._id)));
        user.studentProfile.higherEducation = updates.higherEducation
          .filter((education) => education && Object.entries(education)
            .some(([key, value]) => key !== 'isCompleted' && String(value ?? '').trim() !== ''))
          .map((education, index) => {
            const level = String(education.level || '').trim();
            if (!validLevels.has(level)) {
              throw badRequest(`Invalid higher education level "${level}" at entry ${index + 1}. Choose Diploma, Bachelor, Master, Doctorate or Other.`);
            }
            return {
              // Keep the existing subdocument id so a resave isn't a "new" entry.
              ...(education._id && existingEducationIds.has(String(education._id)) ? { _id: education._id } : {}),
              level,
              institution: String(education.institution || '').trim(),
              department: String(education.department || '').trim(),
              specialization: String(education.specialization || '').trim(),
              degree: String(education.degree || '').trim(),
              fieldOfStudy: String(education.fieldOfStudy || education.department || '').trim(),
              pincode: String(education.pincode || '').trim(),
              district: String(education.district || '').trim(),
              startYear: education.startYear || undefined,
              endYear: education.endYear || undefined,
              percentage: education.percentage,
              isCompleted: Boolean(education.isCompleted)
            };
          });
      }

      // Handle courses
      if (updates.courses) {
        user.studentProfile.courses = updates.courses;
      }

      // Council service: students add/edit post, months and certificate. They
      // can never set the approval fields — new entries start 'pending' (schema
      // default); unchanged entries keep their stored status; an edited entry
      // goes back to 'pending' for PoC review.
      if (updates.councilService !== undefined) {
        if (!Array.isArray(updates.councilService)) {
          throw badRequest('Council service must be an array.');
        }
        const existing = user.studentProfile.councilService || [];
        const byId = new Map(existing.map((entry) => [String(entry._id), entry]));
        const used = new Set();
        const sameContent = (a, b) => a.post === b.post
          && Number(a.monthsServed) === Number(b.monthsServed)
          && String(a.certificateUrl || '').trim() === String(b.certificateUrl || '').trim();

        user.studentProfile.councilService = updates.councilService
          .filter((entry) => entry && typeof entry === 'object')
          .map((entry, index) => {
            const post = String(entry.post || '').trim();
            const monthsServed = Number(entry.monthsServed);
            const certificateUrl = String(entry.certificateUrl || '').trim();
            if (!post || entry.monthsServed === '' || entry.monthsServed === null
              || !Number.isFinite(monthsServed) || monthsServed < 0) {
              throw badRequest(`Invalid council service entry at position ${index + 1}. Post and months served are required.`);
            }
            const incoming = { post, monthsServed, certificateUrl };

            let previous = entry._id ? byId.get(String(entry._id)) : undefined;
            if (previous && used.has(String(previous._id))) previous = undefined;
            if (!previous) {
              previous = existing.find((e) => !used.has(String(e._id)) && sameContent(e, incoming));
            }

            if (previous) {
              used.add(String(previous._id));
              if (sameContent(previous, incoming)) {
                return previous.toObject ? previous.toObject() : previous;
              }
              return { _id: previous._id, ...incoming, status: 'pending', addedAt: previous.addedAt };
            }
            return incoming;
          });
      }

      // Handle resume upload
      if (req.file && req.file.fieldname === 'resume') {
        if (req.file.path.startsWith('http')) {
          fileUrl = req.file.path;
        } else {
          fileUrl = `/uploads/resumes/${req.file.filename}`;
        }
        
        if (!user.studentProfile.resumes) {
          user.studentProfile.resumes = [];
        }

        const isFirst = user.studentProfile.resumes.length === 0;
        const newResume = {
          resume: fileUrl,
          resumeLink: fileUrl,
          fileName: req.file.originalname || 'Uploaded Resume',
          isPrimary: isFirst,
          uploadedAt: new Date(),
          resumeAts: {
            overallScore: null,
            qualityFlag: null,
            textLength: 0,
            status: null,
            sourceUrl: '',
            errorMessage: '',
            atsSummary: '',
            nameMatch: { isMatch: null, confidence: 0, matchedName: '', reason: '' },
            breakdown: { keywordAlignment: 0, skillsRelevance: 0, projectImpact: 0, structureReadability: 0, experienceStrength: 0 },
            strengths: [],
            gaps: [],
            actionItems: []
          },
          resumeAccessible: null,
          resumeAccessibilityRemark: ''
        };
        user.studentProfile.resumes.push(newResume);

        if (isFirst) {
          user.studentProfile.resume = fileUrl;
          user.studentProfile.resumeLink = fileUrl;
          user.studentProfile.resumeAccessible = null;
          user.studentProfile.resumeAccessibilityRemark = '';
          user.studentProfile.resumeAts = newResume.resumeAts;
        }
        user.studentProfile.resumeLink = user.studentProfile.resume;
        user.studentProfile.resumeAccessible = true;
        user.studentProfile.resumeAccessibilityRemark = 'Uploaded via dashboard';
      }

      // If profile was approved and the student really changed something
      // (including resume changes), send it back to draft for re-approval.
      // Compared on a normalised snapshot, not modifiedPaths(): the form posts
      // the whole profile, so every save touches every path.
      if (user.studentProfile.profileStatus === 'approved') {
        const hasChanges = buildProfileChangeSnapshot(user) !== profileBefore;

        if (hasChanges) {
          // Do not overwrite lastApprovedSnapshot here. 
          // We want to preserve the snapshot of the last time it was actually approved for diffing.
          user.studentProfile.profileStatus = 'draft';
        }
      }
    }

    if (updates.pocJobTypeFilters !== undefined) {
      if (Array.isArray(updates.pocJobTypeFilters)) {
        user.pocJobTypeFilters = updates.pocJobTypeFilters;
      }
    }
    if (updates.pocRoleCategoryFilters !== undefined) {
      if (Array.isArray(updates.pocRoleCategoryFilters)) {
        user.pocRoleCategoryFilters = updates.pocRoleCategoryFilters;
      }
    }

    await user.save();
    if (user.role === 'student') {
      await cacheService.invalidateProfileCache(req.userId);
      await invalidateCache('cache:students:*');
    }

    const updatedUser = await User.findById(req.userId)
      .select('-password')
      .populate('campus')
      .populate('studentProfile.skills.skill');

    console.log('Profile updated for user:', req.userId, 'role:', updatedUser.role);
    res.json({ message: 'Profile updated successfully', user: updatedUser });
  } catch (error) {
    console.error('Update profile error:', error);
    if (error.statusCode === 400) {
      return res.status(400).json({ message: error.message });
    }
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({ message: `Validation Error: ${messages.join(', ')}` });
    }
    if (error.name === 'CastError') {
      return res.status(400).json({ message: `Invalid data format for field: ${error.path}` });
    }
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/users/profile/resumes:
 *   post:
 *     summary: Upload a resume for a dynamic role (student)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               role:
 *                 type: string
 *               resume:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Resume uploaded successfully
 *       400:
 *         description: Bad request
 */
router.post('/profile/resumes', auth, authorize('student'), upload.single('resume'), async (req, res) => {
  try {
    const { role } = req.body;
    if (!role || !role.trim()) {
      return res.status(400).json({ message: 'Role name is required' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'No resume file uploaded' });
    }

    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!user.studentProfile.resumes) {
      user.studentProfile.resumes = [];
    }

    // Check if a resume for this exact role already exists (case-insensitive)
    const existingIndex = user.studentProfile.resumes.findIndex(
      r => r.role.toLowerCase() === role.trim().toLowerCase()
    );

    const url = req.file.path;
    const publicId = req.file.filename || req.file.public_id || '';

    // If there was an existing one, delete it from Cloudinary first
    if (existingIndex !== -1) {
      const oldResume = user.studentProfile.resumes[existingIndex];
      if (oldResume.publicId && oldResume.url.startsWith('http')) {
        try {
          const cloudinary = require('cloudinary').v2;
          cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME,
            api_key: process.env.CLOUDINARY_API_KEY,
            api_secret: process.env.CLOUDINARY_API_SECRET
          });
          await cloudinary.uploader.destroy(oldResume.publicId, { resource_type: 'raw' });
        } catch (cloudinaryErr) {
          console.error('Error deleting old resume from Cloudinary:', cloudinaryErr);
        }
      }

      user.studentProfile.resumes[existingIndex] = {
        role: role.trim(),
        url,
        publicId,
        uploadedAt: new Date()
      };
    } else {
      user.studentProfile.resumes.push({
        role: role.trim(),
        url,
        publicId,
        uploadedAt: new Date()
      });
    }

    // Resume changes need re-approval. Keep lastApprovedSnapshot as it was at
    // approval time so the PoC diff shows what changed since then.
    if (user.studentProfile.profileStatus === 'approved') {
      user.studentProfile.profileStatus = 'draft';
    }

    await user.save();

    await invalidateCache('cache:students:*');
    res.json({
      success: true,
      message: 'Resume uploaded successfully',
      resumes: user.studentProfile.resumes
    });
  } catch (error) {
    console.error('Upload resume error:', error);
    res.status(500).json({ message: 'Server error during upload' });
  }
});

/**
 * @swagger
 * /api/users/profile/resumes/{resumeId}:
 *   delete:
 *     summary: Delete a specific role-based resume (student)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: resumeId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Resume deleted successfully
 *       404:
 *         description: Resume not found
 */
router.delete('/profile/resumes/:resumeId', auth, authorize('student'), async (req, res) => {
  try {
    const { resumeId } = req.params;
    const user = await User.findById(req.userId);
    if (!user || user.role !== 'student') {
      return res.status(404).json({ message: 'Student not found' });
    }

    if (!user.studentProfile.resumes || user.studentProfile.resumes.length === 0) {
      return res.status(404).json({ message: 'No resumes found to delete' });
    }

    const resumeIndex = user.studentProfile.resumes.findIndex(
      r => r._id.toString() === resumeId
    );

    if (resumeIndex === -1) {
      return res.status(404).json({ message: 'Resume not found' });
    }

    const resume = user.studentProfile.resumes[resumeIndex];

    if (resume.publicId && (resume.url?.startsWith('http') || resume.resume?.startsWith('http'))) {
      try {
        const cloudinary = require('cloudinary').v2;
        cloudinary.config({
          cloud_name: process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME,
          api_key: process.env.CLOUDINARY_API_KEY,
          api_secret: process.env.CLOUDINARY_API_SECRET
        });
        await cloudinary.uploader.destroy(resume.publicId, { resource_type: 'raw' });
      } catch (cloudinaryErr) {
        console.error('Error deleting resume from Cloudinary:', cloudinaryErr);
      }
    }

    const deletedPrimary = resume.isPrimary;
    user.studentProfile.resumes.splice(resumeIndex, 1);

    // If we deleted the primary resume, promote the first remaining resume to primary
    if (deletedPrimary && user.studentProfile.resumes.length > 0) {
      user.studentProfile.resumes[0].isPrimary = true;
      const r = user.studentProfile.resumes[0];
      
      // Mirror to legacy fields
      user.studentProfile.resume = r.resume || r.url || '';
      user.studentProfile.resumeLink = r.resumeLink || r.url || '';
      user.studentProfile.resumeAccessible = r.resumeAccessible;
      user.studentProfile.resumeAccessibilityRemark = r.resumeAccessibilityRemark;
      user.studentProfile.resumeAts = r.resumeAts;
    } else if (user.studentProfile.resumes.length === 0) {
      // No resumes left, clear legacy fields
      user.studentProfile.resume = '';
      user.studentProfile.resumeLink = '';
      user.studentProfile.resumeAccessible = null;
      user.studentProfile.resumeAccessibilityRemark = '';
      user.studentProfile.resumeAts = {
        overallScore: null,
        qualityFlag: null,
        textLength: 0,
        status: null,
        sourceUrl: '',
        errorMessage: '',
        atsSummary: '',
        nameMatch: { isMatch: null, confidence: 0, matchedName: '', reason: '' },
        breakdown: { keywordAlignment: 0, skillsRelevance: 0, projectImpact: 0, structureReadability: 0, experienceStrength: 0 },
        strengths: [],
        gaps: [],
        actionItems: []
      };
    }

    // Resume changes need re-approval. Keep lastApprovedSnapshot as it was at
    // approval time so the PoC diff shows what changed since then.
    if (user.studentProfile.profileStatus === 'approved') {
      user.studentProfile.profileStatus = 'draft';
    }

    user.markModified('studentProfile.resumes');
    await user.save();

    const updatedUser = await User.findById(req.userId)
      .select('-password')
      .populate('campus')
      .populate('studentProfile.skills.skill');

    res.json({
      success: true,
      message: 'Resume deleted successfully',
      resumes: user.studentProfile.resumes,
      user: updatedUser
    });
  } catch (error) {
    console.error('Delete resume error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Submit profile for approval (for students)
/**
 * @swagger
 * /api/users/profile/submit:
 *   post:
 *     summary: Submit student profile for approval
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile submitted for review
 */
router.post('/profile/submit', auth, authorize('student'), async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    const previousProfileStatus = user.studentProfile.profileStatus;

    if (previousProfileStatus === 'approved') {
      return res.status(400).json({ message: 'Your profile is already approved. Make a change to your profile before submitting it again.' });
    }
    if (previousProfileStatus === 'pending_approval') {
      return res.status(400).json({ message: 'Your profile is already waiting for approval.' });
    }

    user.studentProfile.profileStatus = 'pending_approval';
    user.studentProfile.lastSubmittedAt = new Date();
    user.studentProfile.revisionNotes = '';

    await user.save();

    // Notify Campus POCs who manage this campus
    const campusPocs = await User.find({
      role: 'campus_poc',
      $or: [
        { campus: user.campus },
        { managedCampuses: user.campus }
      ]
    });

    for (const poc of campusPocs) {
      await Notification.create({
        recipient: poc._id,
        type: 'profile_approval_needed',
        title: 'Profile Approval Needed',
        message: `${user.firstName} ${user.lastName} has submitted their profile for approval.`,
        link: `/students/${user._id}`,
        relatedEntity: { type: 'user', id: user._id }
      });
    }

    if (previousProfileStatus !== 'pending_approval') {
      try {
        await discordService.sendProfileUpdate(user, 'submitted', user);
      } catch (discordError) {
        console.error('Failed to send profile submission Discord notification:', discordError);
      }
    }

    await invalidateCache('cache:students:*');
    res.json({ message: 'Profile submitted for approval' });
  } catch (error) {
    console.error('Submit profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update managed campuses (for Campus POCs)
/**
 * @swagger
 * /api/users/managed-campuses:
 *   put:
 *     summary: Update managed campuses for a coordinator/campus_poc
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               campusIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Managed campuses updated
 */
router.put('/managed-campuses', auth, authorize('campus_poc', 'coordinator', 'manager'), async (req, res) => {
  try {
    const { campusIds, discordUserId } = req.body;
    console.log(`[UpdateManagedCampuses] User: ${req.userId}, Role: ${req.user.role}, CampusIds:`, campusIds);

    if (!Array.isArray(campusIds)) {
      return res.status(400).json({ message: 'campusIds must be an array' });
    }

    if (req.user.role === 'campus_poc' && campusIds.length === 0) {
      return res.status(400).json({ message: 'Select at least one campus to manage' });
    }

    if (discordUserId !== undefined && !/^\d{17,19}$/.test(discordUserId)) {
      return res.status(400).json({ message: 'Enter a valid 17-19 digit Discord user ID' });
    }

    if (req.user.role === 'campus_poc' && !discordUserId) {
      return res.status(400).json({ message: 'Enter your Discord user ID' });
    }

    const user = await User.findById(req.userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.managedCampuses = campusIds;
    if (discordUserId !== undefined) {
      user.discord = user.discord || {};
      user.discord.userId = discordUserId;
      user.discord.verified = true;
      user.discord.verifiedAt = new Date();
    }
    user.markModified('managedCampuses');
    user.markModified('discord');
    await user.save();

    const updatedUser = await User.findById(req.userId)
      .select('-password')
      .populate('managedCampuses', 'name code');

    await invalidateCache('cache:students:*');
    res.json({
      message: 'Campus and Discord settings updated successfully',
      managedCampuses: updatedUser.managedCampuses,
      discord: updatedUser.discord
    });
  } catch (error) {
    console.error('Update managed campuses error:', error);
    res.status(500).json({ message: 'Server error: ' + (error.message || 'Unknown error') });
  }
});

// Get managed campuses (for Campus POCs)
/**
 * @swagger
 * /api/users/managed-campuses:
 *   get:
 *     summary: Get managed campuses for current user
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of managed campuses
 */
router.get('/managed-campuses', auth, authorize('campus_poc', 'coordinator', 'manager'), async (req, res) => {
  try {
    const user = await User.findById(req.userId)
      .populate('managedCampuses', 'name code')
      .populate('campus', 'name code');

    const allowed = [];
    if (user.campus) allowed.push(user.campus);
    if (user.managedCampuses && user.managedCampuses.length > 0) {
      user.managedCampuses.forEach(c => {
        const cid = c._id ? c._id.toString() : c.toString();
        const exists = allowed.some(a => (a._id ? a._id.toString() : a.toString()) === cid);
        if (!exists) allowed.push(c);
      });
    }

    res.json({
      managedCampuses: allowed,
      discord: user.discord
    });
  } catch (error) {
    console.error('Get managed campuses error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Approve/Reject student profile (for Campus POCs)
/**
 * @swagger
 * /api/users/students/{studentId}/profile/approve:
 *   put:
 *     summary: Approve or reject a student profile
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               approved:
 *                 type: boolean
 *               feedback:
 *                 type: string
 *     responses:
 *       200:
 *         description: Profile approval recorded
 *       404:
 *         description: Student not found
 */
router.put('/students/:studentId/profile/approve', auth, authorize('campus_poc', 'coordinator', 'manager'), sameCampus, async (req, res) => {
  try {
    const { status, revisionNotes } = req.body; // 'approved' or 'needs_revision'
    const { studentId } = req.params;

    if (!['approved', 'needs_revision'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const student = await User.findById(studentId).populate('campus');
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    student.studentProfile.profileStatus = status;

    if (status === 'approved') {
      // Save a snapshot of this approved profile for future diffing
      // Approving the profile also approves council service entries still
      // waiting for review (students can't approve their own entries).
      (student.studentProfile.councilService || []).forEach((entry) => {
        if (!entry.status || entry.status === 'pending') {
          entry.status = 'approved';
          entry.approvedBy = req.userId;
          entry.approvedAt = new Date();
        }
      });
      student.studentProfile.lastApprovedSnapshot = buildApprovalSnapshot(student);
      student.studentProfile.approvedBy = req.userId;
      student.studentProfile.approvedAt = new Date();
      student.studentProfile.revisionNotes = '';
    } else {
      student.studentProfile.revisionNotes = revisionNotes || 'Please review and update your profile.';
    }

    await student.save();

    // Notify student
    await Notification.create({
      recipient: studentId,
      type: status === 'approved' ? 'profile_approved' : 'profile_needs_revision',
      title: status === 'approved' ? 'Profile Approved' : 'Profile Needs Revision',
      message: status === 'approved'
        ? 'Your profile has been approved by Campus POC.'
        : `Your profile needs revision: ${revisionNotes || 'Please check with Campus POC.'}`,
      link: '/profile',
      relatedEntity: { type: 'user', id: studentId }
    });

    // Send to Discord
    await discordService.sendProfileUpdate(student, status, req.user);

    await invalidateCache('cache:students:*');
    res.json({ message: `Profile ${status === 'approved' ? 'approved' : 'sent for revision'} successfully` });
  } catch (error) {
    console.error('Approve profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get students pending profile approval (for Campus POCs)
/**
 * @swagger
 * /api/users/pending-profiles:
 *   get:
 *     summary: Get students with pending profile approval
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of students pending approval
 */
router.get('/pending-profiles', auth, authorize('campus_poc', 'coordinator', 'manager'), async (req, res) => {
  try {
    const { status, school } = req.query;

    let query = {
      role: 'student'
    };

    // If a specific status is requested, use it; otherwise default to pending_approval
    if (status) {
      if (status !== 'all') {
        query['studentProfile.profileStatus'] = status;
      }
    } else {
      query['studentProfile.profileStatus'] = 'pending_approval';
    }

    if (school && school !== 'all') {
      // Handle school filtering. The student could have school stored in currentSchool
      query.$or = [
        { 'studentProfile.currentSchool': school },
        { 'currentEducation.school': school }
      ];
    }

    // Campus POC can see students from their primary campus and managed campuses
    if (req.user.role === 'campus_poc') {
      const allowedCampuses = [];
      if (req.user.campus) allowedCampuses.push(req.user.campus.toString());
      if (req.user.managedCampuses && req.user.managedCampuses.length > 0) {
        req.user.managedCampuses.forEach(c => {
          const cid = c.toString();
          if (!allowedCampuses.includes(cid)) allowedCampuses.push(cid);
        });
      }
      if (allowedCampuses.length > 0) {
        query.campus = { $in: allowedCampuses };
      }
    }

    const students = await User.find(query)
      .select('-password')
      .populate('campus', 'name')
      .sort({ 'studentProfile.lastSubmittedAt': -1 });

    res.json({ data: students, total: students.length });
  } catch (error) {
    console.error('Get pending profiles error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update student profile by manager/coordinator/POC
/**
 * @swagger
 * /api/users/students/{studentId}/profile:
 *   put:
 *     summary: Edit a student's profile (staff)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Profile updated
 *       404:
 *         description: Student not found
 */
router.put('/students/:studentId/profile', auth, authorize('campus_poc', 'coordinator', 'manager'), sameCampus, async (req, res) => {
  try {
    const { studentId } = req.params;
    const updates = req.body;

    const student = await User.findById(studentId);
    if (!student || student.role !== 'student') {
      return res.status(404).json({ message: 'Student not found' });
    }

    // Update basic info
    if (updates.firstName) student.firstName = updates.firstName;
    if (updates.lastName) student.lastName = updates.lastName;
    if (updates.phone) student.phone = updates.phone;

    // Validate resume link if present before applying (by manager/POC)
    if (updates.resumeLink !== undefined && updates.resumeLink !== '') {
      const isUploaded = updates.resumeLink.startsWith('/uploads/') || updates.resumeLink.includes('cloudinary.com');
      if (!isUploaded) {
        const { checkUrlAccessible } = require('../utils/urlChecker');
        const check = await checkUrlAccessible(updates.resumeLink);
        if (!check.ok) {
          return res.status(400).json({ message: 'Resume link is not accessible', reason: check.reason || 'inaccessible' });
        }
      }
      // Apply it
      student.studentProfile.resumeLink = updates.resumeLink;
    }

    // Update student profile fields
    const profileUpdates = [
      'currentSchool', 'currentModule', 'customModuleDescription',
      'linkedIn', 'github', 'portfolio', 'about', 'resume'
    ];

    profileUpdates.forEach(field => {
      if (updates[field] !== undefined) {
        student.studentProfile[field] = updates[field];
      }
    });

    if (updates.joiningDate) {
      student.studentProfile.joiningDate = new Date(updates.joiningDate);
    }

    if (updates.tenthGrade) {
      student.studentProfile.tenthGrade = { ...student.studentProfile.tenthGrade, ...updates.tenthGrade };
    }

    if (updates.twelfthGrade) {
      student.studentProfile.twelfthGrade = { ...student.studentProfile.twelfthGrade, ...updates.twelfthGrade };
    }

    if (updates.hometown) {
      student.studentProfile.hometown = { ...student.studentProfile.hometown, ...updates.hometown };
    }

    if (updates.openForRoles) {
      student.studentProfile.openForRoles = updates.openForRoles;
    }

    if (Array.isArray(updates.technicalSkills)) {
      // Merge incoming technical skills with existing ones to avoid unintentionally
      // wiping skills approved by POCs which the client may not be aware of.
      const existing = student.studentProfile.technicalSkills || [];
      const map = new Map(existing.map(s => [(s.skillId && s.skillId.toString()) || s.skillName, s]));

      updates.technicalSkills.forEach(s => {
        const key = (s.skillId && s.skillId.toString()) || s.skillName;
        const prev = map.get(key) || {};
        // Merge fields (incoming values override previous)
        const merged = { ...prev, ...s };
        map.set(key, merged);
      });

      student.studentProfile.technicalSkills = Array.from(map.values());
    }

    if (updates.englishProficiency) {
      student.studentProfile.englishProficiency = { ...student.studentProfile.englishProficiency, ...updates.englishProficiency };
    }

    if (updates.technicalSkills !== undefined) {
      student.studentProfile.technicalSkills = Array.isArray(updates.technicalSkills) ? updates.technicalSkills : [];
    }

    if (updates.softSkills !== undefined) {
      student.studentProfile.softSkills = Array.isArray(updates.softSkills) ? updates.softSkills : [];
    }

    if (updates.officeSkills !== undefined) {
      student.studentProfile.officeSkills = Array.isArray(updates.officeSkills) ? updates.officeSkills : [];
    }

    await student.save();
    await cacheService.invalidateProfileCache(studentId);
    await invalidateCache('cache:students:*');

    const updatedStudent = await User.findById(studentId)
      .select('-password')
      .populate('campus');

    res.json({ message: 'Student profile updated successfully', student: updatedStudent });
  } catch (error) {
    console.error('Update student profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Add skill to student profile
/**
 * @swagger
 * /api/users/profile/skills:
 *   post:
 *     summary: Add skill to own profile (student)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               skillId:
 *                 type: string
 *               level:
 *                 type: string
 *     responses:
 *       200:
 *         description: Skill added, pending approval
 */
router.post('/profile/skills', auth, authorize('student'), async (req, res) => {
  try {
    const { skillId, selfRating } = req.body;
    const user = await User.findById(req.userId);

    // Check if skill already exists
    const existingSkill = user.studentProfile.skills.find(
      s => s.skill.toString() === skillId
    );

    if (existingSkill) {
      return res.status(400).json({ message: 'Skill already added' });
    }

    user.studentProfile.skills.push({
      skill: skillId,
      status: 'pending',
      selfRating: typeof selfRating === 'number' ? selfRating : 0
    });

    await user.save();

    // Notify Campus POC
    const campusPocs = await User.find({ role: 'campus_poc', campus: user.campus });
    const Skill = require('../models/Skill');
    const skill = await Skill.findById(skillId);

    for (const poc of campusPocs) {
      await Notification.create({
        recipient: poc._id,
        type: 'skill_approval_needed',
        title: 'Skill Approval Needed',
        message: `${user.firstName} ${user.lastName} has added "${skill.name}" and needs approval.`,
        link: `/students/${user._id}`,
        relatedEntity: { type: 'user', id: user._id }
      });
    }

    const added = user.studentProfile.skills.find(s => s.skill.toString() === skillId);

    await invalidateCache('cache:students:*');
    res.json({ message: 'Skill added, pending approval', skill: added });
  } catch (error) {
    console.error('Add skill error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Approve/Reject student skill (for Campus POCs)
/**
 * @swagger
 * /api/users/students/{studentId}/skills/{skillId}:
 *   put:
 *     summary: Verify or reject a student's skill
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: skillId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               approved:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Skill verification recorded
 *       404:
 *         description: Not found
 */
router.put('/students/:studentId/skills/:skillId', auth, authorize('campus_poc', 'coordinator'), sameCampus, async (req, res) => {
  try {
    const { status } = req.body; // 'approved' or 'rejected'
    const { studentId, skillId } = req.params;

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const student = await User.findById(studentId);
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const skillIndex = student.studentProfile.skills.findIndex(
      s => s.skill.toString() === skillId
    );

    if (skillIndex === -1) {
      return res.status(404).json({ message: 'Skill not found in student profile' });
    }

    student.studentProfile.skills[skillIndex].status = status;
    student.studentProfile.skills[skillIndex].approvedBy = req.userId;
    student.studentProfile.skills[skillIndex].approvedAt = new Date();

    // If approved, ensure it exists (or is updated) in technicalSkills with the same rating
    if (status === 'approved') {
      const pendingSkill = student.studentProfile.skills[skillIndex];
      const rating = pendingSkill.selfRating || 0;
      const exists = student.studentProfile.technicalSkills.find(s => s.skillId?.toString() === skillId.toString());
      if (!exists) {
        student.studentProfile.technicalSkills.push({
          skillId: skillId,
          skillName: (await require('../models/Skill').findById(skillId))?.name || '',
          selfRating: rating
        });
      } else {
        exists.selfRating = rating;
      }
    }

    await student.save();

    // Notify student
    const Skill = require('../models/Skill');
    const skill = await Skill.findById(skillId);

    await Notification.create({
      recipient: studentId,
      type: status === 'approved' ? 'skill_approved' : 'skill_rejected',
      title: `Skill ${status === 'approved' ? 'Approved' : 'Rejected'}`,
      message: `Your skill "${skill.name}" has been ${status}.`,
      link: '/profile',
      relatedEntity: { type: 'skill', id: skillId }
    });

    await invalidateCache('cache:students:*');
    res.json({ message: `Skill ${status} successfully` });
  } catch (error) {
    console.error('Approve skill error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get students with pending skills (for Campus POCs)
/**
 * @swagger
 * /api/users/pending-skills:
 *   get:
 *     summary: Get students with pending skill verifications
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Pending skill approvals
 */
router.get('/pending-skills', auth, authorize('campus_poc', 'coordinator'), async (req, res) => {
  try {
    let query = {
      role: 'student',
      'studentProfile.skills.status': 'pending'
    };

    if (req.user.role === 'campus_poc') {
      const allowedCampuses = [];
      if (req.user.campus) allowedCampuses.push(req.user.campus.toString());
      if (req.user.managedCampuses && req.user.managedCampuses.length > 0) {
        req.user.managedCampuses.forEach(c => {
          const cid = c.toString();
          if (!allowedCampuses.includes(cid)) allowedCampuses.push(cid);
        });
      }
      if (allowedCampuses.length > 0) {
        query.campus = { $in: allowedCampuses };
      }
    }

    const students = await User.find(query)
      .select('firstName lastName email studentProfile.skills campus')
      .populate('campus', 'name')
      .populate('studentProfile.skills.skill');

    // Filter to only show pending skills
    const result = students.map(student => ({
      ...student.toObject(),
      pendingSkills: student.studentProfile.skills.filter(s => s.status === 'pending')
    }));

    res.json(result);
  } catch (error) {
    console.error('Get pending skills error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Upload avatar
/**
 * @swagger
 * /api/users/avatar:
 *   post:
 *     summary: Upload avatar (multipart/form-data)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               avatar:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Avatar uploaded
 */
router.post('/avatar', auth, upload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const user = await User.findById(req.userId);
    user.avatar = req.file.path;
    await user.save();

    res.json({ message: 'Avatar uploaded successfully', avatar: req.file.path });
  } catch (error) {
    console.error('Upload avatar error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get unique student locations (hometown/state) for eligibility
/**
 * @swagger
 * /api/users/student-locations:
 *   get:
 *     summary: Get student location distribution
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Location data for students
 */
router.get('/student-locations', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const locations = await User.aggregate([
      { $match: { role: 'student' } },
      {
        $group: {
          _id: null,
          districts: { $addToSet: "$studentProfile.hometown.district" },
          states: { $addToSet: "$studentProfile.hometown.state" }
        }
      }
    ]);

    if (locations.length > 0) {
      res.json({
        districts: locations[0].districts.filter(d => d).sort(),
        states: locations[0].states.filter(s => s).sort()
      });
    } else {
      res.json({ districts: [], states: [] });
    }
  } catch (error) {
    console.error('Get student locations error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get eligible student count based on criteria (for Coordinators)
/**
 * @swagger
 * /api/users/eligible-count:
 *   get:
 *     summary: Get count of eligible students for job criteria
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Eligible student count
 */
router.get('/eligible-count', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const {
      tenthRequired,
      tenthMinPercentage,
      twelfthRequired,
      twelfthMinPercentage,
      higherEducationRequired,
      higherEducationMinPercentage,
      schools,
      campuses,
      currentModule,
      hometown,
      homestate,
      gender,
      femaleOnly,
      minAttendance,
      minMonthsAtNavgurukul,
      readinessRequirement,
      houses,
      englishSpeaking,
      englishWriting,
      certifications,
      requiredSkills,
      // Ghar Dashboard Filters
      minGharAttendance,
      requiredGharStatuses,
      minReadTheoryLevel,
      minAtCoderRating
    } = req.query;

    // Build query for students
    let query = {
      role: 'student',
      'studentProfile.profileStatus': 'approved',
      isActive: true
    };

    // Academic requirements
    if (tenthRequired === 'true' && tenthMinPercentage) {
      query['studentProfile.tenthGrade.percentage'] = { $gte: parseFloat(tenthMinPercentage) };
    }

    if (twelfthRequired === 'true' && twelfthMinPercentage) {
      query['studentProfile.twelfthGrade.percentage'] = { $gte: parseFloat(twelfthMinPercentage) };
    }

    if (higherEducationRequired === 'true' && higherEducationMinPercentage) {
      query['studentProfile.higherEducation.percentage'] = { $gte: parseFloat(higherEducationMinPercentage) };
    }

    // Navgurukul specific filters
    if (schools) {
      const schoolList = schools.split(',').filter(s => s.trim());
      if (schoolList.length > 0) {
        query['studentProfile.currentSchool'] = { $in: schoolList };
      }
    }

    if (campuses) {
      const campusList = campuses.split(',').filter(c => c.trim());
      if (campusList.length > 0) {
        query.campus = { $in: campusList };
      }
    }

    if (currentModule) {
      query['studentProfile.currentModule'] = currentModule;
    }

    // Geographic filters
    if (hometown) {
      // Case insensitive exact match for hometown district
      query['studentProfile.hometown.district'] = { $regex: new RegExp(`^${escapeRegex(hometown)}$`, 'i') };
    }

    if (homestate) {
      query['studentProfile.hometown.state'] = { $regex: new RegExp(`^${escapeRegex(homestate)}$`, 'i') };
    }

    // Gender filters
    if (femaleOnly === 'true') {
      query.gender = 'female';
    } else if (gender && gender !== 'any') {
      query.gender = gender;
    }

    // House filter
    if (houses) {
      const houseList = houses.split(',').filter(h => h.trim());
      if (houseList.length > 0) {
        query['studentProfile.houseName'] = { $in: houseList };
      }
    }

    // Attendance filter
    if (minAttendance) {
      query['studentProfile.attendance'] = { $gte: parseFloat(minAttendance) };
    }

    // Minimum months at Navgurukul
    if (minMonthsAtNavgurukul) {
      const minDate = new Date();
      minDate.setMonth(minDate.getMonth() - parseInt(minMonthsAtNavgurukul));
      query['studentProfile.joiningDate'] = { $lte: minDate };
    }

    // English proficiency (CEFR levels)
    const cefrOrder = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

    if (englishSpeaking) {
      const minIndex = cefrOrder.indexOf(englishSpeaking);
      if (minIndex !== -1) {
        const acceptableLevels = cefrOrder.slice(minIndex);
        query['studentProfile.englishProficiency.speaking'] = { $in: acceptableLevels };
      }
    }

    if (englishWriting) {
      const minIndex = cefrOrder.indexOf(englishWriting);
      if (minIndex !== -1) {
        const acceptableLevels = cefrOrder.slice(minIndex);
        query['studentProfile.englishProficiency.writing'] = { $in: acceptableLevels };
      }
    }

    // Certifications filter
    if (certifications) {
      const certList = certifications.split(',').filter(c => c.trim());
      if (certList.length > 0) {
        query['studentProfile.certifications'] = { $all: certList };
      }
    }

    // Job Readiness Requirement
    if (readinessRequirement === 'yes') {
      // Student must be 100% ready (all criteria met)
      query['studentProfile.jobReadiness.overallStatus'] = 'ready';
    } else if (readinessRequirement === 'in_progress') {
      // Student must be at least 30% ready (in progress or ready)
      query['studentProfile.jobReadiness.overallStatus'] = { $in: ['in_progress', 'ready'] };
    }
    // If 'no' or not specified, no filter applied

    // Ghar Dashboard Filters
    if (minGharAttendance) {
      query['studentProfile.externalData.ghar.attendancePercentage.value'] = { $gte: parseFloat(minGharAttendance) };
    }

    if (requiredGharStatuses) {
      const statusList = requiredGharStatuses.split(',').filter(s => s.trim());
      if (statusList.length > 0) {
        query['studentProfile.currentStatus'] = { $in: statusList };
      }
    }

    if (minReadTheoryLevel) {
      query['studentProfile.externalData.ghar.readTheoryLevel.value'] = { $gte: parseFloat(minReadTheoryLevel) };
    }

    if (minAtCoderRating) {
      query['studentProfile.externalData.ghar.atCoderRating.value'] = { $gte: parseFloat(minAtCoderRating) };
    }

    // Council Post Eligibility
    const { councilPost, minCouncilMonths } = req.query;

    if (councilPost) {
      // Using $elemMatch to find students who have the specific post with enough months and approved status
      query['studentProfile.councilService'] = {
        $elemMatch: {
          post: councilPost,
          monthsServed: { $gte: parseInt(minCouncilMonths || 0) },
          status: 'approved'
        }
      };
    }

    // Required Skills Filter
    // This is more complex - we need to check if students have ALL required skills at the minimum proficiency
    if (requiredSkills) {
      try {
        const skillsArray = JSON.parse(requiredSkills);

        if (Array.isArray(skillsArray) && skillsArray.length > 0) {
          // Build conditions for each required skill
          const skillConditions = skillsArray.map(reqSkill => {
            const skillId = reqSkill.skill?._id || reqSkill.skill;
            const minProficiency = reqSkill.proficiencyLevel || 1;

            return {
              'studentProfile.technicalSkills': {
                $elemMatch: {
                  skillId: skillId,
                  selfRating: { $gte: minProficiency }
                }
              }
            };
          });

          // Student must match ALL skill requirements
          if (!query.$and) {
            query.$and = [];
          }
          query.$and.push(...skillConditions);
        }
      } catch (parseError) {
        console.error('Error parsing requiredSkills:', parseError);
        // Continue without skills filter if parsing fails
      }
    }

    const count = await User.countDocuments(query);

    res.json({ count });
  } catch (error) {
    console.error('Get eligible count error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});
// Get list of active coordinators (used for job assignment and filters)
/**
 * @swagger
 * /api/users/coordinators:
 *   get:
 *     summary: Get list of recruitment coordinators
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of coordinators
 */
router.get('/coordinators', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const coordinators = await User.find({ role: 'coordinator', isActive: true })
      .select('firstName lastName email _id')
      .sort({ firstName: 1 });

    res.json({ coordinators });
  } catch (error) {
    console.error('Get coordinators error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// === Admin / Manager User Management ===
// List all users (manager only)
/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Get all users (Admin/Manager only)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of all users
 */
router.get('/', auth, authorize('manager'), async (req, res) => {
  try {
    const { page = 1, limit = 50, search, role, excludeRole } = req.query;
    let query = {};

    if (role) query.role = role;
    if (excludeRole) query.role = { $ne: excludeRole };
    if (search) {
      query.$or = [
        { firstName: { $regex: escapeRegex(search), $options: 'i' } },
        { lastName: { $regex: escapeRegex(search), $options: 'i' } },
        { email: { $regex: escapeRegex(search), $options: 'i' } }
      ];
    }

    const users = await User.find(query)
      .select('-password')
      .populate('managedCampuses', 'name')
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .sort({ role: 1, createdAt: -1 });

    const total = await User.countDocuments(query);

    res.json({ users, pagination: { page: parseInt(page), pages: Math.ceil(total / limit), total } });
  } catch (error) {
    console.error('List users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// PUBLIC: Get portfolio students (public endpoint, no auth required)
// Returns only approved students with public-safe profile data
router.get('/portfolio', async (req, res) => {
  try {
    const { campus, skill, search, page = 1, limit = 12 } = req.query;

    let query = {
      role: 'student',
      'studentProfile.profileStatus': 'approved',
      'studentProfile.currentStatus': 'Active'
    };

    // Filter by campus if provided
    if (campus) {
      query.campus = campus;
    }

    // Filter by approved skill if provided
    if (skill) {
      query['studentProfile.skills'] = {
        $elemMatch: {
          status: 'approved',
          skill: skill
        }
      };
    }

    // Search by name or email
    if (search) {
      query.$or = [
        { firstName: { $regex: escapeRegex(search), $options: 'i' } },
        { lastName: { $regex: escapeRegex(search), $options: 'i' } },
        { email: { $regex: escapeRegex(search), $options: 'i' } }
      ];
    }

    // Fetch students with pagination
    const students = await User.find(query)
      .select(
        'firstName lastName avatar campus email ' +
        'studentProfile.about studentProfile.currentStatus ' +
        'studentProfile.resume studentProfile.resumeLink ' +
        'studentProfile.portfolio studentProfile.github studentProfile.linkedIn ' +
        'studentProfile.skills studentProfile.technicalSkills'
      )
      .populate('campus', 'name code')
      .populate('studentProfile.skills.skill', 'name')
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    // Transform response to only include approved skills
    const portfolioStudents = students.map(student => {
      const doc = student.toObject();
      const approvedSkills = doc.studentProfile?.skills
        ?.filter(s => s.status === 'approved')
        ?.map(s => ({
          name: s.skill?.name,
          id: s.skill?._id
        }))
        || [];

      return {
        id: doc._id,
        firstName: doc.firstName,
        lastName: doc.lastName,
        fullName: `${doc.firstName} ${doc.lastName}`,
        avatar: doc.avatar || '',
        campus: {
          id: doc.campus?._id,
          name: doc.campus?.name || 'N/A'
        },
        email: doc.email,
        about: doc.studentProfile?.about || '',
        status: doc.studentProfile?.currentStatus,
        resume: doc.studentProfile?.resumeLink || doc.studentProfile?.resume || '',
        portfolio: doc.studentProfile?.portfolio || '',
        github: doc.studentProfile?.github || '',
        linkedIn: doc.studentProfile?.linkedIn || '',
        approvedSkills: approvedSkills
      };
    });

    const total = await User.countDocuments(query);

    res.json({
      students: portfolioStudents,
      pagination: {
        current: parseInt(page),
        pages: Math.ceil(total / limit),
        total
      }
    });
  } catch (error) {
    console.error('Get portfolio students error:', error);
    res.status(500).json({ message: 'Server error fetching portfolio students' });
  }
});

// PUBLIC: Get all campuses for portfolio filters
router.get('/portfolio/campuses', async (req, res) => {
  try {
    const Campus = require('../models/Campus');
    const campuses = await Campus.find().select('_id name code').sort('name');
    res.json(campuses);
  } catch (error) {
    console.error('Get campuses error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// PUBLIC: Get all approved skills for portfolio filters
router.get('/portfolio/skills', async (req, res) => {
  try {
    const Skill = require('../models/Skill');
    const skills = await Skill.find()
      .select('_id name category')
      .sort('name');
    res.json(skills);
  } catch (error) {
    console.error('Get skills error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get user by id (manager only)
/**
 * @swagger
 * /api/users/{userId}:
 *   get:
 *     summary: Get user by ID (manager)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: User details
 *       404:
 *         description: Not found
 */
router.get('/:userId', auth, authorize('manager'), async (req, res) => {
  try {
    const user = await User.findById(req.params.userId).select('-password').populate('campus managedCampuses');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ user });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update user (manager only) - role changes, basic fields
/**
 * @swagger
 * /api/users/{userId}:
 *   put:
 *     summary: Update user (manager)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: User updated
 *       404:
 *         description: Not found
 */
router.put('/:userId', auth, authorize('manager'), async (req, res) => {
  try {
    const { userId } = req.params;
    const {
      firstName, lastName, email, role, isActive, managedCampuses,
      // student profile fields (for managers editing students)
      studentProfile
    } = req.body;

    // Load the user before changes for audit
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    const userBefore = JSON.parse(JSON.stringify(user));

    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    if (email !== undefined) user.email = email;
    if (isActive !== undefined) user.isActive = isActive;
    if (managedCampuses !== undefined) user.managedCampuses = managedCampuses;

    // Allow manager to update select studentProfile fields when editing a student
    if (studentProfile && user.role === 'student') {
      const {
        currentStatus, isPaidProject, onInternship, internshipType,
        joiningDate, batch, currentSchool, currentModule,
        houseName, linkedIn, github, portfolio, resumeLink,
        resumeAccessibilityRemark, resumeAccessible, about
      } = studentProfile;
      if (currentStatus !== undefined) user.studentProfile.currentStatus = currentStatus;
      if (isPaidProject !== undefined) user.studentProfile.isPaidProject = isPaidProject;
      if (onInternship !== undefined) user.studentProfile.onInternship = onInternship;
      if (internshipType !== undefined) user.studentProfile.internshipType = internshipType;
      if (joiningDate !== undefined) user.studentProfile.joiningDate = new Date(joiningDate);
      if (batch !== undefined) user.studentProfile.batch = batch;
      if (currentSchool !== undefined) user.studentProfile.currentSchool = currentSchool;
      if (currentModule !== undefined) user.studentProfile.currentModule = currentModule;
      if (houseName !== undefined) user.studentProfile.houseName = houseName;
      if (linkedIn !== undefined) user.studentProfile.linkedIn = linkedIn;
      if (github !== undefined) user.studentProfile.github = github;
      if (portfolio !== undefined) user.studentProfile.portfolio = portfolio;
      if (about !== undefined) user.studentProfile.about = about;

      // If manager provided a resume link, verify accessibility and store decision and remark
      if (resumeLink !== undefined) {
        const { checkUrlAccessible } = require('../utils/urlChecker');
        let checkRes = { ok: null, status: null, reason: null };
        try {
          checkRes = await checkUrlAccessible(resumeLink);
        } catch (err) {
          // swallow and record reason
          checkRes = { ok: false, status: null, reason: err.message };
        }
        user.studentProfile.resumeLink = resumeLink;
        user.studentProfile.resumeAccessible = !!checkRes.ok;
        user.studentProfile.resumeAccessibilityRemark = resumeAccessibilityRemark || (checkRes.ok ? '' : (checkRes.reason || `HTTP ${checkRes.status || 'unknown'}`));
        // If explicit override was provided by manager, respect it
        if (resumeAccessible !== undefined) user.studentProfile.resumeAccessible = resumeAccessible;
        if (resumeAccessibilityRemark !== undefined) user.studentProfile.resumeAccessibilityRemark = resumeAccessibilityRemark;
      }
    }

    // Role change is sensitive - log timeline and notify user
    if (role && role !== user.role) {
      const oldRole = user.role;
      user.role = role;

      // Add notification about role change
      await Notification.create({
        recipient: user._id,
        type: 'role_changed',
        title: 'Your account role has changed',
        message: `Your role has been updated from ${oldRole} to ${role} by an administrator.`,
        link: '/profile',
        relatedEntity: { type: 'user', id: user._id }
      });
    }

    await user.save();

    // Build audit record by comparing saved user with previous snapshot
    const updated = await User.findById(userId).select('-password').populate('campus managedCampuses');

    try {
      const UserChangeLog = require('../models/UserChangeLog');
      const changes = [];

      const capture = (path, oldVal, newVal) => {
        const oldStr = (oldVal === undefined) ? null : oldVal;
        const newStr = (newVal === undefined) ? null : newVal;
        if (JSON.stringify(oldStr) !== JSON.stringify(newStr)) {
          changes.push({ path, oldValue: oldVal, newValue: newVal });
        }
      };

      // Basic fields
      capture('firstName', userBefore.firstName, updated.firstName);
      capture('lastName', userBefore.lastName, updated.lastName);
      capture('email', userBefore.email, updated.email);
      capture('role', userBefore.role, updated.role);
      capture('isActive', userBefore.isActive, updated.isActive);
      capture('managedCampuses', (userBefore.managedCampuses || []).map(String), (updated.managedCampuses || []).map(String));

      // Student profile fields (if target is student)
      if (updated.role === 'student') {
        const beforeSP = userBefore.studentProfile || {};
        const afterSP = updated.studentProfile || {};
        capture('studentProfile.currentStatus', beforeSP.currentStatus, afterSP.currentStatus);
        capture('studentProfile.joiningDate', beforeSP.joiningDate, afterSP.joiningDate);
        capture('studentProfile.currentSchool', beforeSP.currentSchool, afterSP.currentSchool);
        capture('studentProfile.linkedIn', beforeSP.linkedIn, afterSP.linkedIn);
        capture('studentProfile.resumeLink', beforeSP.resumeLink, afterSP.resumeLink);
        capture('studentProfile.resumeAccessible', beforeSP.resumeAccessible, afterSP.resumeAccessible);
        capture('studentProfile.resumeAccessibilityRemark', beforeSP.resumeAccessibilityRemark, afterSP.resumeAccessibilityRemark);
        capture('studentProfile.about', beforeSP.about, afterSP.about);
      }

      if (changes.length > 0) {
        await UserChangeLog.create({ user: updated._id, changedBy: req.userId, changeType: 'profile_update', fieldChanges: changes });
      }
    } catch (logErr) {
      console.error('Failed to write change log:', logErr);
    }

    await invalidateCache('cache:students:*');
    res.json({ message: 'User updated', user: updated });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get audit history for a user (manager only)
/**
 * @swagger
 * /api/users/{userId}/audit:
 *   get:
 *     summary: Get audit log for a user (manager)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Audit log entries
 */
router.get('/:userId/audit', auth, authorize('manager'), async (req, res) => {
  try {
    const UserChangeLog = require('../models/UserChangeLog');
    const logs = await UserChangeLog.find({ user: req.params.userId }).sort({ createdAt: -1 }).limit(100);
    res.json({ logs });
  } catch (error) {
    console.error('Get user audit error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});
// Export-presets API for saving user presets (max 2)
/**
 * @swagger
 * /api/users/me/export-presets:
 *   get:
 *     summary: Get saved export presets for current user
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of export presets
 */
router.get('/me/export-presets', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select('exportPresets');
    res.json({ presets: user.exportPresets || [] });
  } catch (error) {
    console.error('Get export presets error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/users/me/export-presets:
 *   post:
 *     summary: Save an export preset
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               fields:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       201:
 *         description: Preset saved
 */
router.post('/me/export-presets', auth, async (req, res) => {
  try {
    const { name, fields, format, layout } = req.body;
    if (!name || !fields) {
      return res.status(400).json({ message: 'Name and fields are required' });
    }

    const user = await User.findById(req.userId);
    user.exportPresets = user.exportPresets || [];
    if (user.exportPresets.length >= 2) {
      return res.status(400).json({ message: 'Maximum of 2 presets allowed' });
    }

    const preset = { name, fields, format: format || 'pdf', layout: layout || 'resume' };
    user.exportPresets.push(preset);
    await user.save();

    res.json({ presets: user.exportPresets });
  } catch (error) {
    console.error('Create export preset error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

/**
 * @swagger
 * /api/users/me/export-presets/{presetId}:
 *   delete:
 *     summary: Delete a saved export preset
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: presetId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Preset deleted
 *       404:
 *         description: Not found
 */
router.delete('/me/export-presets/:presetId', auth, async (req, res) => {
  try {
    const { presetId } = req.params;
    const user = await User.findById(req.userId);
    user.exportPresets = (user.exportPresets || []).filter(p => p._id.toString() !== presetId);
    await user.save();
    res.json({ presets: user.exportPresets });
  } catch (error) {
    console.error('Delete export preset error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get user's AI API keys
/**
 * @swagger
 * /api/users/me/ai-keys:
 *   get:
 *     summary: Get user's personal AI keys
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of AI keys
 */
router.get('/me/ai-keys', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).select('aiApiKeys');
    // Return keys with masked values for security
    const maskedKeys = (user.aiApiKeys || []).map(k => ({
      _id: k._id,
      label: k.label,
      keyPreview: k.key ? `${k.key.substring(0, 8)}...${k.key.substring(k.key.length - 4)}` : '',
      addedAt: k.addedAt,
      isActive: k.isActive
    }));
    res.json({ keys: maskedKeys });
  } catch (error) {
    console.error('Get AI keys error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Add AI API key
/**
 * @swagger
 * /api/users/me/ai-keys:
 *   post:
 *     summary: Add a personal AI key
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       201:
 *         description: Key added
 */
router.post('/me/ai-keys', auth, async (req, res) => {
  try {
    const { key, label } = req.body;

    if (!key || !key.trim()) {
      return res.status(400).json({ message: 'API key is required' });
    }

    const user = await User.findById(req.userId);
    if (!user.aiApiKeys) user.aiApiKeys = [];

    // Limit to 5 keys per user
    if (user.aiApiKeys.length >= 5) {
      return res.status(400).json({ message: 'Maximum 5 API keys allowed per user' });
    }

    user.aiApiKeys.push({
      key: key.trim(),
      label: label || `Key ${user.aiApiKeys.length + 1}`,
      addedAt: new Date(),
      isActive: true
    });

    await user.save();

    // Return masked keys
    const maskedKeys = user.aiApiKeys.map(k => ({
      _id: k._id,
      label: k.label,
      keyPreview: k.key ? `${k.key.substring(0, 8)}...${k.key.substring(k.key.length - 4)}` : '',
      addedAt: k.addedAt,
      isActive: k.isActive
    }));

    res.json({ message: 'API key added successfully', keys: maskedKeys });
  } catch (error) {
    console.error('Add AI key error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update AI API key (toggle active status or update label)
/**
 * @swagger
 * /api/users/me/ai-keys/{keyId}:
 *   patch:
 *     summary: Toggle an AI key active/inactive
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: keyId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isActive:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Key updated
 *       404:
 *         description: Not found
 */
router.patch('/me/ai-keys/:keyId', auth, async (req, res) => {
  try {
    const { keyId } = req.params;
    const { isActive, label } = req.body;

    const user = await User.findById(req.userId);
    const keyIndex = user.aiApiKeys.findIndex(k => k._id.toString() === keyId);

    if (keyIndex === -1) {
      return res.status(404).json({ message: 'API key not found' });
    }

    if (typeof isActive === 'boolean') {
      user.aiApiKeys[keyIndex].isActive = isActive;
    }
    if (label !== undefined) {
      user.aiApiKeys[keyIndex].label = label;
    }

    await user.save();

    // Return masked keys
    const maskedKeys = user.aiApiKeys.map(k => ({
      _id: k._id,
      label: k.label,
      keyPreview: k.key ? `${k.key.substring(0, 8)}...${k.key.substring(k.key.length - 4)}` : '',
      addedAt: k.addedAt,
      isActive: k.isActive
    }));

    res.json({ message: 'API key updated successfully', keys: maskedKeys });
  } catch (error) {
    console.error('Update AI key error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Delete AI API key
/**
 * @swagger
 * /api/users/me/ai-keys/{keyId}:
 *   delete:
 *     summary: Delete a personal AI key
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: keyId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Key deleted
 *       404:
 *         description: Not found
 */
router.delete('/me/ai-keys/:keyId', auth, async (req, res) => {
  try {
    const { keyId } = req.params;
    const user = await User.findById(req.userId);
    user.aiApiKeys = (user.aiApiKeys || []).filter(k => k._id.toString() !== keyId);
    await user.save();

    // Return masked keys
    const maskedKeys = user.aiApiKeys.map(k => ({
      _id: k._id,
      label: k.label,
      keyPreview: k.key ? `${k.key.substring(0, 8)}...${k.key.substring(k.key.length - 4)}` : '',
      addedAt: k.addedAt,
      isActive: k.isActive
    }));

    res.json({ message: 'API key deleted successfully', keys: maskedKeys });
  } catch (error) {
    console.error('Delete AI key error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Set a specific resume as primary
router.put('/profile/resumes/:resumeId/primary', auth, authorize('student'), async (req, res) => {
  try {
    const { resumeId } = req.params;
    const user = await User.findById(req.userId);
    if (!user || user.role !== 'student') {
      return res.status(404).json({ message: 'Student not found' });
    }

    if (!user.studentProfile.resumes || user.studentProfile.resumes.length === 0) {
      return res.status(400).json({ message: 'No resumes found to make primary' });
    }

    let found = false;
    user.studentProfile.resumes.forEach(r => {
      if (r._id.toString() === resumeId) {
        r.isPrimary = true;
        found = true;
        
        // Mirror to legacy fields
        user.studentProfile.resume = r.resume;
        user.studentProfile.resumeLink = r.resumeLink;
        user.studentProfile.resumeAccessible = r.resumeAccessible;
        user.studentProfile.resumeAccessibilityRemark = r.resumeAccessibilityRemark;
        user.studentProfile.resumeAts = r.resumeAts;
      } else {
        r.isPrimary = false;
      }
    });

    if (!found) {
      return res.status(404).json({ message: 'Resume not found' });
    }

    user.markModified('studentProfile.resumes');
    await user.save();

    const updatedUser = await User.findById(req.userId)
      .select('-password')
      .populate('campus')
      .populate('studentProfile.skills.skill');

    res.json({ message: 'Primary resume updated successfully', user: updatedUser });
  } catch (error) {
    console.error('Set primary resume error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
