/**
 * Resume (+ optional cover letter) feedback against a specific job description.
 *
 * The AI gives the match score and the written feedback. Alongside it, when a
 * posted job has required skills, we check those skills against the resume
 * text ourselves so students also see a deterministic signal.
 */

const { SchemaType } = require('@google/generative-ai');
const { generateJson, MODEL } = require('./geminiClient');

const PROMPT_VERSION = 'jd-feedback-4';

const LIMITS = {
  resume: 15000,
  jd: 12000,
  coverLetter: 8000
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whole-word, case-insensitive skill match. Handles names with symbols
 * (C++, Node.js, .NET) by not relying on \b at symbol edges.
 */
function computeSkillCoverage(resumeText, skillNames) {
  const text = String(resumeText || '').toLowerCase();
  const matched = [];
  const missing = [];
  const seen = new Set();

  for (const raw of skillNames || []) {
    const name = String(raw || '').trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(key)}($|[^a-z0-9])`, 'i');
    (pattern.test(text) ? matched : missing).push(name);
  }
  return { matched, missing };
}

function buildPrompt({ resumeText, jdText, jobTitle, companyName, coverLetterText }) {
  const hasCoverLetter = Boolean(coverLetterText);
  return `You are a friendly, experienced recruiter and ATS (applicant tracking system) specialist. You are reviewing the application of a FRESHER: a student applying for an entry-level job, usually their first. Many have never worked in an office, company or formal job. Their experience comes from college or course projects, campus or hostel responsibilities, helping or teaching peers, events, volunteering, internships, part-time work, family business, sports or community activities.

Compare the RESUME${hasCoverLetter ? ' and COVER LETTER' : ''} against the JOB DESCRIPTION.

Rules:
- Use only facts present in the resume${hasCoverLetter ? ' and cover letter' : ''}. Never invent experience, skills, numbers or employers.
- Do NOT write resume lines, bullet points, summaries or cover-letter text for the student. Explain what is missing or weak and why; the student will write the improvements themselves with a coach.
- Be specific: quote or name the resume line or job requirement you are talking about.
- Be encouraging but honest. Write in simple, clear English (short sentences, everyday words).
- FRESHERS AND GAPS: when the job asks for experience the student has probably never had in a job (for example "voice process / customer interaction" for a call-centre role, "client handling", "team management"), do not just say it is missing. Explain what the employer really wants to see underneath (for example: speaking clearly, staying patient, solving someone's problem) and suggest where the student might already have related experience, written as short questions they can think about (for example: "Have you helped a visitor, a junior or a customer in a family shop?", "Have you explained something to classmates or spoken at an event?"). Only suggest places to look; never assume they did it and never tell them to claim it. Also give one small, realistic way to build it if they truly have none.
- GAPS ARE ONLY THINGS A RESUME CAN SHOW (skills, experience, knowledge). Put practical requirements such as equipment (laptop, headset), internet speed, shift timings, location or relocation, notice period, age or documents in "eligibilityChecks" instead, and never in gaps.
- matchScore is an integer 0-100 for how well this resume would pass ATS screening and a recruiter's first read for THIS job, judged fairly for a fresher. Weigh: required skills/keywords present (40%), relevant projects, activities or related experience, including transferable experience from college, campus or community life (30%), clarity and evidence of results (20%), formatting/section fit for ATS (10%). Do not punish a fresher just for having no formal job.

Return ONLY a JSON object with exactly these keys:
{
  "matchScore": 0,
  "verdict": "strong" | "moderate" | "weak",
  "scoreRationale": "1-2 sentences explaining the score",
  "summary": "3-4 sentence overall feedback",
  "keywords": { "matched": ["keyword from the JD found in the resume"], "missing": ["important JD keyword not in the resume"] },
  "strengths": [{ "point": "what fits the job", "evidence": "the resume line or section that shows it" }],
  "gaps": [{ "requirement": "what the job asks for", "whyItMatters": "what the employer really wants to see, in simple words", "relatedExperience": ["short question about where the student may already have related experience"], "howToBuild": "one small, realistic step if they have none" }],
  "weakLines": [{ "section": "Summary | Skills | Projects | Experience | Education | Other", "current": "existing resume text, quoted exactly", "whyWeak": "what is missing for this job, e.g. no result, no tool, vague verb (do not rewrite it)" }],
  "eligibilityChecks": ["practical requirement from the JD the student should check before applying, e.g. 'Windows laptop and 40 Mbps internet'"]${hasCoverLetter ? ',\n  "coverLetter": { "score": 0, "summary": "2-3 sentences", "strengths": ["..."], "improvements": [{ "issue": "...", "suggestion": "what to think about or add, not finished sentences" }] }' : ''}
}

Keep lists focused: up to 15 keywords each, 5 strengths, 6 gaps (2-3 relatedExperience questions each), 4 weak lines, 6 eligibility checks.

JOB: ${jobTitle || 'Not specified'}${companyName ? ` at ${companyName}` : ''}

JOB DESCRIPTION:
"""
${jdText}
"""

RESUME:
"""
${resumeText}
"""
${hasCoverLetter ? `
COVER LETTER:
"""
${coverLetterText}
"""
` : ''}`;
}

const str = (value, max = 600) => String(value ?? '').trim().slice(0, max);
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
const clampScore = (value) => {
  // Accept 78, "78", "78/100" or "78%".
  const n = Math.round(typeof value === 'string' ? parseFloat(value) : Number(value));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
};
const PRIORITIES = new Set(['high', 'medium', 'low']);
const VERDICTS = new Set(['strong', 'moderate', 'weak']);

// Some answers wrap the object, e.g. { "feedback": { ... } }.
function unwrap(raw) {
  if (raw && typeof raw === 'object' && raw.matchScore === undefined) {
    const values = Object.values(raw);
    if (values.length === 1 && values[0] && typeof values[0] === 'object' && !Array.isArray(values[0])) return values[0];
  }
  return raw;
}

function sanitize(input, { hasCoverLetter }) {
  const raw = unwrap(input);
  const matchScore = clampScore(raw?.matchScore ?? raw?.match_score ?? raw?.score ?? raw?.overallScore);
  if (matchScore === null) {
    const err = new SyntaxError('AI response missing matchScore');
    err.code = 'INVALID_RESPONSE';
    throw err;
  }

  const verdict = VERDICTS.has(raw?.verdict)
    ? raw.verdict
    : matchScore >= 75 ? 'strong' : matchScore >= 50 ? 'moderate' : 'weak';

  const result = {
    matchScore,
    verdict,
    scoreRationale: str(raw?.scoreRationale, 500),
    summary: str(raw?.summary, 1500),
    keywords: {
      matched: list(raw?.keywords?.matched, 15).map((k) => str(k, 80)).filter(Boolean),
      missing: list(raw?.keywords?.missing, 15).map((k) => str(k, 80)).filter(Boolean)
    },
    strengths: list(raw?.strengths, 5)
      .map((s) => ({ point: str(s?.point, 300), evidence: str(s?.evidence, 400) }))
      .filter((s) => s.point),
    gaps: list(raw?.gaps, 6)
      .map((g) => ({
        requirement: str(g?.requirement, 300),
        whyItMatters: str(g?.whyItMatters, 400),
        relatedExperience: list(g?.relatedExperience, 3).map((q) => str(q, 250)).filter(Boolean),
        howToBuild: str(g?.howToBuild, 400)
      }))
      .filter((g) => g.requirement),
    // Weak lines are pointed out, never rewritten; the coach works on them with the student.
    weakLines: list(raw?.weakLines, 4)
      .map((w) => ({ section: str(w?.section, 40) || 'Other', current: str(w?.current, 600), whyWeak: str(w?.whyWeak, 400) }))
      .filter((w) => w.current),
    eligibilityChecks: list(raw?.eligibilityChecks, 6).map((c) => str(c, 200)).filter(Boolean),
    coverLetter: null
  };

  if (hasCoverLetter && raw?.coverLetter && typeof raw.coverLetter === 'object') {
    result.coverLetter = {
      score: clampScore(raw.coverLetter.score),
      summary: str(raw.coverLetter.summary, 1000),
      strengths: list(raw.coverLetter.strengths, 5).map((s) => str(s, 300)).filter(Boolean),
      improvements: list(raw.coverLetter.improvements, 6)
        .map((i) => ({ issue: str(i?.issue, 300), suggestion: str(i?.suggestion, 500) }))
        .filter((i) => i.issue || i.suggestion)
    };
  }

  return result;
}

const S = SchemaType;
const strArray = { type: S.ARRAY, items: { type: S.STRING } };

/** Gemini enforces this shape, so matchScore is always a number. */
function buildResponseSchema(hasCoverLetter) {
  const properties = {
    matchScore: { type: S.INTEGER, description: '0-100 ATS + recruiter match for this job' },
    verdict: { type: S.STRING, format: 'enum', enum: ['strong', 'moderate', 'weak'] },
    scoreRationale: { type: S.STRING },
    summary: { type: S.STRING },
    keywords: {
      type: S.OBJECT,
      properties: { matched: strArray, missing: strArray },
      required: ['matched', 'missing']
    },
    strengths: {
      type: S.ARRAY,
      items: { type: S.OBJECT, properties: { point: { type: S.STRING }, evidence: { type: S.STRING } }, required: ['point'] }
    },
    gaps: {
      type: S.ARRAY,
      items: {
        type: S.OBJECT,
        properties: {
          requirement: { type: S.STRING },
          whyItMatters: { type: S.STRING },
          relatedExperience: strArray,
          howToBuild: { type: S.STRING }
        },
        required: ['requirement', 'whyItMatters', 'relatedExperience']
      }
    },
    weakLines: {
      type: S.ARRAY,
      items: {
        type: S.OBJECT,
        properties: { section: { type: S.STRING }, current: { type: S.STRING }, whyWeak: { type: S.STRING } },
        required: ['current', 'whyWeak']
      }
    }
  };
  properties.eligibilityChecks = strArray;
  const required = ['matchScore', 'verdict', 'summary', 'keywords', 'strengths', 'gaps', 'weakLines', 'eligibilityChecks'];

  if (hasCoverLetter) {
    properties.coverLetter = {
      type: S.OBJECT,
      properties: {
        score: { type: S.INTEGER },
        summary: { type: S.STRING },
        strengths: strArray,
        improvements: {
          type: S.ARRAY,
          items: { type: S.OBJECT, properties: { issue: { type: S.STRING }, suggestion: { type: S.STRING } } }
        }
      },
      required: ['score', 'summary']
    };
    required.push('coverLetter');
  }
  return { type: S.OBJECT, properties, required };
}

async function generateJdFeedback({ keys, resumeText, jdText, jobTitle, companyName, coverLetterText }) {
  const cover = coverLetterText ? coverLetterText.slice(0, LIMITS.coverLetter) : '';
  const prompt = buildPrompt({
    resumeText: resumeText.slice(0, LIMITS.resume),
    jdText: jdText.slice(0, LIMITS.jd),
    jobTitle,
    companyName,
    coverLetterText: cover
  });

  const hasCoverLetter = Boolean(cover);
  const result = await generateJson({
    keys,
    prompt,
    temperature: 0.2,
    responseSchema: buildResponseSchema(hasCoverLetter),
    // Runs inside the retry loop, so an answer without a score is retried.
    validate: (raw) => sanitize(raw, { hasCoverLetter }),
    label: 'JDFeedback'
  });
  return {
    result,
    aiModel: MODEL,
    promptVersion: PROMPT_VERSION
  };
}

module.exports = { generateJdFeedback, computeSkillCoverage, LIMITS, PROMPT_VERSION };
