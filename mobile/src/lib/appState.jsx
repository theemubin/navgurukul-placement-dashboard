import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { humanize } from './format';

const AppStateContext = createContext(null);

// Shared state for signed-in screens: unread badge, toasts, status labels.
export function AppStateProvider({ children }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [toast, setToast] = useState(null);
  const [stageLabels, setStageLabels] = useState({});

  const refreshUnread = useCallback(async () => {
    try {
      const res = await api.get('/notifications/unread-count');
      setUnreadCount(res?.count || 0);
    } catch {
      // keep the last value
    }
  }, []);

  useEffect(() => {
    refreshUnread();
    (async () => {
      try {
        const res = await api.get('/settings/pipeline-stages');
        const labels = {};
        (res?.data || []).forEach((stage) => {
          labels[stage.id] = stage.studentLabel || stage.label;
        });
        setStageLabels(labels);
      } catch {
        // fall back to humanized ids
      }
    })();
  }, [refreshUnread]);

  const statusLabel = useCallback((status) => stageLabels[status] || humanize(status), [stageLabels]);

  const value = useMemo(() => ({
    unreadCount, setUnreadCount, refreshUnread, toast, showToast: setToast, statusLabel
  }), [unreadCount, refreshUnread, toast, statusLabel]);

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export const useAppState = () => useContext(AppStateContext);
