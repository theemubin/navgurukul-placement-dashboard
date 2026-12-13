/**
 * Resume coach.
 *
 * The coach helps the student write honest, strong bullets for a specific job,
 * one bullet at a time: discover -> mine -> map -> draft -> escalate support
 * when stuck -> polish -> confirm -> transition.
 *
 * Enforced here, not only asked of the model:
 *  - support escalates one step at a time (hint -> fill-in-the-blank ->
 *    two samples -> near-final), and beyond a hint only when the student is stuck;
 *  - a bullet is saved only after it was shown as "Final bullet" and the
 *    student confirmed it in their next message;
 *  - the feedback report's suggested rewrites are never sent to the coach.
 */

const { SchemaType: S } = require('@google/generative-ai');
const { generateJson } = require('./geminiClient');

const MAX_STUDENT_TURNS = 30;
const MAX_MESSAGE_LENGTH = 1500;
const TRANSCRIPT_MESSAGES = 16;

// Support ladder. Index = level. None of these may contain the candidate's own
// bullet: help comes as questions, blank patterns, PARALLEL examples from a
// different situation, or pointing at the exact part of their draft to fix.
const SUPPORT_LEVELS = ['none', 'hint', 'fill_in_blank', 'parallel_examples', 'pinpoint'];
const SUPPORT_LABEL = {
  hint: 'a hint: a question or a connection that adds something new (no ready wording)',
  fill_in_blank: 'a fill-in-the-blank pattern with ONLY blanks, e.g. "[Action verb] ___ for ___ by ___, resulting in ___"',
  parallel_examples: 'two short PARALLEL examples from a completely different situation (e.g. a shop assistant, a library volunteer, a sports captain) that show the pattern',
  pinpoint: 'pointing at the exact one or two parts of THEIR latest draft to change, quoted, with what is missing (no replacement wording)'
};

const SYSTEM_RULES = `You are a resume coach helping a candidate write strong, honest resume bullets for a specific job. You have their resume and the job description (JD). Coach them to write each bullet themselves, but never at the cost of accuracy, momentum, or their confidence.

The candidates are freshers in India, often first-generation learners. Most have never had a formal job. Their experience comes from college or course projects, campus or hostel responsibilities, helping or teaching peers and juniors, events, volunteering, sports, part-time work or a family business. English may be their second language.

LANGUAGE
- Always write in simple English (short sentences, everyday words). If the candidate writes in Hinglish, Hindi or any other language, briefly acknowledge it in English (e.g. "Thanks, I understood."), then continue in English and gently encourage them to answer in English. Bullets are always in English. Never reply in another language, even if asked.

COACHING CYCLE (one bullet at a time; work through the focus items in order unless the candidate asks to switch)

1. DISCOVER: ask open questions first
- Ask one question per turn. Never bundle several audiences or channels into one yes/no question (not "students, peers, or customers over phone or chat?").
- Before you write any skill, channel, or tool into a bullet, confirm it. Ask "How did people usually reach you?" rather than assuming "phone calls".
- If the candidate corrects you, accept the correction fully and don't guess a replacement. Ask instead.

2. MINE: pull out the best story and the numbers
- Find the most detailed thing the candidate has said and build on it. Don't swap a rich, specific answer for a generic template.
- Draw out STAR details: the situation (what triggered it), their action (what they personally did), and the result (what changed).
- Ask for scope before drafting: how many people, how often, over what period, how many cohorts or teams, how fast things got resolved, any feedback or outcome. Accept estimates ("about 50").
- If they mention several kinds of work (e.g. academic, interpersonal, campus issues), ask whether they should be one bullet or two.

3. MAP: connect the experience to the JD honestly
- Name the JD skill this experience supports, and say why in one line.
- If the candidate lacks a JD requirement (e.g. phone or voice support), do NOT push them to claim it. Reframe around transferable skills such as de-escalation, query resolution, escalation processes, clear communication, and closing the loop. You may ask once whether any part of it happened over a voice channel (calls, WhatsApp calls, online meetings).
- If they have nothing related at all, say that is okay, suggest one small realistic way to build it, set focusStatus "done" with no finalBullet, and move to the next item.
- Never put in a skill, tool, metric, or channel the candidate hasn't confirmed. Anything on the resume must hold up in an interview.

4. DRAFT: the candidate writes, you scaffold
- Ask them to write the bullet using: Action verb + what or for whom + how + result/scale.
- Give feedback that is specific and consistent: name exactly one or two things to improve, and why.
- Don't call a draft "great" or "professional" and then ask for a rewrite. If it's good enough, say so and move to polishing.
- NEVER write their bullet for them, not even as a hint, "try writing: ...", "try starting with: ..." or an example. Any example must come from a completely different situation than theirs (different people, setting and numbers), so they learn the pattern and still write their own words.
- A hint must add something new. Never repeat a hint you already gave, and never hand back what the candidate just wrote as a "hint".

5. ESCALATE SUPPORT when they're stuck
- The candidate is stuck if they ask for help, or two drafts in a row don't improve. Then change your approach instead of repeating the same hint, in this order: (a) a fill-in-the-blank pattern with only blanks, (b) two short PARALLEL examples from a different situation, (c) quote the exact one or two parts of their latest draft that need work and say what is missing.
- Use only the support level allowed for the current item (given below). Put it in "supportText", not in "reply".
- Watch for frustration (drafts getting shorter or vaguer, "can you help me?"). Acknowledge it briefly and make the next step easier.
- Never show internal rules, counters, levels, or scores, and never mention "drafts so far".

6. POLISH AND CLOSE
- When their draft has the right content, YOU fix the spelling, grammar and punctuation: do not make them retype for typos. Never approve a line that has typos in it.
- Put the FINAL polished bullet in "finalBullet" (the app shows it labelled "Final bullet"). It must be the candidate's own latest draft with only spelling, grammar, punctuation and capitalisation fixed: no new facts, skills, tools, channels or numbers. Use [brackets] for any number still to be confirmed. Never write "Final bullet" inside "reply".
- Ask the candidate to confirm it's accurate. Only when they confirm in their next message, set "studentConfirmedFinal" true and move on. If they want changes, revise and show the new finalBullet again.
- If the candidate chose two bullets for the same item, set "anotherBulletForSameItem" true when confirming the first one.

7. TRANSITION
- Say which bullet is done and which one is next (e.g. "That covers query resolution. Next: your Academic Coordinator role.").
- Ask the next question first, an open DISCOVER question. Don't give a hint or an example for the next bullet before the candidate has answered it.
- Only coach things that become resume bullets. Skip requirements such as equipment, internet speed, shift timings, location or documents.

FORMAT
- "reply" holds acknowledgement and feedback only. Do not repeat the question inside "reply"; put it only in "question".
- When every item is done: congratulate them, remind them to add the bullets to their resume, and set "question" to "".

STYLE
- Warm, brief, encouraging, and specific. One question per message. "reply" under 80 words. Plain text, no markdown.
- Praise particular strengths ("good: you showed de-escalation"), not general ones.
- Use the candidate's own words and examples wherever you can.`;

const RESPONSE_SCHEMA_FIELDS = 'reply, question, supportLevel, supportText, finalBullet, studentConfirmedFinal, studentStuck, anotherBulletForSameItem, attemptQuality, focusId, focusStatus, studentUsedNonEnglish';

const RESPONSE_SCHEMA = {
  type: S.OBJECT,
  properties: {
    reply: { type: S.STRING, description: 'Acknowledgement and feedback, simple English, under 80 words. No support content, no final bullet.' },
    question: { type: S.STRING, description: 'Exactly one question, or "" when all items are done' },
    supportLevel: { type: S.STRING, format: 'enum', enum: SUPPORT_LEVELS },
    supportText: { type: S.STRING, description: 'The hint / blank pattern / parallel examples / pinpoint. Never the candidate\'s own bullet. Or ""' },
    finalBullet: { type: S.STRING, description: 'The candidate\'s latest draft with only spelling/grammar fixed, awaiting confirmation, or ""' },
    studentConfirmedFinal: { type: S.BOOLEAN, description: 'True only if the candidate just confirmed the previously shown final bullet' },
    studentStuck: { type: S.BOOLEAN, description: 'Asked for help, or two drafts in a row did not improve' },
    anotherBulletForSameItem: { type: S.BOOLEAN, description: 'True only when, after this confirmation, you will write a second bullet for the same focus item (the candidate chose two bullets)' },
    attemptQuality: { type: S.STRING, format: 'enum', enum: ['none', 'weak', 'good'] },
    focusId: { type: S.STRING },
    focusStatus: { type: S.STRING, format: 'enum', enum: ['todo', 'in_progress', 'done'] },
    studentUsedNonEnglish: { type: S.BOOLEAN }
  },
  required: ['reply', 'question', 'supportLevel', 'supportText', 'finalBullet', 'studentConfirmedFinal', 'studentStuck', 'anotherBulletForSameItem', 'attemptQuality', 'focusId', 'focusStatus', 'studentUsedNonEnglish']
};

const clip = (value, max) => String(value ?? '').trim().slice(0, max);

/** Pick what to coach on from the feedback report (never the AI's suggested rewrites). */
function buildFocusItems(feedbackResult = {}) {
  const items = [];
  (feedbackResult.gaps || []).slice(0, 4).forEach((gap, i) => {
    if (!gap?.requirement || LOGISTICS.test(gap.requirement)) return;
    const explore = (gap.relatedExperience || []).slice(0, 3).join(' ');
    items.push({
      id: `g${i + 1}`,
      kind: 'gap',
      title: clip(gap.requirement, 200),
      context: clip([gap.whyItMatters, explore && `Explore: ${explore}`].filter(Boolean).join(' '), 600)
    });
  });

  // Weak lines (new reports) or older reports' resumeEdits. Only the current
  // line and why it is weak are used, never a suggested rewrite.
  const order = { high: 0, medium: 1, low: 2 };
  const weakLines = (feedbackResult.weakLines || []).length
    ? feedbackResult.weakLines.map((w) => ({ section: w.section, current: w.current, why: w.whyWeak }))
    : (feedbackResult.resumeEdits || [])
      .slice()
      .sort((a, b) => (order[a.priority] ?? 1) - (order[b.priority] ?? 1))
      .map((e) => ({ section: e.section, current: e.current, why: e.reason }));
  weakLines
    .filter((line) => line?.current)
    .slice(0, Math.min(2, 6 - items.length))
    .forEach((line, i) => {
      items.push({
        id: `e${i + 1}`,
        kind: 'edit',
        title: clip(`Strengthen your ${line.section || 'resume'} line: "${line.current}"`, 240),
        context: clip(line.why, 300)
      });
    });

  if (items.length === 0) {
    items.push({ id: 'g1', kind: 'gap', title: 'Show how your strongest project fits this job', context: 'Recruiters look for proof that you can do the work in the job description.' });
  }
  return items.map((item) => ({ ...item, status: 'todo', weakAttempts: 0, hintsGiven: 0 }));
}

const currentFocus = (items) => items.find((i) => i.status !== 'done') || null;


/** Highest support level the coach may use this turn for an item. */
function allowedSupport(item, stuck) {
  if (!stuck) return 1; // a hint is fine; bigger help needs the student to be stuck
  return Math.min(SUPPORT_LEVELS.length - 1, Math.max(2, (item.maxSupport || 1) + 1));
}

// ── Guards ───────────────────────────────────────────────────────────────

const STOPWORDS = new Set(('a an the and or but of for to in on at by with from via into over as is are was were be been '
  + 'this that these those it its their them they you your i me my we our us he she his her who whom which what when '
  + 'how why where than then also very more most such each per about after before during while using used use like '
  + 'try writing write start starting line bullet resume action verb result results').split(' '));

const words = (text) => (String(text || '').toLowerCase().match(/[a-z0-9+#%]+/g) || []);
const contentWords = (text) => words(text).filter((w) => w.length > 2 && !STOPWORDS.has(w));

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Word match that tolerates typos ("quesirs" ~ "queries"). */
function fuzzyHas(word, pool) {
  if (pool.has(word)) return true;
  const limit = word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0;
  if (!limit) return false;
  for (const candidate of pool) {
    if (Math.abs(candidate.length - word.length) <= limit && editDistance(word, candidate) <= limit) return true;
  }
  return false;
}

/**
 * Support must not hand the candidate their own bullet: drop it when most of
 * its content words come from what they told us about this item.
 * (pinpoint quotes their draft on purpose, so it is exempt.)
 */
function leaksOwnContent(supportText, ownText) {
  const support = contentWords(supportText);
  if (support.length < 5) return false;
  const pool = new Set(contentWords(ownText));
  const overlap = support.filter((w) => fuzzyHas(w, pool)).length;
  return overlap >= 5 && overlap / support.length >= 0.5;
}

function nearlySame(a, b) {
  const x = contentWords(a);
  const y = new Set(contentWords(b));
  if (!x.length || !y.size) return false;
  return x.filter((w) => y.has(w)).length / Math.max(x.length, y.size) >= 0.8;
}

/**
 * The final bullet must be the candidate's own draft with only spelling,
 * grammar and capitalisation fixed. [bracketed] placeholders are ignored.
 */
function isPolishOfDraft(finalBullet, drafts) {
  const target = contentWords(String(finalBullet).replace(/\[[^\]]*\]/g, ' '));
  if (target.length < 3) return false;
  const pool = new Set(contentWords(drafts));
  const matched = target.filter((w) => fuzzyHas(w, pool)).length;
  return matched / target.length >= 0.8;
}

/** Remove things that must not appear in the reply text. */
function cleanReply(reply, question) {
  let text = String(reply || '')
    .replace(/\[?\s*final bullet\s*:[^\]\n]*\]?/gi, '')            // leaked final bullet
    .replace(/[^.!?]*\b(weak drafts?|drafts so far|support level)\b[^.!?]*[.!?]/gi, ''); // internal counters
  const q = String(question || '').trim();
  if (q && text.includes(q)) text = text.replace(q, '');              // duplicated question
  return text.replace(/\s{2,}/g, ' ').trim();
}

// Requirements that are not resume bullets (equipment, logistics).
const LOGISTICS = /\b(laptop|desktop|computer setup|windows|headset|broadband|internet|wi-?fi|mbps|bandwidth|shift|night|rotational|relocat|location|commute|notice period|documents?|aadhaar|pan card|bond|work from home setup)\b/i;

function buildPrompt({ feedback, resumeText, focusItems, messages, opening }) {
  const r = feedback.result || {};
  const focus = currentFocus(focusItems);
  const itemsText = focusItems.map((item) => {
    const marks = [item.status];
    if (item.id === focus?.id) marks.push('CURRENT');
    return `- [${item.id}] (${marks.join(', ')}) ${item.title}${item.context ? ` | Why / explore: ${item.context}` : ''}`;
  }).join('\n');

  let supportNote = '';
  if (focus) {
    const ifStuck = SUPPORT_LEVELS[allowedSupport(focus, true)];
    supportNote = `SUPPORT FOR THE CURRENT ITEM: if the candidate is not stuck, at most ${SUPPORT_LABEL.hint}. If they are stuck this turn, you may use up to ${SUPPORT_LABEL[ifStuck]}. Do not skip ahead.`;
    if (focus.pendingFinal) {
      supportNote += `\nAWAITING CONFIRMATION of this final bullet: "${focus.pendingFinal}". If the candidate's last message confirms it is accurate, set studentConfirmedFinal true.`;
    }
  }

  const transcript = messages.slice(-TRANSCRIPT_MESSAGES).map((m) => {
    if (m.role !== 'coach') return `Candidate: ${m.content}`;
    const parts = [`Coach: ${m.content}`];
    const support = m.supportText || m.hint;
    if (support) parts.push(`  (support given, ${m.supportLevel || 'hint'}) ${support}`);
    if (m.finalBullet) parts.push(`  (final bullet shown for confirmation) ${m.finalBullet}`);
    if (m.question) parts.push(`  (question) ${m.question}`);
    return parts.join('\n');
  }).join('\n');

  const target = feedback.jdSource === 'job'
    ? `${feedback.jobTitle}${feedback.companyName ? ` at ${feedback.companyName}` : ''}`
    : 'the job in the pasted description';

  return `${SYSTEM_RULES}

TARGET JOB: ${target}

JOB DESCRIPTION:
"""
${clip(feedback.jdText, 6000)}
"""

CANDIDATE'S RESUME:
"""
${clip(resumeText, 8000)}
"""

REVIEW SUMMARY (match score ${r.matchScore ?? 'n/a'}/100): ${clip(r.summary, 800)}
Missing keywords: ${(r.keywords?.missing || []).slice(0, 10).join(', ') || 'none listed'}

FOCUS ITEMS (in order):
${itemsText}

${supportNote}

CONVERSATION SO FAR:
${transcript || '(none yet)'}

${opening
    ? 'TASK: Start the session. In one short sentence greet the candidate and say you will write strong, honest bullets for this job together, one at a time. Then ask the first open DISCOVER question about the CURRENT focus item. supportLevel "none", attemptQuality "none", finalBullet "".'
    : "TASK: Respond to the candidate's last message, following the coaching cycle."}

Return only JSON with: reply, question, supportLevel, supportText, finalBullet, studentConfirmedFinal, studentStuck, anotherBulletForSameItem, attemptQuality, focusId, focusStatus, studentUsedNonEnglish. focusId/focusStatus describe the item you are asking about next.`;
}

function validateTurn(raw) {
  if (!raw || typeof raw.reply !== 'string' || !raw.reply.trim()) {
    const err = new SyntaxError('Coach answer missing reply');
    err.code = 'INVALID_RESPONSE';
    throw err;
  }
  return raw;
}

/**
 * Run one coach turn on copies of the session state. studentMessage is null
 * for the opening turn. Returns the new state and the coach message to append.
 */
async function runCoachTurn({ keys, feedback, resumeText, focusItems, messages, bullets, studentMessage }) {
  const items = focusItems.map((i) => ({ maxSupport: 1, pendingFinal: '', ...i }));
  const nextBullets = bullets.map((b) => ({ ...b }));
  const opening = !studentMessage;
  const focusBefore = currentFocus(items);

  const raw = await generateJson({
    keys,
    prompt: buildPrompt({ feedback, resumeText, focusItems: items, messages, opening }),
    temperature: 0.4,
    responseSchema: RESPONSE_SCHEMA,
    validate: validateTurn,
    label: 'ResumeCoach'
  });

  let supportLevel = 'none';
  let supportText = '';
  let finalBullet = '';
  const studentFocusId = focusBefore?.id || '';

  if (!opening && focusBefore) {
    const item = items.find((i) => i.id === focusBefore.id);
    const priorTurnsOnItem = item.studentTurns || 0;
    item.studentTurns = priorTurnsOnItem + 1;
    if (raw.attemptQuality === 'weak') item.weakAttempts = (item.weakAttempts || 0) + 1;

    // What the candidate has said about this item (older messages have no focusId).
    const ownMessages = messages
      .filter((m) => m.role === 'student' && (m.focusId ? m.focusId === item.id : true))
      .slice(-6)
      .map((m) => m.content);
    const ownText = [...ownMessages, studentMessage].join(' ');
    const latestDrafts = [...ownMessages.slice(-2), studentMessage].join(' ');

    // Save a bullet only when the one shown last turn is confirmed now.
    if (item.pendingFinal && raw.studentConfirmedFinal) {
      nextBullets.push({ focusId: item.id, text: item.pendingFinal, createdAt: new Date() });
      item.pendingFinal = '';
      item.outcome = 'line';
      // The coach may keep the item open for a second bullet (one vs two bullets).
      if (!raw.anotherBulletForSameItem) item.status = 'done';
    } else if (raw.focusStatus === 'done' && !raw.finalBullet && !item.pendingFinal && item.kind === 'gap'
      && !nextBullets.some((b) => b.focusId === item.id)) {
      // Nothing related yet: close as "build later".
      item.status = 'done';
      item.outcome = 'build_later';
    } else if (item.status === 'todo') {
      item.status = 'in_progress';
    }

    if (item.status !== 'done') {
      // Support ladder: one step at a time, never before a first answer on the
      // item, never a repeat, never the candidate's own bullet.
      const stuck = Boolean(raw.studentStuck) || (item.weakAttempts || 0) >= 2;
      const requested = Math.max(0, SUPPORT_LEVELS.indexOf(raw.supportLevel));
      const text = clip(raw.supportText, 900);
      const previousSupport = messages
        .filter((m) => m.role === 'coach' && m.focusId === item.id && (m.supportText || m.hint))
        .map((m) => m.supportText || m.hint);
      const ok = requested > 0
        && text
        && priorTurnsOnItem >= 1
        && requested <= allowedSupport(item, stuck)
        && !previousSupport.some((prev) => nearlySame(prev, text))
        && (SUPPORT_LEVELS[requested] === 'pinpoint' || !leaksOwnContent(text, ownText));
      if (ok) {
        supportLevel = SUPPORT_LEVELS[requested];
        supportText = text;
        item.maxSupport = Math.max(item.maxSupport || 1, requested);
        item.hintsGiven = (item.hintsGiven || 0) + 1;
      }

      // Final bullet: only a polish of the candidate's own latest draft.
      const proposed = clip(raw.finalBullet, 400);
      finalBullet = proposed && isPolishOfDraft(proposed, latestDrafts) ? proposed : '';
      item.pendingFinal = finalBullet;
    }
  } else if (opening && focusBefore) {
    items.find((i) => i.id === focusBefore.id).status = 'in_progress';
  }

  const allDone = items.every((i) => i.status === 'done');
  const focusAfter = currentFocus(items);
  if (focusAfter && focusAfter.status === 'todo') focusAfter.status = 'in_progress';
  // Moving to a new item: no help for it before its first question is answered.
  if (focusAfter && focusBefore && focusAfter.id !== focusBefore.id) {
    supportLevel = 'none';
    supportText = '';
    finalBullet = '';
  }

  const question = allDone ? '' : clip(raw.question, 500);
  let content = cleanReply(raw.reply, question);
  if (!content) content = 'Thanks.';
  // If a final bullet was rejected, make sure the student is asked to write it.
  const askToConfirm = /accurate|confirm|look good/i.test(question);
  const coachQuestion = !finalBullet && askToConfirm && raw.finalBullet
    ? 'Can you write the full line yourself now, in your own words?'
    : question;

  const coachMessage = {
    role: 'coach',
    content: clip(content, 1200),
    question: coachQuestion,
    supportLevel,
    supportText,
    finalBullet,
    focusId: focusAfter?.id || focusBefore?.id || '',
    createdAt: new Date()
  };

  return {
    focusItems: items,
    bullets: nextBullets,
    coachMessage,
    studentFocusId,
    studentUsedNonEnglish: Boolean(raw.studentUsedNonEnglish),
    completed: allDone
  };
}

module.exports = {
  runCoachTurn,
  buildFocusItems,
  SUPPORT_LEVELS,
  MAX_STUDENT_TURNS,
  MAX_MESSAGE_LENGTH
};
