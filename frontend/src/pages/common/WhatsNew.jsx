import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useWhatsNew } from '../../context/WhatsNewContext';
import WhatsNewCard from '../../components/common/WhatsNewCard';

/** Every "What's new" update for the user's role, newest first. */
const WhatsNew = () => {
  const navigate = useNavigate();
  const { updates, loaded, markSeen } = useWhatsNew();
  // Opening this page counts as seeing everything on it; "New" labels stay for this visit.
  const [newIds, setNewIds] = useState(null);

  useEffect(() => {
    if (!loaded || newIds !== null) return;
    const unseen = updates.filter((update) => !update.seen).map((update) => update.id);
    setNewIds(unseen);
    unseen.forEach((id) => markSeen(id));
  }, [loaded, updates, newIds, markSeen]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-100 text-primary-700">
          <Sparkles size={20} aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900">What's new</h1>
          <p className="text-sm text-gray-500">Changes to the platform and how they help you.</p>
        </div>
      </div>

      {!loaded && <p className="text-sm text-gray-500">Loading…</p>}
      {loaded && updates.length === 0 && (
        <div className="rounded-2xl border border-dashed bg-white p-8 text-center text-sm text-gray-500">No updates yet.</div>
      )}

      {updates.map((update) => (
        <article
          key={update.id}
          className={`rounded-2xl border bg-white p-5 shadow-sm ${newIds?.includes(update.id) ? 'border-primary-200' : 'border-gray-100'}`}
        >
          {newIds?.includes(update.id) && (
            <span className="mb-2 inline-block rounded-full bg-primary-100 px-2 py-0.5 text-[11px] font-bold uppercase text-primary-700">New</span>
          )}
          <WhatsNewCard
            update={update}
            onShowMe={(item) => {
              markSeen(item.id);
              navigate(item.card.showMe.web);
            }}
          />
        </article>
      ))}
    </div>
  );
};

export default WhatsNew;
