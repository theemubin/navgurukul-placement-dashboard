import { useState } from 'react';
import { Bell, Briefcase, UserRound } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { isNative } from '../lib/native';
import { Spinner } from '../components/ui';
import logo from '../../assets/icon-only.png';

const GoogleIcon = () => (
  <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

const FEATURES = [
  { icon: Bell, text: 'Instant alerts for new jobs and application updates' },
  { icon: Briefcase, text: 'See open jobs and where your applications stand' },
  { icon: UserRound, text: 'Keep your profile up to date' }
];

export default function Login() {
  const { signInWithGoogle, signInWithPassword } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Email/password is only for testing the app in a browser during development.
  const showDevLogin = !isNative && import.meta.env.DEV;

  const google = async () => {
    setBusy(true);
    setError('');
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e.message || 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const devLogin = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signInWithPassword(email, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col bg-gradient-to-b from-primary-50 via-white to-white px-6 pb-[calc(var(--safe-bottom)+2rem)] pt-[calc(var(--safe-top)+3rem)]">
      <div className="flex flex-1 flex-col">
        <img src={logo} alt="NavGurukul" className="h-16 w-16 rounded-2xl bg-white p-2 shadow-sm ring-1 ring-gray-100" />
        <h1 className="mt-6 text-[28px] font-extrabold leading-tight text-gray-900">NavGurukul<br />Placements</h1>
        <p className="mt-2 text-[15px] text-gray-600">Your placement journey, in your pocket.</p>

        <ul className="mt-8 space-y-4">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3 text-sm text-gray-700">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-gray-100">
                <Icon className="h-[18px] w-[18px] text-primary-600" />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-10 space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</p>}
        <button type="button" onClick={google} disabled={busy} className="btn w-full bg-white py-3.5 text-[15px] text-gray-800 shadow-sm ring-1 ring-gray-200 active:bg-gray-50">
          {busy ? <Spinner /> : <GoogleIcon />} Continue with Google
        </button>
        <p className="text-center text-xs text-gray-500">Use your @navgurukul.org account</p>

        {showDevLogin && (
          <form onSubmit={devLogin} className="mt-6 space-y-2 rounded-2xl border border-dashed border-gray-300 p-3">
            <p className="text-xs font-semibold text-gray-500">Development login (browser only)</p>
            <input className="input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <input className="input" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="submit" className="btn-secondary w-full" disabled={busy}>Sign in</button>
          </form>
        )}
      </div>
    </div>
  );
}
