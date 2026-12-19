import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';
import { useWhatsNew } from '../../context/WhatsNewContext';
import WhatsNewCard from './WhatsNewCard';

// "Later" hides the pop-up until the next sign-in (a new browser session).
const LATER_KEY = 'whatsNew:later';

/**
 * Shows unseen "What's new" updates once, one at a time, after sign-in.
 * `blocked` keeps it closed while another pop-up (rejection reasons) is open or still loading.
 */
const WhatsNewModal = ({ blocked = false }) => {
  const navigate = useNavigate();
  const { updates, popup, loaded, markSeen } = useWhatsNew();
  const [queue, setQueue] = useState(null); // ids, fixed when the pop-up first opens
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(() => sessionStorage.getItem(LATER_KEY) === '1');

  useEffect(() => {
    if (loaded && queue === null && popup.length) setQueue(popup);
  }, [loaded, popup, queue]);

  const items = useMemo(
    () => (queue || []).map((id) => updates.find((update) => update.id === id)).filter(Boolean),
    [queue, updates]
  );
  const current = items[index];

  if (blocked || closed || !current) return null;

  const isLast = index === items.length - 1;

  const gotIt = () => {
    markSeen(current.id);
    if (isLast) setClosed(true);
    else setIndex(index + 1);
  };

  const later = () => {
    sessionStorage.setItem(LATER_KEY, '1');
    setClosed(true);
  };

  const showMe = (update) => {
    markSeen(update.id);
    setClosed(true);
    navigate(update.card.showMe.web);
  };

  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start gap-3 border-b px-5 py-4">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-100 text-primary-700">
            <Sparkles size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">
              What's new{items.length > 1 ? ` · ${index + 1} of ${items.length}` : ''}
            </p>
            <h2 id="whats-new-title" className="text-lg font-extrabold text-gray-900">{current.title}</h2>
          </div>
          <button type="button" onClick={later} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700" aria-label="Close, show me later">
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <WhatsNewCard update={current} onShowMe={showMe} compact />
        </div>

        <div className="flex items-center justify-between gap-3 border-t bg-gray-50 px-5 py-3">
          <button type="button" onClick={later} className="text-sm font-semibold text-gray-500 hover:text-gray-800">
            Later
          </button>
          <button type="button" onClick={gotIt} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">
            {isLast ? 'Got it' : 'Got it, next'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default WhatsNewModal;
