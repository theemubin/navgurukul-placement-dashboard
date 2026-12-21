// The newest live update for the student app (web code only, no new APK), as published by
// .github/workflows/mobile-live-update.yml: a manifest next to the zip in the "app-live" release.
// The app gets it from GET /api/auth/mobile/config as `liveUpdate`; see mobile/src/lib/liveUpdate.js.
//
// Cached for 5 minutes (1 minute after a failure) so app starts don't each call GitHub. Any problem
// (GitHub down, no release yet, a malformed manifest) gives null: the app then simply keeps the
// version it has.
const MOBILE_APP = require('../constants/mobileApp');

const CACHE_MS = 5 * 60 * 1000;
const FAILURE_CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 4000;

let cache = { value: null, until: 0 };
let inflight = null;

// Only what the app needs, and only if it looks right.
const parseManifest = (data) => {
  if (!data || typeof data !== 'object') return null;
  const { version, url, checksum, fingerprint, commit, builtAt } = data;
  const ok = typeof version === 'string' && /^\d+\.\d+\.\d+-live\.\d+$/.test(version)
    && typeof url === 'string' && url.startsWith(MOBILE_APP.LIVE_UPDATE_URL_PREFIX) && url.endsWith('.zip')
    && typeof checksum === 'string' && /^[0-9a-f]{64}$/.test(checksum)
    && typeof fingerprint === 'string' && /^[0-9a-f]{16}$/.test(fingerprint);
  if (!ok) return null;
  return {
    version, url, checksum, fingerprint,
    commit: typeof commit === 'string' ? commit.slice(0, 40) : null,
    builtAt: typeof builtAt === 'string' ? builtAt : null
  };
};

const fetchManifest = async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(MOBILE_APP.LIVE_UPDATE_MANIFEST_URL, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return null;
    return parseManifest(await res.json());
  } finally {
    clearTimeout(timer);
  }
};

const getLiveUpdate = async () => {
  if (Date.now() < cache.until) return cache.value;
  if (!inflight) {
    inflight = fetchManifest()
      .catch(() => null)
      .then((value) => {
        cache = { value, until: Date.now() + (value ? CACHE_MS : FAILURE_CACHE_MS) };
        return value;
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
};

const resetLiveUpdateCache = () => { cache = { value: null, until: 0 }; inflight = null; };

module.exports = { getLiveUpdate, parseManifest, resetLiveUpdateCache };
