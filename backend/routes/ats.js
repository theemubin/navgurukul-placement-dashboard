const express = require('express');
const router = express.Router();
const { auth, authorize } = require('../middleware/auth');
const User = require('../models/User');
const ATSAnalysis = require('../models/ATSAnalysis');
const mongoose = require('mongoose');
const multer = require('multer');
const Job = require('../models/Job');
const Settings = require('../models/Settings');
const ResumeFeedback = require('../models/ResumeFeedback');
const ResumeCoachSession = require('../models/ResumeCoachSession');
const { analyzeResume, computeResumeHash } = require('../services/ats/atsService');
const { generateJdFeedback, computeSkillCoverage, LIMITS } = require('../services/ats/jdFeedback');
const { sendAIError } = require('../services/ats/geminiClient');
const { extractPdfText, resolveAIKeysForUser } = require('./utils');
const { resolveStudentResume, loadResumeText } = require('../services/ats/resumeSource');

const MAX_COVER_LETTER_BYTES = 3 * 1024 * 1024;
const coverLetterUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_COVER_LETTER_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '')) return cb(null, true);
    const err = new Error('Cover letter must be a PDF file');
    err.statusCode = 400;
    cb(err);
  }
});

/**
 * The resume tools run on the student's own Google AI key only (not the
 * organisation's shared keys). Returns the keys or sends the error response.
 */
async function getStudentAIKeys(userId, res) {
  const runtime = await resolveAIKeysForUser(userId);
  if (!runtime.aiEnabled) {
    res.status(403).json({ code: 'AI_DISABLED', message: 'AI features are turned off by your placement team.' });
    return null;
  }
  if (!runtime.userKeys || runtime.userKeys.length === 0) {
    res.status(428).json({ code: 'AI_KEY_REQUIRED', message: 'Add your Google AI key to use this feature.' });
    return null;
  }
  return runtime.userKeys;
}

/**
 * Jobs a student is allowed to see (same stage, campus and house rules as the
 * jobs list), past deadlines included so they can review older openings too.
 */
async function buildStudentJobQuery(user) {
  const settings = await Settings.getSettings();
  const visibleStages = (settings.jobPipelineStages || [])
    .filter((stage) => stage.visibleToStudents)
    .map((stage) => stage.id);
  const and = [{ status: { $in: [...visibleStages, 'active'] } }];

  if (user.campus) {
    and.push({ $or: [{ 'eligibility.campuses': { $size: 0 } }, { 'eligibility.campuses': user.campus }] });
  }
  const house = user.studentProfile?.houseName;
  and.push({ $or: [{ 'eligibility.houses': { $size: 0 } }, ...(house ? [{ 'eligibility.houses': house }] : [])] });
  return { $and: and };
}

function buildJobDescription(job) {
  const lines = [];
  lines.push(`Title: ${job.title}`);
  if (job.company?.name) lines.push(`Company: ${job.company.name}`);
  if (job.roleCategory) lines.push(`Role category: ${job.roleCategory}`);
  if (job.jobType) lines.push(`Job type: ${String(job.jobType).replace(/_/g, ' ')}`);
  if (job.location) lines.push(`Location: ${job.location}`);
  if (job.description) lines.push('', 'Description:', job.description);
  if (job.responsibilities?.length) lines.push('', 'Responsibilities:', ...job.responsibilities.map((r) => `- ${r}`));
  if (job.requirements?.length) lines.push('', 'Requirements:', ...job.requirements.map((r) => `- ${r}`));
  const skills = (job.requiredSkills || []).map((s) => s.skill?.name).filter(Boolean);
  if (skills.length) lines.push('', `Required skills: ${skills.join(', ')}`);
  return lines.join('\n');
}

function resumeLabel(resolved) {
  const item = resolved?.resumeItem;
  return item?.role || item?.fileName || 'Primary resume';
}

/**
 * @route POST /api/ats/analyze
 * @desc ATS score for a resume, including a required AI review on the student's own key
 * @access Private (Student only)
 */
router.post('/analyze', auth, authorize('student'), async (req, res) => {
  try {
    const studentId = req.userId;
    const { resumeId = 'primary', forceRefresh = false } = req.body || {};

    const user = await User.findById(studentId);
    if (!user || user.role !== 'student') {
      return res.status(403).json({ message: 'Only authenticated students can run ATS resume analysis' });
    }

    // Check the key first so students are asked for it before we download anything.
    const aiKeys = await getStudentAIKeys(studentId, res);
    if (!aiKeys) return;

    const { resolved, rawText, resumeUrl } = await loadResumeText(user, resumeId);

    let outcome;
    try {
      outcome = await analyzeResume({
        studentId: user._id,
        resumeId: resolved.resumeId,
        rawText,
        metadata: {
          sourceUrl: resumeUrl,
          fileName: resolved.resumeItem?.fileName || 'resume.pdf',
          isAccessible: true
        },
        aiKeys,
        forceRefresh: !!forceRefresh,
        requireAI: true
      });
    } catch (aiError) {
      if (aiError.code && !aiError.statusCode) {
        console.warn('[ATS] AI review failed:', aiError.code, aiError.message);
        return sendAIError(res, aiError, 'AI review failed. Please try again.');
      }
      throw aiError;
    }
    const { isCached, analysis } = outcome;

    // Update user profile resumeAts summary for backward compatibility
    const atsSummaryObj = {
      overallScore: analysis.overallScore,
      qualityFlag: analysis.parserMetadata.qualityFlag,
      textLength: analysis.parserMetadata.textLength,
      status: 'ok',
      sourceUrl: resumeUrl,
      checkedAt: new Date(),
      breakdown: {
        keywordAlignment: analysis.categories.content.score,
        skillsRelevance: analysis.categories.skillEvidence.score,
        projectImpact: analysis.categories.experienceQuality.score,
        structureReadability: analysis.categories.sections.score,
        experienceStrength: analysis.categories.readability.score
      },
      strengths: analysis.suggestions.filter(s => s.priority === 'low').map(s => s.suggestion),
      gaps: analysis.issues.map(i => i.title),
      actionItems: analysis.suggestions.map(s => s.suggestion)
    };

    if (resolved.resumeItem) {
      resolved.resumeItem.resumeAts = atsSummaryObj;
    }
    if (!resolved.resumeItem || resolved.resumeItem.isPrimary) {
      user.studentProfile.resumeAts = atsSummaryObj;
    }
    user.markModified('studentProfile');
    await user.save();

    res.json({
      success: true,
      isCached,
      analysis
    });
  } catch (error) {
    console.error('[ATS Route] Analysis error:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      message: statusCode === 500 ? 'Server error during ATS resume analysis' : error.message
    });
  }
});

/**
 * @route GET /api/ats/jobs
 * @desc Recent jobs the student can see, for the "choose a posted job" picker
 * @access Private (Student only)
 */
router.get('/jobs', auth, authorize('student'), async (req, res) => {
  try {
    const query = await buildStudentJobQuery(req.user);
    const jobs = await Job.find(query)
      .select('title company.name location jobType applicationDeadline createdAt status')
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    res.json({
      success: true,
      jobs: jobs.map((job) => ({
        _id: job._id,
        title: job.title,
        companyName: job.company?.name || '',
        location: job.location || '',
        jobType: job.jobType || '',
        postedAt: job.createdAt,
        applicationDeadline: job.applicationDeadline || null,
        isOpen: !job.applicationDeadline || new Date(job.applicationDeadline) >= today
      }))
    });
  } catch (error) {
    console.error('[ATS Route] Fetch jobs error:', error);
    res.status(500).json({ message: 'Server error fetching jobs' });
  }
});

/**
 * @route POST /api/ats/feedback
 * @desc AI feedback on a resume (and optional cover letter) against a job description.
 *       multipart/form-data: resumeId, and either jobId or jdText;
 *       optional coverLetterText or coverLetterFile (PDF).
 * @access Private (Student only)
 */
router.post('/feedback', auth, authorize('student'), (req, res, next) => {
  coverLetterUpload.single('coverLetterFile')(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Cover letter PDF must be 3 MB or smaller.'
      : (err.statusCode ? err.message : 'Could not read the uploaded cover letter.');
    return res.status(400).json({ message });
  });
}, async (req, res) => {
  try {
    const studentId = req.userId;
    const resumeId = String(req.body?.resumeId || 'primary');
    const jobId = String(req.body?.jobId || '').trim();
    const pastedJd = String(req.body?.jdText || '').trim();
    const pastedCover = String(req.body?.coverLetterText || '').trim();

    if (!jobId && !pastedJd) {
      return res.status(400).json({ code: 'JD_REQUIRED', message: 'Paste a job description or choose a posted job first.' });
    }
    if (jobId && pastedJd) {
      return res.status(400).json({ message: 'Use either a posted job or a pasted job description, not both.' });
    }
    if (pastedJd && pastedJd.length < 80) {
      return res.status(400).json({ code: 'JD_TOO_SHORT', message: 'The job description looks too short. Paste the full description (at least a few lines).' });
    }
    if (pastedJd.length > LIMITS.jd * 2) {
      return res.status(400).json({ message: 'The job description is too long. Paste only the role description and requirements.' });
    }
    if (pastedCover.length > LIMITS.coverLetter * 2) {
      return res.status(400).json({ message: 'The cover letter is too long.' });
    }

    const user = await User.findById(studentId);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const aiKeys = await getStudentAIKeys(studentId, res);
    if (!aiKeys) return;

    // Job description: from a job the student can see, or pasted.
    let jdText = pastedJd;
    let job = null;
    let skillNames = [];
    if (jobId) {
      if (!mongoose.isValidObjectId(jobId)) return res.status(400).json({ message: 'Invalid job' });
      const query = await buildStudentJobQuery(user);
      job = await Job.findOne({ _id: jobId, ...query }).populate('requiredSkills.skill', 'name').lean();
      if (!job) return res.status(404).json({ message: 'Job not found or not available to you.' });
      jdText = buildJobDescription(job);
      skillNames = (job.requiredSkills || []).map((s) => s.skill?.name).filter(Boolean);
    }

    // Optional cover letter: an uploaded PDF wins over pasted text.
    let coverLetter = { provided: false, source: null, fileName: '', text: '' };
    if (req.file) {
      let text = '';
      try {
        text = (await extractPdfText(req.file.buffer)).trim();
      } catch (extractErr) {
        console.warn('[ATS] Cover letter extraction failed:', extractErr.message);
      }
      if (text.length < 50) {
        return res.status(422).json({ message: 'Could not read text from the cover letter PDF. Use a text-selectable PDF or paste the text instead.' });
      }
      coverLetter = { provided: true, source: 'pdf', fileName: String(req.file.originalname || 'cover-letter.pdf').slice(0, 200), text: text.slice(0, LIMITS.coverLetter) };
    } else if (pastedCover) {
      coverLetter = { provided: true, source: 'text', fileName: '', text: pastedCover.slice(0, LIMITS.coverLetter) };
    }

    const { resolved, rawText } = await loadResumeText(user, resumeId);

    let feedback;
    try {
      feedback = await generateJdFeedback({
        keys: aiKeys,
        resumeText: rawText,
        jdText,
        jobTitle: job?.title || '',
        companyName: job?.company?.name || '',
        coverLetterText: coverLetter.text
      });
    } catch (aiError) {
      console.warn('[ATS] JD feedback failed:', aiError.code, aiError.message);
      return sendAIError(res, aiError, 'Could not generate feedback. Please try again.');
    }

    const saved = await ResumeFeedback.create({
      student: studentId,
      resumeId: resolved.resumeId,
      resumeLabel: resumeLabel(resolved),
      resumeHash: computeResumeHash(rawText),
      jdSource: job ? 'job' : 'pasted',
      job: job?._id || null,
      jobTitle: job?.title || '',
      companyName: job?.company?.name || '',
      jdText: jdText.slice(0, LIMITS.jd),
      coverLetter,
      skillCoverage: skillNames.length ? computeSkillCoverage(rawText, skillNames) : { matched: [], missing: [] },
      result: feedback.result,
      aiModel: feedback.aiModel,
      promptVersion: feedback.promptVersion
    });

    res.status(201).json({ success: true, feedback: saved });
  } catch (error) {
    console.error('[ATS Route] Feedback error:', error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      message: statusCode === 500 ? 'Server error while generating feedback' : error.message
    });
  }
});

/**
 * @route GET /api/ats/feedback
 * @desc The student's recent feedback runs (summary fields only)
 * @access Private (Student only)
 */
router.get('/feedback', auth, authorize('student'), async (req, res) => {
  try {
    const filter = { student: req.userId };
    if (req.query.resumeId) filter.resumeId = String(req.query.resumeId);
    const items = await ResumeFeedback.find(filter)
      .select('resumeId resumeLabel jdSource job jobTitle companyName coverLetter.provided result.matchScore result.verdict createdAt')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({ success: true, feedback: items });
  } catch (error) {
    console.error('[ATS Route] Feedback list error:', error);
    res.status(500).json({ message: 'Server error fetching feedback history' });
  }
});

/**
 * @route GET /api/ats/feedback/:id
 * @access Private (Student only, own records)
 */
router.get('/feedback/:id', auth, authorize('student'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Feedback not found' });
    const item = await ResumeFeedback.findOne({ _id: req.params.id, student: req.userId }).lean();
    if (!item) return res.status(404).json({ message: 'Feedback not found' });
    res.json({ success: true, feedback: item });
  } catch (error) {
    console.error('[ATS Route] Feedback fetch error:', error);
    res.status(500).json({ message: 'Server error fetching feedback' });
  }
});

/**
 * @route DELETE /api/ats/feedback/:id
 * @access Private (Student only, own records)
 */
router.delete('/feedback/:id', auth, authorize('student'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Feedback not found' });
    const deleted = await ResumeFeedback.findOneAndDelete({ _id: req.params.id, student: req.userId });
    if (!deleted) return res.status(404).json({ message: 'Feedback not found' });
    // Coaching chats belong to the feedback; remove them with it.
    await ResumeCoachSession.deleteMany({ student: req.userId, feedback: deleted._id });
    res.json({ success: true });
  } catch (error) {
    console.error('[ATS Route] Feedback delete error:', error);
    res.status(500).json({ message: 'Server error deleting feedback' });
  }
});

/**
 * @route GET /api/ats/resumes
 * @desc Fetch student resumes metadata with latest ATS summary efficiently (No N+1 queries)
 * @access Private (Student only)
 */
router.get('/resumes', auth, async (req, res) => {
  try {
    const studentId = req.userId;
    const user = await User.findById(studentId);

    if (!user || user.role !== 'student') {
      return res.status(403).json({ message: 'Only authenticated students can fetch ATS resumes' });
    }

    const resumesList = user.studentProfile?.resumes || [];

    // Retrieve latest ATSAnalysis record per resumeId for this student in ONE MongoDB aggregation query
    const latestAnalyses = await ATSAnalysis.aggregate([
      { $match: { student: user._id } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$resume',
          latestAnalysis: { $first: '$$ROOT' }
        }
      }
    ]);

    const analysisMap = {};
    latestAnalyses.forEach(item => {
      if (item._id) {
        analysisMap[item._id] = item.latestAnalysis;
      }
    });

    let items = resumesList.map(r => {
      const rId = r._id ? r._id.toString() : 'primary';
      const latest = analysisMap[rId];
      const score = latest ? latest.overallScore : (r.resumeAts?.overallScore ?? null);
      const status = (latest || r.resumeAts?.overallScore != null) ? 'analyzed' : 'not_analyzed';

      return {
        resumeId: rId,
        _id: rId,
        role: r.role || 'Target Role',
        fileName: r.fileName || `${r.role || 'Resume'}.pdf`,
        url: (r.url || r.resumeLink || r.resume || '').trim(),
        resumeLink: (r.url || r.resumeLink || r.resume || '').trim(),
        uploadedAt: r.uploadedAt,
        isPrimary: !!r.isPrimary,
        atsScore: score,
        atsStatus: status,
        checkedAt: latest?.createdAt || r.resumeAts?.checkedAt || null,
        latestAnalysis: latest || null
      };
    });

    // Legacy fallback if student profile has top-level resumeLink string
    if (items.length === 0 && (user.studentProfile?.resumeLink || user.studentProfile?.resume)) {
      const legacyUrl = (user.studentProfile.resumeLink || user.studentProfile.resume).trim();
      if (legacyUrl && !legacyUrl.includes('duxtmfi5t')) {
        const latest = analysisMap['primary'];
        const score = latest ? latest.overallScore : (user.studentProfile.resumeAts?.overallScore ?? null);
        items = [{
          resumeId: 'primary',
          _id: 'primary',
          role: 'Primary Resume',
          fileName: 'Primary_Resume.pdf',
          url: legacyUrl,
          resumeLink: legacyUrl,
          uploadedAt: user.updatedAt || new Date(),
          isPrimary: true,
          atsScore: score,
          atsStatus: (latest || user.studentProfile.resumeAts?.overallScore != null) ? 'analyzed' : 'not_analyzed',
          checkedAt: latest?.createdAt || user.studentProfile.resumeAts?.checkedAt || null,
          latestAnalysis: latest || null
        }];
      }
    }

    res.json({
      success: true,
      resumes: items
    });
  } catch (error) {
    console.error('[ATS Route] Fetch resumes error:', error);
    res.status(500).json({ message: 'Server error fetching resumes metadata' });
  }
});

/**
 * @route GET /api/ats/resume/:resumeId
 * @desc Get latest ATS analysis for a specific resume
 * @access Private (Student only)
 */
router.get('/resume/:resumeId', auth, async (req, res) => {
  try {
    const studentId = req.userId;
    const { resumeId } = req.params;

    const analysis = await ATSAnalysis.findOne({
      student: studentId,
      resume: resumeId
    }).sort({ createdAt: -1 });

    if (!analysis) {
      return res.status(404).json({ message: 'No ATS analysis found for this resume' });
    }

    res.json({
      success: true,
      analysis
    });
  } catch (error) {
    console.error('[ATS Route] Fetch analysis error:', error);
    res.status(500).json({ message: 'Server error fetching ATS analysis' });
  }
});

/**
 * @route GET /api/ats/resume/:resumeId/history
 * @desc Get ATS analysis history for a specific resume
 * @access Private (Student only)
 */
router.get('/resume/:resumeId/history', auth, async (req, res) => {
  try {
    const studentId = req.userId;
    const { resumeId } = req.params;

    const history = await ATSAnalysis.find({
      student: studentId,
      resume: resumeId
    }).sort({ createdAt: -1 }).limit(10);

    res.json({
      success: true,
      history
    });
  } catch (error) {
    console.error('[ATS Route] Fetch history error:', error);
    res.status(500).json({ message: 'Server error fetching ATS history' });
  }
});

module.exports = router;
module.exports.getStudentAIKeys = getStudentAIKeys;
