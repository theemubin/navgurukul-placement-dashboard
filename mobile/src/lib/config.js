// App settings served by the backend (GET /api/auth/mobile/config), so the
// sign-in client ID, dashboard link and latest app version can change without
// shipping a new APK. The last copy is kept for offline starts.
import { request } from './api';

const KEY = 'mobile_config';
const FALLBACK_DASHBOARD = (import.meta.env.VITE_DASHBOARD_URL
  || 'https://navgurukul-placement-frontend.onrender.com').replace(/\/+$/, '');

let current = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
})();

let inflight = null;
export const loadConfig = () => {
  if (!inflight) {
    inflight = (async () => {
      try {
        current = (await request('/auth/mobile/config', { timeoutMs: 75000 })) || {};
        localStorage.setItem(KEY, JSON.stringify(current));
      } catch {
        // keep the saved copy
      } finally {
        setTimeout(() => { inflight = null; }, 30000);
      }
      return current;
    })();
  }
  return inflight;
};

export const getConfig = () => current;

export const dashboardUrl = (path = '') => {
  const base = (current.dashboardUrl || FALLBACK_DASHBOARD).replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
};
