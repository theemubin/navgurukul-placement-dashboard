// Live updates: new versions of the app's screens (this web code) reach installed apps without a
// new APK. GitHub Actions (mobile-live-update.yml) builds every change to mobile/ on main into a zip
// and publishes it with a manifest; the backend passes the manifest on in GET /api/auth/mobile/config
// as `liveUpdate`. The app downloads a newer zip quietly and switches to it the next time it is
// closed or sent to the background, so nobody is interrupted.
//
// Safety:
//  - notifyAppReady() runs first thing on every start. If an update fails to start, the plugin
//    goes back to the last version that worked. The app then notices it is not running the update
//    it queued, and never tries that update again (the plugin deletes failed updates, so it cannot
//    tell us itself).
//  - An update is only used on an APK with the same native fingerprint (see
//    scripts/native-fingerprint.mjs). Changes that need a new APK wait for it.
//  - The download is checked against its SHA-256. Only https is allowed, and the plugin's own stats
//    reporting to capgo.app is off (capacitor.config.json).
import { getConfig, loadConfig } from './config';
import { isNative } from './native';

// Baked in at build time by both workflows.
export const BUNDLE_VERSION = import.meta.env.VITE_LIVE_VERSION || '';
const BUILD_FINGERPRINT = import.meta.env.VITE_NATIVE_FINGERPRINT || '';

const SHELL_KEY = 'live_update_shell'; // { build, fingerprint } of the installed APK
const QUEUED_KEY = 'live_update_queued'; // { version, build } of the update waiting for the next start
const FAILED_KEY = 'live_update_failed'; // versions that failed to start: never tried again
const CHECK_EVERY_MS = 10 * 60 * 1000;

// Wrapped in an object: a Capacitor plugin answers every property, including `then`, so returning
// it from an async function makes JavaScript treat it as a promise ("CapacitorUpdater.then() is not
// implemented").
let updater = null;
const getUpdater = async () => {
  if (!updater) updater = { plugin: (await import('@capgo/capacitor-updater')).CapacitorUpdater };
  return updater;
};

const log = (...args) => console.info('[live-update]', ...args);

// The fingerprint of the installed APK. Only the code that shipped inside the APK ("builtin") knows
// it, so it is saved when the builtin code runs: on the first start after installing or updating
// the APK (the plugin goes back to builtin then: resetWhenUpdate).
const shellFingerprint = async (CapacitorUpdater) => {
  const { App } = await import('@capacitor/app');
  const { build } = await App.getInfo();
  const { bundle } = await CapacitorUpdater.current();
  if (bundle.id === 'builtin' && BUILD_FINGERPRINT) {
    localStorage.setItem(SHELL_KEY, JSON.stringify({ build, fingerprint: BUILD_FINGERPRINT }));
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SHELL_KEY) || 'null');
    return saved && saved.build === build ? saved.fingerprint : null;
  } catch {
    return null;
  }
};

const readJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const failedVersions = () => readJson(FAILED_KEY, []);

// Runs before anything else on each start: an update queued last time that is not running now,
// on the same APK, failed to start and was rolled back.
const recordQueuedOutcome = async () => {
  const queued = readJson(QUEUED_KEY, null);
  if (!queued) return;
  localStorage.removeItem(QUEUED_KEY);
  const { App } = await import('@capacitor/app');
  const { build } = await App.getInfo();
  if (queued.version === BUNDLE_VERSION || queued.build !== build) return;
  localStorage.setItem(FAILED_KEY, JSON.stringify([...failedVersions(), queued.version].slice(-20)));
  log(`update ${queued.version} failed to start and was rolled back; it will not be tried again`);
};

let lastCheck = 0;
let checking = null;

export const checkForLiveUpdate = async ({ force = false } = {}) => {
  if (!isNative) return 'not native';
  if (checking) return checking;
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return 'checked recently';
  lastCheck = Date.now();

  checking = (async () => {
    try {
      const { plugin: CapacitorUpdater } = await getUpdater();
      const fingerprint = await shellFingerprint(CapacitorUpdater);
      if (!fingerprint) return 'installed APK fingerprint unknown';

      const update = (await loadConfig().catch(() => getConfig()))?.liveUpdate;
      if (!update?.version || !update?.url) return 'no live update published';
      if (update.fingerprint !== fingerprint) return `update needs another APK (${update.fingerprint})`;

      const { bundle: current } = await CapacitorUpdater.current();
      if (current.version === update.version) return 'up to date';

      const { bundles } = await CapacitorUpdater.list();
      const known = bundles.find((b) => b.version === update.version);
      if (known?.status === 'error' || failedVersions().includes(update.version)) {
        return `update ${update.version} failed before; not retried`;
      }
      if (known?.status === 'downloading') return `update ${update.version} is downloading`;

      const bundle = known && ['success', 'pending'].includes(known.status)
        ? known
        : await CapacitorUpdater.download({ url: update.url, version: update.version, checksum: update.checksum });
      await CapacitorUpdater.next({ id: bundle.id });
      const { App } = await import('@capacitor/app');
      localStorage.setItem(QUEUED_KEY, JSON.stringify({ version: update.version, build: (await App.getInfo()).build }));
      log(`update ${update.version} downloaded; it is used from the next start`);
      return `queued ${update.version}`;
    } catch (error) {
      log('check failed:', error?.message || error);
      return 'failed';
    } finally {
      checking = null;
    }
  })();
  return checking;
};

// Call once, as early as possible.
export const startLiveUpdates = () => {
  if (!isNative) return;
  log(`running ${BUNDLE_VERSION || 'unknown version'}`);
  getUpdater()
    .then(({ plugin }) => plugin.notifyAppReady())
    .then(() => recordQueuedOutcome())
    .then(() => checkForLiveUpdate({ force: true }))
    .then((result) => log(result))
    .catch((error) => log('start failed:', error?.message || error));

  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) checkForLiveUpdate().then((result) => log(result));
    });
  });
};
