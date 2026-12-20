import { useCallback, useEffect, useRef, useState } from 'react';
import { getWithCache } from './api';

// Loads a GET endpoint; falls back to the last saved copy when offline.
export function useApi(path, { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: !!path && enabled, fromCache: false });
  const latest = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!path || !enabled) return;
    const id = ++latest.current;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await getWithCache(path);
      if (id === latest.current) setState({ data: res.data, error: null, loading: false, fromCache: res.fromCache });
    } catch (error) {
      if (id === latest.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [path, enabled]);

  useEffect(() => { load(); }, [load]);

  return { ...state, reload: load };
}
