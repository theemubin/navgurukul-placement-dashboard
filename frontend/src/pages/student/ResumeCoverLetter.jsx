import { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Gauge, Target, PenLine } from 'lucide-react';
import AtsResumeChecker from './AtsResumeChecker';
import JobMatchFeedback from './JobMatchFeedback';

const TABS = [
  { id: 'ats', label: 'ATS Score', icon: Gauge, testing: true },
  { id: 'feedback', label: 'Job Match Feedback', icon: Target, testing: true },
  { id: 'builder', label: 'Resume Builder', icon: PenLine, soon: true }
];

/**
 * Resume & Cover Letter workspace. Tabs are kept in the URL (?tab=) so links
 * and refreshes land on the same tab.
 */
const ResumeCoverLetter = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const activeTab = TABS.some((t) => t.id === requested && !t.soon) ? requested : 'ats';
  const openUploadRef = useRef(false);
  const tabRefs = useRef({});

  const selectTab = (id, { openUpload = false } = {}) => {
    openUploadRef.current = openUpload;
    const next = new URLSearchParams(searchParams);
    if (id === 'ats') next.delete('tab');
    else next.set('tab', id);
    setSearchParams(next, { replace: true });
  };

  const enabledTabs = TABS.filter((t) => !t.soon);
  const onTabKeyDown = (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const idx = enabledTabs.findIndex((t) => t.id === activeTab);
    const nextIdx = (idx + (event.key === 'ArrowRight' ? 1 : -1) + enabledTabs.length) % enabledTabs.length;
    const nextId = enabledTabs[nextIdx].id;
    selectTab(nextId);
    tabRefs.current[nextId]?.focus();
  };

  return (
    <div className="min-h-screen bg-gray-50/50 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-black text-gray-900 tracking-tight">Resume &amp; Cover Letter</h1>
            <p className="text-sm text-gray-500 mt-1">Score your resume, then tailor it to a specific job.</p>
          </div>
        </div>

        <div role="tablist" aria-label="Resume tools" className="flex gap-1 border-b border-gray-200 overflow-x-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabRefs.current[tab.id] = el; }}
                type="button"
                role="tab"
                id={`resume-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`resume-panel-${tab.id}`}
                aria-disabled={tab.soon || undefined}
                tabIndex={active ? 0 : -1}
                disabled={tab.soon}
                onClick={() => selectTab(tab.id)}
                onKeyDown={onTabKeyDown}
                className={`flex items-center gap-2 px-4 py-2.5 -mb-px border-b-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-700'
                    : tab.soon
                      ? 'border-transparent text-gray-300 cursor-not-allowed'
                      : 'border-transparent text-gray-500 hover:text-gray-800 hover:border-gray-300'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
                {tab.testing && <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-100 text-amber-800" title="Under testing">Testing</span>}
                {tab.soon && <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-gray-100 text-gray-400">Soon</span>}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" id={`resume-panel-${activeTab}`} aria-labelledby={`resume-tab-${activeTab}`}>
          {activeTab === 'ats' && <AtsResumeChecker autoOpenUpload={openUploadRef.current} />}
          {activeTab === 'feedback' && (
            <JobMatchFeedback onAddResume={() => selectTab('ats', { openUpload: true })} />
          )}
        </div>
      </div>
    </div>
  );
};

export default ResumeCoverLetter;
