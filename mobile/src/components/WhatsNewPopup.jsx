import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { APP_SCREEN_ROUTES, useWhatsNew } from '../lib/whatsNew';
import { dashboardUrl } from '../lib/config';
import { openExternal } from '../lib/native';
import { Sheet } from './ui';
import WhatsNewCard from './WhatsNewCard';

// "Later" (or the back button) hides it until the app is opened again.
let laterThisLaunch = false;

/** Opens "Show me": an app screen when there is one, otherwise the website. */
export function useShowMe() {
  const navigate = useNavigate();
  return useCallback((update) => {
    const { app, web } = update.card.showMe || {};
    if (app && APP_SCREEN_ROUTES[app]) navigate(APP_SCREEN_ROUTES[app]);
    else if (web) openExternal(dashboardUrl(web));
  }, [navigate]);
}

/** Shows unseen "What's new" updates once, one at a time, after sign-in. */
export default function WhatsNewPopup() {
  const { updates, popup, loaded, markSeen } = useWhatsNew();
  const showMe = useShowMe();
  const [queue, setQueue] = useState(null); // ids, fixed when it first opens
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(laterThisLaunch);

  useEffect(() => {
    if (loaded && queue === null && popup.length) setQueue(popup);
  }, [loaded, popup, queue]);

  const items = useMemo(
    () => (queue || []).map((id) => updates.find((update) => update.id === id)).filter(Boolean),
    [queue, updates]
  );
  const current = items[index];

  const later = useCallback(() => {
    laterThisLaunch = true;
    setClosed(true);
  }, []);

  if (closed || !current) return null;
  const isLast = index === items.length - 1;

  const gotIt = () => {
    markSeen(current.id);
    if (isLast) setClosed(true);
    else setIndex(index + 1);
  };

  return (
    <Sheet open onClose={later}>
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-100 text-primary-700">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">
            What's new{items.length > 1 ? ` · ${index + 1} of ${items.length}` : ''}
          </p>
          <h2 className="text-lg font-bold text-gray-900">{current.title}</h2>
        </div>
      </div>

      <WhatsNewCard
        update={current}
        showHeader={false}
        onShowMe={(update) => {
          markSeen(update.id);
          setClosed(true);
          showMe(update);
        }}
      />

      <div className="mt-5 flex items-center justify-between gap-3">
        <button type="button" onClick={later} className="px-2 py-2 text-sm font-semibold text-gray-500">Later</button>
        <button type="button" onClick={gotIt} className="rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white active:bg-primary-700">
          {isLast ? 'Got it' : 'Got it, next'}
        </button>
      </div>
    </Sheet>
  );
}
