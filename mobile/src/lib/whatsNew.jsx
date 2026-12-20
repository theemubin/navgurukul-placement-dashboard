import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';

// "What's new" updates written for students (backend/announcements), same API as the website.
const WhatsNewContext = createContext({ updates: [], popup: [], unseenCount: 0, loaded: false, markSeen: async () => {}, reload: async () => {} });

// "Show me" app screens (backend/announcements APP_SCREENS) → app routes
export const APP_SCREEN_ROUTES = {
  home: '/home',
  jobs: '/jobs',
  alerts: '/notifications',
  profile: '/profile',
  more: '/more'
};

export function WhatsNewProvider({ children }) {
  const [state, setState] = useState({ updates: [], popup: [], unseenCount: 0, loaded: false });

  const reload = useCallback(async () => {
    try {
      const data = await api.get('/whats-new');
      setState({ updates: data?.updates || [], popup: data?.popup || [], unseenCount: data?.unseenCount || 0, loaded: true });
    } catch {
      // offline or server waking up: try again next time the app opens
      setState((current) => ({ ...current, loaded: true }));
    }
  }, []);

  useEffect(() => {
    reload();
    const onResume = () => reload();
    window.addEventListener('app:resume', onResume);
    return () => window.removeEventListener('app:resume', onResume);
  }, [reload]);

  const markSeen = useCallback(async (id) => {
    setState((current) => {
      const target = current.updates.find((update) => update.id === id);
      if (!target || target.seen) return current;
      return {
        ...current,
        updates: current.updates.map((update) => (update.id === id ? { ...update, seen: true } : update)),
        popup: current.popup.filter((item) => item !== id),
        unseenCount: Math.max(0, current.unseenCount - 1)
      };
    });
    try {
      await api.post(`/whats-new/${encodeURIComponent(id)}/seen`);
    } catch {
      // shown again next time if this did not save
    }
  }, []);

  const value = useMemo(() => ({ ...state, markSeen, reload }), [state, markSeen, reload]);
  return <WhatsNewContext.Provider value={value}>{children}</WhatsNewContext.Provider>;
}

export const useWhatsNew = () => useContext(WhatsNewContext);
