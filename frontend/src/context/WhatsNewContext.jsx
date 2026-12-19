import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { whatsNewAPI } from '../services/api';
import { useAuth } from './AuthContext';

/**
 * "What's new" updates for the signed-in user's role (written in backend/announcements).
 * Shared by the pop-up, the navbar button and the What's new page.
 */
const WhatsNewContext = createContext({ updates: [], popup: [], unseenCount: 0, loaded: false, markSeen: async () => {}, reload: async () => {} });

export const WhatsNewProvider = ({ children }) => {
  const { user } = useAuth();
  const [state, setState] = useState({ updates: [], popup: [], unseenCount: 0, loaded: false });

  const reload = useCallback(async () => {
    try {
      const response = await whatsNewAPI.list();
      setState({ ...response.data, loaded: true });
    } catch (error) {
      console.error("Could not load what's new:", error);
      setState((current) => ({ ...current, loaded: true }));
    }
  }, []);

  useEffect(() => {
    if (user?.role) reload();
  }, [user?.role, reload]);

  const markSeen = useCallback(async (id) => {
    setState((current) => {
      const target = current.updates.find((update) => update.id === id);
      if (!target || target.seen) return current;
      return {
        ...current,
        updates: current.updates.map((update) => (update.id === id ? { ...update, seen: true } : update)),
        unseenCount: Math.max(0, current.unseenCount - 1)
      };
    });
    try {
      await whatsNewAPI.markSeen(id);
    } catch (error) {
      console.error("Could not save what's new as seen:", error);
    }
  }, []);

  const value = useMemo(() => ({ ...state, markSeen, reload }), [state, markSeen, reload]);
  return <WhatsNewContext.Provider value={value}>{children}</WhatsNewContext.Provider>;
};

export const useWhatsNew = () => useContext(WhatsNewContext);
