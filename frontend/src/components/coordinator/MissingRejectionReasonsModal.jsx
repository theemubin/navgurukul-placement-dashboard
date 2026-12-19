import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, Building2, Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { applicationAPI } from '../../services/api';
import { formatDisplayDate } from '../../utils/dateFormat';

const SNOOZE_KEY = 'missingRejectionReasons:snoozedAt';
const SNOOZE_MS = 4 * 60 * 60 * 1000; // "Remind me later" hides it for 4 hours
const MIN_LENGTH = 5;

const isSnoozed = () => {
  const at = Number(localStorage.getItem(SNOOZE_KEY) || 0);
  return at > 0 && Date.now() - at < SNOOZE_MS;
};

/**
 * Asks coordinators, one company at a time, for the rejection reasons that were lost when status
 * changes on the Applications page weren't saved (restored later by a repair script).
 * Renders nothing when there is nothing to fill in.
 */
const MissingRejectionReasonsModal = ({ onStatusChange }) => {
  const [companies, setCompanies] = useState([]);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [reasons, setReasons] = useState({}); // applicationId -> text
  const [jobReasons, setJobReasons] = useState({}); // jobId -> text for "use for everyone"
  const [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await applicationAPI.getMissingReasons();
      const list = response.data?.companies || [];
      setCompanies(list);
      setIndex((current) => Math.min(current, Math.max(list.length - 1, 0)));
      return list;
    } catch (error) {
      console.error('Could not load applications that need a rejection reason:', error);
      return [];
    }
  }, []);

  useEffect(() => {
    if (isSnoozed()) { setChecked(true); return; }
    load().then((list) => {
      if (list.length) setOpen(true);
      setChecked(true);
    });
  }, [load]);

  // Lets other pop-ups (What's new) wait until this one is done.
  useEffect(() => {
    onStatusChange?.(!checked ? 'checking' : open ? 'open' : 'closed');
  }, [checked, open, onStatusChange]);

  const total = useMemo(() => companies.reduce((sum, company) => sum + company.count, 0), [companies]);
  const company = companies[index];

  if (!open || !company) return null;

  const companyApplications = company.jobs.flatMap((job) => job.applications);
  const filledInCompany = companyApplications.filter((app) => (reasons[app.applicationId] || '').trim().length >= MIN_LENGTH);

  const applyToWholeJob = (job) => {
    const text = (jobReasons[job.jobId] || '').trim();
    if (text.length < MIN_LENGTH) {
      toast.error(`Write a reason of at least ${MIN_LENGTH} characters first.`);
      return;
    }
    setReasons((current) => {
      const next = { ...current };
      job.applications.forEach((app) => { next[app.applicationId] = text; });
      return next;
    });
  };

  const remindLater = () => {
    localStorage.setItem(SNOOZE_KEY, String(Date.now()));
    setOpen(false);
  };

  const saveCompany = async () => {
    const payload = filledInCompany.map((app) => ({ applicationId: app.applicationId, reason: reasons[app.applicationId].trim() }));
    if (payload.length === 0) {
      toast.error('Add at least one reason before saving.');
      return;
    }
    setSaving(true);
    try {
      const response = await applicationAPI.saveMissingReasons(payload);
      const saved = response.data?.saved ?? payload.length;
      toast.success(`Saved ${saved} reason${saved === 1 ? '' : 's'} for ${company.company}. Students can now see them.`);
      const list = await load();
      if (list.length === 0) {
        localStorage.removeItem(SNOOZE_KEY);
        setOpen(false);
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Could not save the reasons.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="missing-reasons-title">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="border-b px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <AlertTriangle size={18} />
            </span>
            <div className="min-w-0">
              <h2 id="missing-reasons-title" className="text-lg font-extrabold text-gray-900">Rejection reasons needed</h2>
              <p className="mt-1 text-sm text-gray-600">
                A system issue meant some rejections made on the Applications page were saved without the reason you wrote.
                The rejections have been restored; please add the reason for each student. They will see it in their applications.
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Companies">
            {companies.map((item, i) => (
              <button
                key={item.company}
                type="button"
                role="tab"
                aria-selected={i === index}
                onClick={() => setIndex(i)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${
                  i === index ? 'border-primary-600 bg-primary-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-primary-300'
                }`}
              >
                <Building2 size={12} />
                {item.company}
                <span className={`rounded-full px-1.5 ${i === index ? 'bg-white/20' : 'bg-gray-100'}`}>{item.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Company {index + 1} of {companies.length} · {total} student{total === 1 ? '' : 's'} in total
          </p>
          {company.jobs.map((job) => (
            <section key={job.jobId} className="rounded-xl border border-gray-200">
              <div className="border-b bg-gray-50 px-4 py-3">
                <h3 className="text-sm font-extrabold text-gray-900">{job.title}</h3>
                {job.applications.length > 1 && (
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={jobReasons[job.jobId] || ''}
                      onChange={(e) => setJobReasons((current) => ({ ...current, [job.jobId]: e.target.value }))}
                      placeholder="Same reason for everyone in this job (optional)"
                      className="flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-sm focus:border-primary-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => applyToWholeJob(job)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary-200 px-3 py-1.5 text-xs font-bold text-primary-700 hover:bg-primary-50"
                    >
                      <Copy size={13} />
                      Use for all {job.applications.length}
                    </button>
                  </div>
                )}
              </div>
              <ul className="divide-y divide-gray-100">
                {job.applications.map((app) => {
                  const value = reasons[app.applicationId] || '';
                  const ok = value.trim().length >= MIN_LENGTH;
                  return (
                    <li key={app.applicationId} className="px-4 py-3">
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900">
                          {app.studentName}
                          {app.campus && <span className="ml-2 text-xs font-medium text-gray-500">{app.campus}</span>}
                        </span>
                        <span className="text-xs text-gray-500">Rejected on {formatDisplayDate(app.rejectedAt)}</span>
                      </div>
                      <div className="relative">
                        <textarea
                          rows={2}
                          value={value}
                          onChange={(e) => setReasons((current) => ({ ...current, [app.applicationId]: e.target.value }))}
                          placeholder="Why was this student not selected?"
                          aria-label={`Rejection reason for ${app.studentName}`}
                          className="w-full rounded-lg border border-gray-200 px-3 py-2 pr-8 text-sm focus:border-primary-500 focus:outline-none"
                        />
                        {ok && <Check size={16} className="absolute right-2.5 top-2.5 text-green-600" aria-label="Reason filled" />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        <div className="flex flex-col gap-3 border-t bg-gray-50 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={remindLater} className="text-sm font-semibold text-gray-500 hover:text-gray-800">
            Remind me later
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => setIndex((i) => i - 1)}
              className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-2 text-gray-600 disabled:opacity-40"
              aria-label="Previous company"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              disabled={index >= companies.length - 1}
              onClick={() => setIndex((i) => i + 1)}
              className="inline-flex items-center rounded-lg border border-gray-200 bg-white p-2 text-gray-600 disabled:opacity-40"
              aria-label="Next company"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              onClick={saveCompany}
              disabled={saving || filledInCompany.length === 0}
              className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
            >
              {saving ? 'Saving…' : `Save ${filledInCompany.length} of ${companyApplications.length} for ${company.company}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MissingRejectionReasonsModal;
