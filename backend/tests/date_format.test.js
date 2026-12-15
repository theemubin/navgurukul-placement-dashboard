// Date format test: every date shown to people must be dd-mm-yyyy.
// 1. Checks the backend and frontend helpers produce dd-mm-yyyy.
// 2. Scans frontend/src and backend routes/services/utils for date formatting
//    that bypasses the helpers (toLocaleDateString, date-fns patterns, etc.).
// Run: npm run test:dates   (from backend/)

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const REPO = path.resolve(__dirname, '..', '..');
let passed = 0;
let failed = 0;

const check = (name, actual, expected) => {
  if (actual === expected) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`);
  }
};

const DD_MM_YYYY = /^\d{2}-\d{2}-\d{4}$/;
const DD_MM_YYYY_TIME = /^\d{2}-\d{2}-\d{4}, \d{2}:\d{2} (AM|PM)$/;

// ---------- Part 1: helpers ----------
function testBackendHelper() {
  console.log('\nBackend helper (India time)');
  const { formatDisplayDate, formatDisplayDateTime } = require('../utils/dateFormat');
  check('ISO date string', formatDisplayDate('2026-12-15T10:00:00Z'), '15-12-2026');
  check('pads day and month', formatDisplayDate('2026-03-05T06:00:00Z'), '05-03-2026');
  // 20:00 UTC on 31 Dec is already 1 Jan in India
  check('uses India date, not UTC', formatDisplayDate('2026-12-31T20:00:00Z'), '01-01-2027');
  check('Date object', formatDisplayDate(new Date('2026-07-09T00:00:00+05:30')), '09-07-2026');
  check('timestamp number', formatDisplayDate(Date.UTC(2026, 0, 2, 6)), '02-01-2026');
  check('date + time PM', formatDisplayDateTime('2026-12-15T10:15:00Z'), '15-12-2026, 03:45 PM');
  check('midnight is 12 AM', formatDisplayDateTime('2026-12-14T18:30:00Z'), '15-12-2026, 12:00 AM');
  check('noon is 12 PM', formatDisplayDateTime('2026-12-15T06:30:00Z'), '15-12-2026, 12:00 PM');
  check('null gives fallback', formatDisplayDate(null), '');
  check('custom fallback', formatDisplayDate(undefined, 'N/A'), 'N/A');
  check('invalid gives fallback', formatDisplayDate('not a date', '-'), '-');
}

async function testFrontendHelper() {
  console.log('\nFrontend helper (viewer local time)');
  const mod = await import(pathToFileURL(path.join(REPO, 'frontend/src/utils/dateFormat.js')).href);
  const local = new Date(2026, 11, 15, 15, 45); // 15 Dec 2026, 3:45 PM local
  check('local date', mod.formatDisplayDate(local), '15-12-2026');
  check('pads day and month', mod.formatDisplayDate(new Date(2026, 2, 5)), '05-03-2026');
  check('date + time', mod.formatDisplayDateTime(local), '15-12-2026, 03:45 PM');
  check('time only', mod.formatDisplayTime(local), '03:45 PM');
  check('midnight is 12 AM', mod.formatDisplayTime(new Date(2026, 0, 1, 0, 5)), '12:05 AM');
  check('noon is 12 PM', mod.formatDisplayTime(new Date(2026, 0, 1, 12, 0)), '12:00 PM');
  check('ISO string shape', DD_MM_YYYY.test(mod.formatDisplayDate('2026-12-15T10:00:00Z')), true);
  check('date-time shape', DD_MM_YYYY_TIME.test(mod.formatDisplayDateTime(new Date())), true);
  check('null gives "-"', mod.formatDisplayDate(null), '-');
  check('empty string gives fallback', mod.formatDisplayDate('', 'N/A'), 'N/A');
  check('invalid gives fallback', mod.formatDisplayDateTime('garbage', 'Not recorded'), 'Not recorded');
}

// ---------- Part 2: source scan ----------
const SCAN_ROOTS = [
  'frontend/src',
  'backend/routes',
  'backend/services',
  'backend/utils',
  'backend/middleware'
];

const SKIP_FILES = [
  'frontend/src/utils/dateFormat.js',
  'backend/utils/dateFormat.js'
];

// Patterns that show a date in some format other than dd-mm-yyyy.
const RULES = [
  { name: 'toLocaleDateString', re: /\.toLocaleDateString\(/ },
  { name: 'toLocaleTimeString', re: /\.toLocaleTimeString\(/ },
  // toLocaleString on a Date (numbers like salary.toLocaleString() are fine)
  { name: 'toLocaleString on a date', re: /new Date\([^)]*\)\.toLocaleString\(\)|\b(?:date|d|dt)\.toLocaleString\(|\.toLocaleString\([^)]*\b(?:day|hour)\b/ },
  // date-fns format() with a day/hour pattern; month-only ('MMMM') or year-only is a label, not a date
  { name: 'date-fns format with a date pattern', re: /[^\w.]format\([^;]*?,\s*['"`][^'"`]*[dh][^'"`]*['"`]\s*\)/ },
  // Intl.DateTimeFormat in frontend display code
  { name: 'Intl.DateTimeFormat', re: /Intl\.DateTimeFormat\(/, only: 'frontend/' }
];

// Known non-display uses, with the reason.
const ALLOW = [
  { file: 'frontend/src/pages/coordinator/Forum.jsx', text: '.toDateString() !==', why: 'compares days, not shown' },
  { file: 'backend/services/discordService.js', text: "Intl.DateTimeFormat('en-CA'", why: 'builds a yyyy-mm-dd key' },
  { file: 'backend/services/interestRequestScheduler.js', text: "Intl.DateTimeFormat('en-CA'", why: 'builds a yyyy-mm-dd key' },
  { file: 'backend/services/longTermStudentCycleService.js', text: 'getCurrentCycleName', why: 'cycle name like "December 2026", a month label' }
];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(jsx?|mjs|cjs|tsx?)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function scanSources() {
  console.log('\nSource scan: no date display outside the dd-mm-yyyy helpers');
  const problems = [];
  let filesScanned = 0;
  for (const root of SCAN_ROOTS) {
    for (const file of walk(path.join(REPO, root))) {
      const rel = path.relative(REPO, file).split(path.sep).join('/');
      if (SKIP_FILES.includes(rel)) continue;
      filesScanned++;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        for (const rule of RULES) {
          if (rule.only && !rel.startsWith(rule.only)) continue;
          if (!rule.re.test(line)) continue;
          if (ALLOW.some(a => a.file === rel && line.includes(a.text))) continue;
          problems.push(`${rel}:${i + 1}  [${rule.name}]  ${trimmed.slice(0, 140)}`);
        }
      });
    }
  }
  check(`${filesScanned} files scanned, no non dd-mm-yyyy date formatting`, problems.length, 0);
  problems.forEach(p => console.log(`      ${p}`));
}

(async () => {
  console.log('=== Date format test (dd-mm-yyyy) ===');
  testBackendHelper();
  await testFrontendHelper();
  scanSources();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
