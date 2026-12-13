import { useCallback, useEffect, useRef, useState } from 'react';
import { healthAPI } from '../../services/api';

const POLL_MS = 60000;

// Same interpretation as the Login page status checker: any response means the
// server is up; the database is up only when /health reports 'connected'.
const readStatus = async () => {
  try {
    const { data } = await healthAPI.getStatus();
    const connected = data?.database?.status === 'connected';
    return { server: true, database: connected, dbDetail: connected ? 'connected' : 'down' };
  } catch {
    return { server: false, database: false, dbDetail: 'unreachable' };
  }
};

const Dot = ({ ok, label, title }) => (
  <span className="flex items-center gap-1" title={title}>
    <span className="relative flex w-2 h-2">
      {ok === true && (
        <span className="absolute inline-flex w-full h-full rounded-full bg-green-400 opacity-60 animate-ping" />
      )}
      <span
        className={`relative inline-flex w-2 h-2 rounded-full ${
          ok === null ? 'bg-gray-300' : ok ? 'bg-green-500' : 'bg-red-500'
        }`}
      />
    </span>
    <span className="text-[9px] font-bold text-gray-400 uppercase tracking-tighter">{label}</span>
  </span>
);

const SystemStatusDot = () => {
  const [status, setStatus] = useState({ server: null, database: null, dbDetail: 'checking' });
  const inFlight = useRef(false);

  const check = useCallback(async () => {
    if (inFlight.current || document.visibilityState !== 'visible') return;
    inFlight.current = true;
    const next = await readStatus();
    inFlight.current = false;
    setStatus(next);
  }, []);

  useEffect(() => {
    check();
    const timer = setInterval(check, POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);

  const serverText = status.server === null ? 'checking' : status.server ? 'up' : 'unreachable';

  return (
    <span className="flex items-center gap-2" aria-label={`Server ${serverText}, database ${status.dbDetail}`}>
      <Dot ok={status.server} label="Server" title={`Server: ${serverText}`} />
      <Dot ok={status.database} label="DB" title={`Database: ${status.dbDetail}`} />
    </span>
  );
};

export default SystemStatusDot;
