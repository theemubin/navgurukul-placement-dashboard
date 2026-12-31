const express = require('express'); // nodemon trigger reload comment
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Job = require('../models/Job');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { newAnnouncementId, syncJobAnnouncementsSafely } = require('../services/jobAnnouncementService');
const { hardEligibilityBlock } = require('../services/hardEligibility');
const { CANCELLED_STATUS, FINISHED_JOB_STATUSES, isFinishedJobStatus, getClosureOptions, closureStatusError } = require('../utils/jobStatus');
const Settings = require('../models/Settings');
const Skill = require('../models/Skill');
const InterestRequest = require('../models/InterestRequest');
const Application = require('../models/Application');
const { StudentJobReadiness } = require('../models/JobReadiness');
const { auth, authorize } = require('../middleware/auth');
const { cacheMiddleware, invalidateCache } = require('../middleware/cache');
const AIService = require('../services/aiService');
const { resolveAIKeysForUser } = require('../utils/aiKeyResolver');
const { calculateMatch, getJobsWithMatch } = require('../services/matchService');
const { campusEligibilityFilter, houseEligibilityFilter } = require('../utils/campusEligibility');
const discordService = require('../services/discordService');
const interestService = require('../services/interestRequestService');
const { notifyStudentsOfNewJob, notifyApplicantsOfJobStatus } = require('../services/jobNotificationService');
const cacheService = require('../services/redisCacheService');
const multer = require('multer');
const { formatDisplayDate } = require('../utils/dateFormat');
const { normalizeApplicationStatus, invalidStatusMessage, FINAL_APPLICATION_STATUSES, STATUSES_REQUIRING_NOTE } = require('../constants/applicationStatuses');
const { escapeRegex } = require('../utils/escapeRegex');

const VALID_JOB_TYPES = new Set(['full_time', 'part_time', 'internship', 'contract', 'paid_project']);
const VALID_CEFR_LEVELS = new Set(['', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
const VALID_EDUCATION_LEVELS = new Set(['', 'bachelor', 'master', 'any']);

function validateParsedJobData(data) {
  const warnings = [];
  if (!data || typeof data !== 'object') return ['AI returned an invalid response'];

  // Initialize missing arrays and objects to avoid crashes on the frontend
  if (!Array.isArray(data.requirements)) data.requirements = [];
  if (!Array.isArray(data.responsibilities)) data.responsibilities = [];
  if (!Array.isArray(data.suggestedSkills)) data.suggestedSkills = [];
  if (!data.company) data.company = { name: '', website: '', description: '' };
  if (!data.salary) data.salary = { min: null, max: null, currency: 'INR' };
  if (!data.eligibility) data.eligibility = {};
  if (!VALID_JOB_TYPES.has(data.jobType)) data.jobType = 'full_time';

  const salary = data.salary;
  if (salary.min !== null && (typeof salary.min !== 'number' || salary.min < 0)) {
    warnings.push('salary.min');
    salary.min = null;
  }
  if (salary.max !== null && (typeof salary.max !== 'number' || salary.max < 0)) {
    warnings.push('salary.max');
    salary.max = null;
  }
  if (salary.min !== null && salary.max !== null && salary.min > salary.max) {
    warnings.push('salary range');
    salary.max = null;
  }

  const eligibility = data.eligibility;
  if (eligibility.englishProficiency) {
    if (!VALID_CEFR_LEVELS.has(eligibility.englishProficiency.writing || '')) {
      warnings.push('eligibility.englishProficiency.writing');
      eligibility.englishProficiency.writing = '';
    }
    if (!VALID_CEFR_LEVELS.has(eligibility.englishProficiency.speaking || '')) {
      warnings.push('eligibility.englishProficiency.speaking');
      eligibility.englishProficiency.speaking = '';
    }
  }
  if (eligibility.higherEducation?.level && !VALID_EDUCATION_LEVELS.has(eligibility.higherEducation.level)) {
    warnings.push('eligibility.higherEducation.level');
    eligibility.higherEducation.level = '';
  }
  for (const grade of ['tenthGrade', 'twelfthGrade']) {
    const percentage = eligibility[grade]?.minPercentage;
    if (percentage !== null && percentage !== undefined && (typeof percentage !== 'number' || percentage < 0 || percentage > 100)) {
      warnings.push(`eligibility.${grade}.minPercentage`);
      eligibility[grade].minPercentage = null;
    }
  }
  return warnings;
}

/**
 * @swagger
 * tags:
 *   name: Jobs
 *   description: Job listing management and pipeline
 */

/**
 * @swagger
 * /api/jobs/companies:
 *   get:
 *     summary: Get unique company names (autocomplete)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of company names
 */
// Get unique companies for autocomplete
router.get('/companies', auth, authorize('coordinator', 'manager'), cacheMiddleware({ type: 'jobs', keyPrefix: 'jobs' }), async (req, res) => {
  try {
    const companies = await Job.aggregate([
      {
        $group: {
          _id: "$company.name",
          name: { $first: "$company.name" },
          website: { $first: "$company.website" },
          description: { $first: "$company.description" },
          logo: { $first: "$company.logo" }
        }
      },
      { $sort: { name: 1 } }
    ]);
    res.json(companies);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching companies' });
  }
});

// Get unique locations for autocomplete
/**
 * @swagger
 * /api/jobs/locations:
 *   get:
 *     summary: Get unique job locations (autocomplete)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of locations
 */
router.get('/locations', auth, authorize('coordinator', 'manager'), cacheMiddleware({ type: 'jobs', keyPrefix: 'jobs' }), async (req, res) => {
  try {
    const locations = await Job.distinct('location');
    res.json(locations.filter(l => l).sort());
  } catch (error) {
    res.status(500).json({ message: 'Error fetching locations' });
  }
});

// Configure multer for PDF uploads
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'), false);
    }
  }
});

// Parse JD with AI (PDF or URL)
/**
 * @swagger
 * /api/jobs/parse-jd:
 *   post:
 *     summary: Parse job description PDF using AI
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               pdf:
 *                 type: string
 *                 format: binary
 *               text:
 *                 type: string
 *     responses:
 *       200:
 *         description: Parsed job description fields
 *       400:
 *         description: No input provided
 */
router.post('/parse-jd', auth, authorize('coordinator', 'manager'), upload.single('pdf'), async (req, res) => {
  try {
    const { url, text: rawText } = req.body;
    const pdfFile = req.file;

    if (!url && !pdfFile && !rawText) {
      return res.status(400).json({ message: 'Please provide either a PDF file, a URL, or raw text' });
    }

    const settings = await Settings.getSettings();
    const aiKeyResolution = await resolveAIKeysForUser(req.userId);
    const { keys: allKeys, hasUserKeys, hasGlobalKeys } = aiKeyResolution;
    if (settings.aiConfig?.enabled === false || allKeys.length === 0) {
      return res.status(503).json({
        message: 'Gemini AI is not configured. Add an active Google AI API key in Settings before parsing a job description.',
        success: false
      });
    }

    // Get existing skills for better matching
    let existingSkills = [];
    let skillNames = [];
    try {
      existingSkills = await Skill.find({ isActive: true }).select('name');
      skillNames = existingSkills.map(s => s.name);
    } catch (skillError) {
      console.warn('Could not fetch skills:', skillError.message);
    }

    const aiService = new AIService(allKeys);
    let text = '';

    // Extract text from PDF or URL or use raw text
    try {
      if (rawText) {
        text = rawText;
      } else if (pdfFile) {
        text = await aiService.extractTextFromPDF(pdfFile.buffer);
      } else if (url) {
        text = await aiService.extractTextFromURL(url);
      }
    } catch (extractError) {
      return res.status(400).json({
        message: extractError.message || 'Failed to extract content from the provided source.',
        success: false
      });
    }

    if (!text || text.length < 50) {
      return res.status(400).json({
        message: 'Could not extract enough text from the provided source. Please try a different file or URL.'
      });
    }

    let parsedData = null;
    try {
      parsedData = await aiService.parseJobDescription(text, skillNames);
      if (parsedData) {
        parsedData.parsedWith = 'gemini';
      }
    } catch (aiError) {
      console.warn('Gemini parsing failed, falling back to code extraction:', aiError.message);
      parsedData = await aiService.parseJobDescriptionWithCode(text);
      if (parsedData) {
        parsedData.parsedWith = 'heuristic';
      }
    }

    if (!parsedData) {
      return res.status(502).json({
        message: 'Failed to parse job description from the source.',
        success: false
      });
    }

    const validationErrors = validateParsedJobData(parsedData);
    // Don't throw 502 for partial data, just return it with warnings

    // Match suggested skills with existing skills in database
    if (parsedData.suggestedSkills?.length > 0 && existingSkills.length > 0) {
      const matchedSkills = existingSkills.filter(skill =>
        parsedData.suggestedSkills.some(suggested =>
          skill.name.toLowerCase().includes(suggested.toLowerCase()) ||
          suggested.toLowerCase().includes(skill.name.toLowerCase())
        )
      );
      parsedData.matchedSkillIds = matchedSkills.map(s => s._id);
    }

    const aiStatus = {
      configured: true,
      enabled: true,
      working: true,
      provider: 'gemini',
      totalKeys: allKeys.length,
      userKeys: hasUserKeys ? 1 : 0,
      globalKeys: hasGlobalKeys ? 1 : 0
    };

    res.json({
      success: true,
      data: parsedData,
      message: 'Job description parsed successfully with Gemini AI',
      aiStatus,
      warnings: validationErrors
    });

  } catch (error) {
    console.error('Parse JD error:', error);
    const retryableCodes = new Set(['QUOTA_EXCEEDED', 'RATE_LIMITED', 'BILLING_ISSUE', 'INVALID_API_KEY', 'FORBIDDEN', 'TIMEOUT', 'SERVICE_UNAVAILABLE']);
    const status = retryableCodes.has(error.code) ? 503 : (error.code === 'INVALID_RESPONSE' ? 502 : 500);
    res.status(status).json({
      message: error.message || 'Failed to parse job description',
      success: false,
      code: error.code || 'AI_PARSE_FAILED',
      retryable: status === 503
    });
  }
});

router.post('/ai-fill', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const settings = await Settings.getSettings();
    const resolution = await resolveAIKeysForUser(req.userId);
    if (settings.aiConfig?.enabled === false || resolution.keys.length === 0) {
      return res.status(503).json({ success: false, message: 'Gemini AI is not configured.' });
    }
    const existingSkills = await Skill.find({ isActive: true }).select('name').lean();
    const input = {
      title: req.body.title || '',
      company: req.body.company || '',
      location: req.body.location || '',
      jobType: req.body.jobType || 'full_time',
      duration: req.body.duration || '',
      salary: req.body.salary || {},
      skills: Array.isArray(req.body.skills) ? req.body.skills : [],
      requirements: Array.isArray(req.body.requirements) ? req.body.requirements : [],
      eligibility: req.body.eligibility || {},
      instructions: req.body.instructions || ''
    };
    const aiService = new AIService(resolution.keys);
    const data = await aiService.generateJobPost(input, existingSkills.map(skill => skill.name));
    const validationErrors = validateParsedJobData(data);
    // Don't throw 502 for partial data, just return it with warnings
    
    data.parsedWith = 'gemini';
    data.matchedSkillIds = existingSkills
      .filter(skill => data.suggestedSkills.some(suggested => skill.name.toLowerCase() === suggested.toLowerCase()))
      .map(skill => skill._id);
    res.json({ success: true, data, message: 'Job post generated successfully with Gemini AI', warnings: validationErrors });
  } catch (error) {
    console.error('AI fill job error:', error);
    const retryableCodes = new Set(['QUOTA_EXCEEDED', 'RATE_LIMITED', 'BILLING_ISSUE', 'INVALID_API_KEY', 'FORBIDDEN', 'TIMEOUT', 'SERVICE_UNAVAILABLE']);
    const status = retryableCodes.has(error.code) ? 503 : 502;
    res.status(status).json({ success: false, message: error.message || 'Gemini could not generate the job post', code: error.code || 'AI_FILL_FAILED', retryable: status === 503 });
  }
});

/**
 * @swagger
 * /api/jobs:
 *   get:
 *     summary: List jobs (role-filtered and eligibility-checked)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *       - in: query
 *         name: company
 *         schema:
 *           type: string
 *       - in: query
 *         name: jobType
 *         schema:
 *           type: string
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *       - in: query
 *         name: summary
 *         schema:
 *           type: string
 *           enum: [lite]
 *         description: Return a reduced job payload for list views
 *     responses:
 *       200:
 *         description: Paginated job list
 *       401:
 *         description: Unauthorized
 */
// Get all jobs (filtered by role and eligibility)
router.get('/', auth, cacheMiddleware({ type: 'jobs', keyPrefix: 'jobs' }), async (req, res) => {
  try {
    const {
      status, company, jobType, campus, search,
      roleCategory, sortBy, summaryFilter, summary,
      page = 1, limit = 20
    } = req.query;
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 20;
    const liteSummary = summary === 'lite';

    let query = {};

    // Students only see jobs in student-visible pipeline stages
    if (req.user.role === 'student') {
      const settings = await Settings.getSettings();
      const visibleStages = settings.jobPipelineStages
        .filter(stage => stage.visibleToStudents)
        .map(stage => stage.id);
      const studentVisibleStatuses = [...visibleStages, 'active'];

      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      // Active: running jobs whose deadline hasn't passed. Past: deadline passed, or the job is
      // finished (cancelled, filled, closed) even if its deadline is still ahead, so finished jobs
      // no longer show under Active.
      const finishedVisible = studentVisibleStatuses.filter((s) => FINISHED_JOB_STATUSES.includes(s));
      const runningVisible = studentVisibleStatuses.filter((s) => !FINISHED_JOB_STATUSES.includes(s));
      let pastOrFinishedFilter = null;
      if (req.query.past !== 'true') {
        query.status = { $in: runningVisible };
        query.applicationDeadline = { $gte: startOfToday };
      } else {
        query.status = { $in: studentVisibleStatuses };
        pastOrFinishedFilter = {
          $or: [
            { applicationDeadline: { $lt: startOfToday } },
            { status: { $in: finishedVisible } }
          ]
        };
      }

      const campusFilter = req.user.campus ? campusEligibilityFilter(req.user.campus) : null;

      const houseFilter = houseEligibilityFilter(req.user.studentProfile?.houseName);
      query.$and = [campusFilter, houseFilter, pastOrFinishedFilter].filter(Boolean);
    } else {
      if (status) query.status = status;
    }

    if (company) query['company.name'] = { $regex: escapeRegex(company), $options: 'i' };

    if (jobType) {
      const jobTypes = jobType.split(',').map(t => t.trim());
      query.jobType = jobTypes.length > 1 ? { $in: jobTypes } : jobType;
    }

    if (campus) query['eligibility.campuses'] = campus;
    if (req.query.myLeads === 'true' && req.user) query.coordinator = req.userId;
    if (req.query.coordinator) query.coordinator = req.query.coordinator;
    // Filter by postedBy: matches jobs where user is either coordinator or createdBy
    if (req.query.postedBy) {
      const postedById = req.query.postedBy;
      if (!query.$and) query.$and = [];
      query.$and.push({ $or: [{ coordinator: postedById }, { createdBy: postedById }] });
    }
    if (roleCategory) query.roleCategory = roleCategory;
    if (search) {
      const searchOr = [
        { title: { $regex: escapeRegex(search), $options: 'i' } },
        { 'company.name': { $regex: escapeRegex(search), $options: 'i' } },
        { location: { $regex: escapeRegex(search), $options: 'i' } },
        { roleCategory: { $regex: escapeRegex(search), $options: 'i' } },
        { description: { $regex: escapeRegex(search), $options: 'i' } }
      ];

      if (query.$and || query.$or) {
        // If we already have complex filtering (like campus/house), use $and to append search
        if (!query.$and) {
          const existingOr = query.$or;
          delete query.$or;
          query.$and = [{ $or: existingOr }];
        }
        query.$and.push({ $or: searchOr });
      } else {
        query.$or = searchOr;
      }
    }

    let sortOptions = { createdAt: -1 };
    if (sortBy === 'deadline_asc') sortOptions = { applicationDeadline: 1 };
    else if (sortBy === 'deadline_desc') sortOptions = { applicationDeadline: -1 };
    else if (sortBy === 'placements') sortOptions = { placementsCount: -1 };

    const useSummaryFilter = summaryFilter && summaryFilter !== 'all';
    const jobsQuery = liteSummary
      ? Job.find(query)
        .select('title company location status jobType applicationDeadline salary roleCategory createdAt updatedAt placementsCount maxPositions minPositions coordinator createdBy school eligibility')
        .populate('coordinator', 'firstName lastName')
        .populate('createdBy', 'firstName lastName')
        .sort(sortOptions)
        .lean()
      : Job.find(query)
        .populate('requiredSkills.skill')
        .populate('eligibility.campuses', 'name')
        .populate('coordinator', 'firstName lastName')
        .populate('createdBy', 'firstName lastName')
        .sort(sortOptions);

    if (!useSummaryFilter) {
      jobsQuery.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const [jobs, total] = await Promise.all([
      jobsQuery,
      Job.countDocuments(query)
    ]);

    // Aggregate application status counts for the returned jobs (shortlisted, applied, etc.)
    const jobIds = jobs.map(j => j._id);
    let statusMap = {};
    if (jobIds.length > 0) {
      const agg = await Application.aggregate([
        { $match: { job: { $in: jobIds } } },
        { $group: { _id: { job: '$job', status: '$status' }, count: { $sum: 1 } } }
      ]);

      agg.forEach(a => {
        const jobId = a._id.job.toString();
        statusMap[jobId] = statusMap[jobId] || {};
        statusMap[jobId][a._id.status] = a.count;
      });
    }

    const jobsWithCounts = jobs.map(j => {
      const jobObj = j.toObject ? j.toObject() : j;
      jobObj.statusCounts = Object.assign({
        applied: 0,
        application_stage: 0,
        hr_shortlisting: 0,
        shortlisted: 0,
        in_progress: 0,
        interviewing: 0,
        selected: 0,
        filled: 0,
        rejected: 0,
        withdrawn: 0,
        interested: 0
      }, statusMap[j._id.toString()] || {});

      // totalApplications: sum of all status counts (exclude withdrawn)
      jobObj.totalApplications = Object.keys(jobObj.statusCounts)
        .filter(key => key !== 'withdrawn')
        .reduce((sum, key) => sum + (jobObj.statusCounts[key] || 0), 0);

      return jobObj;
    });

    // Staff only: which conditional closing statuses each job can move to (drives the status menu).
    if (['coordinator', 'manager'].includes(req.user.role) && jobsWithCounts.length > 0) {
      const closureOptions = await getClosureOptions(jobsWithCounts);
      jobsWithCounts.forEach((job) => {
        const options = closureOptions.get(job._id.toString());
        job.closureOptions = { noApplications: !!options?.noApplications, noSelection: !!options?.noSelection };
      });
    }

    const now = new Date();
    const stale7Cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const stale14Cutoff = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const filteredJobs = useSummaryFilter
      ? jobsWithCounts.filter(job => {
          const statusCounts = job.statusCounts || {};
          const isActiveJob = job.status !== 'draft' && !isFinishedJobStatus(job.status);
          const hasPipeline = (statusCounts.applied || 0)
            + (statusCounts.application_stage || 0)
            + (statusCounts.hr_shortlisting || 0)
            + (statusCounts.interviewing || 0)
            + (statusCounts.in_progress || 0)
            + (statusCounts.shortlisted || 0) > 0;
          const selectedPlaced = (statusCounts.selected || 0) > 0 || job.status === 'filled';
          const deadlinePassed = job.applicationDeadline && new Date(job.applicationDeadline) < now;
          const hrPending = deadlinePassed && isActiveJob && (statusCounts.hr_shortlisting || 0) === 0;
          const noUpdate7 = isActiveJob && new Date(job.updatedAt || 0) <= stale7Cutoff;
          const noUpdate14 = isActiveJob && new Date(job.updatedAt || 0) <= stale14Cutoff;

          switch (summaryFilter) {
            case 'active':
            case 'totalPositions':
              return isActiveJob;
            case 'pipeline':
              return hasPipeline;
            case 'deadlineClosedHrPending':
              return hrPending;
            case 'noUpdate7Days':
              return noUpdate7;
            case 'noUpdate14Days':
              return noUpdate14;
            case 'selectedPlaced':
              return selectedPlaced;
            default:
              return true;
          }
        })
      : jobsWithCounts;

    const paginatedJobs = useSummaryFilter
      ? filteredJobs.slice((pageNum - 1) * limitNum, pageNum * limitNum)
      : jobsWithCounts;

    res.json({
      jobs: paginatedJobs,
      pagination: {
        current: pageNum,
        pages: useSummaryFilter ? Math.ceil(filteredJobs.length / limitNum) : Math.ceil(total / limitNum),
        total: useSummaryFilter ? filteredJobs.length : total
      }
    });
  } catch (error) {
    console.error('Get jobs error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get matching jobs for student with detailed match calculation
/**
 * @swagger
 * /api/jobs/matching:
 *   get:
 *     summary: Get skill-matched jobs for student
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Matched jobs with scores
 */
router.get('/matching', auth, authorize('student'), cacheMiddleware({ type: 'jobs', keyPrefix: 'jobs' }), async (req, res) => {
  try {
    const student = await User.findById(req.userId)
      .populate('studentProfile.skills.skill')
      .populate('campus');

    // Get pipeline settings to determine which jobs are visible to students
    const settings = await Settings.getSettings();
    const visibleStages = settings.jobPipelineStages
      .filter(stage => stage.visibleToStudents)
      .map(stage => stage.id);

    // Include legacy 'active' status for backward compatibility
    const studentVisibleStatuses = [...visibleStages, 'active'];

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    // Get all jobs visible to students that meet basic criteria
    const jobs = await Job.find({
      status: { $in: studentVisibleStatuses },
      applicationDeadline: { $gte: startOfToday },
      ...campusEligibilityFilter(student.campus?._id)
    })
      .populate('requiredSkills.skill')
      .populate('eligibility.campuses', 'name')
      .sort({ createdAt: -1 });

    // Get existing applications to exclude jobs the student has already applied to
    const Application = require('../models/Application');
    const existingApps = await Application.find({ student: req.userId }).select('job');
    const appliedJobIds = new Set(existingApps.map(a => a.job.toString()));

    // Calculate detailed match for each job and filter
    const jobsWithMatch = jobs
      .filter(job => !appliedJobIds.has(job._id.toString()))
      .map(job => {
        const matchDetails = calculateMatch(student, job, { schoolParents: settings.schoolParents });
        return {
          ...job.toObject(),
          matchDetails
        };
      })
      .filter(job => job.matchDetails.overallPercentage >= 60);

    // Sort by match percentage (highest first)
    jobsWithMatch.sort((a, b) => b.matchDetails.overallPercentage - a.matchDetails.overallPercentage);

    res.json(jobsWithMatch);
  } catch (error) {
    console.error('Get matching jobs error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get single job with match details for student
/**
 * @swagger
 * /api/jobs/{id}/match:
 *   get:
 *     summary: Get match score between student and a specific job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Match score and details
 *       404:
 *         description: Job not found
 */
router.get('/:id/match', auth, authorize('student'), async (req, res) => {
  try {
    const student = await User.findById(req.userId)
      .populate('studentProfile.skills.skill')
      .populate('campus');

    const job = await Job.findById(req.params.id)
      .populate('requiredSkills.skill')
      .populate('eligibility.campuses', 'name code')
      .populate('createdBy', 'firstName lastName email')
      .populate('coordinator', 'firstName lastName email')
      .populate('timeline.changedBy', 'firstName lastName');

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    const settings = await Settings.getSettings();
    const matchDetails = calculateMatch(student, job, { schoolParents: settings.schoolParents });

    // Run expiration check for any pending request past deadline
    await interestService.expirePastDeadlineInterestRequests(req.params.id);

    // Check if student has an existing interest request
    const existingInterest = await InterestRequest.findOne({
      student: req.userId,
      job: req.params.id
    });

    const isPastDeadline = job.applicationDeadline && new Date(job.applicationDeadline) < new Date();
    const resolvedStatus = (existingInterest && existingInterest.status === 'pending' && isPastDeadline)
      ? 'rejected'
      : existingInterest?.status;
    const resolvedReason = (existingInterest && existingInterest.status === 'pending' && isPastDeadline)
      ? (existingInterest.rejectionReason || 'PoC has not approved before deadline')
      : existingInterest?.rejectionReason;

    res.json({
      ...job.toObject(),
      matchDetails,
      interestRequest: existingInterest ? {
        status: resolvedStatus,
        rejectionReason: resolvedReason,
        reviewNotes: existingInterest.reviewNotes,
        createdAt: existingInterest.submittedAt || existingInterest.createdAt,
        attempts: (existingInterest.previousAttempts?.length || 0) + 1,
        // Student may submit again after a rejection or withdrawal while the job is still open
        canResubmit: interestService.RESUBMITTABLE_STATUSES.includes(resolvedStatus) && !isPastDeadline
      } : null
    });
  } catch (error) {
    console.error('Get job match error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get single job
/**
 * @swagger
 * /api/jobs/{id}:
 *   get:
 *     summary: Get job by ID
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job details
 *       403:
 *         description: Not eligible for this job
 *       404:
 *         description: Not found
 */
router.get('/:id', auth, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id)
      .populate('requiredSkills.skill')
      .populate('eligibility.campuses', 'name code')
      .populate('createdBy', 'firstName lastName');

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    let countMatchQuery = { job: job._id };

    if (req.user && req.user.role === 'campus_poc') {
      const campusIds = (req.user.managedCampuses || []).map(id => id.toString());
      if (req.user.campus) campusIds.push(req.user.campus.toString());
      const uniqueCampusIds = [...new Set(campusIds)];

      const campusStudents = await User.find({
        role: 'student',
        campus: { $in: uniqueCampusIds }
      }).select('_id');
      countMatchQuery.student = { $in: campusStudents.map(s => s._id) };
    }

    // Add application status counts
    const statusCounts = await Application.aggregate([
      { $match: countMatchQuery },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);

    const statusMap = Object.assign({
      applied: 0,
      shortlisted: 0,
      in_progress: 0,
      selected: 0,
      rejected: 0,
      interested: 0
    }, statusCounts.reduce((acc, curr) => {
      acc[curr._id] = curr.count;
      return acc;
    }, {}));

    const jobObj = job.toObject();

    // Students only see the announcements that were sent to them.
    if (req.user?.role === 'student' && Array.isArray(jobObj.timeline)
      && jobObj.timeline.some((event) => event.event === 'announcement')) {
      const received = await Notification.find({
        recipient: req.userId,
        type: 'job_announcement',
        'relatedEntity.id': job._id
      }).select('message metadata relatedEntity').lean();
      const receivedIds = new Set(received
        .map((notification) => notification.metadata?.announcementId?.toString())
        .filter(Boolean));
      const receivedLegacy = new Set(received.map((notification) => notification.message));
      jobObj.timeline = jobObj.timeline.filter((event) => {
        if (event.event !== 'announcement') return true;
        const id = event.metadata?.announcementId?.toString();
        return id ? receivedIds.has(id) : receivedLegacy.has(event.description);
      });
    }

    jobObj.statusCounts = statusMap;
    // applicationCount for backward compatibility with dashboard (exclude withdrawn status)
    jobObj.applicationCount = Object.keys(statusMap)
      .filter(key => key !== 'withdrawn')
      .reduce((a, key) => a + (statusMap[key] || 0), 0);
    jobObj.selectedCount = statusMap.selected || 0;

    res.json(jobObj);
  } catch (error) {
    console.error('Get job error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Fields the job form must never overwrite through POST / PUT. They are written by the server
// itself or by students (FAQ questions, timeline, status history, placement counts, Discord ids),
// so a coordinator saving an older copy of the form would otherwise erase newer data.
// Status changes still go through the status checks in the routes below.
const PROTECTED_JOB_FIELDS = [
  '_id', '__v', 'id',
  'createdBy', 'createdAt', 'updatedAt',
  'questions', 'timeline', 'statusHistory',
  'placementsCount',
  'discordThreadId', 'discordMessageId', 'discordThreads',
  'announcements',
  // Computed/attached by GET responses, not stored on the job
  'statusCounts', 'totalApplications', 'applicationCount', 'applicationsCount', 'matchDetails', 'closureOptions'
];

const stripProtectedJobFields = (body = {}) => {
  const clean = { ...body };
  PROTECTED_JOB_FIELDS.forEach((field) => { delete clean[field]; });
  return clean;
};

const isBlankText = (value) => !String(value ?? '').trim();

// Drop blank rows the form may send (empty custom requirement / bullet rows) so they don't fail
// schema validation, and default an empty max positions to 1.
const normalizeJobInput = (data) => {
  if (Array.isArray(data.customRequirements)) {
    data.customRequirements = data.customRequirements
      .filter((req) => req && !isBlankText(typeof req === 'string' ? req : req.requirement))
      .map((req) => (typeof req === 'string'
        ? { requirement: req.trim(), isMandatory: true }
        : { ...req, requirement: String(req.requirement).trim() }));
  }
  ['requirements', 'responsibilities'].forEach((field) => {
    if (Array.isArray(data[field])) {
      data[field] = data[field].filter((item) => !isBlankText(item)).map((item) => String(item).trim());
    }
  });
  if ('maxPositions' in data) {
    const positions = Number(data.maxPositions);
    data.maxPositions = Number.isFinite(positions) && positions >= 1 ? Math.floor(positions) : 1;
  }
  return data;
};

// Create job (Coordinators only)
/**
 * @swagger
 * /api/jobs:
 *   post:
 *     summary: Create a new job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title]
 *             properties:
 *               title:
 *                 type: string
 *               company:
 *                 type: object
 *               jobType:
 *                 type: string
 *               eligibility:
 *                 type: object
 *               status:
 *                 type: string
 *                 default: active
 *     responses:
 *       201:
 *         description: Job created
 *       400:
 *         description: Validation error
 */
router.post('/', auth, authorize('coordinator', 'manager'), [
  body('title').trim().notEmpty(),
  body('company.name').trim().notEmpty(),
  body('description').trim().notEmpty(),
  body('location').trim().notEmpty(),
  body('roleCategory').trim().notEmpty().withMessage('Role category is required'),
  body('applicationDeadline').isISO8601()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const jobData = normalizeJobInput({
      ...stripProtectedJobFields(req.body),
      createdBy: req.userId
    });

    if (jobData.status) {
      const validStatuses = await Settings.getValidStatuses();
      if (!validStatuses.includes(jobData.status)) {
        return res.status(400).json({
          message: `Invalid status. Valid statuses are: ${validStatuses.join(', ')}`
        });
      }
    }

    // If CEFR English is specified in eligibility, remove any duplicate 'English' skill from requiredSkills
    if (jobData.eligibility && (jobData.eligibility.englishSpeaking || jobData.eligibility.englishWriting) && Array.isArray(jobData.requiredSkills)) {
      const Skill = require('../models/Skill');
      // Determine which skill IDs correspond to 'English'
      const englishSkills = await Skill.find({ name: { $regex: '^English$', $options: 'i' } }).select('_id');
      const englishIds = englishSkills.map(s => s._id.toString());
      jobData.requiredSkills = jobData.requiredSkills.filter(rs => {
        const sid = rs.skill?._id || rs.skill;
        return !sid || !englishIds.includes(sid.toString());
      });
    }

    const job = new Job(jobData);
    await job.save();

    // Check if job status is visible to students (active or student-visible pipeline stage)
    const settings = await Settings.getSettings();
    const isVisibleToStudents = job.status === 'active' ||
      settings.jobPipelineStages.find(s => s.id === job.status)?.visibleToStudents;

    // Notify eligible students asynchronously so creating an open job does not
    // wait for notification fan-out or the Discord API.
    if (isVisibleToStudents) {
      const jobForBroadcast = job;
      const userForBroadcast = req.user;
      setImmediate(async () => {
        try {
          // Only students whose role interests fit the job are told.
          const eligibleStudents = await notifyStudentsOfNewJob(jobForBroadcast);

          const discordResult = await discordService.sendJobPosting(
            jobForBroadcast,
            userForBroadcast,
            eligibleStudents
          );
          console.log('Discord sendJobPosting result for job', jobForBroadcast._id, discordResult);
          if (discordResult?.error) {
            console.error('Discord job posting error for new job:', jobForBroadcast._id, discordResult.error);
          }
          if (discordResult?.messageId || discordResult?.threadId) {
            await Job.findByIdAndUpdate(jobForBroadcast._id, {
              ...(discordResult.messageId ? { discordMessageId: discordResult.messageId } : {}),
              ...(discordResult.threadId ? { discordThreadId: discordResult.threadId } : {})
            });
          }
        } catch (broadcastError) {
          console.error('Background job broadcast failed:', jobForBroadcast._id, broadcastError);
        }
      });
    }

    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);
    res.status(201).json({ message: 'Job created successfully', job });
  } catch (error) {
    console.error('Create job error:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message, error: error.message });
    }
    res.status(500).json({ message: 'Server error' });
  }
});

// Update job
/**
 * @swagger
 * /api/jobs/{id}:
 *   put:
 *     summary: Update a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *         description: Job updated
 *       404:
 *         description: Not found
 */
router.put('/:id', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    req.body = normalizeJobInput(stripProtectedJobFields(req.body));

    const previousStatus = job.status;
    if (req.body.status && req.body.status !== previousStatus) {
      const validStatuses = await Settings.getValidStatuses();
      if (!validStatuses.includes(req.body.status)) {
        return res.status(400).json({
          message: `Invalid status. Valid statuses are: ${validStatuses.join(', ')}`
        });
      }
    }
    const isClosingJob = req.body.status === CANCELLED_STATUS && previousStatus !== CANCELLED_STATUS;
    const closeReason = (req.body.notes || '').toString().trim();
    if (isClosingJob && !closeReason) {
      return res.status(400).json({
        message: 'A reason is required when cancelling a job. It is sent to the remaining applicants.'
      });
    }
    if (req.body.status) {
      const closureError = await closureStatusError(job, req.body.status);
      if (closureError) return res.status(400).json({ message: closureError });
    }
    const settings = await Settings.getSettings();
    const wasVisible = job.status === 'active' ||
      settings.jobPipelineStages.find(s => s.id === job.status)?.visibleToStudents;

    // If CEFR English specified, strip duplicate English skills from requiredSkills to avoid duplicates
    if (req.body.eligibility && (req.body.eligibility.englishSpeaking || req.body.eligibility.englishWriting) && Array.isArray(req.body.requiredSkills)) {
      const Skill = require('../models/Skill');
      const englishSkills = await Skill.find({ name: { $regex: '^English$', $options: 'i' } }).select('_id');
      const englishIds = englishSkills.map(s => s._id.toString());
      req.body.requiredSkills = req.body.requiredSkills.filter(rs => {
        const sid = rs.skill?._id || rs.skill;
        return !sid || !englishIds.includes(sid.toString());
      });
    }

    // Apply updates
    Object.assign(job, req.body);

    // Provide default fallbacks for older legacy job documents so validation passes
    job.roleCategory = job.roleCategory || 'Other';
    job.createdBy = job.createdBy || req.userId;
    if (!job.applicationDeadline) {
      job.applicationDeadline = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    }

    // If status changed, record in statusHistory and timeline
    if (req.body.status && req.body.status !== previousStatus) {
      job.statusHistory = job.statusHistory || [];
      job.statusHistory.push({
        status: req.body.status,
        changedAt: new Date(),
        changedBy: req.userId,
        notes: req.body.notes || 'Status updated'
      });

      job.timeline = job.timeline || [];
      job.timeline.push({
        event: 'status_changed',
        description: `Job status changed from ${previousStatus} to ${req.body.status}`,
        changedBy: req.userId,
        changedAt: new Date(),
        metadata: { from: previousStatus, to: req.body.status }
      });
    }

    await job.save();

    if (isClosingJob) {
      const activeApplications = await Application.find({
        job: job._id,
        status: { $nin: ['selected', 'rejected', 'withdrawn', 'closed'] }
      }).populate('student', '_id');
      const closedAt = new Date();

      for (const application of activeApplications) {
        application.status = 'rejected';
        application.statusComment = closeReason;
        application.feedback = closeReason;
        application.feedbackBy = req.userId;
        application.statusHistory = application.statusHistory || [];
        application.statusHistory.push({
          status: 'rejected',
          changedAt: closedAt,
          changedBy: req.userId,
          comment: closeReason
        });
        await application.save();
      }

      if (activeApplications.length > 0) {
        await Notification.insertMany(activeApplications
          .filter(application => application.student?._id)
          .map(application => ({
            recipient: application.student._id,
            type: 'application_update',
            title: `Application Rejected: ${job.title}`,
            message: closeReason,
            link: `/applications/${application._id}`,
            relatedEntity: { type: 'application', id: application._id }
          })));
      }
    }

    // A finished job's pending interest requests can't be approved any more: close them.
    if (req.body.status && req.body.status !== previousStatus) {
      await interestService.closeInterestRequestsForJob(job, { note: req.body.notes, changedBy: req.userId });
    }

    // Tell applicants the job moved (Interviews Ongoing, On Hold, Position Filled, ...).
    if (req.body.status && req.body.status !== previousStatus) {
      notifyApplicantsOfJobStatus(job, previousStatus, job.status, req.body.notes)
        .catch((e) => console.error('Error notifying applicants of job status:', job._id, e.message || e));
    }

    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);

    const isNowVisible = job.status === 'active' ||
      settings.jobPipelineStages.find(s => s.id === job.status)?.visibleToStudents;

    // Respond after the job is persisted. Notification and Discord fan-out can
    // involve many students and external network calls, so they must not block
    // the coordinator's status update.
    if (!wasVisible && isNowVisible) {
      const jobForBroadcast = job;
      const userForBroadcast = req.user;
      setImmediate(async () => {
        try {
          // Only students whose role interests fit the job are told.
          const eligibleStudents = await notifyStudentsOfNewJob(jobForBroadcast);

          const discordResult = await discordService.sendJobPosting(
            jobForBroadcast,
            userForBroadcast,
            eligibleStudents
          );
          console.log('Discord sendJobPosting result for job', jobForBroadcast._id, discordResult);
          if (discordResult?.error) {
            console.error('Discord job posting error for job update:', jobForBroadcast._id, discordResult.error);
          }
          if (discordResult?.messageId || discordResult?.threadId) {
            await Job.findByIdAndUpdate(jobForBroadcast._id, {
              ...(discordResult.messageId ? { discordMessageId: discordResult.messageId } : {}),
              ...(discordResult.threadId ? { discordThreadId: discordResult.threadId } : {})
            });
          }
        } catch (broadcastError) {
          console.error('Background job broadcast failed:', jobForBroadcast._id, broadcastError);
        }
      });
    }

    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);
    res.json({ message: 'Job updated successfully', job });
  } catch (error) {
    console.error('Update job error:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message, error: error.message });
    }
    res.status(500).json({ message: error.message || 'Server error' });
  }
});

// Bulk update applications for a job (set status, advance round, with optional general feedback)
/**
 * @swagger
 * /api/jobs/{id}/bulk-update:
 *   post:
 *     summary: Bulk-update application statuses for a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *               applicationIds:
 *                 type: array
 *                 items:
 *                   type: string
 *               status:
 *                 type: string
 *     responses:
 *       200:
 *         description: Applications updated
 *       404:
 *         description: Job not found
 */
router.post('/:id/bulk-update', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const jobId = req.params.id;
    const { applicationIds = [], action, status: requestedStatus, advanceBy = 1, generalFeedback, perApplicationFeedbacks = {} } = req.body;

    const job = await Job.findById(jobId);
    if (!job) return res.status(404).json({ message: 'Job not found' });

    if (!Array.isArray(applicationIds) || applicationIds.length === 0) {
      return res.status(400).json({ message: 'No applicationIds provided' });
    }

    // No status means "feedback only". 'filled' (a job stage) is stored as 'selected';
    // job-only stages (closed, on_hold, draft, ...) are refused.
    const hasStatus = action === 'set_status' && requestedStatus !== undefined && requestedStatus !== null && String(requestedStatus).trim() !== '';
    const status = hasStatus ? normalizeApplicationStatus(requestedStatus) : undefined;
    if (hasStatus && !status) {
      return res.status(400).json({ message: invalidStatusMessage(requestedStatus) });
    }

    // Final outcomes (selected, rejected, withdrawn) are left alone unless the caller explicitly
    // sends force: true, so ticking such a row in a bulk action does not move it back into the pipeline.
    const force = req.body.force === true;
    const feedbackFor = (appId) => (perApplicationFeedbacks && perApplicationFeedbacks[appId] ? perApplicationFeedbacks[appId] : generalFeedback);

    const validIds = applicationIds.filter(id => require('mongoose').Types.ObjectId.isValid(id));
    const loaded = await Application.find({ _id: { $in: validIds }, job: jobId }).populate('student', 'firstName lastName discord');
    const applicationsById = new Map(loaded.map(a => [a._id.toString(), a]));
    const isSkipped = (application) => (FINAL_APPLICATION_STATUSES.includes(application.status) || application.status === 'closed') && !force;

    // Validate the whole batch before saving anything, so a missing note does not leave it half applied.
    if (status && STATUSES_REQUIRING_NOTE.includes(status)) {
      const missingNote = loaded.filter(a => !isSkipped(a) && !(feedbackFor(a._id.toString()) || '').toString().trim());
      if (missingNote.length > 0) {
        return res.status(400).json({
          message: `A coordinator note is required when marking an application as ${status}. Missing for ${missingNote.length} application${missingNote.length !== 1 ? 's' : ''}; nothing was changed.`,
          missingNoteFor: missingNote.map(a => a._id)
        });
      }
    }

    let updated = 0;
    let skipped = 0;
    const affectedStudents = [];

    for (const appId of applicationIds) {
      const application = applicationsById.get(String(appId));
      if (!application) continue;

      if (isSkipped(application)) {
        skipped++;
        continue;
      }

      // Apply action
      if (action === 'set_status') {
        // If status provided, update it; otherwise we may only be adding feedback without changing status
        if (status) {
          const feedbackToApply = feedbackFor(appId);

          application.statusHistory = application.statusHistory || [];
          application.statusHistory.push({ status, changedAt: new Date(), changedBy: req.userId, comment: (feedbackToApply || '').toString().trim() });
          application.status = status;
          if (feedbackToApply) {
            application.statusComment = feedbackToApply;
          }
          // A rejection with a reason no longer needs one (see GET /applications/missing-reasons).
          if (status === 'rejected' && (feedbackToApply || '').toString().trim() && application.needsRejectionReason) {
            application.needsRejectionReason = undefined;
          }

          // If moving to in_progress/interviewing, handle round setting
          if ((status === 'in_progress' || status === 'interviewing') && req.body.targetRound !== undefined) {
            application.currentRound = parseInt(req.body.targetRound);

            // Ensure roundResults exists and has an entry for this round
            application.roundResults = application.roundResults || [];
            const existingRound = application.roundResults.find(r => r.round === application.currentRound);
            if (!existingRound) {
              application.roundResults.push({
                round: application.currentRound,
                roundName: req.body.roundName || `Round ${application.currentRound + 1}`,
                status: 'pending',
                evaluatedBy: req.userId,
                evaluatedAt: new Date()
              });
            }
          }
        }

        // Prefer per-application feedback when supplied, otherwise use section general feedback
        const feedbackToApply = perApplicationFeedbacks && perApplicationFeedbacks[appId] ? perApplicationFeedbacks[appId] : generalFeedback;
        if (feedbackToApply) {
          application.feedback = feedbackToApply;
          application.feedbackBy = req.userId;
        }
      } else if (action === 'advance_round') {
        // Legacy: Advance currentRound by `advanceBy` steps
        application.currentRound = (application.currentRound || 0) + parseInt(advanceBy || 1);
          application.statusHistory = application.statusHistory || [];
          application.statusHistory.push({ status: 'in_progress', changedAt: new Date(), changedBy: req.userId, comment: generalFeedback || '' });
          application.status = 'in_progress';
          if (generalFeedback) application.statusComment = generalFeedback;

        const feedbackToApply = perApplicationFeedbacks && perApplicationFeedbacks[appId] ? perApplicationFeedbacks[appId] : generalFeedback;
        if (feedbackToApply) {
          application.feedback = feedbackToApply;
          application.feedbackBy = req.userId;
        }

        application.roundResults = application.roundResults || [];
        application.roundResults.push({
          round: application.currentRound,
          roundName: req.body.roundName || `Round ${application.currentRound + 1}`,
          status: 'pending',
          evaluatedBy: req.userId,
          evaluatedAt: new Date()
        });
      } else {
        continue;
      }

      await application.save();
      await interestService.syncInterestRequestWithApplication(application, req.userId, perApplicationFeedbacks?.[appId] || generalFeedback);

      // If moving to selected/filled, also mark student as Placed
      if ((status === 'selected' || status === 'filled') && application.student?._id) {
        await User.findByIdAndUpdate(application.student._id, {
          'studentProfile.currentStatus': 'Placed'
        });
      }

      // Notify student about bulk change (wrapped in try-catch to isolate errors)
      try {
        if (application.student?._id) {
          const feedbackToUse = perApplicationFeedbacks && perApplicationFeedbacks[appId] ? perApplicationFeedbacks[appId] : generalFeedback;

          let notificationMsg = '';
          if (feedbackToUse) {
            notificationMsg = feedbackToUse;
          } else if (action === 'advance_round') {
            notificationMsg = `Your application for ${job.title} has moved forward to round ${application.currentRound + 1}.`;
          } else if (status) {
            notificationMsg = `Your application for ${job.title} has been updated to ${application.status}`;
          } else {
            notificationMsg = `New feedback has been added to your application for ${job.title}`;
          }

          await Notification.create({
            recipient: application.student._id,
            type: 'application_update',
            title: `Application Update: ${job.title}`,
            message: notificationMsg,
            link: `/applications/${application._id}`,
            relatedEntity: { type: 'application', id: application._id }
          });

          // Collect affected student info for summary / discord mentions
          affectedStudents.push({
            _id: application.student._id,
            firstName: application.student.firstName,
            lastName: application.student.lastName,
            discordUserId: application.student.discord?.userId || null
          });
        }
      } catch (notifErr) {
        console.error(`Failed to send notification for application ${appId}:`, notifErr.message);
        // Continue loop even if notification fails
      }

      updated++;
    }

    // Recalculate placementsCount for the job to be authoritative
    const placementsCount = await Application.countDocuments({ job: jobId, status: 'selected' });
    job.placementsCount = placementsCount;

    // If job is fully placed, set status to 'filled'
    const statusBeforeBulk = job.status;
    if (job.placementsCount >= (job.maxPositions || 1)) {
      job.status = 'filled';
      job.statusHistory = job.statusHistory || [];
      job.statusHistory.push({ status: 'filled', changedAt: new Date(), changedBy: req.userId, notes: 'Positions filled by bulk action' });
    }

    // Generate a natural language description for the timeline
    let journeyDescription = `Batch update performed on ${updated} applicant${updated !== 1 ? 's' : ''}`;
    if (action === 'set_status' && status) {
      journeyDescription = `${updated} applicant${updated !== 1 ? 's' : ''} moved to ${status.replace('_', ' ')}`;
    } else if (action === 'advance_round') {
      journeyDescription = `${updated} applicant${updated !== 1 ? 's' : ''} advanced to Round ${req.body.advanceBy || 1}`;
    }

    // Add a timeline event recording the bulk action
    job.timeline = job.timeline || [];
    job.timeline.push({
      event: 'custom',
      description: journeyDescription,
      changedBy: req.userId,
      changedAt: new Date(),
      metadata: {
        action,
        updated,
        status,
        targetRound: req.body.targetRound,
        roundName: req.body.roundName
      }
    });

    await job.save();

    if (job.status !== statusBeforeBulk) {
      await interestService.closeInterestRequestsForJob(job, { changedBy: req.userId });
      notifyApplicantsOfJobStatus(job, statusBeforeBulk, job.status, 'All positions have been filled.')
        .catch((e) => console.error('Error notifying applicants of job status:', job._id, e.message || e));
    }

    // Notify Discord (Summary) - wrapped in try-catch to avoid failing request on Discord errors
    if (updated > 0) {
      try {
        const discordAction = action === 'advance_round'
          ? `Moved forward to ${req.body.roundName || `Round ${(req.body.advanceBy || 1)}`}`
          : `Status: ${status}`;
        await discordService.sendBulkUpdate(
          job,
          updated,
          discordAction,
          req.user,
          affectedStudents
        );
      } catch (discordErr) {
        console.error('Discord bulk notification error:', discordErr.message || discordErr);
      }
    }

    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);
    // Students' cached application lists / stats / dashboards are stale after a bulk change.
    if (updated > 0) {
      try {
        const bulkStudentIds = await Application.find({ _id: { $in: applicationIds }, job: jobId }).distinct('student');
        await Promise.all(bulkStudentIds.map((studentId) => cacheService.invalidateApplicationCache(String(studentId))));
      } catch (cacheErr) {
        console.error('Bulk update student cache invalidation error:', cacheErr.message || cacheErr);
      }
    }
    res.json({ message: 'Bulk update completed', updated, skipped });
  } catch (error) {
    console.error('Bulk update error:', error);
    res.status(500).json({ message: error.message || 'Server error during bulk update' });
  }
});

// Delete job
/**
 * @swagger
 * /api/jobs/{id}:
 *   delete:
 *     summary: Delete a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job deleted
 *       404:
 *         description: Not found
 */
router.delete('/:id', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    await job.deleteOne();
    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);
    res.json({ message: 'Job deleted successfully' });
  } catch (error) {
    console.error('Delete job error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update job status (for Kanban drag-and-drop)
/**
 * @swagger
 * /api/jobs/{id}/status:
 *   patch:
 *     summary: Update job status
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *                 enum: [active, paused, closed, draft]
 *     responses:
 *       200:
 *         description: Status updated
 *       404:
 *         description: Not found
 */
router.patch('/:id/status', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const { status: newStatus, notes } = req.body;

    if (!newStatus) {
      return res.status(400).json({ message: 'Status is required' });
    }
    if (newStatus === CANCELLED_STATUS && !notes?.toString().trim()) {
      return res.status(400).json({
        message: 'A reason is required when cancelling a job. It is sent to the remaining applicants.'
      });
    }

    // Validate status against pipeline stages
    const validStatuses = await Settings.getValidStatuses();
    if (!validStatuses.includes(newStatus)) {
      return res.status(400).json({
        message: `Invalid status. Valid statuses are: ${validStatuses.join(', ')}`
      });
    }

    const job = await Job.findById(req.params.id);

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    const closureError = await closureStatusError(job, newStatus);
    if (closureError) return res.status(400).json({ message: closureError });

    const previousStatus = job.status;

    // Update status
    job.status = newStatus;

    // Add to status history
    job.statusHistory = job.statusHistory || [];
    job.statusHistory.push({
      status: newStatus,
      changedAt: new Date(),
      changedBy: req.userId,
      notes: notes || ''
    });

    await job.save();

    // Get pipeline settings to check if we should notify students
    const settings = await Settings.getSettings();
    const newStage = settings.jobPipelineStages.find(s => s.id === newStatus);
    const prevStage = settings.jobPipelineStages.find(s => s.id === previousStatus);

    // Notify students if job became visible (moved to a student-visible stage from non-visible)
    const wasVisible = prevStage?.visibleToStudents;
    const isNowVisible = newStage?.visibleToStudents;

    if (!wasVisible && isNowVisible && !isFinishedJobStatus(newStatus)) {
      try {
        // Only students whose role interests fit the job are told.
        await notifyStudentsOfNewJob(job);
      } catch (notifErr) {
        console.error('Error broadcasting job visibility notification:', notifErr.message || notifErr);
      }
    }

    // Cancelling a job rejects pending applications with the coordinator's reason.
    if (newStatus === CANCELLED_STATUS) {
      try {
        const excluded = ['selected', 'withdrawn', 'rejected', 'closed'];
        const affectedApplications = await Application.find({
          job: job._id,
          status: { $nin: excluded }
        }).select('_id student');
        await Application.updateMany(
          { _id: { $in: affectedApplications.map(application => application._id) } },
          {
            $set: {
              status: 'rejected',
              statusComment: notes.trim(),
              feedback: notes.trim(),
              feedbackBy: req.userId
            },
            $push: {
              statusHistory: {
                status: 'rejected',
                changedAt: new Date(),
                changedBy: req.userId,
                comment: notes.trim()
              }
            }
          }
        );

        const notifications = affectedApplications.map(a => ({
          recipient: a.student,
          type: 'application_closed',
          title: `Application closed for ${job.title}`,
          message: notes.trim(),
          link: `/applications/${a._id}`,
          relatedEntity: { type: 'job', id: job._id }
        }));

        if (notifications.length > 0) await Notification.insertMany(notifications);
      } catch (e) {
        console.error('Error closing applications for job:', job._id, e);
      }
    }

    // A finished job's pending interest requests can't be approved any more: close them.
    if (previousStatus !== newStatus) {
      await interestService.closeInterestRequestsForJob(job, { note: notes, changedBy: req.userId });
    }

    // Tell applicants the job moved (Interviews Ongoing, On Hold, Position Filled, ...).
    if (previousStatus !== newStatus) {
      notifyApplicantsOfJobStatus(job, previousStatus, newStatus, notes)
        .catch((e) => console.error('Error notifying applicants of job status:', job._id, e.message || e));
    }

    // Populate job for response
    await job.populate('requiredSkills.skill');
    await job.populate('eligibility.campuses', 'name');
    await job.populate('createdBy', 'firstName lastName');

    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);

    res.json({
      message: 'Job status updated successfully',
      job,
      previousStatus,
      newStatus
    });
  } catch (error) {
    console.error('Update job status error:', error);
    res.status(500).json({ message: error.message || 'Server error' });
  }
});

// Manual broadcast to Discord
/**
 * @swagger
 * /api/jobs/{id}/broadcast:
 *   post:
 *     summary: Broadcast job to Discord/notification channels
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Broadcast sent
 *       404:
 *         description: Not found
 */
router.post('/:id/broadcast', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const job = await Job.findById(req.params.id).populate('coordinator createdBy');
    if (!job) return res.status(404).json({ message: 'Job not found' });

    // Use coordinator if assigned, otherwise creator
    const sender = job.coordinator || job.createdBy || req.user;

    const eligibleStudents = await User.find({
      role: 'student',
      isActive: true,
      campus: job.eligibility.campuses?.length > 0
        ? { $in: job.eligibility.campuses }
        : { $exists: true }
    });

    const discordResult = await discordService.sendJobPosting(job, sender, eligibleStudents);

    if (discordResult) {
      if (discordResult.messageId) job.discordMessageId = discordResult.messageId;
      if (discordResult.threadId) job.discordThreadId = discordResult.threadId;
      await job.save();
    }

    if (discordResult?.error) {
      console.error('Discord broadcast failed:', discordResult.error);
      return res.status(500).json({
        success: false,
        message: 'Failed to broadcast job to Discord',
        discordResult
      });
    }

    res.json({ success: true, message: 'Job broadcasted to Discord successfully', discordResult });
  } catch (error) {
    console.error('Broadcast error:', error);
    res.status(500).json({ message: 'Failed to broadcast job' });
  }
});

const getMessageRecipients = async (jobId) => Application.find({
  job: jobId,
  status: { $nin: ['rejected', 'withdrawn'] }
})
  .populate({
    path: 'student',
    select: 'firstName lastName campus discord',
    populate: { path: 'campus', select: 'name code discordChannelId' }
  })
  .sort({ updatedAt: -1 })
  .lean();

router.get('/:id/message-recipients', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const job = await Job.findById(req.params.id).select('_id');
    if (!job) return res.status(404).json({ message: 'Job not found' });

    const applications = await getMessageRecipients(job._id);
    const recipients = applications
      .filter((application) => application.student)
      .map((application) => ({
        applicationId: application._id,
        studentId: application.student._id,
        name: `${application.student.firstName} ${application.student.lastName}`.trim(),
        status: application.status,
        campus: application.student.campus?.name || 'No campus',
        discordConfigured: !!application.student.discord?.userId
      }));

    res.json({ recipients });
  } catch (error) {
    console.error('Get job message recipients error:', error);
    res.status(500).json({ message: 'Failed to load message recipients' });
  }
});

// How long a coordinator message waits for Discord before answering (dashboards are saved first).
const DISCORD_SEND_TIMEOUT_MS = Number(process.env.DISCORD_SEND_TIMEOUT_MS) || 20000;

router.post('/:id/send-message', auth, authorize('coordinator', 'manager'), [
  body('message').isString().trim().isLength({ min: 1, max: 1500 }).withMessage('Message must be between 1 and 1500 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const job = await Job.findById(req.params.id).select('title status company coordinator createdBy discordThreadId');
    if (!job) return res.status(404).json({ message: 'Job not found' });

    const applications = await getMessageRecipients(job._id);
    const students = applications.map((application) => application.student).filter(Boolean);

    const companyName = job.company?.name || 'Company';
    const announcedBy = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || 'Placement Team';
    const announcementRecipients = [
      ...new Set(
        applications
          .map((application) => application.student?._id?.toString())
          .filter(Boolean)
      )
    ];

    // Post to student dashboards first: it doesn't depend on Discord, so a slow or rate-limited
    // Discord can never leave the coordinator without a saved update.
    let announcementSaved = true;
    const announcementId = newAnnouncementId();
    try {
      if (announcementRecipients.length > 0) {
        await Notification.insertMany(announcementRecipients.map((studentId) => ({
          recipient: studentId,
          type: 'job_announcement',
          title: `${companyName}: ${job.title}`,
          message: req.body.message.trim(),
          link: `/student/jobs/${job._id}`,
          relatedEntity: { type: 'job', id: job._id },
          metadata: {
            announcementId,
            companyName,
            jobTitle: job.title,
            jobStatus: job.status,
            announcedBy
          }
        })));
      }
    } catch (notificationError) {
      console.error('Failed to save student job announcement:', notificationError);
      announcementSaved = false;
    }

    // Discord gets a time limit. Without one, a slow or rate-limited Discord kept this request open
    // and the coordinator's pop-up stuck on "Sending..." with nothing saved.
    let result;
    let discordTimedOut = false;
    let discordTimer;
    try {
      result = await Promise.race([
        discordService.sendCoordinatorMessage(job, req.user, students, req.body.message.trim()),
        new Promise((resolve) => {
          discordTimer = setTimeout(() => {
            discordTimedOut = true;
            resolve({ error: 'Discord did not respond in time', deliveries: [] });
          }, DISCORD_SEND_TIMEOUT_MS);
        })
      ]);
    } finally {
      clearTimeout(discordTimer);
    }
    if (discordTimedOut) console.error(`Send job message: Discord did not respond within ${DISCORD_SEND_TIMEOUT_MS} ms for job ${job._id}`);
    const discordFailed = Boolean(result.error && result.deliveries.length === 0);

    if (discordFailed && !announcementSaved) {
      return res.status(502).json({ message: 'Unable to send Discord message or save the student announcement', discord: result });
    }

    // Record the announcement in the Job Journey so the timeline stays complete.
    try {
      await Job.updateOne({ _id: job._id }, {
        $push: {
          timeline: {
            event: 'announcement',
            description: req.body.message.trim(),
            changedBy: req.userId,
            changedAt: new Date(),
            metadata: {
              announcementId,
              announcedBy,
              recipientCount: announcementSaved ? announcementRecipients.length : 0
            }
          }
        }
      });
    } catch (timelineError) {
      console.error('Failed to add announcement to job timeline:', timelineError);
    }

    const failedDeliveries = result.deliveries.filter((delivery) => delivery.error);
    res.json({
      message: discordFailed
        ? 'Discord was unavailable; the update was posted to student dashboards only'
        : failedDeliveries.length > 0
          ? 'Message delivered to available Discord destinations'
          : 'Message sent to Discord',
      recipientCount: result.recipientCount,
      discordFailed,
      announcementSaved,
      announcementRecipientCount: announcementSaved ? announcementRecipients.length : 0,
      discordTimedOut,
      discord: result
    });
  } catch (error) {
    console.error('Send job Discord message error:', error);
    res.status(500).json({ message: 'Failed to send Discord message' });
  }
});

// === Interest Request Routes ===
// Rules live in services/interestRequestService.js.

const { OPEN_JOB_STATUSES } = interestService;

// Submit interest request (for students who cannot apply directly)
/**
 * @swagger
 * /api/jobs/{id}/interest:
 *   post:
 *     summary: Show interest in a job (student). Allowed again after a rejection or withdrawal.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason, resume]
 *             properties:
 *               reason:
 *                 type: string
 *                 minLength: 50
 *               acknowledgedGaps:
 *                 type: array
 *                 items:
 *                   type: string
 *               improvementPlan:
 *                 type: string
 *               resume:
 *                 type: string
 *                 description: Id or URL of one of the student's own resumes
 *               customResponses:
 *                 type: array
 *                 description: Answers to the job's custom requirements ({ requirement, response }); mandatory ones must be true, as for Apply
 *     responses:
 *       201:
 *         description: Interest request submitted
 *       409:
 *         description: A request was submitted at the same moment (returns the existing request)
 *       400:
 *         description: Not allowed (already pending/approved, job closed, resume missing, or can apply directly)
 */
router.post('/:id/interest', auth, authorize('student'), [
  body('reason').trim().isLength({ min: 50 }).withMessage('Please provide a detailed reason (at least 50 characters)'),
  body('acknowledgedGaps').optional().isArray(),
  body('improvementPlan').optional().trim(),
  body('resume').trim().notEmpty().withMessage('Please select the resume to send with your interest request')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
    }

    const { reason, acknowledgedGaps = [], improvementPlan = '', resume, customResponses } = req.body;
    const jobId = req.params.id;

    const job = await Job.findById(jobId).populate('requiredSkills.skill');
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }
    if (!OPEN_JOB_STATUSES.includes(job.status)) {
      return res.status(400).json({ message: 'This job is not accepting applications' });
    }
    if (job.applicationDeadline && new Date() > new Date(job.applicationDeadline)) {
      return res.status(400).json({ message: 'Application deadline has passed' });
    }

    // Mandatory custom requirements apply to interest too, so an approved interest can't skip them
    const customCheck = interestService.checkCustomResponses(job, customResponses);
    if (customCheck.error) {
      return res.status(400).json({ message: customCheck.error });
    }

    const student = await User.findById(req.userId)
      .populate('studentProfile.skills.skill')
      .populate('campus');

    // Campus and female-only rules can never be waived, not even by the Campus PoC
    const hardBlock = hardEligibilityBlock(student, job);
    if (hardBlock) {
      return res.status(403).json({ message: hardBlock.message, code: `not_eligible_${hardBlock.code}` });
    }

    const chosenResume = interestService.resolveStudentResume(student, resume);
    if (!chosenResume || !chosenResume.url) {
      return res.status(400).json({ message: 'The selected resume was not found in your profile. Please pick one of your uploaded resumes.' });
    }

    const settings = await Settings.getSettings();
    const matchDetails = calculateMatch(student, job, { schoolParents: settings.schoolParents });

    const studentReadiness = await StudentJobReadiness.findOne({ student: req.userId });
    const readinessRequirement = job.eligibility?.readinessRequirement || 'no';
    let meetsReadiness = true;
    if (readinessRequirement === 'yes') {
      meetsReadiness = !!studentReadiness && studentReadiness.readinessPercentage === 100;
    } else if (readinessRequirement === 'in_progress') {
      meetsReadiness = !!studentReadiness && studentReadiness.readinessPercentage >= 30;
    }

    // Interest is only for students who cannot apply directly
    if (matchDetails.overallPercentage >= 60 && meetsReadiness) {
      return res.status(400).json({
        message: 'You meet the requirements. Please apply directly instead of showing interest.'
      });
    }

    const existingRequest = await InterestRequest.findOne({ student: req.userId, job: jobId });
    if (existingRequest && !interestService.RESUBMITTABLE_STATUSES.includes(existingRequest.status)) {
      return res.status(400).json({
        message: existingRequest.status === 'approved'
          ? 'Your interest request for this job was already approved and your application is submitted.'
          : 'You already have a pending interest request for this job.'
      });
    }

    const existingApp = await Application.findOne({ student: req.userId, job: jobId });
    if (existingApp && !interestService.isReusableApplication(existingApp)) {
      return res.status(400).json({ message: 'You already have an application for this job' });
    }

    const now = new Date();
    const requestFields = {
      matchDetails: {
        overallPercentage: matchDetails.overallPercentage,
        skillMatch: matchDetails.breakdown.skills,
        eligibilityMatch: matchDetails.breakdown.eligibility.details,
        requirementsMatch: matchDetails.breakdown.requirements
      },
      reason,
      acknowledgedGaps,
      improvementPlan,
      resume: chosenResume.url,
      resumeSnapshot: chosenResume.snapshot,
      customResponses: customCheck.responses,
      status: 'pending',
      submittedAt: now
    };

    // 1) Save the request (new, or a fresh attempt on the old one, keeping the earlier attempt)
    let interestRequest;
    let previousState = null;
    const resubmitted = !!existingRequest;
    if (existingRequest) {
      previousState = existingRequest.toObject();
      existingRequest.previousAttempts.push({
        reason: existingRequest.reason,
        improvementPlan: existingRequest.improvementPlan,
        resume: existingRequest.resume,
        status: existingRequest.status,
        rejectionReason: existingRequest.rejectionReason,
        reviewNotes: existingRequest.reviewNotes,
        reviewedBy: existingRequest.reviewedBy,
        reviewedByName: existingRequest.reviewedByName,
        reviewedAt: existingRequest.reviewedAt,
        withdrawnAt: existingRequest.withdrawnAt,
        submittedAt: existingRequest.submittedAt || existingRequest.createdAt
      });
      Object.assign(existingRequest, requestFields, {
        reviewedBy: undefined,
        reviewedByName: undefined,
        reviewedAt: undefined,
        reviewNotes: undefined,
        rejectionReason: undefined,
        withdrawnAt: undefined,
        applicationCreated: null
      });
      interestRequest = await existingRequest.save();
    } else {
      try {
        interestRequest = await new InterestRequest({ student: req.userId, job: jobId, ...requestFields }).save();
      } catch (saveErr) {
        // Two submits at once (double tap, two devices): the other one already created the request
        if (saveErr?.code !== 11000) throw saveErr;
        const current = await InterestRequest.findOne({ student: req.userId, job: jobId });
        return res.status(409).json({
          message: current?.status === 'pending'
            ? 'Your interest request for this job was already submitted and is waiting for your Campus PoC.'
            : 'Your interest request for this job was already submitted.',
          interestRequest: interestService.toStudentInterestRequest(current)
        });
      }
    }

    // 2) Open the 'interested' application; undo step 1 if this fails so the two never disagree
    try {
      if (existingApp) {
        existingApp.applicationType = 'interest';
        existingApp.status = 'interested';
        existingApp.resume = chosenResume.url;
        existingApp.resumeSnapshot = chosenResume.snapshot;
        existingApp.customResponses = customCheck.responses;
        existingApp.feedback = '';
        existingApp.statusComment = '';
        existingApp.statusHistory.push({ status: 'interested', changedAt: now, changedBy: req.userId, comment: 'Interest request submitted again' });
        await existingApp.save();
      } else {
        await new Application({
          student: req.userId,
          job: jobId,
          resume: chosenResume.url,
          resumeSnapshot: chosenResume.snapshot,
          coverLetter: '',
          customResponses: customCheck.responses,
          applicationType: 'interest',
          status: 'interested',
          statusHistory: [{ status: 'interested', changedAt: now, changedBy: req.userId, comment: 'Interest request submitted' }]
        }).save();
      }
    } catch (appErr) {
      console.error('Submit interest: application save failed, undoing request:', appErr.message);
      if (previousState) {
        await InterestRequest.replaceOne({ _id: interestRequest._id }, previousState);
      } else {
        await InterestRequest.deleteOne({ _id: interestRequest._id });
      }
      return res.status(500).json({ message: 'Could not submit your interest request. Please try again.' });
    }

    await syncJobAnnouncementsSafely(req.userId, { jobIds: [jobId] });
    await cacheService.invalidateApplicationCache(req.userId);
    await invalidateCache(['cache:analytics:*']);

    try {
      await interestService.notifyPocsOfSubmission(interestRequest, student, job, { resubmitted });
    } catch (notifyErr) {
      console.error('Submit interest: PoC notification failed:', notifyErr.message);
    }
    discordService.sendInterestRequestNotification(interestRequest, student, job)
      .catch((err) => console.error('Interest request Discord notification error:', err.message));

    res.status(201).json({
      message: 'Interest request submitted successfully. Your Campus PoC will review it.',
      interestRequest: interestService.toStudentInterestRequest(interestRequest)
    });
  } catch (error) {
    console.error('Submit interest error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get ALL interest requests for Campus PoC (across all jobs)
/**
 * @swagger
 * /api/jobs/interest-requests/all:
 *   get:
 *     summary: Get all interest requests across jobs
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Interest requests list
 */
router.get('/interest-requests/all', auth, authorize('campus_poc', 'coordinator', 'manager'), async (req, res) => {
  try {
    await interestService.expirePastDeadlineInterestRequests();

    const { status, page = 1, limit = 20 } = req.query;
    let allowedStudentsQuery = {};

    // Campus PoC can only see requests from their campus students
    if (req.user.role === 'campus_poc') {
      const campusIds = (req.user.managedCampuses || []).map(id => id.toString());
      if (req.user.campus) campusIds.push(req.user.campus.toString());
      const uniqueCampusIds = [...new Set(campusIds)];

      const campusStudents = await User.find({
        role: 'student',
        campus: { $in: uniqueCampusIds }
      }).select('_id');
      allowedStudentsQuery.student = { $in: campusStudents.map(s => s._id) };
    }

    const query = { ...allowedStudentsQuery };
    if (status) query.status = status;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const total = await InterestRequest.countDocuments(query);

    const requests = await InterestRequest.find(query)
      .populate('student', 'firstName lastName email studentProfile.currentSchool studentProfile.enrollmentNumber')
      .populate('job', 'title company applicationDeadline application_stage')
      .populate('reviewedBy', 'firstName lastName')
      .populate('previousAttempts.reviewedBy', 'firstName lastName')
      .sort({ submittedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const countRows = await InterestRequest.aggregate([
      { $match: allowedStudentsQuery },
      { $group: { _id: '$status', n: { $sum: 1 } } }
    ]);
    const counts = { pending: 0, approved: 0, rejected: 0, withdrawn: 0 };
    countRows.forEach(row => { if (row._id in counts) counts[row._id] = row.n; });

    res.json({
      requests,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      counts
    });
  } catch (error) {
    console.error('Get all interest requests error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Review interest request (Campus PoC)
/**
 * @swagger
 * /api/jobs/interest-requests/{requestId}:
 *   patch:
 *     summary: Approve or reject a pending interest request. A rejection needs a reason.
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: requestId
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
 *                 enum: [approved, rejected]
 *               rejectionReason:
 *                 type: string
 *               reviewNotes:
 *                 type: string
 *     responses:
 *       200:
 *         description: Request updated
 *       400:
 *         description: Missing reason or deadline passed
 *       404:
 *         description: Not found
 *       409:
 *         description: Request is no longer pending
 */
router.patch('/interest-requests/:requestId', auth, authorize('campus_poc', 'coordinator', 'manager'), [
  body('status').isIn(['approved', 'rejected']),
  body('reviewNotes').optional().trim(),
  body('rejectionReason').optional().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ message: 'Status must be approved or rejected', errors: errors.array() });
    }

    const { status, reviewNotes = '', rejectionReason = '' } = req.body;
    if (status === 'rejected' && !rejectionReason) {
      return res.status(400).json({ message: 'Please give a reason for rejecting. The student will see it.' });
    }

    const request = await InterestRequest.findById(req.params.requestId)
      .populate('student')
      .populate('job');

    if (!request) {
      return res.status(404).json({ message: 'Interest request not found' });
    }
    if (request.status !== 'pending') {
      return res.status(409).json({ message: `This request was already ${request.status}. Only pending requests can be reviewed.` });
    }

    const isPastDeadline = request.job?.applicationDeadline && new Date(request.job.applicationDeadline) < new Date();
    if (isPastDeadline && status === 'approved') {
      return res.status(400).json({
        message: 'Cannot approve interest request: Job application deadline has already passed.'
      });
    }
    if (status === 'approved' && !OPEN_JOB_STATUSES.includes(request.job?.status)) {
      // Requests left pending on a job that already finished (before closing did this itself)
      await interestService.closeInterestRequestsForJob(request.job);
      return res.status(400).json({
        message: request.job?.status === 'on_hold'
          ? 'Cannot approve interest request: this job is on hold. You can approve it once the job reopens.'
          : 'Cannot approve interest request: this job is no longer accepting applications.'
      });
    }

    // Campus PoC can only review their campus students
    if (req.user.role === 'campus_poc') {
      const campusIds = (req.user.managedCampuses || []).map(id => id.toString());
      if (req.user.campus) campusIds.push(req.user.campus.toString());
      const uniqueCampusIds = [...new Set(campusIds)];

      if (!request.student?.campus || !uniqueCampusIds.includes(request.student.campus.toString())) {
        return res.status(403).json({ message: 'Not authorized to review this request' });
      }
    }

    // The student's application for this job, whatever its state. If staff already moved it on
    // (rejected, withdrawn, shortlisted, ...), approving would overwrite that: refuse, and bring the
    // request in step with the application instead of leaving it pending.
    const existingApp = await Application.findOne({ student: request.student._id, job: request.job._id });
    if (status === 'approved' && existingApp && existingApp.status !== 'interested') {
      await interestService.syncInterestRequestWithApplication(existingApp, null, existingApp.feedback || existingApp.statusComment);
      return res.status(409).json({
        message: `Cannot approve: the student's application for this job is already "${existingApp.status.replace(/_/g, ' ')}". The request has been updated to match; please refresh.`
      });
    }

    // Claim the request atomically so two reviewers cannot both decide it
    const now = new Date();
    const decision = {
      status,
      reviewedBy: req.userId,
      reviewedByName: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || req.user.email || 'Campus PoC',
      reviewedAt: now,
      reviewNotes,
      rejectionReason: status === 'rejected' ? rejectionReason : undefined
    };
    const claimed = await InterestRequest.findOneAndUpdate(
      { _id: request._id, status: 'pending' },
      { $set: decision },
      { new: true }
    );
    if (!claimed) {
      return res.status(409).json({ message: 'This request was just reviewed by someone else. Please refresh.' });
    }

    let applicationId = null;
    try {
      if (status === 'approved') {
        let app = existingApp;
        if (!app) {
          app = new Application({
            student: request.student._id,
            job: request.job._id,
            coverLetter: '',
            customResponses: request.customResponses || [],
            statusHistory: []
          });
        }
        if ((!app.customResponses || app.customResponses.length === 0) && request.customResponses?.length) {
          app.customResponses = request.customResponses;
        }
        app.applicationType = 'regular';
        app.status = 'applied';
        app.resume = request.resume || app.resume;
        if (request.resumeSnapshot?.url) app.resumeSnapshot = request.resumeSnapshot;
        app.statusHistory.push({
          status: 'applied',
          changedAt: now,
          changedBy: req.userId,
          comment: `Interest request approved by Campus PoC${reviewNotes ? `: ${reviewNotes}` : ''}`
        });
        await app.save();
        applicationId = app._id;
        await InterestRequest.updateOne({ _id: request._id }, { $set: { applicationCreated: app._id } });
      } else {
        await interestService.rejectInterestApplication({
          studentId: request.student._id,
          jobId: request.job._id,
          reason: rejectionReason,
          changedBy: req.userId,
          now
        });
      }
    } catch (err) {
      // Put the request back to pending so the PoC can retry, instead of leaving a decision with no application behind it
      console.error('Review interest request: application update failed, reverting:', err.message);
      await InterestRequest.updateOne(
        { _id: request._id },
        { $set: { status: 'pending' }, $unset: { reviewedBy: 1, reviewedByName: 1, reviewedAt: 1, reviewNotes: 1, rejectionReason: 1, applicationCreated: 1 } }
      );
      if (err?.code === 11000) {
        return res.status(409).json({ message: 'The student\'s application for this job changed while you were reviewing. The request is still pending; please refresh and try again.' });
      }
      return res.status(500).json({ message: 'Could not update the student\'s application. The request is still pending; please try again.' });
    }

    await syncJobAnnouncementsSafely(request.student._id, { jobIds: [request.job._id] });
    await cacheService.invalidateApplicationCache(request.student._id);
    await invalidateCache(['cache:jobs:*', 'cache:stats:*', 'cache:analytics:*']);

    try {
      if (status === 'approved') {
        await interestService.notifyStudentApproved(request, request.job, applicationId);
        await interestService.notifyCoordinatorsOfApproval(request.student, request.job, applicationId);
      } else {
        await interestService.notifyStudentRejected(request, request.job, rejectionReason);
      }
    } catch (notifyErr) {
      console.error('Review interest request: notification failed:', notifyErr.message);
    }

    const updated = await InterestRequest.findById(request._id).populate('reviewedBy', 'firstName lastName');
    res.json({
      message: `Interest request ${status}`,
      request: updated
    });
  } catch (error) {
    console.error('Review interest request error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// === FAQ Routes ===

// Get questions for a job
/**
 * @swagger
 * /api/jobs/{id}/questions:
 *   get:
 *     summary: Get Q&A for a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Job questions list
 */
router.get('/:id/questions', auth, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id)
      .populate('questions.askedBy', 'firstName lastName')
      .populate('questions.answeredBy', 'firstName lastName');

    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    // For students, only return public questions with answers
    const questions = req.user.role === 'student'
      ? job.questions.filter(q => q.isPublic && q.answer)
      : job.questions;

    res.json(questions);
  } catch (error) {
    console.error('Get questions error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Ask a question (Students only)
/**
 * @swagger
 * /api/jobs/{id}/questions:
 *   post:
 *     summary: Ask a question about a job (student)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text:
 *                 type: string
 *     responses:
 *       201:
 *         description: Question submitted
 */
router.post('/:id/questions', auth, authorize('student'), [
  body('question').trim().isLength({ min: 10 }).withMessage('Question must be at least 10 characters')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    job.questions.push({
      question: req.body.question,
      askedBy: req.userId,
      askedAt: new Date()
    });

    await job.save();

    // Notify coordinators about new question
    const coordinators = await User.find({ role: 'coordinator', isActive: true });
    const notifications = coordinators.map(coordinator => ({
      recipient: coordinator._id,
      type: 'job_question',
      title: 'New Question on Job',
      message: `A student has asked a question on ${job.title} at ${job.company.name}`,
      link: `/coordinator/jobs/${job._id}`,
      relatedEntity: { type: 'job', id: job._id }
    }));

    if (notifications.length > 0) {
      await Notification.insertMany(notifications);
    }

    res.status(201).json({ message: 'Question submitted successfully' });
  } catch (error) {
    console.error('Ask question error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Answer a question (Coordinators/Managers only)
/**
 * @swagger
 * /api/jobs/{id}/questions/{questionId}:
 *   patch:
 *     summary: Answer a question (coordinator/manager)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: questionId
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
 *               answer:
 *                 type: string
 *               isVisible:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Question answered
 *       404:
 *         description: Not found
 */
router.patch('/:id/questions/:questionId', auth, authorize('coordinator', 'manager'), [
  body('answer').trim().notEmpty().withMessage('Answer is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    const question = job.questions.id(req.params.questionId);
    if (!question) {
      return res.status(404).json({ message: 'Question not found' });
    }

    question.answer = req.body.answer;
    question.answeredBy = req.userId;
    question.answeredAt = new Date();
    question.isPublic = req.body.isPublic !== false; // Default to public

    await job.save();

    // Notify the student who asked
    if (question.askedBy) {
      const notification = new Notification({
        recipient: question.askedBy,
        type: 'question_answered',
        title: 'Your Question Was Answered',
        message: `Your question about ${job.title} has been answered`,
        link: `/student/jobs/${job._id}`,
        relatedEntity: { type: 'job', id: job._id }
      });
      await notification.save();
    }

    res.json({ message: 'Question answered successfully', question });
  } catch (error) {
    console.error('Answer question error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// === Job Timeline/Journey Routes ===

// Add timeline event
/**
 * @swagger
 * /api/jobs/{id}/timeline:
 *   post:
 *     summary: Add a timeline event to a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *               event:
 *                 type: string
 *               date:
 *                 type: string
 *                 format: date
 *     responses:
 *       200:
 *         description: Timeline event added
 *       404:
 *         description: Not found
 */
router.post('/:id/timeline', auth, authorize('coordinator', 'manager'), [
  body('event').isIn(['created', 'status_changed', 'deadline_extended', 'positions_updated', 'coordinator_assigned', 'custom']),
  body('description').trim().notEmpty()
], async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    job.timeline.push({
      event: req.body.event,
      description: req.body.description,
      changedBy: req.userId,
      changedAt: new Date(),
      metadata: req.body.metadata || {}
    });

    await job.save();

    res.json({ message: 'Timeline event added', timeline: job.timeline });
  } catch (error) {
    console.error('Add timeline event error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Update expected update date
/**
 * @swagger
 * /api/jobs/{id}/expected-update:
 *   patch:
 *     summary: Set expected next update date for a job
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *               expectedUpdateDate:
 *                 type: string
 *                 format: date
 *     responses:
 *       200:
 *         description: Expected update date set
 */
router.patch('/:id/expected-update', auth, authorize('coordinator', 'manager'), [
  body('expectedUpdateDate').optional().isISO8601(),
  body('expectedUpdateNote').optional().trim()
], async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    job.expectedUpdateDate = req.body.expectedUpdateDate || null;
    job.expectedUpdateNote = req.body.expectedUpdateNote || '';

    // Add to timeline
    job.timeline.push({
      event: 'custom',
      description: `Expected update date set: ${req.body.expectedUpdateDate ? formatDisplayDate(req.body.expectedUpdateDate) : 'Cleared'}`,
      changedBy: req.userId,
      changedAt: new Date()
    });

    await job.save();

    res.json({ message: 'Expected update date updated', job });
  } catch (error) {
    console.error('Update expected update error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Assign coordinator to job
/**
 * @swagger
 * /api/jobs/{id}/coordinator:
 *   patch:
 *     summary: Reassign job coordinator (manager only)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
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
 *               coordinatorId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Coordinator reassigned
 *       404:
 *         description: Not found
 */
router.patch('/:id/coordinator', auth, authorize('manager'), [
  body('coordinatorId').notEmpty()
], async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    const coordinator = await User.findOne({ _id: req.body.coordinatorId, role: 'coordinator' });
    if (!coordinator) {
      return res.status(404).json({ message: 'Coordinator not found' });
    }

    job.coordinator = coordinator._id;

    // Add to timeline
    job.timeline.push({
      event: 'coordinator_assigned',
      description: `${coordinator.firstName} ${coordinator.lastName} assigned as job coordinator`,
      changedBy: req.userId,
      changedAt: new Date(),
      metadata: { coordinatorId: coordinator._id }
    });

    await job.save();

    // Notify coordinator
    const notification = new Notification({
      recipient: coordinator._id,
      type: 'job_assigned',
      title: 'Job Assigned to You',
      message: `You have been assigned as coordinator for ${job.title} at ${job.company.name}`,
      link: `/coordinator/jobs/${job._id}`,
      relatedEntity: { type: 'job', id: job._id }
    });
    await notification.save();

    res.json({ message: 'Coordinator assigned successfully', job });
  } catch (error) {
    console.error('Assign coordinator error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Coordinator/manager summary stats for the job management page
/**
 * @swagger
 * /api/jobs/stats/summary:
 *   get:
 *     summary: Get job summary stats for the job management page
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *         description: Filter by job status
 *       - in: query
 *         name: company
 *         schema:
 *           type: string
 *         description: Filter by company name
 *       - in: query
 *         name: jobType
 *         schema:
 *           type: string
 *         description: Filter by one or more job types (comma-separated)
 *       - in: query
 *         name: campus
 *         schema:
 *           type: string
 *         description: Filter by campus id
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search by title, company, location, role, or description
 *       - in: query
 *         name: roleCategory
 *         schema:
 *           type: string
 *         description: Filter by role category
 *       - in: query
 *         name: coordinator
 *         schema:
 *           type: string
 *         description: Filter by coordinator id
 *       - in: query
 *         name: myLeads
 *         schema:
 *           type: boolean
 *         description: Limit results to the current coordinator's leads
 *       - in: query
 *         name: refresh
 *         schema:
 *           type: boolean
 *         description: Bypass Redis cache and recompute the summary once, then cache the refreshed result
 *     responses:
 *       200:
 *         description: Job summary statistics
 */
router.get('/stats/summary', auth, authorize('coordinator', 'manager'), cacheMiddleware({ type: 'jobs', keyPrefix: 'jobs' }), async (req, res) => {
  try {
    const {
      status, company, jobType, campus, search,
      roleCategory, coordinator, myLeads
    } = req.query;

    let query = {};

    if (status) query.status = status;
    if (company) query['company.name'] = { $regex: escapeRegex(company), $options: 'i' };

    if (jobType) {
      const jobTypes = jobType.split(',').map(t => t.trim());
      query.jobType = jobTypes.length > 1 ? { $in: jobTypes } : jobType;
    }

    if (campus) query['eligibility.campuses'] = campus;
    if (myLeads === 'true' && req.user) query.coordinator = req.userId;
    if (coordinator) query.coordinator = coordinator;
    if (roleCategory) query.roleCategory = roleCategory;

    if (search) {
      const searchOr = [
        { title: { $regex: escapeRegex(search), $options: 'i' } },
        { 'company.name': { $regex: escapeRegex(search), $options: 'i' } },
        { location: { $regex: escapeRegex(search), $options: 'i' } },
        { roleCategory: { $regex: escapeRegex(search), $options: 'i' } },
        { description: { $regex: escapeRegex(search), $options: 'i' } }
      ];

      if (query.$and || query.$or) {
        if (!query.$and) {
          const existingOr = query.$or;
          delete query.$or;
          query.$and = [{ $or: existingOr }];
        }
        query.$and.push({ $or: searchOr });
      } else {
        query.$or = searchOr;
      }
    }

    const stale7Cutoff = new Date();
    stale7Cutoff.setDate(stale7Cutoff.getDate() - 7);
    const stale14Cutoff = new Date();
    stale14Cutoff.setDate(stale14Cutoff.getDate() - 14);

    const jobs = await Job.find(query)
      .select('_id status applicationDeadline updatedAt maxPositions')
      .lean();

    const jobIds = jobs.map(job => job._id);
    const applicationStatusCounts = {};
    if (jobIds.length > 0) {
      const appAgg = await Application.aggregate([
        { $match: { job: { $in: jobIds } } },
        { $group: { _id: { job: '$job', status: '$status' }, count: { $sum: 1 } } }
      ]);

      appAgg.forEach(row => {
        const jobId = row._id.job.toString();
        applicationStatusCounts[jobId] = applicationStatusCounts[jobId] || {};
        applicationStatusCounts[jobId][row._id.status] = row.count;
      });
    }

    const applicationPipelineStatuses = new Set(['applied', 'application_stage', 'hr_shortlisting', 'interviewing', 'in_progress', 'shortlisted']);
    const placementStatuses = new Set(['selected', 'filled']);

    const pipelineApplications = Object.values(applicationStatusCounts)
      .reduce((sum, statusCounts) => sum + Object.entries(statusCounts)
        .filter(([statusKey]) => applicationPipelineStatuses.has(statusKey))
        .reduce((innerSum, [, count]) => innerSum + count, 0), 0);

    const selectedPlaced = Object.values(applicationStatusCounts)
      .reduce((sum, statusCounts) => sum + Object.entries(statusCounts)
        .filter(([statusKey]) => placementStatuses.has(statusKey))
        .reduce((innerSum, [, count]) => innerSum + count, 0), 0);

    const deadlineClosedHrPending = jobs.filter(job => {
      const deadlinePassed = job.applicationDeadline && new Date(job.applicationDeadline) < new Date();
      const isOpenPipeline = !isFinishedJobStatus(job.status);
      const hrShortlistingCount = applicationStatusCounts[job._id.toString()]?.hr_shortlisting || 0;
      return deadlinePassed && isOpenPipeline && hrShortlistingCount === 0;
    }).length;

    const totalJobs = jobs.length;
    const isLiveJob = (job) => job.status !== 'draft' && !isFinishedJobStatus(job.status);
    const activeJobs = jobs.filter(isLiveJob).length;
    const totalPositions = jobs.filter(isLiveJob).reduce((sum, job) => sum + (job.maxPositions || 0), 0);
    const noUpdate7Days = jobs.filter(job => isLiveJob(job) && new Date(job.updatedAt || 0) <= stale7Cutoff).length;
    const noUpdate14Days = jobs.filter(job => isLiveJob(job) && new Date(job.updatedAt || 0) <= stale14Cutoff).length;

    res.json({
      totalJobs,
      activeJobs,
      totalPositions,
      noUpdate7Days,
      noUpdate14Days,
      pipelineApplications,
      selectedPlaced,
      deadlineClosedHrPending
    });
  } catch (error) {
    console.error('Get job summary stats error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get coordinators with their job counts (for Manager dashboard)
/**
 * @swagger
 * /api/jobs/stats/coordinator-jobs:
 *   get:
 *     summary: Get job stats by coordinator (manager only)
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Coordinator job stats
 */
router.get('/stats/coordinator-jobs', auth, authorize('manager'), async (req, res) => {
  try {
    const coordinatorStats = await Job.aggregate([
      { $match: { coordinator: { $exists: true, $ne: null } } },
      {
        $group: {
          _id: '$coordinator',
          totalJobs: { $sum: 1 },
          activeJobs: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          closedJobs: { $sum: { $cond: [{ $in: ['$status', FINISHED_JOB_STATUSES] }, 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'coordinator'
        }
      },
      { $unwind: '$coordinator' },
      {
        $project: {
          _id: 1,
          coordinatorName: { $concat: ['$coordinator.firstName', ' ', '$coordinator.lastName'] },
          coordinatorEmail: '$coordinator.email',
          totalJobs: 1,
          activeJobs: 1,
          closedJobs: 1
        }
      }
    ]);

    res.json(coordinatorStats);
  } catch (error) {
    console.error('Get coordinator stats error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Export job applications with field selection
/**
 * @swagger
 * /api/jobs/{id}/export:
 *   post:
 *     summary: Export job applications data
 *     tags: [Jobs]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fields:
 *                 type: array
 *                 items:
 *                   type: string
 *               format:
 *                 type: string
 *                 enum: [csv, xls]
 *     responses:
 *       200:
 *         description: Export file download
 */
router.post('/:id/export', auth, authorize('coordinator', 'manager'), async (req, res) => {
  try {
    const { id } = req.params;
    const { fields, format = 'csv' } = req.body;
    const Application = require('../models/Application');
    const { JobReadinessConfig, StudentJobReadiness } = require('../models/JobReadiness');

    // Check if job exists
    const job = await Job.findById(id);
    if (!job) {
      return res.status(404).json({ message: 'Job not found' });
    }

    // Get applications for this job with comprehensive population
    const rawApplications = await Application.find({ job: id })
      .populate({
        path: 'student',
        populate: [
          { path: 'campus', select: 'name code' },
          { path: 'studentProfile.skills.skill', select: 'name' }
        ]
      })
      .populate('job', 'title company.name location jobType salary customRequirements')
      .populate('feedbackBy', 'firstName lastName');

    // Filter out withdrawn applications if withdrawn before HR shortlisting
    const hrStages = ['hr_shortlisting', 'shortlisted', 'interviewing', 'in_progress', 'technical_round', 'selected', 'offered'];
    const applications = rawApplications.filter(app => {
      if (app.status !== 'withdrawn') return true;
      return app.statusHistory?.some(sh => hrStages.includes(sh.status?.toLowerCase())) ||
        (app.currentRound && app.currentRound > 0) ||
        (app.roundResults && app.roundResults.length > 0);
    });

    // Get job readiness data for students
    const studentIds = applications.map(app => app.student._id);

    // Get interest requests for these students for this job
    const interestRequests = await InterestRequest.find({
      student: { $in: studentIds },
      job: id
    });

    // Create interest request lookup
    const interestRequestLookup = {};
    interestRequests.forEach(ir => {
      interestRequestLookup[ir.student.toString()] = ir;
    });

    // Helper to determine Interest Request Status
    const getInterestRequestStatus = (app) => {
      const interestRequest = interestRequestLookup[app.student._id.toString()];
      if (!interestRequest) {
        return 'Standard Application';
      }

      // Check the status and rejection reason to determine the specific status
      if (interestRequest.status === 'approved') {
        return 'Approved';
      }

      if (interestRequest.status === 'pending') {
        return 'Pending';
      }

      if (interestRequest.status === 'withdrawn') {
        return 'Withdrawn by student';
      }

      if (interestRequest.status === 'rejected') {
        // Distinguish between manual PoC rejection and deadline-based rejection
        // Manual rejection has reviewedBy set
        // Deadline rejection has specific rejectionReason and no reviewedBy
        if (interestRequest.reviewedBy) {
          return `Rejected by PoC${interestRequest.rejectionReason ? `: ${interestRequest.rejectionReason}` : ''}`;
        }
        // No reviewer means it closed automatically at the deadline
        return 'Not approved by PoC (deadline passed)';
      }

      return 'Standard Application';
    };

    const jobReadinessData = await StudentJobReadiness.find({
      student: { $in: studentIds }
    }).populate('student', 'firstName lastName');

    // Create job readiness lookup
    const jobReadinessLookup = {};
    jobReadinessData.forEach(jrd => {
      jobReadinessLookup[jrd.student._id.toString()] = jrd;
    });

    // Helper for skill rating to labels
    const ratingToLevel = (rating) => {
      const num = parseInt(rating);
      if (num >= 4) return 'Expert';
      if (num >= 3) return 'Advanced';
      if (num >= 2) return 'Intermediate';
      if (num >= 1) return 'Basic';
      return '';
    };

    // Enhanced field mapping with all student data
    const fieldMap = {
      // 1. Basic Student Info
      studentName: (app) => `${app.student?.firstName || ''} ${app.student?.lastName || ''}`.trim(),
      email: (app) => app.student?.email || '',
      phone: (app) => app.student?.phone || '',
      gender: (app) => app.student?.gender || '',
      campus: (app) => app.student?.campus?.name || '',
      hometown: (app) => {
        const hometown = app.student?.studentProfile?.hometown;
        if (!hometown) return '';
        const parts = [hometown.village, hometown.district, hometown.state, hometown.pincode].filter(p => p);
        return parts.join(', ');
      },
      about: (app) => app.student?.studentProfile?.about || '',

      // 2. Navgurukul Education
      currentSchool: (app) => app.student?.studentProfile?.currentSchool || '',
      joiningDate: (app) => app.student?.studentProfile?.joiningDate ? formatDisplayDate(app.student.studentProfile.joiningDate) : '',
      currentModule: (app) => app.student?.studentProfile?.currentModule || '',
      attendance: (app) => app.student?.studentProfile?.attendancePercentage || '',

      // 3. Profile Links
      resume: (app) => {
        const profile = app.student?.studentProfile;
        const link = app.resume || profile?.resumeLink || '';
        if (link && (link.startsWith('http'))) return link;
        if (profile?.resume) {
          const baseUrl = process.env.VITE_API_URL ? process.env.VITE_API_URL.replace('/api', '') : '';
          return `${baseUrl}/${profile.resume}`.replace(/\/+/g, '/').replace(':/', '://');
        }
        return link || '';
      },
      github: (app) => app.student?.studentProfile?.github || '',
      portfolio: (app) => app.student?.studentProfile?.portfolio || '',
      linkedIn: (app) => app.student?.studentProfile?.linkedIn || '',

      // 4. Academic Background
      professionalExperience: (app) => app.student?.studentProfile?.professionalExperience || '',
      higherEducation: (app) => {
        const eduList = app.student?.studentProfile?.higherEducation || [];
        return eduList.map(edu =>
          `${edu.degree || 'Degree'} - ${edu.institution || 'N/A'} (${edu.startYear || '?'}-${edu.endYear || '?'})`
        ).join('; ');
      },
      tenthBoard: (app) => app.student?.studentProfile?.tenthGrade?.board || '',
      tenthPercentage: (app) => app.student?.studentProfile?.tenthGrade?.percentage || '',
      tenthPassingYear: (app) => app.student?.studentProfile?.tenthGrade?.passingYear || '',
      twelfthBoard: (app) => app.student?.studentProfile?.twelfthGrade?.board || '',
      twelfthPercentage: (app) => app.student?.studentProfile?.twelfthGrade?.percentage || '',
      twelfthPassingYear: (app) => app.student?.studentProfile?.twelfthGrade?.passingYear || '',

      // 5. Skills
      technicalSkills: (app) => {
        const skills = app.student?.studentProfile?.technicalSkills || [];
        return skills.map(s => `${s.skillName} - ${ratingToLevel(s.selfRating)}`).filter(s => !s.endsWith(' - ')).join('; ');
      },
      communication: (app) => {
        const skill = app.student?.studentProfile?.softSkills?.find(s => s.skillName?.toLowerCase().includes('communication'));
        return skill ? ratingToLevel(skill.selfRating) : '';
      },
      collaboration: (app) => {
        const skill = app.student?.studentProfile?.softSkills?.find(s => s.skillName?.toLowerCase().includes('collaboration'));
        return skill ? ratingToLevel(skill.selfRating) : '';
      },
      problemSolving: (app) => {
        const skill = app.student?.studentProfile?.softSkills?.find(s => s.skillName?.toLowerCase().includes('problem solving'));
        return skill ? ratingToLevel(skill.selfRating) : '';
      },
      languages: (app) => {
        const langs = app.student?.studentProfile?.languages || [];
        return langs.map(l => `${l.language} (S:${l.speaking}, W:${l.writing})`).join('; ');
      },
      courses: (app) => {
        const courses = app.student?.studentProfile?.courses || [];
        return courses.map(c => `${c.courseName} (${c.provider})`).join('; ');
      },

      // 6. Application Info & Rest
      jobTitle: (app) => app.job?.title || '',
      company: (app) => app.job?.company?.name || '',
      status: (app) => interestService.describeApplicationStatus(app),
      appliedDate: (app) => formatDisplayDate(app.createdAt),
      currentRound: (app) => app.currentRound || 0,
      feedback: (app) => app.feedback || '',
      expectedSalary: (app) => app.student?.studentProfile?.expectedSalary || '',
      jobReadinessStatus: (app) => {
        const jrd = jobReadinessLookup[app.student?._id?.toString()];
        return jrd?.status || 'Pending';
      },
      interestRequestStatus: (app) => getInterestRequestStatus(app)
    };

    // Priority fields that must always come first if selected
    const fixedPriority = [
      'studentName', 'campus', 'currentSchool',
      'resume', 'github', 'portfolio', 'linkedIn',
      'about'
    ];

    // Hybrid Sorting:
    // 1. Extract selected fields that are in the priority list (keep priority order)
    // 2. Extract remaining fields (keep user's selection order)
    const incomingFields = fields?.length > 0 ? fields : Object.keys(fieldMap);

    const prioritizedSelection = fixedPriority.filter(pk => incomingFields.includes(pk));
    const dynamicSelection = incomingFields.filter(ik => !fixedPriority.includes(ik));

    let selectedFields = [...prioritizedSelection, ...dynamicSelection];

    // Always include interestRequestStatus for CSV exports
    if (format === 'csv' && !selectedFields.includes('interestRequestStatus')) {
      selectedFields.push('interestRequestStatus');
    }

    const layout = req.body.layout || 'resume'; // 'resume' or 'table'

    // Handle different export formats
    if (format === 'pdf') {
      // Generate PDF export
      const PDFDocument = require('pdfkit');

      // Set response headers for PDF
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${job.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_applications_report.pdf"`);

      const doc = new PDFDocument({
        margin: 40,
        size: 'A4',
        layout: 'portrait',
        info: {
          Title: `Job Applications Report - ${job.title}`,
          Author: 'NavGurukul Placement Dashboard',
          Subject: `Applications for ${job.title} at ${job.company.name}`,
          Creator: 'NavGurukul Placement System'
        }
      });

      doc.pipe(res);

      const pageWidth = 595;
      const margin = 40;
      const contentWidth = pageWidth - (margin * 2);

      // 1. Cover Page - Job Information
      doc.fontSize(28).fillColor('#1e40af').font('Helvetica-Bold').text('NavGurukul', margin, 60);
      doc.fontSize(12).fillColor('#64748b').font('Helvetica').text('Placement Dashboard', margin, 95);

      doc.fontSize(24).fillColor('#0f172a').font('Helvetica-Bold').text('Job Applications Report', margin, 200, { align: 'center' });
      doc.moveTo(margin + 120, 240).lineTo(pageWidth - margin - 120, 240).strokeColor('#e2e8f0').lineWidth(2).stroke();

      let yPos = 300;
      doc.fontSize(14).fillColor('#1e40af').font('Helvetica-Bold').text('OFFICIAL JOB DETAILS', margin, yPos);
      yPos += 40;

      const jobSpecs = [
        ['POSITION', job.title],
        ['COMPANY', job.company.name],
        ['LOCATION', job.location],
        ['JOB TYPE', job.jobType.replace('_', ' ').toUpperCase()],
        ['TOTAL APPLICANTS', applications.length.toString()],
        ['DATE GENERATED', formatDisplayDate(new Date())]
      ];

      jobSpecs.forEach(([label, value]) => {
        doc.fontSize(9).fillColor('#64748b').font('Helvetica-Bold').text(label, margin, yPos);
        doc.fontSize(11).fillColor('#1e293b').font('Helvetica').text(value || '-', margin + 160, yPos);
        yPos += 30;
      });

      doc.fontSize(8).fillColor('#94a3b8').font('Helvetica')
        .text('© NavGurukul Foundation for Social Welfare', margin, doc.page.height - 60, { align: 'center', width: contentWidth });

      // 2. Student Profile Pages (1 Per Page)
      if (applications.length > 0) {
        const { drawPortfolioProfile } = require('../utils/pdfHelpers');

        applications.forEach((app, index) => {
          doc.addPage({ layout: 'portrait', margin: 40 });

          // Header on profile pages
          doc.fontSize(7).fillColor('#cbd5e1').font('Helvetica-Bold')
            .text(`APPLICANT ${index + 1} OF ${applications.length} | ${job.title.toUpperCase()}`, margin, 25);

          // Add interest request status to app object for PDF display
          app.interestRequestStatus = getInterestRequestStatus(app);

          drawPortfolioProfile(doc, app, margin, 55, contentWidth, doc.page.height - 110);

          // Footer
          doc.fontSize(7).fillColor('#94a3b8').font('Helvetica')
            .text('NAVURUKUL PLACEMENT SYSTEM', margin, doc.page.height - 35)
            .text(`Page ${index + 2}`, pageWidth - margin - 50, doc.page.height - 35, { align: 'right' });
        });
      }

      doc.end();
      return;
    }

    // Generate CSV (default)
    // Generate headers
    const headers = selectedFields.map(f => {
      // Convert camelCase to Title Case
      return f.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase()).trim();
    });

    // Generate rows
    const rows = applications.map(app =>
      selectedFields.map(field => {
        const value = fieldMap[field] ? fieldMap[field](app) : '';
        // Clean and escape CSV data
        const strValue = String(value).replace(/"/g, '""').replace(/[\r\n]/g, ' ').trim();
        return strValue.includes(',') || strValue.includes('"') || strValue.includes('\n')
          ? `"${strValue}"`
          : strValue;
      })
    );

    // Create CSV
    const csv = [headers.join(','), ...rows.map(row => row.join(','))].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=${job.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_applications.csv`);
    res.send('\uFEFF' + csv); // Add BOM for Excel UTF-8 compatibility
  } catch (error) {
    console.error('Export job applications error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
