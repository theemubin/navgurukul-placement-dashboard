/**
 * AI Enricher Service
 * Uses Google Gemini AI to analyze grammar, bullet quality, weak statements, and generate improvement suggestions.
 * 
 * IMPORTANT:
 * - AI is NOT asked for a numeric score.
 * - AI output is validated and converted into structured suggestions/issues.
 * - If AI fails, is rate-limited, or disabled, system falls back to empty enrichment without breaking.
 */

const { SchemaType: S } = require('@google/generative-ai');
const { generateJson } = require('./geminiClient');

const RUBRIC_KEYS = ['impact', 'clarity', 'experienceDepth', 'skillProof'];

const RUBRIC_GUIDE = `
RUBRIC. Rate each dimension 1 to 5 by comparing with these anchors. Be strict:
most student resumes are a 2 or a 3. A 4 is better than most resumes you see; a 5
is rare and only when nearly every line meets the description. Do not round up to
be kind. Ratings are about this resume as written, not the person's potential.

impact (do the lines show what the person did and what came of it?)
  1 = lists of duties or traits only ("responsible for", "hard working"), no actions
  2 = some actions but vague ("did a project on marketing", "worked on Excel"), no results or scale
  3 = clear actions in most lines; few results or numbers
  4 = most lines have a specific action plus scale or a result
  5 = nearly every line has a specific action, scale and a result

clarity (grammar, spelling, easy to read in a few seconds)
  1 = many errors or hard to follow
  2 = several errors, long or unclear sentences
  3 = mostly correct with a few errors or awkward lines
  4 = clean and easy to scan, at most one or two small slips
  5 = flawless and very easy to scan

experienceDepth (projects, internships, jobs or activities described with what, how and outcome; for freshers, college and community work count fully)
  1 = nothing described, or titles only
  2 = entries named with one vague line each
  3 = entries with what was done, little on how or the outcome
  4 = most entries say what, how (tools or methods) and an outcome
  5 = every entry is specific, shows ownership and outcome

skillProof (listed skills are demonstrated in experience/project lines)
  1 = skills listed with no evidence anywhere
  2 = one or two skills shown in use, most only listed
  3 = about half of the key skills shown in use
  4 = most key skills shown in use with context
  5 = every key skill is backed by a specific line
`;

const RESPONSE_SCHEMA = {
  type: S.OBJECT,
  properties: {
    rubric: {
      type: S.OBJECT,
      properties: Object.fromEntries(RUBRIC_KEYS.map(k => [k, {
        type: S.OBJECT,
        properties: {
          rating: { type: S.INTEGER, description: '1 to 5, using the anchors' },
          reason: { type: S.STRING, description: 'One sentence that points to the resume' }
        },
        required: ['rating', 'reason']
      }])),
      required: RUBRIC_KEYS
    },
    weakBullets: {
      type: S.ARRAY,
      items: {
        type: S.OBJECT,
        properties: {
          original: { type: S.STRING, description: 'The line copied exactly from the resume' },
          issue: { type: S.STRING, description: 'Why a recruiter would skip it, in one plain sentence' },
          coachQuestions: {
            type: S.ARRAY,
            items: { type: S.STRING },
            description: '2 or 3 short questions that help the student recall real details for this line'
          },
          parallelExample: {
            type: S.STRING,
            description: 'Before -> after for a completely different activity, showing the same kind of fix'
          }
        },
        required: ['original', 'issue', 'coachQuestions', 'parallelExample']
      }
    },
    grammarIssues: {
      type: S.ARRAY,
      items: {
        type: S.OBJECT,
        properties: { text: { type: S.STRING }, suggestion: { type: S.STRING } },
        required: ['text', 'suggestion']
      }
    },
    topSuggestions: {
      type: S.ARRAY,
      items: {
        type: S.OBJECT,
        properties: {
          category: { type: S.STRING, format: 'enum', enum: ['content', 'sections', 'readability', 'experienceQuality', 'skillEvidence'] },
          suggestion: { type: S.STRING },
          example: { type: S.STRING },
          priority: { type: S.STRING, format: 'enum', enum: ['high', 'medium', 'low'] }
        },
        required: ['category', 'suggestion', 'priority']
      }
    },
    aiSummary: { type: S.STRING }
  },
  required: ['rubric', 'weakBullets', 'grammarIssues', 'topSuggestions', 'aiSummary']
};

async function enrichWithAI({ keys, parsedResume, strict = false }) {
  if (!keys || !Array.isArray(keys) || keys.length === 0) {
    if (strict) {
      const err = new Error('No AI API key configured');
      err.code = 'NO_API_KEY';
      throw err;
    }
    console.log('[AIEnricher] No AI keys configured. Skipping AI enrichment.');
    return getFallbackEnrichment(parsedResume);
  }

  const resumeSnippet = (parsedResume.rawText || '').slice(0, 15000);

  const prompt = `
You are a strict, experienced recruiter reviewing a resume for domain: ${parsedResume.detectedDomain || 'General'}.
Is Fresher: ${parsedResume.isFresher ? 'Yes (judge against other freshers; college, volunteer and community work count)' : 'No'}.

CRITICAL INSTRUCTIONS:
1. DO NOT give an overall score. Rate only the rubric below; the score is computed from it.
2. Be honest. Inflated ratings hurt the student: they apply with a weak resume and get rejected.
3. Each rubric reason must point to something specific in the resume.
4. List up to 6 of the weakest bullet lines (copy them exactly), every grammar or spelling error you find,
   and 3 to 5 top suggestions ordered by impact.

COACHING, NOT REWRITING (the student must write their own lines):
- NEVER write a new version of the student's line, not even partly. Do not suggest wording for it.
  You do not know the facts (numbers, results, tools), and inventing them would make the resume untrue.
- For each weak line give 2 or 3 coachQuestions in simple English (short sentences, everyday words)
  that help the student remember real details they could add. Good questions ask about:
  how many / how often / for whom; what they actually made or did with their own hands;
  what changed or who it helped; which tool or method they used.
  For "Studied / Learned / Practiced" lines, ask whether they ever USED it: an assignment, a project,
  a college event, a family business, a real person they helped, and what they produced.
- Never put a guessed answer inside a question (not "Did you help 50 students?").
- parallelExample: one short before -> after pair about a COMPLETELY DIFFERENT activity
  (for example a cricket team, a tuition class, a shop, a village event), showing the same kind of fix.
  It must not share the student's topic, role or key words.
- topSuggestions: the example field follows the same rule (a different situation, never their own line).
5. aiSummary: 2 to 3 plain sentences. Say the single biggest thing holding this resume back.
   Do not open with praise if the resume is weak.
${RUBRIC_GUIDE}
Resume Text:
"""
${resumeSnippet}
"""
`;

  try {
    return await generateJson({
      keys,
      prompt,
      temperature: 0.2,
      responseSchema: RESPONSE_SCHEMA,
      label: 'ATSReview',
      validate: (raw) => {
        const clean = validateAndSanitizeAIOutput(raw, parsedResume);
        // The rubric drives part of the score; retry if the model mostly skipped it.
        // A missing dimension just falls back to the rule score for that category.
        if (Object.keys(clean.rubric).length < 2) {
          const err = new SyntaxError('AI review is missing rubric ratings');
          throw err;
        }
        return clean;
      }
    });
  } catch (error) {
    // Strict callers (the student ATS checker) surface the error so the UI can
    // ask for a key or explain the failure instead of showing a rules-only score.
    if (strict) throw error;
    console.warn('[AIEnricher] AI enrichment failed, falling back to rule-based enrichment:', error.message);
    return getFallbackEnrichment(parsedResume);
  }
}

function validateAndSanitizeAIOutput(parsed, parsedResume) {
  const result = {
    rubric: {},
    weakBullets: [],
    grammarIssues: [],
    topSuggestions: [],
    aiSummary: ''
  };

  if (Array.isArray(parsed?.weakBullets)) {
    result.weakBullets = parsed.weakBullets.map(wb => ({
      original: String(wb.original || '').trim(),
      issue: String(wb.issue || '').trim(),
      coachQuestions: (Array.isArray(wb.coachQuestions) ? wb.coachQuestions : [])
        .map(q => String(q || '').trim())
        .filter(Boolean)
        .slice(0, 3),
      parallelExample: String(wb.parallelExample || '').trim()
    })).filter(wb => wb.original && (wb.issue || wb.coachQuestions.length));
  }

  if (Array.isArray(parsed?.grammarIssues)) {
    result.grammarIssues = parsed.grammarIssues.map(gi => ({
      text: String(gi.text || '').trim(),
      suggestion: String(gi.suggestion || '').trim()
    })).filter(gi => gi.text && gi.suggestion);
  }

  if (Array.isArray(parsed?.topSuggestions)) {
    const validCats = ['content', 'sections', 'readability', 'experienceQuality', 'skillEvidence'];
    result.topSuggestions = parsed.topSuggestions.map(ts => ({
      category: validCats.includes(ts.category) ? ts.category : 'content',
      suggestion: String(ts.suggestion || '').trim(),
      example: String(ts.example || '').trim(),
      priority: ['high', 'medium', 'low'].includes(ts.priority) ? ts.priority : 'medium'
    })).filter(ts => ts.suggestion);
  }

  RUBRIC_KEYS.forEach(k => {
    const entry = parsed?.rubric?.[k];
    const rating = Math.round(Number(entry?.rating));
    if (rating >= 1 && rating <= 5) {
      result.rubric[k] = { rating, reason: String(entry?.reason || '').trim().slice(0, 400) };
    }
  });

  result.aiSummary = String(parsed?.aiSummary || '').trim();

  return result;
}

function getFallbackEnrichment(parsedResume) {
  const fallbackSuggestions = [];

  if (parsedResume.wordCount < 250) {
    fallbackSuggestions.push({
      category: 'readability',
      suggestion: 'Expand your resume length with detailed responsibilities and project descriptions.',
      example: 'Add 2-3 bullet points per role or project describing tools used and results achieved.',
      priority: 'high'
    });
  }

  if (parsedResume.skills.length < 5) {
    fallbackSuggestions.push({
      category: 'skillEvidence',
      suggestion: `Add core domain skills for ${parsedResume.detectedDomain || 'your target career'}.`,
      example: 'Include both technical tools and domain-specific methodologies.',
      priority: 'medium'
    });
  }

  return {
    weakBullets: [],
    grammarIssues: [],
    topSuggestions: fallbackSuggestions,
    aiSummary: `Resume parsed under ${parsedResume.detectedDomain || 'General'} domain.`
  };
}

module.exports = {
  enrichWithAI,
  validateAndSanitizeAIOutput,
  RUBRIC_KEYS
};
