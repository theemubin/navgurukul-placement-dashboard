import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useWhatsNew } from '../lib/whatsNew';
import { useShowMe } from '../components/WhatsNewPopup';
import WhatsNewCard from '../components/WhatsNewCard';
import { EmptyState, PageHeader, Skeleton } from '../components/ui';

/** Every "What's new" update for students, newest first. Opening it counts as seeing them. */
export default function WhatsNew() {
  const navigate = useNavigate();
  const { updates, loaded, markSeen } = useWhatsNew();
  const showMe = useShowMe();
  const [newIds, setNewIds] = useState(null);

  useEffect(() => {
    if (!loaded || newIds !== null) return;
    const unseen = updates.filter((update) => !update.seen).map((update) => update.id);
    setNewIds(unseen);
    unseen.forEach((id) => markSeen(id));
  }, [loaded, updates, newIds, markSeen]);

  return (
    <div className="min-h-full pb-[calc(var(--safe-bottom)+1.5rem)]">
      <PageHeader title="What's new" subtitle="Changes and how they help you" onBack={() => navigate(-1)} />
      <div className="space-y-3 px-4 pt-4">
        {!loaded && <Skeleton rows={3} />}
        {loaded && updates.length === 0 && (
          <EmptyState icon={Sparkles} title="Nothing new yet" text="New features will show up here." />
        )}
        {updates.map((update) => (
          <article key={update.id} className={`card p-4 ${newIds?.includes(update.id) ? 'ring-1 ring-primary-200' : ''}`}>
            {newIds?.includes(update.id) && (
              <span className="mb-2 inline-block rounded-full bg-primary-100 px-2 py-0.5 text-[11px] font-bold uppercase text-primary-700">New</span>
            )}
            <WhatsNewCard update={update} onShowMe={showMe} />
          </article>
        ))}
      </div>
    </div>
  );
}
