import { useEffect, useState } from 'react';
import { authConfig, currentAccount, setCsrfToken, signIn, signOut, signUp } from './api.js';
import { clearPreferences, flushPreferences, loadPreferences } from './lib/preferences.js';
import App from './App.jsx';
import BrandMark from './components/BrandMark.jsx';

export default function AuthGate() {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [register, setRegister] = useState(false);
  const [signupEnabled, setSignupEnabled] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    authConfig()
      .then((config) => {
        if (active) setSignupEnabled(config.signup);
      })
      .catch(() => {});
    currentAccount()
      .then(async (result) => {
        if (!active) return;
        setCsrfToken(result.csrf);
        // Preferences come from the server, so load them before the app reads them.
        await loadPreferences();
        if (active) setAccount(result.user);
      })
      .catch((err) => {
        if (active && err.status !== 401) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const expired = () => {
      setCsrfToken('');
      clearPreferences();
      setAccount(null);
    };
    window.addEventListener('noot:auth-expired', expired);
    return () => {
      active = false;
      window.removeEventListener('noot:auth-expired', expired);
    };
  }, []);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await (register ? signUp(email, password) : signIn(email, password));
      setCsrfToken(result.csrf);
      await loadPreferences();
      setAccount(result.user);
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const logout = async () => {
    await flushPreferences();
    await signOut();
    setCsrfToken('');
    clearPreferences();
    setAccount(null);
  };
  if (loading)
    return (
      <main className="auth-screen">
        <p>Opening noots…</p>
      </main>
    );
  if (account) return <App key={account.id} account={account} onLogout={logout} />;
  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <BrandMark />
          <h1>noots</h1>
        </div>
        <p className="auth-intro">
          {register ? 'A little space for every thought.' : 'Welcome back to your space.'}
        </p>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete={register ? 'new-password' : 'current-password'}
            // minLength={register ? 12 : undefined}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
        </button>
        {signupEnabled && (
          <button
            type="button"
            onClick={() => {
              setRegister(!register);
              setError('');
            }}
          >
            {register ? 'Already have an account? Sign in' : 'Create an account'}
          </button>
        )}
      </form>
    </main>
  );
}
