import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { formatDisplayDate } from '../../utils/dateFormat';

/** One "What's new" update, as written for the user's role: what it is, how it helps, how to use it. */
const WhatsNewCard = ({ update, onShowMe, compact = false }) => {
  const { card } = update;
  return (
    <div className="space-y-4">
      {!compact && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">{formatDisplayDate(update.date)}</p>
          <h3 className="mt-1 text-lg font-extrabold text-gray-900">{update.title}</h3>
        </div>
      )}

      <section>
        <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">What it is</h4>
        <p className="mt-1 text-sm text-gray-800">{card.whatItIs}</p>
      </section>

      <section>
        <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">How it helps you</h4>
        <ul className="mt-1.5 space-y-1.5">
          {card.howItHelps.map((point) => (
            <li key={point} className="flex gap-2 text-sm text-gray-800">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </section>

      {card.steps?.length > 0 && (
        <section>
          <h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">How to use it</h4>
          <ol className="mt-1.5 space-y-1.5">
            {card.steps.map((step, i) => (
              <li key={step} className="flex gap-2.5 text-sm text-gray-800">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-100 text-[11px] font-bold text-primary-700">{i + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {card.showMe?.web && onShowMe && (
        <button
          type="button"
          onClick={() => onShowMe(update)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary-200 px-3 py-1.5 text-sm font-semibold text-primary-700 hover:bg-primary-50"
        >
          {card.showMe.label}
          <ArrowRight size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

export default WhatsNewCard;
