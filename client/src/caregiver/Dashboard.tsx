/** Caregiver dashboard. Live over SSE (updates within a second or two), with a polling fallback. */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, ago, api, fmtDateTime, fmtTime } from '../api.ts';
import { AdherenceBars, MoodStrip } from './charts.tsx';
import { ContactsEditor, MedicinesEditor } from './Editors.tsx';
import type { Alert, Dashboard as Data, Dose } from './types.ts';
import type { Me } from './CaregiverApp.tsx';

const STATUS: Record<Dose['status'], { icon: string; label: string; cls: string }> = {
  taken: { icon: '✓', label: 'Taken', cls: 'good' },
  pending: { icon: '○', label: 'Pending', cls: 'muted' },
  missed: { icon: '✕', label: 'Missed', cls: 'bad' },
  skipped: { icon: '–', label: 'Skipped', cls: 'warn' },
};

function describeAlert(a: Alert): { title: string; detail?: string; link?: string; cls: string } {
  const p = a.payload as Record<string, string | undefined>;
  switch (a.type) {
    case 'emergency':
      return { title: 'Emergency: she asked for help', detail: p.text ? `She said “${p.text}”` : undefined, link: p.map_url, cls: 'bad' };
    case 'missed_dose':
      return {
        title: `Missed dose: ${p.medicine ?? ''}`,
        detail: typeof a.payload.scheduled_at === 'number' ? `Due at ${fmtTime(a.payload.scheduled_at)}` : undefined,
        cls: 'warn',
      };
    case 'low_mood':
      return { title: 'Low mood on 2 of the last 3 days', detail: 'A call to just talk might help.', cls: 'warn' };
    case 'red_flag_symptom':
      return { title: `Red-flag symptom: ${p.symptom ?? ''}`, detail: p.text ? `She said “${p.text}”` : undefined, cls: 'bad' };
    default:
      return { title: a.type, cls: 'muted' };
  }
}

function beep() {
  try {
    const ac = new AudioContext();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.15;
    o.connect(g).connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + 0.6);
  } catch { /* ignore */ }
}

interface Props {
  token: string;
  me: Me;
  patientId: number;
  onSwitch: (patientId: number) => void;
  onLogout: () => void;
}

export function Dashboard({ token, me, patientId, onSwitch, onLogout }: Props) {
  const base = `/api/patients/${patientId}`;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      setData(await api<Data>(`${base}/dashboard`, { token }));
      setError('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onLogout();
      else if (err instanceof ApiError && err.status === 403) setError(err.message);
      else setError('Cannot reach the server. Retrying…');
    }
  }, [token, base, onLogout]);

  const reload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 200);
  }, [load]);

  useEffect(() => {
    void load();
    setData(null);
    const es = new EventSource(`${base}/events?token=${encodeURIComponent(token)}`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener('update', reload);
    es.addEventListener('emergency', () => {
      beep();
      reload();
    });
    const poll = setInterval(load, 20000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [token, base, load, reload]);

  useEffect(() => {
    document.title = data?.activeEmergency ? '🚨 EMERGENCY · MedNurse' : 'MedNurse · Family dashboard';
  }, [data?.activeEmergency]);

  const ack = async (id: number) => {
    await api(`${base}/alerts/${id}/ack`, { body: {}, token });
    reload();
  };

  const demo = async (path: string, body: unknown = {}) => {
    // The clock and reset are shared by everyone; reminders and mood are per patient.
    const url = path === 'advance' || path === 'reset' ? `/api/demo/${path}` : `${base}/demo/${path}`;
    try { await api(url, { body, token }); } catch (err) { alert((err as Error).message); }
    reload();
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    await api(`${base}/messages`, { body: { body: message }, token });
    setMessage('');
    reload();
  };

  const switcher = (
    <div className="cg-topbar">
      <span className="muted small">{me.role === 'admin' ? 'Admin view' : `Logged in as ${me.name}`}</span>
      {me.patients.length > 1 && (
        <label className="small">Patient{' '}
          <select value={patientId} onChange={(e) => onSwitch(Number(e.target.value))}>
            {me.patients.filter((p) => p.active || me.role === 'admin').map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.relation ? ` (${p.relation})` : ''}{p.active ? '' : ' · disabled'}</option>
            ))}
          </select>
        </label>
      )}
      {me.role === 'admin' && <a className="small" href="/admin">← Admin panel</a>}
      <button type="button" className="btn btn-quiet" onClick={onLogout}>Log out</button>
    </div>
  );

  if (!data) return <main className="cg">{switcher}<p className="muted">{error || 'Loading…'}</p></main>;
  const d = data;
  const now = d.now;
  const openAlerts = d.alerts.filter((a) => !a.acknowledged_at);

  return (
    <main className="cg">
      {switcher}
      <header className="cg-head">
        <div>
          <h1>{d.elder.name}</h1>
          <p className="muted">{d.elder.age} · {d.elder.city} · last active {ago(d.lastActive, now)}</p>
        </div>
        <div className="cg-head-side">
          <span className={`chip ${d.elderConnected ? 'chip-good' : ''}`}>{d.elderConnected ? '● App open' : '○ App closed'}</span>
          <span className={`chip ${live ? 'chip-good' : 'chip-warn'}`}>{live ? 'Live' : 'Reconnecting'}</span>
          <a className="btn btn-quiet" href={`/caregiver/report?patient=${patientId}`}>Doctor report</a>
        </div>
      </header>
      {error && <p className="error">{error}</p>}

      {d.activeEmergency && (() => {
        const a = describeAlert(d.activeEmergency);
        return (
          <section className="emergency-banner" role="alert">
            <div>
              <strong>🚨 {a.title}</strong>
              <p>{fmtDateTime(d.activeEmergency.created_at)} · {a.detail}</p>
              <p>{a.link ? <a href={a.link} target="_blank" rel="noreferrer">Open her location on the map</a> : 'Waiting for her location…'}</p>
            </div>
            <button type="button" className="btn btn-on-danger" onClick={() => ack(d.activeEmergency!.id)}>I'm handling it</button>
          </section>
        );
      })()}

      {!d.shared && (
        <section className="card consent-card">
          <h2>Waiting for Kamla ji's permission</h2>
          <p>{d.consent === 'declined'
            ? 'She chose not to share her daily data. You will still get emergency and red-flag alerts.'
            : 'The first time she taps the mic, MedNurse asks (by voice) if she is happy to share her medicines, mood and symptoms with you. Data appears here after she says yes.'}</p>
        </section>
      )}

      <div className="grid">
        {d.shared && d.today && (
          <section className="card span-2">
            <h2>Today's medicines</h2>
            <ul className="rows">
              {d.today.map((x) => {
                const s = STATUS[x.status];
                const snoozed = x.status === 'pending' && x.snoozed_until && x.snoozed_until > now;
                return (
                  <li key={x.id} className="row">
                    <span className="time">{fmtTime(x.scheduled_at)}</span>
                    <div className="row-main">
                      <strong>{x.medicine}</strong>
                      <span className="muted small">{x.dose}</span>
                    </div>
                    <span className={`status status-${s.cls}`}>
                      <span aria-hidden="true">{s.icon}</span> {snoozed ? `Snoozed to ${fmtTime(x.snoozed_until!)}` : s.label}
                      {x.confirmed_at && x.status !== 'missed' && <small> · {fmtTime(x.confirmed_at)}{x.source === 'reminder' ? ' (reminder)' : x.source === 'voice' ? ' (voice)' : ''}</small>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="card">
          <h2>Alerts {openAlerts.length > 0 && <span className="chip chip-bad">{openAlerts.length} new</span>}</h2>
          {d.alerts.length === 0 ? <p className="muted">No alerts.</p> : (
            <ul className="rows alerts">
              {d.alerts.slice(0, 12).map((a) => {
                const x = describeAlert(a);
                return (
                  <li key={a.id} className={`row alert alert-${x.cls} ${a.acknowledged_at ? 'is-acked' : ''}`}>
                    <div className="row-main">
                      <strong>{x.title}</strong>
                      <span className="small muted">{fmtDateTime(a.created_at)}{x.detail ? ` · ${x.detail}` : ''}</span>
                      {x.link && <a className="small" href={x.link} target="_blank" rel="noreferrer">Map</a>}
                    </div>
                    {!a.acknowledged_at && <button type="button" className="btn btn-quiet" onClick={() => ack(a.id)}>Seen</button>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {d.shared && d.adherence && (
          <section className="card">
            <h2>Adherence, last 7 days</h2>
            <p className="hero-num">{d.adherence.percent ?? '—'}<span>%</span></p>
            <p className="muted small">Doses taken out of doses due (pending doses not counted).</p>
            <AdherenceBars days={d.adherence.days} />
          </section>
        )}

        {d.shared && d.moods && (
          <section className="card">
            <h2>Mood, last 14 days</h2>
            <MoodStrip moods={d.moods} now={now} />
            <p className="muted small">From the daily “Aaj aapka mann kaisa hai?” check-in. Hover a day to see her words.</p>
          </section>
        )}

        {d.shared && d.symptoms && (
          <section className="card span-2">
            <h2>Symptom timeline</h2>
            {d.repeated && d.repeated.length > 0 && (
              <p className="notice">Repeated this week: {d.repeated.map((r) => `${r.label} (${r.count}×)`).join(', ')}. Worth mentioning to the doctor.</p>
            )}
            {d.symptoms.length === 0 ? <p className="muted">Nothing reported in the last 30 days.</p> : (
              <ol className="timeline">
                {d.symptoms.map((s) => (
                  <li key={s.id} className={s.red_flag ? 'is-red' : ''}>
                    <span className="small muted">{fmtDateTime(s.created_at)}</span>
                    <strong>{s.normalized_symptom} {s.red_flag ? <span className="chip chip-bad">Red flag</span> : null}</strong>
                    <span>“{s.text}”</span>
                  </li>
                ))}
              </ol>
            )}
            <a className="btn" href={`/caregiver/report?patient=${patientId}`}>Print for the doctor</a>
          </section>
        )}

        {d.shared && d.messages && (
          <section className="card">
            <h2>Messages</h2>
            <p className="muted small">Read aloud to her. She can answer by voice.</p>
            <ul className="messages">
              {d.messages.slice(0, 8).reverse().map((m) => (
                <li key={m.id} className={m.direction === 'from_elder' ? 'from-her' : 'to-her'}>
                  <span>{m.body}</span>
                  <small className="muted">{m.sender} · {fmtDateTime(m.created_at)}{m.direction === 'to_elder' ? (m.read_at ? ' · heard' : ' · not heard yet') : ''}</small>
                </li>
              ))}
            </ul>
            <form className="send" onSubmit={send}>
              <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Maa, khana kha liya?" aria-label="Message to read to her" />
              <button type="submit" className="btn btn-primary">Send</button>
            </form>
          </section>
        )}

        <section className="card">
          <h2>Medicines</h2>
          <MedicinesEditor medicines={d.medicines} token={token} base={base} onSaved={reload} />
        </section>

        <section className="card">
          <h2>Contacts</h2>
          <ContactsEditor contacts={d.contacts} token={token} base={base} onSaved={reload} />
        </section>

        {d.shared && d.stats && (
          <section className="card">
            <h2>Is it working? (last 7 days)</h2>
            <dl className="stats">
              <div><dt>Voice commands</dt><dd>{d.stats.interactions}</dd></div>
              <div><dt>Understood</dt><dd>{d.stats.understoodPercent ?? '—'}%</dd></div>
              <div><dt>Reminders answered</dt><dd>{d.stats.reminderResponsePercent ?? '—'}%</dd></div>
              <div><dt>Days used</dt><dd>{d.stats.activeDays}/7</dd></div>
              <div><dt>Corrected by her</dt><dd>{d.stats.corrected}</dd></div>
            </dl>
          </section>
        )}

        <section className="card">
          <h2>Sent on your behalf (mock)</h2>
          <p className="muted small">Calls, SMS and WhatsApp are simulated in this prototype.</p>
          {d.outbox.length === 0 ? <p className="muted">Nothing yet.</p> : (
            <ul className="rows">
              {d.outbox.slice(0, 8).map((o) => (
                <li key={o.id} className="row">
                  <span className="chip">{o.channel}</span>
                  <div className="row-main"><span className="small">{o.body}</span><span className="small muted">to {o.recipient} · {fmtDateTime(o.created_at)}</span></div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2>Privacy: what you can see</h2>
          <ul className="plain">
            <li>Doses, mood and symptoms, in her own words, only after her spoken consent{d.consentAt ? ` (she said “${d.consentText}” on ${fmtDateTime(d.consentAt)})` : ''}.</li>
            <li>Her location only during an emergency.</li>
            <li>No audio is stored. Speech is turned into text by the browser's recogniser.</li>
            <li>{d.llm === 'none' ? 'Language model: off. All understanding happens with local rules.' : `Language model: ${d.llm}. Only the text of what she says is sent, never audio.`}</li>
          </ul>
        </section>

        {d.demoMode && (
          <section className="card demo">
            <h2>Demo controls</h2>
            <p className="muted small">For presenting only. Clock offset: {Math.round(d.clockOffsetMs / 60000)} min.</p>
            <div className="demo-buttons">
              <button type="button" className="btn" onClick={() => demo('reminder')}>Play next reminder now</button>
              <button type="button" className="btn" onClick={() => demo('advance', { minutes: 15 })}>Skip 15 min</button>
              <button type="button" className="btn" onClick={() => demo('advance', { minutes: 30 })}>Skip 30 min</button>
              <button type="button" className="btn" onClick={() => demo('mood')}>Ask mood now</button>
              {me.role === 'admin' && (
                <button type="button" className="btn btn-quiet" onClick={() => { if (confirm('Reset demo data for every patient?')) void demo('reset'); }}>Reset demo data</button>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
