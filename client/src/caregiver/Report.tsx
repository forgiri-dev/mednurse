/** Printable report for the doctor: "Print / Save as PDF" uses the browser, so no PDF library is needed. */
import { useEffect, useState } from 'react';
import { ApiError, api, fmtDate, fmtDateTime } from '../api.ts';
import type { Medicine, Mood, Symptom } from './types.ts';

interface ReportData {
  elder: { name: string; age: number; city: string };
  generatedAt: number;
  days: number;
  medicines: Medicine[];
  adherence: { percent: number | null; days: { date: string; taken: number; total: number }[] };
  symptoms: Symptom[];
  moods: Mood[];
  missed: { scheduled_at: number; name: string }[];
}

export function Report({ token, patientId, onAuthError }: { token: string; patientId: number; onAuthError: () => void }) {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<ReportData | null>(null);

  useEffect(() => {
    api<ReportData>(`/api/patients/${patientId}/report?days=${days}`, { token })
      .then(setR)
      .catch((err) => { if (err instanceof ApiError && err.status === 401) onAuthError(); });
  }, [days, token, patientId, onAuthError]);

  if (!r) return <main className="report"><p>Loading…</p></main>;
  const moodCounts = { good: 0, okay: 0, low: 0 };
  for (const m of r.moods) moodCounts[m.label]++;

  return (
    <main className="report">
      <div className="no-print report-actions">
        <a href={`/caregiver?patient=${patientId}`}>← Back to dashboard</a>
        <label>Period <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
        </select></label>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>Print / Save as PDF</button>
      </div>

      <header>
        <h1>Health diary: {r.elder.name}</h1>
        <p>{r.elder.age} years · {r.elder.city} · last {r.days} days · generated {fmtDateTime(r.generatedAt)}</p>
        <p className="disclaimer">Self-reported by voice through the MedNurse app. This is a diary, not a diagnosis.</p>
      </header>

      <section>
        <h2>Current medicines</h2>
        <table>
          <thead><tr><th>Medicine</th><th>Dose</th><th>Times</th></tr></thead>
          <tbody>{r.medicines.map((m) => <tr key={m.id}><td>{m.name}</td><td>{m.dose}</td><td>{m.times.join(', ')}</td></tr>)}</tbody>
        </table>
      </section>

      <section>
        <h2>Adherence</h2>
        <p><strong>{r.adherence.percent ?? '—'}%</strong> of due doses were taken over the last {r.adherence.days.length} days.</p>
        {r.missed.length > 0 && (
          <>
            <h3>Missed doses</h3>
            <table>
              <thead><tr><th>When</th><th>Medicine</th></tr></thead>
              <tbody>{r.missed.map((m, i) => <tr key={i}><td>{fmtDateTime(m.scheduled_at)}</td><td>{m.name}</td></tr>)}</tbody>
            </table>
          </>
        )}
      </section>

      <section>
        <h2>Symptoms reported</h2>
        {r.symptoms.length === 0 ? <p>None reported.</p> : (
          <table>
            <thead><tr><th>When</th><th>Symptom</th><th>Her words</th><th></th></tr></thead>
            <tbody>
              {r.symptoms.map((s) => (
                <tr key={s.id}>
                  <td>{fmtDateTime(s.created_at)}</td><td>{s.normalized_symptom}</td><td>“{s.text}”</td>
                  <td>{s.red_flag ? 'Red flag' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2>Mood check-ins</h2>
        <p>Good {moodCounts.good} · Okay {moodCounts.okay} · Low {moodCounts.low} (of {r.moods.length} check-ins)</p>
        {r.moods.some((m) => m.label === 'low') && (
          <p>Low days: {r.moods.filter((m) => m.label === 'low').map((m) => `${fmtDate(m.created_at)} (“${m.text}”)`).join('; ')}</p>
        )}
      </section>
    </main>
  );
}
