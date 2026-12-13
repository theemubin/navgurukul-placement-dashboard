/**
 * ATS Check Rules
 * Deterministic, domain-independent rules across 6 categories:
 * content, sections, atsEssentials, readability, experienceQuality, skillEvidence.
 *
 * Each check returns a graded `score` from 0 to 1 (partial credit), and
 * `passed` when the score is at least PASS_AT. Bars are set for a resume that
 * a recruiter would actually shortlist, not for "the section exists":
 * a typical fresher resume with vague lines should land around 45 to 65.
 *
 * Works for technical and non-technical candidates (HR, Marketing, Finance, Sales, Ops, etc.)
 */

const PASS_AT = 0.75;

const ACTION_VERBS = [
  'achieved', 'analyzed', 'analysed', 'arranged', 'assisted', 'automated', 'built', 'calculated', 'collaborated',
  'collected', 'completed', 'conducted', 'configured', 'contributed', 'coordinated', 'created', 'customized',
  'debugged', 'delivered', 'deployed', 'designed', 'developed', 'documented', 'drafted', 'edited', 'engineered',
  'enhanced', 'established', 'evaluated', 'executed', 'facilitated', 'gathered', 'generated', 'guided', 'handled',
  'helped', 'hosted', 'identified', 'implemented', 'improved', 'increased', 'initiated', 'integrated', 'interviewed',
  'introduced', 'launched', 'led', 'maintained', 'managed', 'mentored', 'migrated', 'monitored', 'negotiated',
  'optimized', 'optimised', 'organized', 'organised', 'participated', 'performed', 'planned', 'presented', 'prepared',
  'processed', 'produced', 'programmed', 'promoted', 'published', 'raised', 'recorded', 'recruited', 'redesigned',
  'reduced', 'refactored', 'reported', 'represented', 'researched', 'resolved', 'reviewed', 'scheduled', 'served',
  'set', 'solved', 'spearheaded', 'streamlined', 'supervised', 'supported', 'surveyed', 'taught', 'tested', 'tracked',
  'trained', 'translated', 'tutored', 'updated', 'volunteered', 'won', 'wrote', 'conducted', 'answered', 'assembled',
  'boosted', 'compiled', 'cut', 'drove', 'earned', 'expanded', 'grew', 'mobilized', 'operated', 'pitched', 'ranked',
  'saved', 'sold', 'used', 'utilized', 'utilised', 'worked', 'made', 'did', 'learned', 'learnt'
];
// Openers that say little about what the person did or achieved.
const WEAK_OPENERS = /^(?:responsible\s+for|worked\s+on|working\s+on|did|made|helped\s+(?:in|with)|involved\s+in|part\s+of|duties\s+(?:included|include)|learned|learnt|studied|practi[cs]ed|attended|understood|gained|explored|acquired|familiari[sz]ed|i\s+|my\s+|knowledge\s+of|basic\s+knowledge)\b/i;
const STRONG_VERB_RE = new RegExp(`^(?:${ACTION_VERBS.filter(v => !['worked', 'made', 'did', 'learned', 'learnt', 'helped', 'used'].includes(v)).join('|')})\\b`, 'i');

const CLICHES = [
  'hard working', 'hardworking', 'hard-working', 'reputed', 'esteemed', 'team player', 'quick learner',
  'fast learner', 'self-motivated', 'self motivated', 'go-getter', 'result-oriented', 'results-oriented',
  'result oriented', 'results-driven', 'results driven', 'dynamic', 'detail-oriented', 'detail oriented',
  'responsible for', 'worked on', 'duties included', 'various', 'etc', 'honest', 'sincere', 'punctual',
  'growth of the organization', 'growth of the company', 'utilize my skills', 'utilise my skills',
  'challenging environment', 'challenging position'
];

const RESULT_WORDS = /\b(?:resulted\s+in|replac\w*|pass(?:ed|ing)|zero|leading\s+to|led\s+to|which\s+(?:helped|improved|reduced|increased)|so\s+that|improv\w*|increas\w*|reduc\w*|sav(?:ed|ing)|grew|grow(?:th)?|boost\w*|achiev\w*|won|ranked|selected|awarded|recogni[sz]ed|cut|faster|fewer|more\s+than|served|reached|benefit\w*|enabl\w*|delivered|completed\s+\w+\s+(?:ahead|before|within)|on\s+time|accuracy|satisfaction)\b/i;

function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

// A number that shows scale or a result: not a year, a date, a phone number,
// a CGPA or a mark in the education section.
function hasQuantity(line) {
  const cleaned = line
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
    .replace(/\+?\d[\d\s-]{8,}\d/g, ' ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{1,2}\b/gi, ' ')
    .replace(/\b(?:cgpa|gpa|sgpa|percentage)\s*[:\-]?\s*\d+(?:\.\d+)?/gi, ' ');
  return /(?:\d+(?:\.\d+)?\s*(?:%|\+|x\b|k\b|lakh|lac|crore|cr\b|users|students|people|customers|clients|members|participants|hours|days|weeks|months|calls|queries|tickets|orders|sales|projects|pages|screens|events|schools|villages|families|leads|records|videos|posts|followers|views)|(?:₹|rs\.?|inr|\$)\s*\d|\b\d{2,}\b|\b(?:[2-9])\s+[a-z]+)/i.test(cleaned);
}

function makeCheck(base, score, passText, failText) {
  const s = round2(clamp01(score));
  const passed = s >= PASS_AT;
  const view = passed ? passText : failText;
  return {
    ...base,
    hideIssue: !!base.hideIssue && !passed,
    score: s,
    passed,
    severity: passed ? null : (s < 0.35 ? (base.severityIfFail || 'warning') : 'suggestion'),
    title: view.title,
    description: view.description,
    recommendation: passed ? null : (view.recommendation || null),
    example: passed ? null : (view.example || null)
  };
}

function runAtsChecks(parsedResume) {
  const {
    rawText,
    wordCount,
    contact,
    detectedSections,
    detectedDomain,
    isFresher,
    skills,
    bulletLinesCount,
    metadata = {}
  } = parsedResume;
  const contentLines = parsedResume.contentLines || [];
  const sectionLines = parsedResume.sectionLines || {};
  const lower = (rawText || '').toLowerCase();
  const lines = (rawText || '').split('\n').map(l => l.trim()).filter(Boolean);

  const checks = [];
  // With no lines describing work, the line-level checks all fail for the same
  // reason. Score them as 0 but report the cause once (sec_depth).
  const noLines = contentLines.length === 0;
  const LINE_CHECKS = ['cnt_quantifiable_impact', 'cnt_action_verbs', 'cnt_repetition', 'exp_outcomes', 'skl_evidence', 'rd_bullet_length'];
  const push = (check) => {
    const { severityIfFail, ...rest } = check;
    if (noLines && LINE_CHECKS.includes(rest.id)) rest.hideIssue = true;
    checks.push(rest);
  };

  // ==========================================
  // 1. CONTENT
  // ==========================================

  // 1.1 Extractable text
  push(makeCheck(
    { id: 'cnt_parse_rate', category: 'content', name: 'Text Parse Rate', weight: 3, severityIfFail: 'critical' },
    wordCount >= 150 ? 1 : wordCount >= 50 ? 0.5 : 0,
    { title: 'Text is extractable', description: `Read ${wordCount} words from your resume.` },
    {
      title: wordCount >= 50 ? 'Very little text found' : 'Text could not be read',
      description: `Only ${wordCount} words could be read. ATS software may see the same.`,
      recommendation: 'Export your resume as a text-based PDF from Word, Google Docs or Canva (not a photo or scan).'
    }
  ));

  // 1.2 Quantified lines (scale or result shown with a number)
  const quantified = contentLines.filter(hasQuantity);
  const quantTarget = isFresher ? 3 : 5;
  push(makeCheck(
    { id: 'cnt_quantifiable_impact', category: 'content', name: 'Numbers That Show Scale or Results', weight: 5 },
    quantified.length / quantTarget,
    {
      title: 'Lines show scale or results',
      description: `${quantified.length} of your ${contentLines.length} experience/project lines include a number (how many, how much, how often).`
    },
    {
      title: quantified.length ? 'Few lines show scale or results' : 'No lines show scale or results',
      description: `${quantified.length} of your ${contentLines.length} experience/project lines include a number. Years and marks are not counted. Aim for at least ${quantTarget}.`,
      recommendation: 'Where it is true, add how many people, how often, how big, or what changed (for example: students taught, events organised, hours saved).',
      example: 'Before: "Taught computer basics"\nAfter: "Taught computer basics to 25 students over 3 months"'
    }
  ));

  // 1.3 Lines that open with a clear action
  // Any past-tense opener counts ("Acted", "Mobilised"), except learning/duty phrases.
  const strongOpeners = contentLines.filter(l =>
    (STRONG_VERB_RE.test(l) || /^[A-Za-z]{3,}ed\b/.test(l)) && !WEAK_OPENERS.test(l) && !/^(?:interested|skilled|experienced|dedicated|motivated)\b/i.test(l));
  const weakOpeners = contentLines.filter(l => WEAK_OPENERS.test(l));
  const verbRatio = contentLines.length ? strongOpeners.length / contentLines.length : 0;
  push(makeCheck(
    { id: 'cnt_action_verbs', category: 'content', name: 'Lines Start With What You Did', weight: 5 },
    contentLines.length ? verbRatio / 0.6 : 0,
    {
      title: 'Lines start with clear actions',
      description: `${strongOpeners.length} of ${contentLines.length} lines start with an action verb (built, organised, taught…).`
    },
    {
      title: 'Many lines do not start with an action',
      description: contentLines.length
        ? `${strongOpeners.length} of ${contentLines.length} lines start with an action verb.${weakOpeners.length ? ` ${weakOpeners.length} start with phrases like "responsible for", "worked on" or "did".` : ''}`
        : 'No experience or project lines were found to check.',
      recommendation: 'Start each line with what you did: a specific verb such as built, organised, taught, analysed, resolved.',
      example: 'Before: "Responsible for event management"\nAfter: "Organised a 2-day college fest for 300 attendees"'
    }
  ));

  // 1.4 Generic phrases and clichés
  const clicheHits = CLICHES.filter(c => new RegExp(`\\b${c.replace(/[-\s]/g, '[-\\s]?')}\\b`, 'i').test(lower));
  push(makeCheck(
    { id: 'cnt_generic_phrases', category: 'content', name: 'Specific, Not Generic, Wording', weight: 4 },
    clicheHits.length <= 1 ? 1 : clicheHits.length <= 3 ? 0.5 : 0.1,
    { title: 'Wording is specific', description: 'Few generic phrases found.' },
    {
      title: 'Generic phrases found',
      description: `Found phrases recruiters skip over: ${clicheHits.slice(0, 6).map(c => `"${c}"`).join(', ')}.`,
      recommendation: 'Replace claims like "hard working" or "team player" with a line that shows it (what you did, with whom, and what came of it).'
    }
  ));

  // 1.5 Repeated openers
  const firstWords = contentLines.map(l => l.split(/\s+/)[0].toLowerCase()).filter(w => w.length > 2);
  const freq = {};
  firstWords.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
  const maxRep = Math.max(0, ...Object.values(freq));
  const repetitionOk = contentLines.length >= 3 && maxRep <= Math.max(2, Math.ceil(contentLines.length * 0.3));
  push(makeCheck(
    { id: 'cnt_repetition', category: 'content', name: 'Varied Line Openers', weight: 3, hideIssue: contentLines.length < 3 },
    contentLines.length < 3 ? 0.3 : repetitionOk ? 1 : 0.4,
    { title: 'Line openers are varied', description: 'Your lines start in different ways.' },
    {
      title: contentLines.length < 3 ? 'Too few lines to judge' : 'Many lines start the same way',
      description: contentLines.length < 3
        ? 'There are fewer than 3 experience or project lines.'
        : `"${Object.keys(freq).find(k => freq[k] === maxRep)}" starts ${maxRep} lines.`,
      recommendation: 'Use different verbs that match what you actually did in each line.'
    }
  ));

  // ==========================================
  // 2. SECTIONS
  // ==========================================

  const hasEducation = detectedSections.includes('education');
  const hasSkillsSec = detectedSections.includes('skills');
  const hasExpOrProj = detectedSections.includes('experience') || detectedSections.includes('projects') || detectedSections.includes('activities');
  const essentialFound = [hasEducation, hasSkillsSec, hasExpOrProj].filter(Boolean).length;
  push(makeCheck(
    { id: 'sec_essential_sections', category: 'sections', name: 'Essential Resume Sections', weight: 6, severityIfFail: 'critical' },
    essentialFound / 3,
    { title: 'Core sections found', description: `Found: ${detectedSections.join(', ')}.` },
    {
      title: 'Missing core section(s)',
      description: `Missing: ${[!hasEducation && 'Education', !hasSkillsSec && 'Skills', !hasExpOrProj && 'Experience or Projects'].filter(Boolean).join(', ')}.`,
      recommendation: 'Use clear headings on their own line: "Education", "Skills", "Experience" or "Projects".'
    }
  ));

  // 2.2 Summary that says something specific
  const summaryText = (sectionLines.summary || []).join(' ');
  const hasSummary = detectedSections.includes('summary');
  const genericSummary = /\b(?:reputed|esteemed|where\s+i\s+can|to\s+(?:work|grow|obtain|secure|get)\b|growth\s+of\s+(?:the\s+)?(?:organi[sz]ation|company)|utili[sz]e\s+my|challenging)\b/i.test(summaryText);
  const summaryWords = summaryText.split(/\s+/).filter(Boolean).length;
  const summaryScore = !hasSummary ? 0 : (genericSummary || (summaryText && summaryWords < 15)) ? 0.4 : 1;
  push(makeCheck(
    { id: 'sec_summary_presence', category: 'sections', name: 'Summary That Says Who You Are', weight: 4 },
    summaryScore,
    { title: 'Specific summary present', description: 'Your summary describes your background and focus.' },
    {
      title: hasSummary ? 'Summary is generic' : 'No summary or objective',
      description: hasSummary
        ? 'Your summary reads like a template ("to work in a reputed company where I can grow"). It does not say what you can do.'
        : 'No summary found. Two lines at the top help a recruiter see your focus quickly.',
      recommendation: 'In 2 lines, say the role you want, your strongest skills, and one thing you have done that shows them.'
    }
  ));

  // 2.3 Enough described work (lines under experience/projects/activities)
  const depthTarget = isFresher ? 6 : 8;
  push(makeCheck(
    { id: 'sec_depth', category: 'sections', name: 'Enough Detail Under Experience/Projects', weight: 5 },
    contentLines.length / depthTarget,
    {
      title: 'Experience and projects are described',
      description: `${contentLines.length} descriptive lines under experience, projects and activities.`
    },
    {
      title: noLines ? 'No lines describing your work were found' : 'Experience and projects need more detail',
      description: noLines
        ? 'We could not find any lines that describe what you did (projects, internships, activities). Checks for results, action verbs and skills in use could not run, so they score 0.'
        : `Only ${contentLines.length} descriptive line(s) found under experience, projects and activities. Aim for ${depthTarget} or more.`,
      recommendation: 'Under each project or role, add 2 to 3 lines: what you did, how, and what came of it.'
    }
  ));

  // ==========================================
  // 3. ATS ESSENTIALS
  // ==========================================

  const hasEmail = !!contact.email;
  push(makeCheck(
    { id: 'ats_email', category: 'atsEssentials', name: 'Email Address', weight: 4, severityIfFail: 'critical' },
    hasEmail ? 1 : 0,
    { title: 'Email found', description: `Email: ${contact.email}` },
    { title: 'Missing email address', description: 'No email address found.', recommendation: 'Add a professional email at the top.', example: 'firstname.lastname@gmail.com' }
  ));

  const hasPhone = !!contact.phone;
  push(makeCheck(
    { id: 'ats_phone', category: 'atsEssentials', name: 'Phone Number', weight: 4, severityIfFail: 'critical' },
    hasPhone ? 1 : 0,
    { title: 'Phone number found', description: `Phone: ${contact.phone}` },
    { title: 'Missing phone number', description: 'No phone number found.', recommendation: 'Add your phone number at the top.', example: '+91 98765 43210' }
  ));

  const linkScore = contact.linkedin ? 1 : (contact.github || contact.portfolio) ? 0.75 : 0;
  push(makeCheck(
    { id: 'ats_professional_links', category: 'atsEssentials', name: 'LinkedIn or Portfolio Link', weight: 3 },
    linkScore,
    { title: 'Profile link found', description: `Found: ${contact.linkedin || contact.github || contact.portfolio}` },
    {
      title: 'No LinkedIn or portfolio link',
      description: 'No LinkedIn, GitHub or portfolio link found as text. (Links hidden behind icons are often not read by ATS.)',
      recommendation: 'Write your LinkedIn URL in full in the header.',
      example: 'linkedin.com/in/yourname'
    }
  ));

  const filename = (metadata.fileName || '').toLowerCase();
  const isGoodFilename = filename
    ? !/untitled|resume\s*\(\d\)|copy|^resume\.pdf$|^cv\.pdf$|^document|^img|^scan|^\d+\.pdf$/.test(filename)
    : true;
  push(makeCheck(
    { id: 'ats_filename_quality', category: 'atsEssentials', name: 'Resume File Name', weight: 2 },
    isGoodFilename ? 1 : 0.3,
    { title: 'Clear file name', description: 'File name looks fine.' },
    {
      title: 'Generic file name',
      description: `"${metadata.fileName}" does not say whose resume it is.`,
      recommendation: 'Name it FirstName_LastName_Resume.pdf before uploading.',
      example: 'Priya_Sharma_Resume.pdf'
    }
  ));

  // Multi-column or table layouts often come out as many tiny fragments.
  const tinyLines = lines.filter(l => l.length <= 3).length;
  const fragmentRatio = lines.length ? tinyLines / lines.length : 0;
  const oddChars = ((rawText || '').match(/[�-]/g) || []).length;
  const layoutOk = fragmentRatio < 0.15 && oddChars < 5;
  push(makeCheck(
    { id: 'ats_unfriendly_formatting', category: 'atsEssentials', name: 'Readable Layout for ATS', weight: 4 },
    layoutOk ? 1 : fragmentRatio < 0.3 ? 0.5 : 0.2,
    { title: 'Text reads in a clean order', description: 'No signs of columns, tables or icons breaking the text.' },
    {
      title: 'Layout may confuse ATS',
      description: `The text came out in broken pieces${oddChars >= 5 ? ' with unreadable symbols (often icons)' : ''}. Columns, tables or text boxes can cause this.`,
      recommendation: 'Use a single-column layout with plain headings, and write contact details as text instead of icons.'
    }
  ));

  // ==========================================
  // 4. READABILITY
  // ==========================================

  const [idealMin, idealMax] = isFresher ? [250, 750] : [350, 1000];
  const lengthScore = wordCount >= idealMin && wordCount <= idealMax ? 1
    : wordCount > idealMax ? (wordCount <= idealMax * 1.4 ? 0.6 : 0.3)
    : wordCount >= 150 ? 0.5 : 0.15;
  push(makeCheck(
    { id: 'rd_word_count', category: 'readability', name: 'Resume Length', weight: 5 },
    lengthScore,
    { title: 'Good length', description: `${wordCount} words (ideal ${idealMin} to ${idealMax}).` },
    {
      title: wordCount < idealMin ? 'Resume is too short' : 'Resume is too long',
      description: `${wordCount} words. A strong ${isFresher ? 'fresher' : ''} resume is usually ${idealMin} to ${idealMax} words.`,
      recommendation: wordCount < idealMin
        ? 'Add detail to your projects, internships, volunteering or college activities.'
        : 'Cut repeated or less relevant lines so it fits on 1 to 2 pages.'
    }
  ));

  push(makeCheck(
    { id: 'rd_bullet_formatting', category: 'readability', name: 'Bullet Points', weight: 4 },
    bulletLinesCount >= 6 ? 1 : bulletLinesCount >= 3 ? 0.5 : 0.1,
    { title: 'Uses bullet points', description: `${bulletLinesCount} bullet points make it easy to skim.` },
    {
      title: 'Few bullet points',
      description: `${bulletLinesCount} bullet point(s) found. Dense paragraphs are harder to skim.`,
      recommendation: 'Describe each role or project in 2 to 4 short bullet points.'
    }
  ));

  const longLines = contentLines.filter(l => l.length > 220);
  push(makeCheck(
    { id: 'rd_bullet_length', category: 'readability', name: 'Short, Focused Lines', weight: 3 },
    longLines.length === 0 ? 1 : longLines.length <= 2 ? 0.5 : 0.2,
    { title: 'Lines are concise', description: 'Lines are 1 to 2 rows long.' },
    {
      title: 'Some lines are very long',
      description: `${longLines.length} line(s) are longer than about 2 rows.`,
      recommendation: 'Split long lines into one idea per bullet.'
    }
  ));

  // ==========================================
  // 5. EXPERIENCE QUALITY
  // ==========================================

  const hasProjects = detectedSections.includes('projects');
  const hasExperience = detectedSections.includes('experience');
  const hasActivities = detectedSections.includes('activities');
  const entryScore = isFresher
    ? (hasProjects || hasExperience) ? 1 : hasActivities ? 0.75 : /\bproject\b/i.test(lower) ? 0.4 : 0
    : hasExperience ? 1 : hasProjects ? 0.5 : 0;
  push(makeCheck(
    {
      id: 'exp_role_org_detection',
      category: 'experienceQuality',
      name: isFresher ? 'Projects, Internships or Activities' : 'Work Experience',
      weight: 4,
      hideIssue: !hasExpOrProj, // already reported by sec_essential_sections
      severityIfFail: 'critical'
    },
    entryScore,
    {
      title: isFresher ? 'Projects or experience section present' : 'Work experience section present',
      description: `Found: ${[hasExperience && 'Experience', hasProjects && 'Projects', hasActivities && 'Activities'].filter(Boolean).join(', ')}.`
    },
    {
      title: isFresher ? 'No clear Projects or Experience section' : 'No clear Work Experience section',
      description: 'A recruiter needs to see what you have done, under its own heading.',
      recommendation: isFresher
        ? 'Add a "Projects" or "Experience" section: college projects, internships, volunteering, part-time work and family business all count.'
        : 'Add an "Experience" section with role, organisation and dates.'
    }
  ));

  const hasRanges = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*)?(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:present|current|till\s+date|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*)?(?:19|20)\d{2})\b/i.test(rawText || '');
  const hasYears = /\b(?:19|20)\d{2}\b/.test(rawText || '');
  push(makeCheck(
    { id: 'exp_date_detection', category: 'experienceQuality', name: 'Dates & Timeline', weight: 2 },
    hasRanges ? 1 : hasYears ? 0.5 : 0,
    { title: 'Timeline dates found', description: 'Date ranges found for your entries.' },
    {
      title: hasYears ? 'Date ranges missing' : 'No dates found',
      description: 'Recruiters look for when each role, project or course happened.',
      recommendation: 'Add a date range to each entry.',
      example: 'Jun 2023 – Aug 2023'
    }
  ));

  const outcomeLines = contentLines.filter(l => RESULT_WORDS.test(l));
  const outcomeTarget = isFresher ? 3 : 4;
  push(makeCheck(
    { id: 'exp_outcomes', category: 'experienceQuality', name: 'Lines Show What Came Of Your Work', weight: 5 },
    outcomeLines.length / outcomeTarget,
    {
      title: 'Lines show results',
      description: `${outcomeLines.length} line(s) say what changed because of your work.`
    },
    {
      title: outcomeLines.length ? 'Few lines show results' : 'Lines list tasks, not results',
      description: `${outcomeLines.length} line(s) say what changed because of your work. Aim for ${outcomeTarget} or more.`,
      recommendation: 'After what you did, add what came of it: who it helped, what improved, or what you finished.',
      example: 'Before: "Made a website for a local shop"\nAfter: "Built a website for a local shop, which now takes 10+ orders a week online"'
    }
  ));

  // ==========================================
  // 6. SKILL EVIDENCE
  // ==========================================

  const skillCount = skills.length;
  push(makeCheck(
    { id: 'skl_count', category: 'skillEvidence', name: 'Recognisable Skills', weight: 4, severityIfFail: 'critical' },
    skillCount >= 8 ? 1 : skillCount >= 5 ? 0.75 : skillCount >= 3 ? 0.5 : skillCount >= 1 ? 0.2 : 0,
    {
      title: `Found ${skillCount} skills`,
      description: `Skills (${detectedDomain}): ${skills.slice(0, 8).map(s => s.name).join(', ')}${skillCount > 8 ? '…' : ''}.`
    },
    {
      title: skillCount ? `Only ${skillCount} recognisable skills` : 'No recognisable skills',
      description: 'ATS software matches named skills and tools. Few were recognised.',
      recommendation: 'List specific tools and skills (for example Excel, Canva, Python, Tally, customer support) instead of only traits like "hard working".'
    }
  ));

  // A skill counts as shown when it appears in a line describing work.
  const contentText = contentLines.join(' \n ').toLowerCase();
  const shown = skills.filter(s => {
    const name = s.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${name}([^a-z0-9]|$)`, 'i').test(contentText);
  });
  const shownRatio = skillCount ? shown.length / skillCount : 0;
  push(makeCheck(
    { id: 'skl_evidence', category: 'skillEvidence', name: 'Skills Shown In Your Work', weight: 6 },
    skillCount ? shownRatio / 0.5 : 0,
    {
      title: 'Skills are backed by your work',
      description: `${shown.length} of ${skillCount} skills also appear in your experience or project lines.`
    },
    {
      title: 'Skills are listed but not shown',
      description: `${shown.length} of ${skillCount} skills appear in your experience or project lines. The rest are only listed.`,
      recommendation: 'For your most important skills, mention where you used them in a project or experience line.',
      example: 'If you list "Excel", add a line like: "Tracked attendance for 40 volunteers in Excel"'
    }
  ));

  return checks;
}

module.exports = {
  runAtsChecks,
  hasQuantity,
  PASS_AT
};
