import { ArrowRight, CheckCircle2, ExternalLink } from 'lucide-react';
import { formatDate } from '../lib/format';

/** One "What's new" update: what it is, how it helps, how to use it, and an optional "Show me" button. */
export default function WhatsNewCard({ update, onShowMe, showHeader = true }) {
  const { card } = update;
  const showMe = card.showMe && (card.showMe.app || card.showMe.web) ? card.showMe : null;
  return (
    <div className="space-y-4">
      {showHeader && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary-600">{formatDate(update.date)}</p>
          <h3 className="mt-0.5 text-base font-bold text-gray-900">{update.title}</h3>
        </div>
      )}

      <section>
        <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">What it is</p>
        <p className="mt-1 text-sm text-gray-800">{card.whatItIs}</p>
      </section>

      <section>
        <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">How it helps you</p>
        <ul className="mt-1.5 space-y-1.5">
          {card.howItHelps.map((point) => (
            <li key={point} className="flex gap-2 text-sm text-gray-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      </section>

      {card.steps?.length > 0 && (
        <section>
          <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">How to use it</p>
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

      {showMe && onShowMe && (
        <button
          type="button"
          onClick={() => onShowMe(update)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-primary-200 px-3 py-2 text-sm font-semibold text-primary-700 active:bg-primary-50"
        >
          {showMe.label}
          {showMe.app ? <ArrowRight className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
