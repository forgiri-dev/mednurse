/**
 * Admin panel: every patient, caregiver, link, open alert and change, in one place.
 * Live over SSE (/api/admin/events), with a polling fallback.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import '../caregiver/caregiver.css';
import './admin.css';
import { ApiError, ago, api, authSession, fmtDateTime, type Health, type SessionInfo } from '../api.ts';

interface PatientRow {
  id: number;
  name: string;
  age: number | null;
  city: string | null;
  device_code: string;
  active: boolean;
  created_at: number;
  consent: string | null;
  lastActive: number | null;
  online: boolean;
  adherence: number | null;
  medicines: number;
  contacts: number;
  openAlerts: number;
  emergency: boolean;
  caregivers: { id: number; name: string; relation: string; active: boolean }[];
}

interface CaregiverRow {
  id: number;
  name: string;
  phone: string;
  active: boolean;
  created_at: number;
  last_login_at: number | null;
  patients: { id: number; name: string; relation: string }[];
}

interface AlertRow {
  id: number;
  patient_id: number;
  patientName: string;
  type: string;
  payload: Record<string, unknown>;
  created_at: number;
}

interface Overview {
  now: number;
  demoMode: boolean;
  counts: Record<'patients' | 'activePatients' | 'caregivers' | 'activeCaregivers' | 'openAlerts' | 'emergencies' | 'online', number>;
  patients: PatientRow[];
  caregivers: CaregiverRow[];
  openAlerts: AlertRow[];
  audit: { id: number; actor: string; action: string; target: string; detail: string; created_at: number }[];
}

type Tab = 'overview' | 'patients' | 'caregivers' | 'activity';

const ALERT_LABEL: Record<string, string> = {
  emergency: 'Emergency', missed_dose: 'Missed dose', low_mood: 'Low mood', red_flag_symptom: 'Red-flag symptom',
};

function alertDetail(a: AlertRow): string {
  const p = a.payload as Record<string, string | undefined>;
  if (a.type === 'missed_dose') return p.medicine ?? '';
  if (a.type === 'red_flag_symptom') return `${p.symptom ?? ''}: “${p.text ?? ''}”`;
  if (a.type === 'emergency') return p.text ? `“${p.text}”` : '';
  return '';
}

const elderLink = (code: string) => `${location.origin}/elder/${code}`;

export function AdminApp() {
  const [sess, setSess] = useState<SessionInfo | null>(() => {
    const s = authSession.get();
    return s?.role === 'admin' ? s : null;
  });
  if (!sess) return <AdminLogin onLogin={(s) => { authSession.set(s); setSess(s); }} />;
  return <AdminPanel token={sess.token} onLogout={() => { authSession.clear(); setSess(null); }} />;
}

function AdminLogin({ onLogin }: { onLogin: (s: SessionInfo) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => { api<Health>('/api/health').then(setHealth).catch(() => {}); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await api<{ token: string }>('/api/admin/login', { body: { pin } });
      onLogin({ token: r.token, role: 'admin' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cannot reach the server.');
    }
  };
  return (
    <main className="cg-login">
      <form onSubmit={submit} className="card">
        <img src="/icon.svg" alt="" width={48} height={48} />
        <h1>MedNurse admin</h1>
        <p className="muted">Manage every patient, caregiver and link.</p>
        <label htmlFor="admin-pin">Admin PIN</label>
        <input id="admin-pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin}
          onChange={(e) => setPin(e.target.value)} autoFocus />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary">Open admin panel</button>
        {health?.defaultAdminPin && <p className="muted small">Demo admin PIN: 0000. Set ADMIN_PIN before going public.</p>}
        <p className="muted small">Family member? <a href="/caregiver">Go to the caregiver login</a>.</p>
      </form>
    </main>
  );
}

function AdminPanel({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'overview');
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      setData(await api<Overview>('/api/admin/overview', { token }));
      setError('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLogout();
      else setError('Cannot reach the server. Retrying…');
    }
  }, [token, onLogout]);

  const reload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 200);
  }, [load]);

  useEffect(() => {
    void load();
    const es = new EventSource(`/api/admin/events?token=${encodeURIComponent(token)}`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener('update', reload);
    const poll = setInterval(load, 30000);
    return () => { es.close(); clearInterval(poll); };
  }, [token, load, reload]);

  useEffect(() => {
    document.title = data?.counts.emergencies ? '🚨 EMERGENCY · MedNurse admin' : 'MedNurse admin';
  }, [data?.counts.emergencies]);

  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, '', `#${t}`);
  };

  /** Run an admin action, show its error (if any), then refresh. */
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setNotice(done);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
    reload();
  };
  const post = (path: string, body: unknown = {}, method = 'POST') => api(path, { method, body, token });

  if (!data) return <main className="cg"><p className="muted">{error || 'Loading…'}</p></main>;

  return (
    <main className="cg admin">
      <header className="cg-head">
        <div>
          <h1>MedNurse admin</h1>
          <p className="muted">{data.counts.activePatients} active patients · {data.counts.activeCaregivers} active caregivers</p>
        </div>
        <div className="cg-head-side">
          <span className={`chip ${live ? 'chip-good' : 'chip-warn'}`}>{live ? 'Live' : 'Reconnecting'}</span>
          {data.demoMode && (
            <button type="button" className="btn btn-quiet" onClick={() => {
              if (confirm('Reset ALL demo data (every patient and caregiver)?')) void act(() => post('/api/demo/reset'), 'Demo data reset.');
            }}>Reset demo data</button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onLogout}>Log out</button>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice" role="status" onClick={() => setNotice('')}>{notice}</p>}

      {data.openAlerts.filter((a) => a.type === 'emergency').map((a) => (
        <section key={a.id} className="emergency-banner" role="alert">
          <div>
            <strong>🚨 Emergency: {a.patientName}</strong>
            <p>{fmtDateTime(a.created_at)} · {alertDetail(a)}</p>
            {typeof a.payload.map_url === 'string' && <p><a href={a.payload.map_url} target="_blank" rel="noreferrer">Open location</a></p>}
          </div>
          <button type="button" className="btn btn-on-danger" onClick={() => act(() => post(`/api/admin/alerts/${a.id}/ack`))}>Mark handled</button>
        </section>
      ))}

      <nav className="tabs" aria-label="Admin sections">
        {(['overview', 'patients', 'caregivers', 'activity'] as Tab[]).map((t) => (
          <button key={t} type="button" className={`tab ${tab === t ? 'is-active' : ''}`} aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)}>
            {t === 'overview' ? 'Overview' : t === 'patients' ? `Patients (${data.counts.patients})`
              : t === 'caregivers' ? `Caregivers (${data.counts.caregivers})` : 'Activity log'}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <OverviewTab data={data} act={act} post={post} />}
      {tab === 'patients' && <PatientsTab data={data} act={act} post={post} />}
      {tab === 'caregivers' && <CaregiversTab data={data} act={act} post={post} />}
      {tab === 'activity' && <ActivityTab data={data} />}
    </main>
  );
}

type Act = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
type Post = (path: string, body?: unknown, method?: string) => Promise<unknown>;
interface TabProps { data: Overview; act: Act; post: Post }

function Tile({ label, value, tone }: { label: string; value: ReactNode; tone?: 'bad' | 'good' }) {
  return <div className={`tile ${tone ? `tile-${tone}` : ''}`}><span>{label}</span><strong>{value}</strong></div>;
}

function OverviewTab({ data, act, post }: TabProps) {
  const c = data.counts;
  return (
    <>
      <section className="tiles">
        <Tile label="Patients" value={`${c.activePatients}/${c.patients}`} />
        <Tile label="Elder apps open now" value={c.online} tone={c.online ? 'good' : undefined} />
        <Tile label="Caregivers" value={`${c.activeCaregivers}/${c.caregivers}`} />
        <Tile label="Open alerts" value={c.openAlerts} tone={c.openAlerts ? 'bad' : undefined} />
        <Tile label="Emergencies" value={c.emergencies} tone={c.emergencies ? 'bad' : undefined} />
      </section>

      <section className="card">
        <h2>Open alerts</h2>
        {data.openAlerts.length === 0 ? <p className="muted">Nothing needs attention.</p> : (
          <div className="table-wrap">
            <table className="admin-table">
              <thead><tr><th>Patient</th><th>Alert</th><th>Details</th><th>When</th><th></th></tr></thead>
              <tbody>
                {data.openAlerts.map((a) => (
                  <tr key={a.id}>
                    <td><a href={`/caregiver?patient=${a.patient_id}`}>{a.patientName}</a></td>
                    <td><span className={`chip ${a.type === 'emergency' || a.type === 'red_flag_symptom' ? 'chip-bad' : 'chip-warn'}`}>{ALERT_LABEL[a.type] ?? a.type}</span></td>
                    <td className="small">{alertDetail(a)}</td>
                    <td className="small">{fmtDateTime(a.created_at)}</td>
                    <td><button type="button" className="btn btn-quiet" onClick={() => act(() => post(`/api/admin/alerts/${a.id}/ack`))}>Mark seen</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Patients at a glance</h2>
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th>Patient</th><th>Status</th><th>Adherence (7 d)</th><th>Last active</th><th>Open alerts</th></tr></thead>
            <tbody>
              {data.patients.map((p) => (
                <tr key={p.id}>
                  <td><a href={`/caregiver?patient=${p.id}`}>{p.name}</a></td>
                  <td><StatusChips p={p} /></td>
                  <td>{p.adherence ?? '—'}{p.adherence !== null && '%'}</td>
                  <td className="small">{ago(p.lastActive, data.now)}</td>
                  <td>{p.openAlerts || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function StatusChips({ p }: { p: PatientRow }) {
  return (
    <span className="chips">
      <span className={`chip ${p.active ? 'chip-good' : ''}`}>{p.active ? 'Active' : 'Disabled'}</span>
      {p.online && <span className="chip chip-good">● App open</span>}
      <span className={`chip ${p.consent === 'given' ? '' : 'chip-warn'}`}>
        {p.consent === 'given' ? 'Consent given' : p.consent === 'declined' ? 'Consent declined' : 'No consent yet'}
      </span>
    </span>
  );
}

function PatientsTab({ data, act, post }: TabProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [linking, setLinking] = useState<number | null>(null);

  const copyLink = async (code: string) => {
    const link = elderLink(code);
    try {
      await navigator.clipboard.writeText(link);
      alert(`Copied:\n${link}\n\nOpen it once on her phone; the app remembers it.`);
    } catch {
      prompt('Copy this link and open it on her phone:', link);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>Patients</h2>
        {!adding && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>Add patient</button>}
      </div>
      {adding && (
        <PatientForm caregivers={data.caregivers} onCancel={() => setAdding(false)} onSave={(body) => act(async () => {
          const r = await post('/api/admin/patients', body) as { deviceCode: string };
          setAdding(false);
          return r;
        }, 'Patient added. Copy her elder link from the list and open it on her phone.')} />
      )}
      <ul className="rows">
        {data.patients.map((p) => (
          <li key={p.id} className={`row admin-row ${p.active ? '' : 'is-disabled'}`}>
            {editing === p.id ? (
              <PatientForm initial={p} onCancel={() => setEditing(null)} onSave={(body) => act(async () => {
                await post(`/api/admin/patients/${p.id}`, body, 'PUT');
                setEditing(null);
              })} />
            ) : (
              <>
                <div className="row-main">
                  <strong>{p.name} {p.emergency && <span className="chip chip-bad">Emergency</span>}</strong>
                  <span className="muted small">{[p.age, p.city].filter(Boolean).join(' · ')} · {p.medicines} medicines · {p.contacts} contacts · last active {ago(p.lastActive, data.now)}</span>
                  <StatusChips p={p} />
                  <span className="chips link-chips">
                    {p.caregivers.length === 0 && <span className="small muted">No caregivers linked</span>}
                    {p.caregivers.map((c) => (
                      <span key={c.id} className={`chip ${c.active ? '' : 'chip-warn'}`}>
                        {c.name}{c.relation ? ` (${c.relation})` : ''}
                        <button type="button" className="chip-x" aria-label={`Unlink ${c.name}`} onClick={() => {
                          if (confirm(`Unlink ${c.name} from ${p.name}? They will lose access to her dashboard.`)) {
                            void act(() => post(`/api/admin/links/${p.id}/${c.id}`, {}, 'DELETE'));
                          }
                        }}>×</button>
                      </span>
                    ))}
                  </span>
                </div>
                <div className="row-side admin-actions">
                  <a className="btn btn-quiet" href={`/caregiver?patient=${p.id}`}>Dashboard</a>
                  <button type="button" className="btn btn-quiet" onClick={() => copyLink(p.device_code)}>Copy elder link</button>
                  <button type="button" className="btn btn-quiet" onClick={() => setLinking(linking === p.id ? null : p.id)}>Link caregiver</button>
                  <button type="button" className="btn btn-quiet" onClick={() => setEditing(p.id)}>Edit</button>
                  <details className="more">
                    <summary className="btn btn-quiet">More</summary>
                    <div className="more-menu">
                      <button type="button" onClick={() => {
                        if (confirm(`Make a new elder link for ${p.name}? Her current link stops working at once.`)) {
                          void act(() => post(`/api/admin/patients/${p.id}/regenerate-code`), 'New link made. Copy it and open it on her phone.');
                        }
                      }}>New elder link</button>
                      <button type="button" onClick={() => {
                        if (confirm(`Ask ${p.name} for consent again? Her family sees only safety alerts until she says yes.`)) {
                          void act(() => post(`/api/admin/patients/${p.id}/reset-consent`));
                        }
                      }}>Reset consent</button>
                      <button type="button" onClick={() => {
                        const msg = p.active
                          ? `Disable ${p.name}? Reminders stop, her phone shows "contact family", and caregivers lose access.`
                          : `Enable ${p.name} again?`;
                        if (confirm(msg)) void act(() => post(`/api/admin/patients/${p.id}/active`, { active: !p.active }));
                      }}>{p.active ? 'Disable' : 'Enable'}</button>
                      <button type="button" className="danger" onClick={() => {
                        const typed = prompt(`This deletes ALL of ${p.name}'s history. Type her full name to confirm:`);
                        if (typed !== null) void act(() => post(`/api/admin/patients/${p.id}`, { confirmName: typed }, 'DELETE'), `${p.name} deleted.`);
                      }}>Delete…</button>
                    </div>
                  </details>
                </div>
                {linking === p.id && (
                  <LinkForm caregivers={data.caregivers.filter((c) => !p.caregivers.some((x) => x.id === c.id))}
                    onCancel={() => setLinking(null)}
                    onSave={(body) => act(async () => {
                      await post('/api/admin/links', { ...body, patientId: p.id });
                      setLinking(null);
                    })} />
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PatientForm({ initial, caregivers, onSave, onCancel }: {
  initial?: PatientRow; caregivers?: CaregiverRow[];
  onSave: (body: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [age, setAge] = useState(initial?.age ? String(initial.age) : '');
  const [city, setCity] = useState(initial?.city ?? '');
  const [caregiverId, setCaregiverId] = useState('');
  const [relation, setRelation] = useState('');
  return (
    <form className="edit-form" onSubmit={(e) => {
      e.preventDefault();
      onSave({ name, age, city, ...(caregiverId ? { caregiverId: Number(caregiverId), relation } : {}) });
    }}>
      <div className="form-grid">
        <label className="field"><span>Full name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Shanti Bai" required /></label>
        <label className="field"><span>Age</span><input value={age} inputMode="numeric" onChange={(e) => setAge(e.target.value)} placeholder="72" /></label>
        <label className="field"><span>City</span><input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Indore" /></label>
      </div>
      {caregivers && (
        <div className="form-grid">
          <label className="field"><span>Main caregiver (optional)</span>
            <select value={caregiverId} onChange={(e) => setCaregiverId(e.target.value)}>
              <option value="">None yet</option>
              {caregivers.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>)}
            </select>
          </label>
          <label className="field"><span>Their relation to her</span>
            <input value={relation} onChange={(e) => setRelation(e.target.value)} placeholder="son, daughter, nurse…" disabled={!caregiverId} />
          </label>
        </div>
      )}
      {!initial && <p className="muted small">She gets a private elder link. The caregiver is added to her phone book as the emergency contact.</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">{initial ? 'Save' : 'Add patient'}</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function LinkForm({ caregivers, onSave, onCancel }: {
  caregivers: CaregiverRow[]; onSave: (body: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [caregiverId, setCaregiverId] = useState('');
  const [relation, setRelation] = useState('');
  const [primary, setPrimary] = useState(false);
  if (!caregivers.length) {
    return <p className="muted small link-form">Every caregiver is already linked. Add a new one in the Caregivers tab.</p>;
  }
  return (
    <form className="edit-form link-form" onSubmit={(e) => {
      e.preventDefault();
      if (caregiverId) onSave({ caregiverId: Number(caregiverId), relation, primary });
    }}>
      <div className="form-grid">
        <label className="field"><span>Caregiver</span>
          <select value={caregiverId} onChange={(e) => setCaregiverId(e.target.value)} required>
            <option value="">Choose…</option>
            {caregivers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.phone}){c.active ? '' : ' · disabled'}</option>)}
          </select>
        </label>
        <label className="field"><span>Relation to her</span>
          <input value={relation} onChange={(e) => setRelation(e.target.value)} placeholder="son, daughter, doctor…" /></label>
      </div>
      <label className="check"><input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} /> Primary (called in an emergency)</label>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">Link</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function CaregiversTab({ data, act, post }: TabProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Caregivers</h2>
        {!adding && <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>Add caregiver</button>}
      </div>
      {adding && (
        <CaregiverForm withPin onCancel={() => setAdding(false)} onSave={(body) => act(async () => {
          await post('/api/admin/caregivers', body);
          setAdding(false);
        }, 'Caregiver added. Link them to a patient from the Patients tab.')} />
      )}
      <ul className="rows">
        {data.caregivers.map((c) => (
          <li key={c.id} className={`row admin-row ${c.active ? '' : 'is-disabled'}`}>
            {editing === c.id ? (
              <CaregiverForm initial={c} onCancel={() => setEditing(null)} onSave={(body) => act(async () => {
                await post(`/api/admin/caregivers/${c.id}`, body, 'PUT');
                setEditing(null);
              })} />
            ) : (
              <>
                <div className="row-main">
                  <strong>{c.name} <span className={`chip ${c.active ? 'chip-good' : ''}`}>{c.active ? 'Active' : 'Disabled'}</span></strong>
                  <span className="muted small">{c.phone} · last login {c.last_login_at ? ago(c.last_login_at, data.now) : 'never'}</span>
                  <span className="chips link-chips">
                    {c.patients.length === 0 && <span className="small muted">Not linked to any patient</span>}
                    {c.patients.map((p) => <span key={p.id} className="chip">{p.name}{p.relation ? ` (${p.relation})` : ''}</span>)}
                  </span>
                </div>
                <div className="row-side admin-actions">
                  <button type="button" className="btn btn-quiet" onClick={() => setEditing(c.id)}>Edit</button>
                  <button type="button" className="btn btn-quiet" onClick={() => {
                    const pin = prompt(`New PIN for ${c.name} (4 to 8 digits). They will be logged out everywhere.`);
                    if (pin) void act(() => post(`/api/admin/caregivers/${c.id}/pin`, { pin }), `PIN changed for ${c.name}.`);
                  }}>Reset PIN</button>
                  <button type="button" className="btn btn-quiet" onClick={() => {
                    const msg = c.active ? `Disable ${c.name}? They are logged out and cannot log in.` : `Enable ${c.name} again?`;
                    if (confirm(msg)) void act(() => post(`/api/admin/caregivers/${c.id}/active`, { active: !c.active }));
                  }}>{c.active ? 'Disable' : 'Enable'}</button>
                  <button type="button" className="btn btn-quiet danger" onClick={() => {
                    if (confirm(`Delete ${c.name}? Their links to patients are removed. Phone book entries stay.`)) {
                      void act(() => post(`/api/admin/caregivers/${c.id}`, {}, 'DELETE'));
                    }
                  }}>Delete</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CaregiverForm({ initial, withPin, onSave, onCancel }: {
  initial?: CaregiverRow; withPin?: boolean; onSave: (body: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [pin, setPin] = useState('');
  return (
    <form className="edit-form" onSubmit={(e) => { e.preventDefault(); onSave(withPin ? { name, phone, pin } : { name, phone }); }}>
      <div className="form-grid">
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Vikram" required /></label>
        <label className="field"><span>Phone (login id)</span><input value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} placeholder="+91 …" required /></label>
        {withPin && <label className="field"><span>PIN (4–8 digits)</span><input value={pin} inputMode="numeric" onChange={(e) => setPin(e.target.value)} required /></label>}
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">{initial ? 'Save' : 'Add caregiver'}</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function ActivityTab({ data }: { data: Overview }) {
  return (
    <section className="card">
      <h2>Activity log</h2>
      <p className="muted small">Every admin change, and medicine, contact and alert changes made from dashboards.</p>
      <div className="table-wrap">
        <table className="admin-table">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
          <tbody>
            {data.audit.map((a) => (
              <tr key={a.id}>
                <td className="small">{fmtDateTime(a.created_at)}</td>
                <td className="small">{a.actor.replace(/^caregiver:\d+ /, '')}</td>
                <td><code>{a.action}</code></td>
                <td className="small">{a.target}</td>
                <td className="small">{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
