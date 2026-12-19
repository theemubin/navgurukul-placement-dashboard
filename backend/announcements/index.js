/**
 * "What's new" updates shown to users after a major platform change.
 *
 * Each update is one file in this folder, named `<id>.js`, written together with the
 * change it describes (see README.md here). An update has a card for every role it
 * affects; a role without a card never sees it. The website and the Android app read
 * them from GET /api/whats-new, so a new update needs only a backend deploy.
 */
const fs = require('fs');
const path = require('path');

const ROLES = ['student', 'campus_poc', 'coordinator', 'manager'];
// Screens the Android app can open for "Show me" (mobile/src/App.jsx tabs).
const APP_SCREENS = ['home', 'jobs', 'alerts', 'profile', 'more'];

const isText = (value) => typeof value === 'string' && value.trim().length > 0;

/** Returns a list of problems with one update; empty when it is valid. */
function validateUpdate(update, fileId) {
  const problems = [];
  const where = fileId || update?.id || 'update';
  if (!update || typeof update !== 'object') return [`${where}: must export an object`];

  if (!isText(update.id)) problems.push(`${where}: id is required`);
  else if (fileId && update.id !== fileId) problems.push(`${where}: id "${update.id}" must match the file name`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(update.date || '') || Number.isNaN(new Date(`${update.date}T00:00:00Z`).getTime())) {
    problems.push(`${where}: date must look like 2026-12-19`);
  }
  if (!isText(update.title)) problems.push(`${where}: title is required`);

  const cards = update.cards && typeof update.cards === 'object' ? update.cards : null;
  if (!cards || Object.keys(cards).length === 0) {
    problems.push(`${where}: needs at least one card in "cards"`);
    return problems;
  }

  for (const [role, card] of Object.entries(cards)) {
    const at = `${where} → ${role}`;
    if (!ROLES.includes(role)) { problems.push(`${at}: unknown role (use ${ROLES.join(', ')})`); continue; }
    if (!card || typeof card !== 'object') { problems.push(`${at}: card must be an object`); continue; }
    if (card.title !== undefined && !isText(card.title)) problems.push(`${at}: title, when given, must be text`);
    if (!isText(card.whatItIs)) problems.push(`${at}: whatItIs is required`);
    if (!Array.isArray(card.howItHelps) || card.howItHelps.length === 0 || card.howItHelps.length > 5 || !card.howItHelps.every(isText)) {
      problems.push(`${at}: howItHelps must list 1 to 5 points`);
    }
    if (card.steps !== undefined && (!Array.isArray(card.steps) || card.steps.length > 8 || !card.steps.every(isText))) {
      problems.push(`${at}: steps, when given, must list up to 8 steps`);
    }
    if (card.showMe !== undefined) {
      const { label, web, app } = card.showMe || {};
      if (!isText(label)) problems.push(`${at}: showMe.label is required`);
      if (web !== undefined && !(isText(web) && web.startsWith('/'))) problems.push(`${at}: showMe.web must be a path like /coordinator/jobs`);
      if (app !== undefined && !APP_SCREENS.includes(app)) problems.push(`${at}: showMe.app must be one of ${APP_SCREENS.join(', ')}`);
      if (role === 'student' && web === undefined && app === undefined) problems.push(`${at}: showMe needs web or app`);
      if (role !== 'student' && web === undefined) problems.push(`${at}: showMe.web is required`);
    }
  }
  return problems;
}

/** Loads every update in this folder, newest first. Invalid files are reported and skipped. */
function loadUpdates({ dir = __dirname, strict = false } = {}) {
  const updates = [];
  const problems = [];
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.js') && file !== 'index.js').sort();
  for (const file of files) {
    const fileId = path.basename(file, '.js');
    let update;
    try {
      update = require(path.join(dir, file));
    } catch (error) {
      problems.push(`${fileId}: could not be loaded (${error.message})`);
      continue;
    }
    const found = validateUpdate(update, fileId);
    if (found.length) { problems.push(...found); continue; }
    updates.push(update);
  }
  if (problems.length) {
    if (strict) throw new Error(`Invalid "What's new" updates:\n- ${problems.join('\n- ')}`);
    console.error(`Skipping invalid "What's new" updates:\n- ${problems.join('\n- ')}`);
  }
  updates.sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));
  return updates;
}

module.exports = { ROLES, APP_SCREENS, validateUpdate, loadUpdates };
