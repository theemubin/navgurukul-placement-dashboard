import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, EyeOff, KeyRound } from 'lucide-react';
import toast from 'react-hot-toast';
import { userAPI } from '../../services/api';
import { Modal } from './UIComponents';

const GET_KEY_URL = 'https://aistudio.google.com/app/apikey';

/**
 * Asks the user for a Google AI (Gemini) API key and saves it to their account.
 *
 * reason: 'missing' (no key available) or 'invalid' (the key in use was rejected).
 * onSaved(): called after the key is saved, e.g. to retry the AI request.
 */
const AIKeyModal = ({ isOpen, onClose, onSaved, reason = 'missing' }) => {
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setKey('');
    setLabel('');
    setShowKey(false);
    setError('');
    // Focus once the modal has rendered.
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [isOpen]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = key.trim();
    if (!trimmed) {
      setError('Paste your API key to continue.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await userAPI.addAIKey({ key: trimmed, label: label.trim() || 'Gemini key' });
      toast.success('AI key saved');
      onSaved?.();
    } catch (saveError) {
      setError(saveError.response?.data?.message || 'Could not save the key. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => {} : onClose} title="Add AI key" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-indigo-100 bg-indigo-50/70 p-3 text-sm text-indigo-900">
          <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" aria-hidden="true" />
          <p>
            {reason === 'invalid'
              ? 'The AI key in use was rejected. Add a valid Google AI (Gemini) key to generate the analysis.'
              : 'AI analysis needs a Google AI (Gemini) API key. Add yours once and it will be used for your AI requests.'}
          </p>
        </div>

        <div>
          <label htmlFor="ai-key-input" className="mb-1 block text-sm font-semibold text-gray-700">
            API key
          </label>
          <div className="flex items-stretch overflow-hidden rounded-lg border border-gray-300 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
            <input
              id="ai-key-input"
              ref={inputRef}
              type={showKey ? 'text' : 'password'}
              value={key}
              onChange={(event) => setKey(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="AIza..."
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'ai-key-error' : undefined}
              className="min-w-0 flex-1 border-0 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-0"
            />
            <button
              type="button"
              onClick={() => setShowKey((value) => !value)}
              aria-label={showKey ? 'Hide key' : 'Show key'}
              className="px-3 text-gray-400 hover:text-gray-600"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {error && <p id="ai-key-error" className="mt-1.5 text-xs font-medium text-red-600">{error}</p>}
          <a
            href={GET_KEY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
          >
            Get a free key from Google AI Studio
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>

        <div>
          <label htmlFor="ai-key-label" className="mb-1 block text-sm font-semibold text-gray-700">
            Label <span className="font-normal text-gray-400">(optional)</span>
          </label>
          <input
            id="ai-key-label"
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g. My Gemini key"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-indigo-500"
          />
        </div>

        <p className="text-xs text-gray-500">The key is saved to your account and used only for AI requests you make.</p>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-100 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save and generate'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default AIKeyModal;
