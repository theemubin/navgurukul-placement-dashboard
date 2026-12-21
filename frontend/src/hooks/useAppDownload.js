import { useEffect, useState } from 'react';
import { authAPI } from '../services/api';

// Download link for the student Android app, from the server (backend/constants/mobileApp.js).
// Null until it is set, so nothing about the app shows before a release exists.
let cached;
let pending;

const load = () => {
  if (cached !== undefined) return Promise.resolve(cached);
  if (!pending) {
    pending = authAPI.getMobileConfig()
      .then((res) => { cached = res.data?.downloadUrl || null; return cached; })
      .catch(() => { pending = null; return null; });
  }
  return pending;
};

export default function useAppDownload() {
  const [url, setUrl] = useState(cached || null);
  useEffect(() => {
    let alive = true;
    load().then((value) => { if (alive) setUrl(value); });
    return () => { alive = false; };
  }, []);
  return url;
}
