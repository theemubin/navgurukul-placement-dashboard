// services/liveUpdateService.js and the `liveUpdate` field of GET /api/auth/mobile/config:
//  - a well-formed manifest from the app-live release is passed on (only the fields the app needs);
//  - anything else (wrong host, bad checksum or version, HTTP error, GitHub unreachable) gives null;
//  - results are cached, so app starts don't each call GitHub.
// GitHub is stubbed: no network. Run: npm run test:live-update   (from backend/)
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'live-update-test-secret';
process.env.MONGODB_URI = '';

const silence = ['debug', 'log', 'error', 'warn', 'info'];
const originalConsole = {};
silence.forEach(k => { originalConsole[k] = console[k]; console[k] = () => {}; });
const say = (...a) => originalConsole.log(...a);

const express = require('express');
const request = require('supertest');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}`); }
  else { failed++; say(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

(async () => {
  const MOBILE_APP = require('../constants/mobileApp');
  const { getLiveUpdate, parseManifest, resetLiveUpdateCache } = require('../services/liveUpdateService');

  const good = {
    version: '1.0.2-live.14',
    url: `${MOBILE_APP.LIVE_UPDATE_URL_PREFIX}bundle-1.0.2-live.14.zip`,
    checksum: 'a'.repeat(64),
    fingerprint: '491bbb4f3193b9f4',
    commit: 'abc1234',
    builtAt: '2026-12-21T10:00:00Z',
    extra: 'dropped'
  };

  let calls = 0;
  let respond = () => ({ ok: true, json: async () => good });
  global.fetch = async (url) => {
    if (url !== MOBILE_APP.LIVE_UPDATE_MANIFEST_URL) throw new Error(`unexpected fetch ${url}`);
    calls++;
    return respond();
  };

  say('\nManifest checks');
  const parsed = parseManifest(good);
  check('good manifest is accepted', parsed && parsed.version === good.version && parsed.checksum === good.checksum);
  check('unknown fields are dropped', parsed && !('extra' in parsed));
  check('bundle from another host is refused', parseManifest({ ...good, url: 'https://evil.example/bundle.zip' }) === null);
  check('plain http is refused', parseManifest({ ...good, url: good.url.replace('https://', 'http://') }) === null);
  check('bad checksum is refused', parseManifest({ ...good, checksum: 'xyz' }) === null);
  check('version must be <app version>-live.<n>', parseManifest({ ...good, version: '2' }) === null);
  check('missing fingerprint is refused', parseManifest({ ...good, fingerprint: undefined }) === null);
  check('non-object is refused', parseManifest('nope') === null && parseManifest(null) === null);

  say('\nFetching and cache');
  resetLiveUpdateCache();
  check('fetches the manifest', (await getLiveUpdate())?.version === good.version && calls === 1);
  await getLiveUpdate();
  check('second call within 5 minutes is cached', calls === 1);

  resetLiveUpdateCache();
  respond = () => ({ ok: false, status: 404, json: async () => ({}) });
  check('no release yet (404) gives null', (await getLiveUpdate()) === null);

  resetLiveUpdateCache();
  respond = () => { throw new Error('network down'); };
  check('GitHub unreachable gives null', (await getLiveUpdate()) === null);

  resetLiveUpdateCache();
  respond = () => ({ ok: true, json: async () => { throw new Error('not json'); } });
  check('unreadable manifest gives null', (await getLiveUpdate()) === null);

  say('\nGET /api/auth/mobile/config');
  resetLiveUpdateCache();
  respond = () => ({ ok: true, json: async () => good });
  const app = express();
  app.use('/api/auth', require('../routes/auth'));
  let res = await request(app).get('/api/auth/mobile/config');
  check('config includes the live update', res.status === 200 && res.body.liveUpdate?.version === good.version, JSON.stringify(res.body));
  check('config still has the APK version info', res.body.latestVersion === MOBILE_APP.LATEST_VERSION && res.body.downloadUrl === MOBILE_APP.DOWNLOAD_URL);

  resetLiveUpdateCache();
  respond = () => { throw new Error('network down'); };
  res = await request(app).get('/api/auth/mobile/config');
  check('config still works when GitHub is down (liveUpdate null)', res.status === 200 && res.body.liveUpdate === null, JSON.stringify(res.body));

  say(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { originalConsole.error(error); process.exit(1); });
