import { useCallback, useEffect, useState, type FormEvent } from 'react';
import './caregiver.css';
import { ApiError, api, authSession, type Health, type SessionInfo } from '../api.ts';
import { Dashboard } from './Dashboard.tsx';
import { Report } from './Report.tsx';

export interface Me {
  role: 'admin' | 'caregiver';
  name: string;
  demoMode: boolean;
  patients: { id: number; name: string; relation: string; active: boolean }[];
}

/** Which patient to show: ?patient=<id>, else the first one this login can see. */
function choosePatient(me: Me): number | null {
  const asked = Number(new URLSearchParams(location.search).get('patient'));
  const visible = me.patients.filter((p) => p.active || me.role === 'admin');
  if (asked && visible.some((p) => p.id === asked)) return asked;
  return visible[0]?.id ?? null;
}

export function CaregiverApp() {
  const [sess, setSess] = useState<SessionInfo | null>(authSession.get);
  const [me, setMe] = useState<Me | null>(null);
  const [patientId, setPatientId] = useState<number | null>(null);

  const logout = useCallback(() => {
    const t = authSession.get()?.token;
    if (t) void api('/api/logout', { body: {}, token: t }).catch(() => {});
    authSession.clear();
    setSess(null);
    setMe(null);
  }, []);

  useEffect(() => {
    if (!sess) return;
    api<Me>('/api/me', { token: sess.token })
      .then((m) => {
        setMe(m);
        setPatientId(choosePatient(m));
      })
      .catch((err) => { if (err instanceof ApiError && err.status === 401) logout(); });
  }, [sess, logout]);

  const switchTo = (id: number) => {
    setPatientId(id);
    const url = new URL(location.href);
    url.searchParams.set('patient', String(id));
    history.replaceState(null, '', url);
  };

  if (!sess) return <Login onLogin={(s) => { authSession.set(s); setSess(s); }} />;
  if (!me) return <main className="cg"><p className="muted">Loading…</p></main>;
  if (patientId === null) {
    return (
      <main className="cg-login">
        <div className="card">
          <h1>No patients yet</h1>
          <p className="muted">Your account is not linked to anyone yet. Ask the MedNurse admin to link you to your family member.</p>
          <button type="button" className="btn" onClick={logout}>Log out</button>
        </div>
      </main>
    );
  }
  if (location.pathname.startsWith('/caregiver/report')) {
    return <Report token={sess.token} patientId={patientId} onAuthError={logout} />;
  }
  return <Dashboard token={sess.token} me={me} patientId={patientId} onSwitch={switchTo} onLogout={logout} />;
}

function Login({ onLogin }: { onLogin: (s: SessionInfo) => void }) {
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    api<Health>('/api/health').then(setHealth).catch(() => {});
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ token: string; role: 'caregiver' }>('/api/login', { body: { phone, pin } });
      onLogin({ token: r.token, role: r.role });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cannot reach the server.');
    }
  };
  return (
    <main className="cg-login">
      <form onSubmit={submit} className="card">
        <img src="/icon.svg" alt="" width={48} height={48} />
        <h1>MedNurse for family</h1>
        <p className="muted">Log in with your phone number and PIN.</p>
        <label htmlFor="phone">Phone number</label>
        <input id="phone" type="tel" autoComplete="username" value={phone} placeholder="+91 …"
          onChange={(e) => setPhone(e.target.value)} autoFocus />
        <label htmlFor="pin">PIN</label>
        <input id="pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin}
          onChange={(e) => setPin(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary">Open dashboard</button>
        {health?.demoMode && (
          <p className="muted small">
            Demo logins: {health.defaultPin ? 'Rahul +910000000001 / 1234, ' : ''}Priya +910000000002 / 2468,
            Sunita +910000000004 / 5678.
          </p>
        )}
        <p className="muted small">Admin? <a href="/admin">Open the admin panel</a>.</p>
      </form>
    </main>
  );
}
