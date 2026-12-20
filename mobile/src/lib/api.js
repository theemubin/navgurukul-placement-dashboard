// Small fetch wrapper for the placement API.
// - Sends the saved login token as a Bearer header (no cookies inside the app).
// - Reports "slow" requests so the UI can explain Render's cold start.
// - Keeps the last good copy of GET responses for offline viewing.
import { Preferences } from '@capacitor/preferences';

const DEFAULT_API = import.meta.env.DEV
  ? 'http://localhost:5001'
  : 'https://navgurukul-placement-api.onrender.com';

export const API_BASE = (import.meta.env.VITE_API_URL || DEFAULT_API).replace(/\/+$/, '');

const TOKEN_KEY = 'auth_token';
const CACHE_PREFIX = 'cache:';
const SLOW_AFTER_MS = 6000;

let token = null;
let onUnauthorized = () => {};
const slowListeners = new Set();
let pendingSlow = 0;

export class ApiError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export const loadToken = async () => {
  const { value } = await Preferences.get({ key: TOKEN_KEY });
  token = value || null;
  return token;
};

export const saveToken = async (value) => {
  token = value;
  await Preferences.set({ key: TOKEN_KEY, value });
};

export const clearToken = async () => {
  token = null;
  await Preferences.remove({ key: TOKEN_KEY });
  clearCache();
};

export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export const onSlowChange = (fn) => {
  slowListeners.add(fn);
  return () => slowListeners.delete(fn);
};
const emitSlow = () => slowListeners.forEach((fn) => fn(pendingSlow > 0));

const readCache = (path) => {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + path);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};
const writeCache = (path, data) => {
  try {
    localStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ data, savedAt: Date.now() }));
  } catch {
    // storage full: caching is best effort
  }
};
export const clearCache = () => {
  Object.keys(localStorage)
    .filter((k) => k.startsWith(CACHE_PREFIX))
    .forEach((k) => localStorage.removeItem(k));
};

export const request = async (path, { method = 'GET', body, form, timeoutMs = 75000 } = {}) => {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
  let markedSlow = false;
  const slowTimer = setTimeout(() => {
    markedSlow = true;
    pendingSlow += 1;
    emitSlow();
  }, SLOW_AFTER_MS);

  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, { method, headers, body: payload, signal: controller.signal });
  } catch (error) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new ApiError(offline
      ? 'You are offline. Check your internet connection.'
      : 'Could not reach the server. Please try again.');
  } finally {
    clearTimeout(abortTimer);
    clearTimeout(slowTimer);
    if (markedSlow) {
      pendingSlow -= 1;
      emitSlow();
    }
  }

  const data = await res.json().catch(() => null);
  if (res.status === 401 && token && !path.startsWith('/auth/google')) {
    onUnauthorized();
  }
  if (!res.ok) {
    throw new ApiError(data?.message || `Request failed (${res.status})`, res.status, data);
  }
  if (method === 'GET') writeCache(path, data);
  return data;
};

// GET that falls back to the last saved copy when the network fails.
export const getWithCache = async (path) => {
  try {
    return { data: await request(path), fromCache: false };
  } catch (error) {
    const cached = error.status ? null : readCache(path);
    if (cached) return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
    throw error;
  }
};

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  del: (path) => request(path, { method: 'DELETE' }),
  upload: (path, form, method = 'PUT') => request(path, { method, form })
};
