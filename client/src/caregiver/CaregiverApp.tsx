import { useEffect, useState, type FormEvent } from 'react';
import './caregiver.css';
import { api } from '../api.ts';
import { Dashboard } from './Dashboard.tsx';
import { Report } from './Report.tsx';

const TOKEN_KEY = 'mednurse.caregiver.token';

function readToken(): string | null {
  try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function CaregiverApp() {
  const [token, setToken] = useState<string | null>(readToken);
  const logout = () => {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    setToken(null);
  };
  if (!token) {
    return <Login onLogin={(t) => {
      try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* ignore */ }
      setToken(t);
    }} />;
  }
  if (location.pathname.startsWith('/caregiver/report')) return <Report token={token} onAuthError={logout} />;
  return <Dashboard token={token} onAuthError={logout} />;
}

function Login({ onLogin }: { onLogin: (token: string) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [defaultPin, setDefaultPin] = useState(false);
  useEffect(() => {
    api<{ defaultPin: boolean }>('/api/health').then((h) => setDefaultPin(h.defaultPin)).catch(() => {});
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ token: string }>('/api/login', { body: { pin } });
      onLogin(r.token);
    } catch {
      setError(defaultPin ? 'That PIN did not work. The demo PIN is 1234.' : 'That PIN did not work.');
    }
  };
  return (
    <main className="cg-login">
      <form onSubmit={submit} className="card">
        <img src="/icon.svg" alt="" width={48} height={48} />
        <h1>MedNurse for family</h1>
        <p className="muted">Enter the caregiver PIN to see Kamla ji's day.</p>
        <label htmlFor="pin">PIN</label>
        <input id="pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin}
          onChange={(e) => setPin(e.target.value)} autoFocus />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary">Open dashboard</button>
        <p className="muted small">{defaultPin ? 'Demo PIN: 1234. ' : ''}Demo login only. Production needs real accounts (see LIMITATIONS.md).</p>
      </form>
    </main>
  );
}
