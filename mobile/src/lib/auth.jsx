import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearToken, loadToken, request, saveToken, setUnauthorizedHandler } from './api';
import { getConfig, loadConfig } from './config';
import { isNative } from './native';
import { teardownPush } from './push';

const AuthContext = createContext(null);

let socialLoginReadyFor = null;
const getGoogleIdToken = async () => {
  const clientId = getConfig().googleClientId;
  if (!clientId) throw new Error('Google sign-in is not set up on the server yet.');
  const { SocialLogin } = await import('@capgo/capacitor-social-login');
  if (socialLoginReadyFor !== clientId) {
    await SocialLogin.initialize({ google: { webClientId: clientId, mode: 'online' } });
    socialLoginReadyFor = clientId;
  }
  const login = await SocialLogin.login({ provider: 'google', options: {} });
  const idToken = login?.result?.idToken;
  if (!idToken) throw new Error('Google did not return a sign-in token. Please try again.');
  return idToken;
};

const isCancel = (error) => /cancel/i.test(`${error?.message || ''} ${error?.code || ''}`);

export function AuthProvider({ children }) {
  // status: 'loading' | 'signedOut' | 'signedIn'
  const [status, setStatus] = useState('loading');
  const [user, setUser] = useState(null);

  const refreshUser = useCallback(async () => {
    const me = await api.get('/auth/me');
    setUser(me);
    return me;
  }, []);

  const signOutLocal = useCallback(async () => {
    await clearToken();
    setUser(null);
    setStatus('signedOut');
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { signOutLocal(); });
    (async () => {
      loadConfig(); // refresh in the background; a saved copy is used meanwhile
      const token = await loadToken();
      if (!token) {
        setStatus('signedOut');
        return;
      }
      try {
        await refreshUser();
        setStatus('signedIn');
      } catch (error) {
        if (error.status === 401) {
          await signOutLocal();
        } else {
          // Offline or server asleep: stay signed in and show saved data.
          setStatus('signedIn');
        }
      }
    })();
  }, [refreshUser, signOutLocal]);

  const finishLogin = useCallback(async (token) => {
    await saveToken(token);
    await refreshUser();
    setStatus('signedIn');
  }, [refreshUser]);

  const signInWithGoogle = useCallback(async () => {
    if (!getConfig().googleClientId) await loadConfig();
    let idToken;
    try {
      idToken = await getGoogleIdToken();
    } catch (error) {
      if (isCancel(error)) return { cancelled: true };
      throw error;
    }
    const res = await request('/auth/google/mobile', { method: 'POST', body: { idToken } });
    await finishLogin(res.token);
    return { ok: true };
  }, [finishLogin]);

  // Email + password: only offered in browser development builds (for testing the UI).
  const signInWithPassword = useCallback(async (email, password) => {
    const res = await request('/auth/login', { method: 'POST', body: { email, password } });
    if (!res?.token) throw new Error('Login failed');
    await finishLogin(res.token);
  }, [finishLogin]);

  const signOut = useCallback(async () => {
    await teardownPush();
    if (isNative) {
      try {
        const { SocialLogin } = await import('@capgo/capacitor-social-login');
        await SocialLogin.logout({ provider: 'google' });
      } catch {
        // not signed in with Google on this phone
      }
    }
    await signOutLocal();
  }, [signOutLocal]);

  const value = useMemo(() => ({
    status, user, setUser, refreshUser, signInWithGoogle, signInWithPassword, signOut
  }), [status, user, refreshUser, signInWithGoogle, signInWithPassword, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
