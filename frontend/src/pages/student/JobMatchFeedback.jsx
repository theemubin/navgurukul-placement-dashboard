import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase, ClipboardPaste, FileText, Upload, X, Sparkles, Loader2, Search, CheckCircle2,
  AlertTriangle, Trash2, History, Target, Mail, ListChecks, MessageCircleQuestion
} from 'lucide-react';
import toast from 'react-hot-toast';
import { atsAPI } from '../../services/api';
import AIKeyModal from '../../components/common/AIKeyModal';
import ResumeCoachChat from './ResumeCoachChat';

const MIN_JD_LENGTH = 80;
const MAX_JD_LENGTH = 24000;
const MAX_COVER_LENGTH = 16000;
const MAX_COVER_FILE_BYTES = 3 * 1024 * 1024;

const formatDate = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const scoreTone = (score) => {
  if (score >= 75) return { ring: 'border-emerald-500', text: 'text-emerald-700', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  if (score >= 50) return { ring: 'border-amber-500', text: 'text-amber-700', chip: 'bg-amber-50 text-amber-700 border-amber-200' };
  return { ring: 'border-rose-500', text: 'text-rose-700', chip: 'bg-rose-50 text-rose-700 border-rose-200' };
};

const VERDICT_LABEL = { strong: 'Strong match', moderate: 'Partial match', weak: 'Weak match' };
const PRIORITY_STYLE = {
  high: 'bg-rose-50 text-rose-700 border-rose-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-gray-50 text-gray-600 border-gray-200'
};

const SegmentedToggle = ({ options, value, onChange, label }) => (
  <div role="radiogroup" aria-label={label} className="grid grid-cols-2 sm:grid-flow-col sm:auto-cols-fr gap-1 p-1 bg-gray-100 rounded-xl">
    {options.map((opt) => {
      const Icon = opt.icon;
      const active = value === opt.value;
      return (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={active}
          onClick={() => onChange(opt.value)}
          className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
            active ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          {Icon && <Icon className="w-3.5 h-3.5" />}
          {opt.label}
        </button>
      );
    })}
  </div>
);

const Chips = ({ items, tone }) => (
  <div className="flex flex-wrap gap-1.5">
    {items.map((item) => (
      <span key={item} className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${tone}`}>{item}</span>
    ))}
  </div>
);

const Section = ({ icon: Icon, title, children }) => (
  <section className="space-y-3">
    <h4 className="text-xs font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
      <Icon className="w-3.5 h-3.5 text-indigo-500" />
      {title}
    </h4>
    {children}
  </section>
);

const FeedbackResult = ({ feedback, onCoach }) => {
  const r = feedback.result || {};
  const tone = scoreTone(r.matchScore);
  const target = feedback.jdSource === 'job'
    ? `${feedback.jobTitle}${feedback.companyName ? ` at ${feedback.companyName}` : ''}`
    : 'Pasted job description';
  const coverage = feedback.skillCoverage;
  const hasCoverage = (coverage?.matched?.length || 0) + (coverage?.missing?.length || 0) > 0;

  return (
    <div className="space-y-6">
      {/* Score header */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-5 p-5 rounded-2xl bg-gradient-to-br from-indigo-50 to-purple-50/40 border border-indigo-100">
        <div className={`w-24 h-24 rounded-full bg-white shadow border-4 ${tone.ring} flex flex-col items-center justify-center shrink-0`}>
          <span className={`text-3xl font-black leading-none ${tone.text}`}>{r.matchScore}</span>
          <span className="text-[10px] font-bold text-gray-400 mt-0.5">match</span>
        </div>
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${tone.chip}`}>{VERDICT_LABEL[r.verdict] || r.verdict}</span>
            <span className="text-[11px] text-gray-500">{formatDate(feedback.createdAt)} · {feedback.resumeLabel}</span>
          </div>
          <h3 className="text-base font-bold text-gray-900 truncate" title={target}>{target}</h3>
          {r.scoreRationale && <p className="text-xs text-gray-600 leading-relaxed">{r.scoreRationale}</p>}
        </div>
      </div>

      {r.summary && <p className="text-sm text-gray-700 leading-relaxed">{r.summary}</p>}

      {hasCoverage && (
        <Section icon={ListChecks} title="Required skills on this job">
          <p className="text-[11px] text-gray-500 -mt-1">
            {coverage.matched.length} of {coverage.matched.length + coverage.missing.length} found in your resume text.
          </p>
          {coverage.matched.length > 0 && <Chips items={coverage.matched} tone="bg-emerald-50 text-emerald-700 border-emerald-200" />}
          {coverage.missing.length > 0 && <Chips items={coverage.missing} tone="bg-rose-50 text-rose-700 border-rose-200" />}
        </Section>
      )}

      {(r.keywords?.matched?.length > 0 || r.keywords?.missing?.length > 0) && (
        <Section icon={Target} title="Keywords">
          {r.keywords.matched?.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-gray-600">In your resume</p>
              <Chips items={r.keywords.matched} tone="bg-emerald-50 text-emerald-700 border-emerald-200" />
            </div>
          )}
          {r.keywords.missing?.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-gray-600">Missing (add only if true for you)</p>
              <Chips items={r.keywords.missing} tone="bg-rose-50 text-rose-700 border-rose-200" />
            </div>
          )}
        </Section>
      )}

      {r.strengths?.length > 0 && (
        <Section icon={CheckCircle2} title="What already fits">
          <ul className="space-y-2">
            {r.strengths.map((s, i) => (
              <li key={i} className="text-xs bg-white border border-gray-150 rounded-xl p-3">
                <p className="font-semibold text-gray-800">{s.point}</p>
                {s.evidence && <p className="text-gray-500 mt-1">“{s.evidence}”</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {r.gaps?.length > 0 && (
        <Section icon={AlertTriangle} title="Gaps to close">
          <ul className="space-y-2">
            {r.gaps.map((g, i) => (
              <li key={i} className="text-xs bg-white border border-gray-150 rounded-xl p-3 space-y-1.5">
                <p className="font-semibold text-gray-800">{g.requirement}</p>
                {g.whyItMatters && <p className="text-gray-600">{g.whyItMatters}</p>}
                {g.relatedExperience?.length > 0 && (
                  <div className="bg-indigo-50/60 border border-indigo-100 rounded-lg p-2.5 space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">No job experience? Think about…</p>
                    <ul className="list-disc pl-4 text-indigo-900 space-y-0.5">
                      {g.relatedExperience.map((q, j) => <li key={j}>{q}</li>)}
                    </ul>
                  </div>
                )}
                {g.howToBuild && <p className="text-gray-600"><span className="font-semibold text-gray-700">If you have none yet: </span>{g.howToBuild}</p>}
                {/* Older reports */}
                {!g.relatedExperience?.length && !g.howToBuild && g.howToAddress && (
                  <p className="text-indigo-800"><span className="font-semibold">How: </span>{g.howToAddress}</p>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {r.eligibilityChecks?.length > 0 && (
        <Section icon={ListChecks} title="Before you apply, check">
          <ul className="list-disc pl-5 text-xs text-gray-700 space-y-1">
            {r.eligibilityChecks.map((c, i) => <li key={i}>{c}</li>)}
          </ul>
        </Section>
      )}

      {onCoach && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border border-indigo-200 bg-white">
          <div className="text-xs text-gray-600">
            <p className="text-sm font-bold text-gray-900 flex items-center gap-2">Start improving your resume <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded" title="Under testing: answers may be uneven. Tell your coordinator if something looks wrong.">Under testing</span></p>
            The coach asks you simple questions, one at a time, and helps you find experience you already have. You write the lines yourself. Private to you.
            <span className="block mt-1 text-amber-700">Under testing: the coach may sometimes get things wrong.</span>
          </div>
          <button
            type="button"
            onClick={onCoach}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shrink-0"
          >
            <MessageCircleQuestion className="w-4 h-4" />
            Coach me on this
          </button>
        </div>
      )}

      {r.coverLetter && (
        <Section icon={Mail} title="Cover letter">
          <div className="bg-white border border-gray-150 rounded-xl p-4 text-xs space-y-3">
            <div className="flex items-center gap-2">
              {r.coverLetter.score != null && (
                <span className={`px-2 py-0.5 rounded-md border font-bold ${scoreTone(r.coverLetter.score).chip}`}>{r.coverLetter.score}/100</span>
              )}
              {feedback.coverLetter?.fileName && <span className="text-gray-500 truncate">{feedback.coverLetter.fileName}</span>}
            </div>
            {r.coverLetter.summary && <p className="text-gray-700 leading-relaxed">{r.coverLetter.summary}</p>}
            {r.coverLetter.strengths?.length > 0 && (
              <ul className="list-disc pl-4 text-gray-700 space-y-0.5">
                {r.coverLetter.strengths.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            )}
            {r.coverLetter.improvements?.length > 0 && (
              <ul className="space-y-1.5">
                {r.coverLetter.improvements.map((imp, i) => (
                  <li key={i}>
                    {imp.issue && <span className="font-semibold text-gray-800">{imp.issue}: </span>}
                    <span className="text-gray-600">{imp.suggestion}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      )}

      <p className="text-[11px] text-gray-400 border-t pt-3">
        AI feedback can be wrong. Only add skills and experience you really have.
      </p>
    </div>
  );
};

const JobMatchFeedback = ({ onAddResume }) => {
  const [resumes, setResumes] = useState([]);
  const [loadingResumes, setLoadingResumes] = useState(true);
  const [resumeId, setResumeId] = useState('');

  const [jdMode, setJdMode] = useState('job'); // 'job' | 'paste'
  const [jobs, setJobs] = useState([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [jobSearch, setJobSearch] = useState('');
  const [jobId, setJobId] = useState('');
  const [jdText, setJdText] = useState('');

  const [coverMode, setCoverMode] = useState('none'); // 'none' | 'pdf' | 'text'
  const [coverFile, setCoverFile] = useState(null);
  const [coverText, setCoverText] = useState('');
  const fileInputRef = useRef(null);

  const [submitting, setSubmitting] = useState(false);
  const [current, setCurrent] = useState(null);
  const [history, setHistory] = useState([]);
  const [loadingDetailId, setLoadingDetailId] = useState(null);
  const [aiKeyModal, setAiKeyModal] = useState({ open: false, reason: 'missing' });
  const [coachOpen, setCoachOpen] = useState(false);
  const resultRef = useRef(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await atsAPI.getFeedbackHistory();
      setHistory(res.data?.feedback || []);
    } catch {
      // History is secondary; the form still works without it.
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await atsAPI.getResumes();
        const list = res.data?.resumes || [];
        setResumes(list);
        const primary = list.find((r) => r.isPrimary) || list[0];
        if (primary) setResumeId(primary.resumeId || primary._id);
      } catch {
        toast.error('Could not load your resumes');
      } finally {
        setLoadingResumes(false);
      }
    })();
    (async () => {
      try {
        const res = await atsAPI.getJobsForFeedback();
        setJobs(res.data?.jobs || []);
      } catch {
        setJobs([]);
      } finally {
        setLoadingJobs(false);
      }
    })();
    loadHistory();
  }, [loadHistory]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) => `${j.title} ${j.companyName} ${j.location}`.toLowerCase().includes(q));
  }, [jobs, jobSearch]);

  const selectedJob = jobs.find((j) => j._id === jobId);
  const jdLength = jdText.trim().length;
  const jdReady = jdMode === 'job' ? Boolean(jobId) : jdLength >= MIN_JD_LENGTH && jdLength <= MAX_JD_LENGTH;
  const coverReady = coverMode === 'none' || (coverMode === 'pdf' ? Boolean(coverFile) : coverText.trim().length > 0);
  const canSubmit = Boolean(resumeId) && jdReady && coverReady && !submitting;

  const missingHint = !resumeId
    ? 'Add a resume first.'
    : !jdReady
      ? jdMode === 'job'
        ? 'Choose a posted job to compare against.'
        : `Paste the job description (at least ${MIN_JD_LENGTH} characters).`
      : !coverReady
        ? coverMode === 'pdf' ? 'Attach your cover letter PDF, or choose "No cover letter".' : 'Paste your cover letter, or choose "No cover letter".'
        : '';

  const handleCoverFile = (file) => {
    if (!file) return;
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      toast.error('Cover letter must be a PDF');
      return;
    }
    if (file.size > MAX_COVER_FILE_BYTES) {
      toast.error('Cover letter PDF must be 3 MB or smaller');
      return;
    }
    setCoverFile(file);
  };

  const submit = async () => {
    if (!canSubmit) return;
    const form = new FormData();
    form.append('resumeId', resumeId);
    if (jdMode === 'job') form.append('jobId', jobId);
    else form.append('jdText', jdText.trim());
    if (coverMode === 'pdf' && coverFile) form.append('coverLetterFile', coverFile);
    if (coverMode === 'text' && coverText.trim()) form.append('coverLetterText', coverText.trim());

    setSubmitting(true);
    try {
      const res = await atsAPI.requestFeedback(form);
      setCurrent(res.data.feedback);
      loadHistory();
      window.requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (err) {
      const code = err.response?.data?.code;
      if (code === 'AI_KEY_REQUIRED' || code === 'AI_KEY_INVALID') {
        setAiKeyModal({ open: true, reason: code === 'AI_KEY_INVALID' ? 'invalid' : 'missing' });
      } else {
        toast.error(err.response?.data?.message || (err.code === 'ECONNABORTED' ? 'This is taking too long. Please try again.' : 'Could not generate feedback'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openHistoryItem = async (id) => {
    if (current?._id === id) return;
    setLoadingDetailId(id);
    try {
      const res = await atsAPI.getFeedback(id);
      setCurrent(res.data.feedback);
      window.requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch {
      toast.error('Could not open this feedback');
    } finally {
      setLoadingDetailId(null);
    }
  };

  const deleteHistoryItem = async (id) => {
    if (!window.confirm('Delete this feedback?')) return;
    try {
      await atsAPI.deleteFeedback(id);
      setHistory((prev) => prev.filter((h) => h._id !== id));
      if (current?._id === id) setCurrent(null);
    } catch {
      toast.error('Could not delete');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* ── Form ── */}
      <div className="lg:col-span-5 space-y-5 bg-white rounded-2xl border border-gray-150 shadow-sm p-5">
        <div>
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">Get feedback for a job <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded align-middle" title="Under testing: results may be uneven. Tell your coordinator if something looks wrong.">Under testing</span></h2>
          <p className="text-xs text-gray-500 mt-1">
            Compare your resume (and cover letter) with a job description. Uses your own Google AI key.
          </p>
        </div>

        {/* 1. Resume */}
        <div className="space-y-2">
          <label htmlFor="jmf-resume" className="text-xs font-bold text-gray-700">1. Resume</label>
          {loadingResumes ? (
            <div className="h-10 bg-gray-100 rounded-xl animate-pulse" />
          ) : resumes.length === 0 ? (
            <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 flex items-center justify-between gap-2">
              <span>You have no resume yet.</span>
              {onAddResume && (
                <button type="button" onClick={onAddResume} className="font-bold underline">Add one</button>
              )}
            </div>
          ) : (
            <select
              id="jmf-resume"
              value={resumeId}
              onChange={(e) => setResumeId(e.target.value)}
              className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            >
              {resumes.map((r) => (
                <option key={r.resumeId || r._id} value={r.resumeId || r._id}>
                  {r.role || r.fileName}{r.isPrimary ? ' (primary)' : ''}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* 2. Job description */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-gray-700">2. Job description <span className="text-rose-500">*</span></span>
          <SegmentedToggle
            label="Job description source"
            value={jdMode}
            onChange={setJdMode}
            options={[
              { value: 'job', label: 'Choose a posted job', icon: Briefcase },
              { value: 'paste', label: 'Paste a JD', icon: ClipboardPaste }
            ]}
          />

          {jdMode === 'job' ? (
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={jobSearch}
                  onChange={(e) => setJobSearch(e.target.value)}
                  placeholder="Search recent jobs"
                  aria-label="Search recent jobs"
                  className="w-full pl-8 pr-3 py-2 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
              <div role="listbox" aria-label="Recent jobs" className="max-h-64 overflow-y-auto border border-gray-150 rounded-xl divide-y divide-gray-100">
                {loadingJobs ? (
                  <div className="p-4 text-xs text-gray-500 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading jobs…</div>
                ) : filteredJobs.length === 0 ? (
                  <div className="p-4 text-xs text-gray-500">
                    {jobs.length === 0 ? 'No posted jobs yet. Paste a job description instead.' : 'No jobs match your search.'}
                  </div>
                ) : (
                  filteredJobs.map((job) => {
                    const active = job._id === jobId;
                    return (
                      <button
                        key={job._id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => setJobId(active ? '' : job._id)}
                        className={`w-full text-left px-3 py-2.5 flex items-start justify-between gap-2 transition-colors ${active ? 'bg-indigo-50' : 'hover:bg-gray-50'}`}
                      >
                        <span className="min-w-0">
                          <span className={`block text-sm font-semibold truncate ${active ? 'text-indigo-800' : 'text-gray-900'}`}>{job.title}</span>
                          <span className="block text-[11px] text-gray-500 truncate">
                            {job.companyName}{job.location ? ` · ${job.location}` : ''} · posted {formatDate(job.postedAt)}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {!job.isOpen && <span className="text-[10px] font-bold text-gray-400 uppercase">Closed</span>}
                          {active && <CheckCircle2 className="w-4 h-4 text-indigo-600" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              {selectedJob && (
                <p className="text-[11px] text-gray-500">
                  Using the full description of <span className="font-semibold text-gray-700">{selectedJob.title}</span>.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <textarea
                value={jdText}
                onChange={(e) => setJdText(e.target.value.slice(0, MAX_JD_LENGTH))}
                rows={8}
                placeholder="Paste the full job description: role, responsibilities, requirements and skills."
                aria-label="Job description"
                className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 resize-y"
              />
              <p className={`text-[11px] text-right ${jdLength > 0 && jdLength < MIN_JD_LENGTH ? 'text-amber-600' : 'text-gray-400'}`}>
                {jdLength > 0 && jdLength < MIN_JD_LENGTH ? `${MIN_JD_LENGTH - jdLength} more characters needed · ` : ''}
                {jdLength.toLocaleString()} / {MAX_JD_LENGTH.toLocaleString()}
              </p>
            </div>
          )}
        </div>

        {/* 3. Cover letter */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-gray-700">3. Cover letter <span className="font-normal text-gray-400">(optional)</span></span>
          <SegmentedToggle
            label="Cover letter"
            value={coverMode}
            onChange={setCoverMode}
            options={[
              { value: 'none', label: 'None' },
              { value: 'pdf', label: 'Upload PDF', icon: Upload },
              { value: 'text', label: 'Paste text', icon: ClipboardPaste }
            ]}
          />
          {coverMode === 'pdf' && (
            coverFile ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 border border-indigo-200 bg-indigo-50/50 rounded-xl text-xs">
                <span className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span className="truncate font-medium text-gray-800">{coverFile.name}</span>
                </span>
                <button type="button" onClick={() => setCoverFile(null)} aria-label="Remove cover letter" className="p-1 rounded hover:bg-indigo-100">
                  <X className="w-3.5 h-3.5 text-gray-500" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); handleCoverFile(e.dataTransfer.files?.[0]); }}
                className="w-full px-3 py-5 border-2 border-dashed border-gray-200 hover:border-indigo-300 rounded-xl text-xs text-gray-500 flex flex-col items-center gap-1"
              >
                <Upload className="w-4 h-4" />
                Click or drop a PDF (max 3 MB)
              </button>
            )
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => { handleCoverFile(e.target.files?.[0]); e.target.value = ''; }}
          />
          {coverMode === 'text' && (
            <textarea
              value={coverText}
              onChange={(e) => setCoverText(e.target.value.slice(0, MAX_COVER_LENGTH))}
              rows={6}
              placeholder="Paste your cover letter"
              aria-label="Cover letter text"
              className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 resize-y"
            />
          )}
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-400 text-white text-sm font-bold transition-colors"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {submitting ? 'Reviewing… (up to a minute)' : 'Get AI feedback'}
          </button>
          {missingHint && !submitting && <p className="text-[11px] text-gray-500 text-center">{missingHint}</p>}
        </div>
      </div>

      {/* ── Result + history ── */}
      <div className="lg:col-span-7 space-y-5" ref={resultRef}>
        <div className="bg-white rounded-2xl border border-gray-150 shadow-sm p-5 scroll-mt-24">
          {submitting ? (
            <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Generating feedback">
              <div className="flex items-center gap-4">
                <div className="w-24 h-24 rounded-full bg-gray-100" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-gray-100 rounded w-1/3" />
                  <div className="h-3 bg-gray-100 rounded w-2/3" />
                </div>
              </div>
              <div className="h-3 bg-gray-100 rounded" />
              <div className="h-3 bg-gray-100 rounded w-5/6" />
              <div className="h-20 bg-gray-100 rounded-xl" />
              <div className="h-20 bg-gray-100 rounded-xl" />
            </div>
          ) : current ? (
            <FeedbackResult feedback={current} onCoach={() => setCoachOpen(true)} />
          ) : (
            <div className="py-12 text-center space-y-2">
              <Target className="w-10 h-10 text-indigo-200 mx-auto" />
              <p className="text-sm font-semibold text-gray-700">Your feedback will appear here</p>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                Choose a posted job or paste a job description, then select <span className="font-semibold">Get AI feedback</span>.
                You will get a match score, missing keywords, gaps and suggested edits.
              </p>
            </div>
          )}
        </div>

        {history.length > 0 && (
          <div className="bg-white rounded-2xl border border-gray-150 shadow-sm p-5 space-y-3">
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Recent feedback
            </h3>
            <ul className="divide-y divide-gray-100">
              {history.map((item) => {
                const score = item.result?.matchScore;
                const active = current?._id === item._id;
                return (
                  <li key={item._id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openHistoryItem(item._id)}
                      className={`flex-1 min-w-0 flex items-center gap-3 py-2.5 text-left rounded-lg px-2 -mx-2 ${active ? 'bg-indigo-50' : 'hover:bg-gray-50'}`}
                    >
                      <span className={`w-10 text-center px-1.5 py-1 rounded-md border text-xs font-bold ${scoreTone(score).chip}`}>{score}</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-gray-900 truncate">
                          {item.jdSource === 'job' ? `${item.jobTitle}${item.companyName ? ` · ${item.companyName}` : ''}` : 'Pasted job description'}
                        </span>
                        <span className="block text-[11px] text-gray-500 truncate">
                          {formatDate(item.createdAt)} · {item.resumeLabel}{item.coverLetter?.provided ? ' · with cover letter' : ''}
                        </span>
                      </span>
                      {loadingDetailId === item._id && <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-400 ml-auto" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteHistoryItem(item._id)}
                      aria-label="Delete feedback"
                      className="p-2 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {coachOpen && current && (
        <ResumeCoachChat feedback={current} onClose={() => setCoachOpen(false)} />
      )}

      <AIKeyModal
        isOpen={aiKeyModal.open}
        reason={aiKeyModal.reason}
        onClose={() => setAiKeyModal({ open: false, reason: 'missing' })}
        onSaved={() => {
          setAiKeyModal({ open: false, reason: 'missing' });
          submit();
        }}
      />
    </div>
  );
};

export default JobMatchFeedback;
