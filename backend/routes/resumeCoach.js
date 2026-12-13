/**
 * Socratic resume coach chat. Mounted at /api/ats/coach.
 * Private to the student: every query is filtered by the logged-in student,
 * and no staff route reads these sessions.
 */
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { auth, authorize } = require('../middleware/auth');
const User = require('../models/User');
const ResumeFeedback = require('../models/ResumeFeedback');
const ResumeCoachSession = require('../models/ResumeCoachSession');
const { getStudentAIKeys } = require('./ats');
const { loadResumeText } = require('../services/ats/resumeSource');
const { sendAIError } = require('../services/ats/geminiClient');
const { runCoachTurn, buildFocusItems, MAX_STUDENT_TURNS, MAX_MESSAGE_LENGTH } = require('../services/ats/coachService');

router.use(auth, authorize('student'));

const toClient = (session) => {
  const s = session.toObject ? session.toObject() : session;
  delete s.resumeText;
  return { ...s, maxStudentTurns: MAX_STUDENT_TURNS, maxMessageLength: MAX_MESSAGE_LENGTH };
};

const handleError = (res, error, fallback) => {
  if (error?.code && !error.statusCode) {
    console.warn('[ResumeCoach] AI error:', error.code, error.message);
    return sendAIError(res, error, 'The coach could not reply. Please try again.');
  }
  const statusCode = error?.statusCode || 500;
  if (statusCode === 500) console.error('[ResumeCoach]', error);
  return res.status(statusCode).json({ message: statusCode === 500 ? fallback : error.message });
};

/**
 * @route POST /api/ats/coach/sessions
 * @body { feedbackId, restart? }
 * @desc Open the latest session for this feedback, or start one (the coach opens with a question).
 *       restart: true starts a fresh session and closes any active one.
 */
router.post('/sessions', async (req, res) => {
  try {
    const feedbackId = String(req.body?.feedbackId || '');
    const restart = req.body?.restart === true;
    if (!mongoose.isValidObjectId(feedbackId)) return res.status(400).json({ message: 'Invalid feedback' });

    const feedback = await ResumeFeedback.findOne({ _id: feedbackId, student: req.userId }).lean();
    if (!feedback) return res.status(404).json({ message: 'Feedback not found' });

    if (!restart) {
      // Latest session, finished or not, so a completed chat can still be read.
      const existing = await ResumeCoachSession.findOne({ student: req.userId, feedback: feedbackId })
        .sort({ createdAt: -1 });
      if (existing) return res.json({ success: true, session: toClient(existing), resumed: true });
    }

    const keys = await getStudentAIKeys(req.userId, res);
    if (!keys) return;

    const user = await User.findById(req.userId);
    const { rawText } = await loadResumeText(user, feedback.resumeId);

    const focusItems = buildFocusItems(feedback.result);
    const turn = await runCoachTurn({
      keys, feedback, resumeText: rawText, focusItems, messages: [], bullets: [], studentMessage: null
    });

    if (restart) {
      await ResumeCoachSession.updateMany(
        { student: req.userId, feedback: feedbackId, status: 'active' },
        { $set: { status: 'completed' } }
      );
    }

    const session = await ResumeCoachSession.create({
      student: req.userId,
      feedback: feedbackId,
      resumeText: rawText.slice(0, 15000),
      focusItems: turn.focusItems,
      messages: [turn.coachMessage],
      bullets: turn.bullets
    });

    res.status(201).json({ success: true, session: toClient(session), resumed: false });
  } catch (error) {
    handleError(res, error, 'Could not start the coaching session');
  }
});

/**
 * @route GET /api/ats/coach/sessions?feedbackId=
 * @desc The student's sessions for one feedback run (latest first, without messages).
 */
router.get('/sessions', async (req, res) => {
  try {
    const filter = { student: req.userId };
    if (req.query.feedbackId) {
      if (!mongoose.isValidObjectId(req.query.feedbackId)) return res.json({ success: true, sessions: [] });
      filter.feedback = req.query.feedbackId;
    }
    const sessions = await ResumeCoachSession.find(filter)
      .select('feedback status focusItems bullets studentTurns createdAt updatedAt')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({ success: true, sessions });
  } catch (error) {
    handleError(res, error, 'Could not load coaching sessions');
  }
});

/**
 * @route GET /api/ats/coach/sessions/:id
 */
router.get('/sessions/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Session not found' });
    const session = await ResumeCoachSession.findOne({ _id: req.params.id, student: req.userId });
    if (!session) return res.status(404).json({ message: 'Session not found' });
    res.json({ success: true, session: toClient(session) });
  } catch (error) {
    handleError(res, error, 'Could not load the session');
  }
});

/**
 * @route POST /api/ats/coach/sessions/:id/messages
 * @body { content }
 * @desc Send the student's message and get the coach's next turn. The student
 *       message is saved only together with the coach reply, so a failed AI
 *       call leaves the session unchanged and the student can resend.
 */
router.post('/sessions/:id/messages', async (req, res) => {
  try {
    const content = String(req.body?.content || '').trim();
    if (!content) return res.status(400).json({ message: 'Write a message first.' });
    if (content.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ message: `Keep your message under ${MAX_MESSAGE_LENGTH} characters.` });
    }
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Session not found' });

    const session = await ResumeCoachSession.findOne({ _id: req.params.id, student: req.userId }).select('+resumeText');
    if (!session) return res.status(404).json({ message: 'Session not found' });
    if (session.status !== 'active') {
      return res.status(409).json({ code: 'SESSION_ENDED', message: 'This session has ended. Start a new one to keep practising.' });
    }
    if (session.studentTurns >= MAX_STUDENT_TURNS) {
      return res.status(409).json({ code: 'TURN_LIMIT', message: 'You have reached the message limit for this session. Start a new one to continue.' });
    }

    const feedback = await ResumeFeedback.findOne({ _id: session.feedback, student: req.userId }).lean();
    if (!feedback) return res.status(404).json({ message: 'The feedback for this session was deleted.' });

    const keys = await getStudentAIKeys(req.userId, res);
    if (!keys) return;

    const plain = session.toObject();
    const studentMessage = { role: 'student', content, createdAt: new Date() };
    const turn = await runCoachTurn({
      keys,
      feedback,
      resumeText: plain.resumeText,
      focusItems: plain.focusItems,
      messages: [...plain.messages, studentMessage],
      bullets: plain.bullets,
      studentMessage: content
    });
    studentMessage.nonEnglish = turn.studentUsedNonEnglish;
    studentMessage.focusId = turn.studentFocusId;

    // Optimistic concurrency: if another message landed meanwhile, reject this one.
    const updated = await ResumeCoachSession.findOneAndUpdate(
      { _id: session._id, student: req.userId, studentTurns: session.studentTurns, status: 'active' },
      {
        $push: { messages: { $each: [studentMessage, turn.coachMessage] } },
        $set: {
          focusItems: turn.focusItems,
          bullets: turn.bullets,
          status: turn.completed ? 'completed' : 'active'
        },
        $inc: { studentTurns: 1 }
      },
      { new: true }
    );
    if (!updated) {
      return res.status(409).json({ code: 'CONFLICT', message: 'Another message was sent at the same time. Please reload the chat.' });
    }

    res.json({ success: true, session: toClient(updated) });
  } catch (error) {
    handleError(res, error, 'Could not send your message');
  }
});

module.exports = router;
