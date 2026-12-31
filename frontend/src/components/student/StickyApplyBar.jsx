import { useEffect, useState } from 'react';

/**
 * Phones only: when the job page's own Apply / Show Interest button scrolls out of view,
 * show the same action in a bar above the bottom menu. It presses the real button, so the
 * apply rules stay in one place (JobDetails decides which button exists and its label).
 */
const StickyApplyBar = ({ targetRef }) => {
  const [targetVisible, setTargetVisible] = useState(true);
  const [label, setLabel] = useState('');
  const [observed, setObserved] = useState(null);

  // Follow the real button's label after every render of the job page.
  useEffect(() => {
    const container = targetRef.current;
    if (container !== observed) setObserved(container);
    const button = container?.querySelector('button:not([disabled])');
    const text = button?.textContent?.trim() || '';
    if (text !== label) setLabel(text);
  });

  useEffect(() => {
    if (!observed || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setTargetVisible(entry.isIntersecting));
    observer.observe(observed);
    return () => observer.disconnect();
  }, [observed]);

  if (!observed || !label || targetVisible) return null;

  const press = () => observed.querySelector('button:not([disabled])')?.click();

  return (
    <div className="fixed inset-x-0 bottom-[60px] z-40 border-t border-gray-200 bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] backdrop-blur md:hidden">
      <button type="button" onClick={press} className="btn btn-primary w-full">
        {label}
      </button>
    </div>
  );
};

export default StickyApplyBar;
