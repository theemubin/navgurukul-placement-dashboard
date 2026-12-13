/**
 * ATS Scoring Engine
 * Deterministic scoring engine that computes overall & category scores from structured check results.
 * 
 * Rules:
 * - AI does NOT pick the score. When an AI review is present, its rubric
 *   ratings (1 to 5 against fixed anchors) are blended with the rule checks
 *   in four categories; the arithmetic stays here.
 * - Checks give partial credit (check.score from 0 to 1).
 * - Freshers & non-technical candidates are scored fairly without unfair penalties.
 */

// Rubric rating -> share of the category. 3 is "plain but clear", not "good".
const RATING_VALUE = { 1: 0.1, 2: 0.35, 3: 0.6, 4: 0.8, 5: 1 };
// Which rubric dimension feeds which category.
const RUBRIC_CATEGORY = {
  impact: 'content',
  clarity: 'readability',
  experienceDepth: 'experienceQuality',
  skillProof: 'skillEvidence'
};
const AI_SHARE = 0.5;

// Most weight sits on substance (what the lines say). Contact details and
// section headers are basics almost everyone has, so they carry less.
const CATEGORY_CONFIG = {
  experienced: {
    content: { maxScore: 25, label: 'Content Quality & Impact' },
    sections: { maxScore: 10, label: 'Essential Sections' },
    atsEssentials: { maxScore: 15, label: 'ATS Formatting & Essentials' },
    readability: { maxScore: 10, label: 'Readability & Layout' },
    experienceQuality: { maxScore: 25, label: 'Experience Quality & Metrics' },
    skillEvidence: { maxScore: 15, label: 'Skill Evidence & Context' }
  },
  fresher: {
    content: { maxScore: 25, label: 'Content Quality & Impact' },
    sections: { maxScore: 10, label: 'Essential Sections' },
    atsEssentials: { maxScore: 15, label: 'ATS Formatting & Essentials' },
    readability: { maxScore: 15, label: 'Readability & Layout' },
    experienceQuality: { maxScore: 20, label: 'Project & Academic History' },
    skillEvidence: { maxScore: 15, label: 'Skill Evidence & Context' }
  }
};

// A resume with very little text cannot score well however tidy it is.
function lengthCap(wordCount) {
  if (wordCount < 100) return 45;
  if (wordCount < 150) return 60;
  return 100;
}

function calculateAtsScore({ parsedResume, checks, aiEnrichment = {} }) {
  const config = parsedResume.isFresher ? CATEGORY_CONFIG.fresher : CATEGORY_CONFIG.experienced;
  const categoriesResult = {};
  let totalComputedScore = 0;

  const categoryCheckGroups = {
    content: [],
    sections: [],
    atsEssentials: [],
    readability: [],
    experienceQuality: [],
    skillEvidence: []
  };

  // Group checks by category
  checks.forEach(check => {
    if (categoryCheckGroups[check.category]) {
      categoryCheckGroups[check.category].push(check);
    }
  });

  // Calculate each category score deterministically
  Object.keys(config).forEach(catKey => {
    const catConfig = config[catKey];
    const catChecks = categoryCheckGroups[catKey] || [];

    let totalPossibleWeight = 0;
    let passedWeight = 0;
    let passedCount = 0;

    catChecks.forEach(check => {
      const credit = typeof check.score === 'number' ? check.score : (check.passed ? 1 : 0);
      totalPossibleWeight += check.weight;
      passedWeight += check.weight * credit;
      if (check.passed) passedCount++;
    });

    const ruleRatio = totalPossibleWeight > 0 ? passedWeight / totalPossibleWeight : 0;
    const rubricKey = Object.keys(RUBRIC_CATEGORY).find(k => RUBRIC_CATEGORY[k] === catKey);
    const rating = rubricKey ? aiEnrichment.rubric?.[rubricKey]?.rating : null;
    const ratio = RATING_VALUE[rating] != null
      ? (1 - AI_SHARE) * ruleRatio + AI_SHARE * RATING_VALUE[rating]
      : ruleRatio;
    const catScore = Math.round(ratio * catConfig.maxScore);
    const catPercentage = Math.round(ratio * 100);

    totalComputedScore += catScore;

    categoriesResult[catKey] = {
      score: catScore,
      maxScore: catConfig.maxScore,
      percentage: catPercentage,
      passedChecks: passedCount,
      totalChecks: catChecks.length,
      ruleScore: Math.round(ruleRatio * 100),
      aiRating: RATING_VALUE[rating] != null ? rating : null
    };
  });

  const cap = lengthCap(parsedResume.wordCount || 0);
  const overallScore = Math.min(cap, Math.max(0, Math.round(totalComputedScore)));

  // Collect failed check issues
  const issues = [];
  checks.forEach(check => {
    if (!check.passed) {
      issues.push({
        id: check.id,
        category: check.category,
        severity: check.severity || 'suggestion',
        title: check.title,
        description: check.description || '',
        recommendation: check.recommendation || '',
        example: check.example || ''
      });
    }
  });

  // Include AI weak bullets into issues if present
  if (Array.isArray(aiEnrichment.weakBullets)) {
    aiEnrichment.weakBullets.forEach((wb, idx) => {
      issues.push({
        id: `ai_weak_bullet_${idx}`,
        category: 'experienceQuality',
        severity: 'suggestion',
        title: 'Weak bullet point phrasing',
        description: `Original: "${wb.original}" - ${wb.issue}`,
        recommendation: `Rewrite to emphasize action & impact.`,
        example: wb.suggestedRewrite
      });
    });
  }

  // Compile final suggestions list
  const suggestions = [];
  if (Array.isArray(aiEnrichment.topSuggestions)) {
    aiEnrichment.topSuggestions.forEach(sug => {
      suggestions.push({
        category: sug.category || 'content',
        suggestion: sug.suggestion,
        example: sug.example || '',
        priority: sug.priority || 'medium'
      });
    });
  }

  // Fallback suggestions if none were returned
  if (suggestions.length === 0 && issues.length > 0) {
    issues.slice(0, 3).forEach(iss => {
      suggestions.push({
        category: iss.category,
        suggestion: iss.recommendation || iss.title,
        example: iss.example || '',
        priority: iss.severity === 'critical' ? 'high' : 'medium'
      });
    });
  }

  if (cap < 100 && totalComputedScore > cap) {
    issues.unshift({
      id: 'score_length_cap',
      category: 'readability',
      severity: 'critical',
      title: `Score capped at ${cap}: resume has too little content`,
      description: `Only ${parsedResume.wordCount} words were read. A recruiter cannot judge your skills from this much.`,
      recommendation: 'Describe your projects, internships, volunteering and college activities in 2 to 3 lines each.',
      example: ''
    });
  }

  return {
    overallScore,
    scoreCap: cap < 100 ? cap : null,
    categories: categoriesResult,
    issues,
    suggestions,
    detectedSections: parsedResume.detectedSections || [],
    detectedSkills: parsedResume.skills || [],
    normalizedResume: {
      isFresher: parsedResume.isFresher,
      detectedDomain: parsedResume.detectedDomain,
      contact: parsedResume.contact,
      summary: parsedResume.contact?.summary || '',
      experienceCount: parsedResume.experienceCount,
      projectsCount: parsedResume.projectsCount,
      educationCount: parsedResume.detectedSections.includes('education') ? 1 : 0,
      certificationsCount: parsedResume.detectedSections.includes('certifications') ? 1 : 0,
      wordCount: parsedResume.wordCount,
      charCount: parsedResume.charCount
    }
  };
}

module.exports = {
  calculateAtsScore,
  CATEGORY_CONFIG,
  lengthCap,
  RATING_VALUE,
  RUBRIC_CATEGORY
};
