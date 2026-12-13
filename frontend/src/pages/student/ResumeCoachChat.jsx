import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  X, Send, Loader2, Lightbulb, CheckCircle2, Circle, CircleDot, RotateCcw, Copy, Check,
  Lock, MessageCircleQuestion, ListChecks, ChevronDown
} from 'lucide-react';
import toast from 'react-hot-toast';
import { atsAPI } from '../../services/api';
import AIKeyModal from '../../components/common/AIKeyModal';

const STATUS_ICON = {
  done: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />,
  in_progress: <CircleDot className="w-4 h-4 text-indigo-600 shrink-0" />,
  todo: <Circle className="w-4 h-4 text-gray-300 shrink-0" />
};

const CopyLine = ({ text }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error('Could not copy');
        }
      }}
      className="p-1 rounded text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 shrink-0"
      aria-label="Copy line"
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
};

const SUPPORT_STYLE = {
  hint: { label: 'Hint', box: 'bg-amber-50 border-amber-200 text-amber-900', icon: 'text-amber-500' },
  fill_in_blank: { label: 'Fill in the blanks', box: 'bg-sky-50 border-sky-200 text-sky-900', icon: 'text-sky-500' },
  parallel_examples: { label: 'Examples from a different situation: use the pattern, not the words', box: 'bg-violet-50 border-violet-200 text-violet-900', icon: 'text-violet-500' },
  pinpoint: { label: 'Look at this part of your line', box: 'bg-indigo-50 border-indigo-200 text-indigo-900', icon: 'text-indigo-500' },
  // Older sessions
  two_samples: { label: 'Two examples', box: 'bg-violet-50 border-violet-200 text-violet-900', icon: 'text-violet-500' },
  near_final: { label: 'A draft for you to edit', box: 'bg-indigo-50 border-indigo-200 text-indigo-900', icon: 'text-indigo-500' }
};

/** Show [numbers to confirm] highlighted. */
const WithBrackets = ({ text }) => (
  <>
    {String(text).split(/(\[[^\]]*\])/g).map((part, i) => (
      /^\[[^\]]*\]$/.test(part)
        ? <mark key={i} className="bg-amber-100 text-amber-900 rounded px-0.5" title="Confirm this number">{part}</mark>
        : <span key={i}>{part}</span>
    ))}
  </>
);

const CoachBubble = ({ message, awaitingConfirm, onConfirm, onChange }) => {
  const supportText = message.supportText || message.hint;
  const style = SUPPORT_STYLE[message.supportText ? message.supportLevel : 'hint'] || SUPPORT_STYLE.hint;
  return (
    <div className="flex gap-2.5 max-w-[92%] sm:max-w-[80%]">
      <div className="w-7 h-7 rounded-full bg-indigo-600 text-white flex items-center justify-center shrink-0 mt-0.5">
        <MessageCircleQuestion className="w-4 h-4" />
      </div>
      <div className="bg-white border border-gray-150 rounded-2xl rounded-tl-sm px-4 py-3 text-sm text-gray-800 space-y-2 shadow-sm min-w-0">
        <p className="whitespace-pre-line leading-relaxed">{message.content}</p>
        {supportText && (
          <div className={`flex gap-2 border rounded-xl px-3 py-2 ${style.box}`}>
            <Lightbulb className={`w-4 h-4 shrink-0 mt-0.5 ${style.icon}`} />
            <div className="text-[13px] leading-relaxed min-w-0">
              <p className="font-semibold">{style.label}</p>
              <p className="whitespace-pre-line"><WithBrackets text={supportText} /></p>
            </div>
          </div>
        )}
        {message.finalBullet && (
          <div className="border-2 border-emerald-300 bg-emerald-50 rounded-xl px-3 py-2.5 space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Final bullet</p>
            <p className="text-emerald-950 font-medium leading-relaxed"><WithBrackets text={message.finalBullet} /></p>
            {/\[[^\]]*\]/.test(message.finalBullet) && (
              <p className="text-[11px] text-amber-800">Replace the [highlighted] parts with your real numbers.</p>
            )}
            {awaitingConfirm && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={onConfirm} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
                  Yes, it&apos;s accurate
                </button>
                <button type="button" onClick={onChange} className="px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-xs font-bold">
                  Change something
                </button>
              </div>
            )}
          </div>
        )}
        {message.question && <p className="font-semibold text-indigo-900 leading-relaxed">{message.question}</p>}
      </div>
    </div>
  );
};

const StudentBubble = ({ message }) => (
  <div className="flex flex-col items-end gap-1 ml-auto max-w-[92%] sm:max-w-[80%]">
    <div className="bg-indigo-600 text-white rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm whitespace-pre-line leading-relaxed">
      {message.content}
    </div>
    {message.nonEnglish && (
      <span className="text-[10px] text-gray-400">The coach understood you and replies in English.</span>
    )}
  </div>
);

const ProgressPanel = ({ session }) => {
  const items = session?.focusItems || [];
  const done = items.filter((i) => i.status === 'done').length;
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest">Working on</h3>
          <span className="text-[11px] font-semibold text-gray-500">{done}/{items.length} done</span>
        </div>
        <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full bg-emerald-500 transition-all" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </div>
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className={`flex gap-2 p-2 rounded-lg text-xs ${item.status === 'in_progress' ? 'bg-indigo-50' : ''}`}
            >
              {STATUS_ICON[item.status] || STATUS_ICON.todo}
              <span className="min-w-0">
                <span className={`block leading-snug ${item.status === 'done' ? 'text-gray-400 line-through' : 'text-gray-800 font-medium'}`}>
                  {item.title}
                </span>
                {item.outcome === 'build_later' && (
                  <span className="block text-[10px] text-amber-700 mt-0.5">Not yet. Build this, then add it later.</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest">Your lines</h3>
        {session?.bullets?.length ? (
          <ul className="space-y-1.5">
            {session.bullets.map((b, i) => (
              <li key={i} className="flex items-start gap-1.5 bg-emerald-50 border border-emerald-100 rounded-lg p-2 text-xs text-emerald-900">
                <span className="flex-1 leading-relaxed"><WithBrackets text={b.text} /></span>
                <CopyLine text={b.text} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[11px] text-gray-400">Bullets you confirm will appear here, ready to copy into your resume.</p>
        )}
      </section>
    </div>
  );
};

const ResumeCoachChat = ({ feedback, onClose }) => {
  const [session, setSession] = useState(null);
  const [opening, setOpening] = useState(true);
  const [openError, setOpenError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingText, setPendingText] = useState('');
  const [showProgress, setShowProgress] = useState(false);
  const [aiKeyModal, setAiKeyModal] = useState({ open: false, reason: 'missing', retry: null });
  const listRef = useRef(null);
  const inputRef = useRef(null);

  const handleAIError = (err, retry) => {
    const code = err.response?.data?.code;
    if (code === 'AI_KEY_REQUIRED' || code === 'AI_KEY_INVALID') {
      setAiKeyModal({ open: true, reason: code === 'AI_KEY_INVALID' ? 'invalid' : 'missing', retry });
      return true;
    }
    return false;
  };

  const openSession = useCallback(async ({ restart = false } = {}) => {
    setOpening(true);
    setOpenError('');
    try {
      const res = await atsAPI.openCoachSession(feedback._id, { restart });
      setSession(res.data.session);
    } catch (err) {
      if (!handleAIError(err, () => openSession({ restart }))) {
        setOpenError(err.response?.data?.message || 'Could not start the coach. Please try again.');
      }
    } finally {
      setOpening(false);
    }
  }, [feedback._id]);

  useEffect(() => {
    openSession();
  }, [openSession]);

  // Close on Escape; lock page scroll while open.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !aiKeyModal.open) onClose(); };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, aiKeyModal.open]);

  useLayoutEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [session?.messages?.length, sending]);

  useEffect(() => {
    if (!opening && !sending) inputRef.current?.focus();
  }, [opening, sending]);

  const atTurnLimit = session && session.studentTurns >= session.maxStudentTurns;
  const lastIndex = (session?.messages?.length || 0) - 1;
  const pendingFinal = session?.focusItems?.find((item) => item.status !== 'done')?.pendingFinal || '';
  const ended = session?.status === 'completed';
  const maxLength = session?.maxMessageLength || 1500;

  const send = async (text = draft) => {
    const content = text.trim();
    if (!content || sending || !session || ended || atTurnLimit) return;
    setSending(true);
    setPendingText(content);
    setDraft('');
    try {
      const res = await atsAPI.sendCoachMessage(session._id, content);
      setSession(res.data.session);
    } catch (err) {
      setDraft(content); // keep what they wrote so they can resend
      if (!handleAIError(err, () => send(content))) {
        const code = err.response?.data?.code;
        if (code === 'CONFLICT') {
          try {
            const fresh = await atsAPI.getCoachSession(session._id);
            setSession(fresh.data.session);
          } catch { /* keep current view */ }
        }
        toast.error(err.response?.data?.message || 'Message not sent. Please try again.');
      }
    } finally {
      setSending(false);
      setPendingText('');
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const restart = () => {
    if (!window.confirm('Start a new coaching session? Your current chat will be closed.')) return;
    setSession(null);
    openSession({ restart: true });
  };

  const target = feedback.jdSource === 'job'
    ? `${feedback.jobTitle}${feedback.companyName ? ` · ${feedback.companyName}` : ''}`
    : 'Pasted job description';
  const doneCount = session?.focusItems?.filter((i) => i.status === 'done').length || 0;

  return (
    <div className="fixed inset-0 z-[60] bg-gray-900/50 flex items-stretch justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="coach-title">
      <div className="bg-gray-50 w-full max-w-6xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-white border-b">
          <div className="min-w-0">
            <h2 id="coach-title" className="text-base font-bold text-gray-900 flex items-center gap-2">
              Resume Coach
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded" title="Under testing: answers may be uneven. Tell your coordinator if something looks wrong.">Under testing</span>
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                <Lock className="w-3 h-3" /> Private to you
              </span>
            </h2>
            <p className="text-xs text-gray-500 truncate">{target}</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {session && (
              <span className="hidden sm:inline text-[11px] text-gray-400 mr-2">
                {session.studentTurns}/{session.maxStudentTurns} messages
              </span>
            )}
            {session && (
              <button type="button" onClick={restart} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Start a new session" title="Start a new session">
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button type="button" onClick={onClose} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Close coach">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Mobile progress toggle */}
        {session && (
          <button
            type="button"
            onClick={() => setShowProgress((v) => !v)}
            aria-expanded={showProgress}
            className="lg:hidden flex items-center justify-between px-4 py-2 bg-white border-b text-xs font-semibold text-gray-700"
          >
            <span className="flex items-center gap-1.5"><ListChecks className="w-4 h-4 text-indigo-600" />Progress {doneCount}/{session.focusItems.length} · {session.bullets.length} lines</span>
            <ChevronDown className={`w-4 h-4 transition-transform ${showProgress ? 'rotate-180' : ''}`} />
          </button>
        )}
        {session && showProgress && (
          <div className="lg:hidden max-h-[45vh] overflow-y-auto bg-white border-b p-4">
            <ProgressPanel session={session} />
          </div>
        )}

        <div className="flex-1 min-h-0 flex">
          {/* Chat */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div ref={listRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4" aria-live="polite">
              <div className="text-[11px] text-gray-500 bg-white border border-gray-150 rounded-xl px-3 py-2 leading-relaxed">
                The coach asks one question at a time and <span className="font-semibold">you</span> write each bullet. If you get stuck, ask for help and it will make the next step easier.
                Nothing is saved until you confirm it is accurate. You can write in Hinglish; the coach always replies in English.
              </div>

              {opening && (
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Reading your resume and the job…
                </div>
              )}
              {openError && !opening && (
                <div className="text-sm bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3 flex items-center justify-between gap-3">
                  <span>{openError}</span>
                  <button type="button" onClick={() => openSession()} className="font-bold underline shrink-0">Try again</button>
                </div>
              )}

              {session?.messages?.map((m, i) => (
                m.role === 'coach'
                  ? (
                    <CoachBubble
                      key={i}
                      message={m}
                      awaitingConfirm={i === lastIndex && Boolean(m.finalBullet) && pendingFinal === m.finalBullet && !sending && !ended}
                      onConfirm={() => send('Yes, this is accurate.')}
                      onChange={() => { setDraft('I want to change: '); inputRef.current?.focus(); }}
                    />
                  )
                  : <StudentBubble key={i} message={m} />
              ))}

              {sending && (
                <>
                  <StudentBubble message={{ content: pendingText }} />
                  <div className="flex items-center gap-2 text-xs text-gray-400 pl-9">
                    <span className="flex gap-1">
                      <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" />
                      <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:120ms]" />
                      <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:240ms]" />
                    </span>
                    Coach is thinking
                  </div>
                </>
              )}

              {ended && (
                <div className="text-center text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  Session complete. Copy your lines from <span className="font-semibold">Your lines</span> into your resume, then run a new feedback check.
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="border-t bg-white p-3 sm:p-4">
              {atTurnLimit && !ended ? (
                <p className="text-xs text-gray-500 text-center">
                  Message limit reached for this session. <button type="button" onClick={restart} className="font-semibold text-indigo-600 underline">Start a new one</button>
                </p>
              ) : ended ? (
                <p className="text-xs text-gray-500 text-center">
                  <button type="button" onClick={restart} className="font-semibold text-indigo-600 underline">Practise again</button> with a new session.
                </p>
              ) : (
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <label htmlFor="coach-input" className="sr-only">Your answer</label>
                    <textarea
                      id="coach-input"
                      ref={inputRef}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value.slice(0, maxLength))}
                      onKeyDown={onKeyDown}
                      rows={2}
                      disabled={!session || sending}
                      placeholder={session ? 'Type your answer… (Enter to send, Shift+Enter for a new line)' : ''}
                      className="w-full px-3 py-2.5 border border-gray-200 rounded-xl text-sm resize-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 disabled:bg-gray-50"
                    />
                    {draft.length > maxLength * 0.8 && (
                      <p className="text-[10px] text-gray-400 text-right">{draft.length}/{maxLength}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => send()}
                    disabled={!draft.trim() || sending || !session}
                    className="h-11 w-11 flex items-center justify-center rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 text-white shrink-0"
                    aria-label="Send"
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Progress (desktop) */}
          <aside className="hidden lg:block w-80 shrink-0 border-l bg-white overflow-y-auto p-5">
            {session ? <ProgressPanel session={session} /> : <div className="h-32 bg-gray-100 rounded-xl animate-pulse" />}
          </aside>
        </div>
      </div>

      <AIKeyModal
        isOpen={aiKeyModal.open}
        reason={aiKeyModal.reason}
        onClose={() => setAiKeyModal({ open: false, reason: 'missing', retry: null })}
        onSaved={() => {
          const retry = aiKeyModal.retry;
          setAiKeyModal({ open: false, reason: 'missing', retry: null });
          retry?.();
        }}
      />
    </div>
  );
};

export default ResumeCoachChat;
