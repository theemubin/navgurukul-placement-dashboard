/**
 * Resume Parser Service
 * Extracts and normalizes unstructured text into a structured internal representation.
 * Supports technical & non-technical roles (HR, Marketing, Finance, Sales, Ops, Design, etc.)
 */

const DOMAIN_KEYWORDS = {
  'Software Development': [
    'javascript', 'typescript', 'python', 'java', 'c++', 'c#', 'php', 'ruby', 'go', 'rust', 'swift', 'kotlin',
    'react', 'angular', 'vue', 'node', 'express', 'next.js', 'django', 'flask', 'spring', 'html', 'css',
    'sql', 'mongodb', 'postgresql', 'mysql', 'redis', 'aws', 'docker', 'kubernetes', 'git', 'api', 'rest',
    'full stack', 'frontend', 'backend', 'developer', 'software engineer', 'web development'
  ],
  'HR': [
    'hr', 'human resources', 'recruitment', 'talent acquisition', 'onboarding', 'offboarding', 'payroll',
    'employee relations', 'hris', 'performance management', 'talent management', 'compliance', 'sourcing',
    'screening', 'interviewing', 'workplace culture', 'hr policies', 'labor laws'
  ],
  'Digital Marketing': [
    'marketing', 'digital marketing', 'seo', 'sem', 'social media', 'google analytics', 'content marketing',
    'email marketing', 'copywriting', 'lead generation', 'ppc', 'brand management', 'campaigns', 'conversion rate',
    'meta ads', 'google ads', 'content strategy', 'growth marketing'
  ],
  'Finance': [
    'finance', 'accounting', 'financial analysis', 'budgeting', 'auditing', 'general ledger', 'taxation',
    'financial modeling', 'quickbooks', 'tally', 'excel', 'balance sheet', 'cash flow', 'forecasting',
    'accounts payable', 'accounts receivable', 'cost analysis', 'compliance'
  ],
  'Sales': [
    'sales', 'business development', 'b2b', 'b2c', 'crm', 'salesforce', 'hubspot', 'lead generation',
    'cold calling', 'negotiation', 'account management', 'deal closing', 'pipeline management', 'revenue growth',
    'client relations', 'territory management'
  ],
  'Operations': [
    'operations', 'supply chain', 'logistics', 'inventory management', 'process improvement', 'workflow',
    'vendor management', 'quality control', 'procurement', 'resource allocation', 'operations management',
    'standard operating procedures', 'sop'
  ],
  'Business': [
    'project management', 'agile', 'scrum', 'business analysis', 'stakeholder management', 'strategy',
    'product management', 'business strategy', 'data analysis', 'kpis', 'risk management', 'requirements gathering'
  ],
  'Design': [
    'ui/ux', 'user experience', 'user interface', 'figma', 'adobe xd', 'photoshop', 'illustrator',
    'graphic design', 'user research', 'wireframing', 'prototyping', 'design system', 'typography', 'visual design'
  ]
};

const COMMON_SKILLS = {
  technical: [
    'javascript', 'python', 'java', 'react', 'node', 'sql', 'html', 'css', 'git', 'c++', 'aws', 'mongodb',
    'express', 'typescript', 'django', 'flutter', 'docker', 'mysql', 'postgresql', 'figma', 'excel', 'word', 'powerpoint'
  ],
  nonTechnical: [
    'communication', 'teamwork', 'leadership', 'problem solving', 'time management', 'critical thinking',
    'public speaking', 'negotiation', 'customer service', 'organization', 'adaptability', 'project management',
    'analytical skills', 'creativity', 'conflict resolution', 'multitasking'
  ],
  domainSpecific: [
    'recruitment', 'sourcing', 'payroll', 'seo', 'content strategy', 'financial modeling', 'taxation',
    'budgeting', 'lead generation', 'cold calling', 'salesforce', 'vendor management', 'inventory control',
    'ui/ux design', 'wireframing', 'user research', 'copywriting', 'market research'
  ]
};

function normalizeWhitespace(text) {
  if (!text) return '';
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\t/g, ' ').replace(/ +/g, ' ').trim();
}

function extractContactInfo(text) {
  const contact = {
    name: '',
    email: '',
    phone: '',
    linkedin: '',
    github: '',
    portfolio: '',
    location: ''
  };

  if (!text) return contact;

  // Email regex
  const emailMatch = text.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/);
  if (emailMatch) contact.email = emailMatch[0].toLowerCase();

  // Phone regex
  // Handles "+91 98765 43210", "98765-43210", "(022) 2345 6789"; skips year ranges.
  const phoneCandidates = text.match(/\+?\(?\d[\d\s().-]{8,16}\d/g) || [];
  const phone = phoneCandidates.find(c => {
    const digits = c.replace(/\D/g, '').length;
    return digits >= 10 && digits <= 13 && !/(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}/.test(c);
  });
  if (phone) contact.phone = phone.trim();

  // LinkedIn
  const linkedinMatch = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  if (linkedinMatch) contact.linkedin = linkedinMatch[0];

  // GitHub
  const githubMatch = text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);
  if (githubMatch) contact.github = githubMatch[0];

  // Portfolio / Website
  // Remove email addresses first, otherwise "gmail.com" counts as a portfolio.
  const withoutEmails = text.replace(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, ' ');
  const websiteMatch = withoutEmails.match(/(?:https?:\/\/)?(?:www\.)?[a-zA-Z0-9-]+\.(?:com|io|me|dev|org|net|in|app|site)(?:\/[^\s]*)?/gi);
  if (websiteMatch) {
    const portfolio = websiteMatch.find(url => !/linkedin\.com|github\.com|(?:gmail|yahoo|outlook|hotmail|rediffmail|icloud)\./i.test(url));
    if (portfolio) contact.portfolio = portfolio;
  }

  // First line or header heuristics for name
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length > 0) {
    const candidate = lines[0];
    if (candidate.length < 50 && !candidate.includes('@') && !/resume|cv|curriculum/i.test(candidate)) {
      contact.name = candidate;
    }
  }

  return contact;
}

// Section headers, matched against short lines only so a word like
// "experience" inside a sentence does not count as a section.
const HEADER_PATTERNS = {
  summary: /^(?:professional\s+|career\s+|personal\s+)?(?:summary|profile|about\s+me|objective|executive\s+summary)\b/i,
  experience: /^(?:work\s+|professional\s+|relevant\s+)?(?:experience|employment(?:\s+history)?|work\s+history|internships?|training\s*&?\s*internships?)\b/i,
  education: /^(?:education(?:al)?(?:\s+(?:details|qualifications?|background))?|academic(?:\s+(?:background|details|qualifications?))?|qualifications?)\b/i,
  skills: /^(?:technical\s+|key\s+|core\s+|professional\s+|soft\s+|functional\s+)?(?:skills|competencies|areas\s+of\s+expertise|tools(?:\s*&\s*technologies)?)\b/i,
  projects: /^(?:key\s+|academic\s+|personal\s+|side\s+|major\s+|minor\s+)?projects?\b/i,
  certifications: /^(?:certifications?|certificates?|licenses|courses|trainings?)\b/i,
  achievements: /^(?:achievements|accomplishments|awards(?:\s*&\s*\w+)?|honou?rs|recognition)\b/i,
  activities: /^(?:extra[-\s]?curricular(?:\s+activities)?|co[-\s]?curricular(?:\s+activities)?|volunteer(?:ing|\s+(?:experience|work))?|positions?\s+of\s+responsibility|responsibilities|leadership(?:\s+(?:experience|roles?|&\s*activities))?|student\s+(?:council|leadership|activities|clubs?|body)|clubs?(?:\s*&\s*societies)?|community\s+(?:work|service|involvement)|involvement|social\s+work|activities)\b/i,
  coursework: /^(?:relevant\s+|key\s+|academic\s+)?(?:coursework|courses\s+(?:taken|completed)|modules|subjects|training\s+programs?|learning\s+modules)\b/i,
  languages: /^languages(?:\s+known)?\b/i,
  other: /^(?:hobbies|interests|personal\s+(?:details|information|info)|declaration|references|strengths)\b/i
};

// Sections whose lines describe what the candidate did.
const CONTENT_SECTIONS = ['experience', 'projects', 'activities', 'achievements', 'coursework'];
// Sections where a full sentence still describes work (a coursework line under
// Education, a role under an unrecognised heading). Skills/languages never do.
const NON_CONTENT_SECTIONS = ['skills', 'languages', 'other', 'summary'];
// A sentence that opens with a past-tense verb ("Coordinated", "Practiced", "Led").
const VERB_OPENER_RE = /^(?:[A-Za-z]+ed|led|built|ran|taught|won|wrote|made|did|set|met|held|drove|grew|sold|cut|gave|took|began|learnt|spoke|found|brought|kept|sent|spent|thought|understood|fought)\b/i;
const BULLET_RE = /^(?:[•●▪◦■►➢✓\-*–]|\d+[.)])\s*/;

const DATE_RANGE_RE = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*)?(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:present|current|till\s+date|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*)?(?:19|20)\d{2})/i;

function headerKey(line) {
  const t = line.replace(/[:\-–|•]+\s*$/, '').trim();
  if (!t || t.length > 45 || t.split(/\s+/).length > 5) return null;
  for (const [key, re] of Object.entries(HEADER_PATTERNS)) {
    if (re.test(t)) return key;
  }
  return null;
}

/**
 * Split resume lines by section header. Lines that continue a wrapped
 * sentence (start in lowercase) are joined to the previous line.
 * Returns { found: [keys], lines: { key: [line] }, preamble: [line] }.
 */
function splitSections(text) {
  const result = { found: [], lines: {}, preamble: [] };
  let current = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const key = headerKey(line);
    if (key) {
      current = key;
      if (!result.found.includes(key)) result.found.push(key);
      result.lines[key] = result.lines[key] || [];
      continue;
    }
    const bucket = current ? result.lines[current] : result.preamble;
    const prev = bucket[bucket.length - 1];
    if (prev && /^[a-z(]/.test(line) && !BULLET_RE.test(line)) {
      bucket[bucket.length - 1] = `${prev} ${line}`;
    } else {
      bucket.push(line);
    }
  }
  return result;
}

function detectSections(text) {
  const sections = new Set();
  const lower = text.toLowerCase();

  const sectionPatterns = {
    summary: /\b(summary|professional summary|profile|about me|objective|career objective|executive summary)\b/i,
    experience: /\b(experience|work experience|professional experience|employment history|work history|internships)\b/i,
    education: /\b(education|academic background|qualifications|academic details)\b/i,
    skills: /\b(skills|technical skills|key skills|core competencies|functional skills|areas of expertise|competencies)\b/i,
    projects: /\b(projects|key projects|academic projects|side projects|personal projects)\b/i,
    certifications: /\b(certifications|certificates|licenses|courses|trainings)\b/i,
    achievements: /\b(achievements|accomplishments|awards|honors|recognition)\b/i,
    languages: /\b(languages|languages known)\b/i
  };

  Object.entries(sectionPatterns).forEach(([sectionKey, pattern]) => {
    if (pattern.test(lower)) {
      sections.add(sectionKey);
    }
  });

  return Array.from(sections);
}

function detectDomain(text) {
  const lower = text.toLowerCase();
  const scores = {};

  Object.entries(DOMAIN_KEYWORDS).forEach(([domain, keywords]) => {
    let count = 0;
    keywords.forEach(kw => {
      if (lower.includes(kw)) {
        count++;
      }
    });
    scores[domain] = count;
  });

  let topDomain = 'General';
  let maxCount = 0;

  Object.entries(scores).forEach(([domain, count]) => {
    if (count > maxCount) {
      maxCount = count;
      topDomain = domain;
    }
  });

  return topDomain;
}

function detectFresher(text, experienceCount) {
  const lower = text.toLowerCase();
  if (experienceCount === 0) return true;
  if (/\b(fresher|recent graduate|student|currently studying|pursuing|entry-level)\b/i.test(lower) && experienceCount <= 1) {
    return true;
  }
  return false;
}

function detectSkills(text) {
  const lower = text.toLowerCase();
  const detected = [];
  const seen = new Set();

  const allCategories = [
    { cat: 'technical', list: COMMON_SKILLS.technical },
    { cat: 'soft', list: COMMON_SKILLS.nonTechnical },
    { cat: 'domain', list: COMMON_SKILLS.domainSpecific }
  ];

  allCategories.forEach(({ cat, list }) => {
    list.forEach(skill => {
      const regex = new RegExp(`\\b${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (regex.test(lower) && !seen.has(skill)) {
        seen.add(skill);
        // Check if skill appears in multiple contexts (e.g. in experience/projects bullet points)
        const occurrences = (lower.match(new RegExp(regex.source, 'gi')) || []).length;
        detected.push({
          name: skill.charAt(0).toUpperCase() + skill.slice(1),
          category: cat,
          hasEvidence: occurrences > 1,
          evidenceContext: occurrences > 1 ? `Found in ${occurrences} places` : 'Mentioned in resume'
        });
      }
    });
  });

  return detected;
}

function parseResume(rawText, metadata = {}) {
  const text = normalizeWhitespace(rawText || '');
  const wordCount = text ? text.split(/\s+/).length : 0;
  const charCount = text ? text.length : 0;

  const contact = extractContactInfo(text);
  const sectionSplit = splitSections(text);
  const headersFound = sectionSplit.found.filter(k => k !== 'other').length >= 2;
  // Prefer real headers; fall back to keyword search when the PDF text lost its line breaks.
  const detectedSectionsList = headersFound
    ? sectionSplit.found.filter(k => k !== 'other')
    : detectSections(text);
  const detectedDomain = detectDomain(text);
  const skillsList = detectSkills(text);

  // Estimate experience & projects count by bullet line heuristics
  const lines = text.split('\n').map(l => l.trim());
  const bulletLines = lines.filter(l => BULLET_RE.test(l) && l.replace(BULLET_RE, '').length > 0);

  // Lines that describe what the candidate did: content sections, plus bullets
  // anywhere except education, skills, languages and personal details.
  const headersUsable = headersFound;
  let contentLines;
  // Sentences that start with a verb count wherever they sit, because headings
  // vary a lot ("Student Council", "Relevant Coursework", a job title).
  const looksLikeWorkLine = (l) => {
    const body = l.replace(BULLET_RE, '').trim();
    return body.split(/\s+/).length >= 6 && VERB_OPENER_RE.test(body);
  };
  if (headersUsable) {
    contentLines = CONTENT_SECTIONS.flatMap(k => sectionSplit.lines[k] || []);
    const elsewhere = Object.keys(sectionSplit.lines)
      .filter(k => !CONTENT_SECTIONS.includes(k) && !NON_CONTENT_SECTIONS.includes(k))
      .flatMap(k => sectionSplit.lines[k])
      .concat(sectionSplit.preamble)
      .filter(l => BULLET_RE.test(l) || looksLikeWorkLine(l));
    contentLines = contentLines.concat(elsewhere);
  } else {
    contentLines = lines.filter(l => BULLET_RE.test(l) || looksLikeWorkLine(l));
  }
  contentLines = contentLines
    .map(l => l.replace(BULLET_RE, '').trim())
    .filter(l => l.split(/\s+/).length >= 4);

  // Count experience blocks by date pattern matches
  const dateRanges = text.match(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)?\.?\s*\d{4}\s*(?:-|–|to)\s*(?:present|\d{4}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec\.?\s*\d{4})?/gi) || [];
  // With real headers, only date ranges under Experience count as jobs
  // (project, activity and education dates do not make someone experienced).
  const experienceCount = headersFound
    ? (sectionSplit.lines.experience || []).join('\n').match(new RegExp(DATE_RANGE_RE.source, 'gi'))?.length || 0
    : Math.max(0, dateRanges.length > 0 ? Math.floor(dateRanges.length / 2) : 0);
  const projectsCount = (text.match(/\b(project|built|created|designed|developed)\b/gi) || []).length > 2 ? 1 : 0;
  const isFresher = detectFresher(text, experienceCount);

  return {
    rawText: text,
    wordCount,
    charCount,
    contact,
    detectedSections: detectedSectionsList,
    detectedDomain,
    isFresher,
    skills: skillsList,
    experienceCount,
    projectsCount,
    bulletLinesCount: bulletLines.length,
    contentLines,
    sectionLines: sectionSplit.lines,
    headersDetected: headersUsable,
    metadata
  };
}

module.exports = {
  parseResume,
  normalizeWhitespace,
  extractContactInfo,
  detectSections,
  splitSections,
  detectDomain,
  detectFresher,
  detectSkills
};
