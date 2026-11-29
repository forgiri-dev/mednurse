/** Builds the caregiver dashboard payload from the database. */
import type { DB } from './db/db.ts';
import { getSetting } from './db/db.ts';
import * as repo from './db/repo.ts';
import { DAY, istDayStart, istParts } from './time.ts';

const SAFETY_ALERTS = new Set(['emergency', 'red_flag_symptom']);

export function adherence(db: DB, now: number, days = 7) {
  const today = istDayStart(now);
  const out: { date: string; taken: number; total: number }[] = [];
  let taken = 0;
  let total = 0;
  for (let d = days - 1; d >= 0; d--) {
    const start = today - d * DAY;
    // Only count doses whose outcome is known (not future or still pending).
    const doses = repo.dosesBetween(db, start, start + DAY).filter((x) => x.status !== 'pending');
    const t = doses.filter((x) => x.status === 'taken').length;
    out.push({ date: istParts(start).dateKey, taken: t, total: doses.length });
    taken += t;
    total += doses.length;
  }
  return { percent: total ? Math.round((taken / total) * 100) : null, days: out };
}

export function stats(db: DB, now: number) {
  const from = now - 7 * DAY;
  const rows = db.prepare("SELECT intent, success, corrected, created_at FROM interactions WHERE created_at >= ? AND source != 'event'")
    .all(from) as { intent: string; success: number; corrected: number; created_at: number }[];
  const reminded = db.prepare('SELECT status, confirmed_at, reminded_at FROM dose_events WHERE reminded_at >= ?')
    .all(from) as { status: string; confirmed_at: number | null; reminded_at: number }[];
  const answered = reminded.filter((d) => (d.status === 'taken' || d.status === 'skipped') && (d.confirmed_at ?? 0) >= d.reminded_at);
  const byIntent: Record<string, number> = {};
  for (const r of rows) byIntent[r.intent] = (byIntent[r.intent] ?? 0) + 1;
  return {
    interactions: rows.length,
    understoodPercent: rows.length ? Math.round((rows.filter((r) => r.success).length / rows.length) * 100) : null,
    corrected: rows.filter((r) => r.corrected).length,
    activeDays: new Set(rows.map((r) => istParts(r.created_at).dateKey)).size,
    reminderResponsePercent: reminded.length ? Math.round((answered.length / reminded.length) * 100) : null,
    byIntent,
  };
}

export function buildDashboard(db: DB, now: number, extra: { demoMode: boolean; clockOffsetMs: number; llm: string }) {
  const elder = repo.getElder(db);
  const caregiver = repo.getCaregiver(db);
  const consent = getSetting(db, 'consent');
  const lastActive = Number(getSetting(db, 'last_active') ?? 0) || null;
  const alerts = repo.listAlerts(db, 50);
  const activeEmergency = alerts.find((a) => a.type === 'emergency' && !a.acknowledged_at) ?? null;
  const outbox = db.prepare('SELECT * FROM outbox ORDER BY id DESC LIMIT 15').all();
  const base = {
    now, consent, elder: { name: elder.name, age: elder.age, city: elder.city },
    caregiver: { name: caregiver.name, relation: caregiver.relation }, lastActive, ...extra,
    consentText: getSetting(db, 'consent_text'), consentAt: Number(getSetting(db, 'consent_at') ?? 0) || null,
  };

  // Without her consent the family sees only safety alerts (emergencies, red-flag symptoms).
  if (consent !== 'given') {
    return {
      ...base, shared: false,
      alerts: alerts.filter((a) => SAFETY_ALERTS.has(a.type)),
      activeEmergency, outbox,
      medicines: repo.listMedicines(db), contacts: repo.listContacts(db),
    };
  }

  const today = istDayStart(now);
  const medicines = repo.listMedicines(db, false);
  const medById = new Map(medicines.map((m) => [m.id, m]));
  const todayDoses = repo.dosesBetween(db, today, today + DAY).map((d) => {
    const m = medById.get(d.medicine_id);
    return { ...d, medicine: m?.name ?? '?', spoken: m ? repo.spokenName(m) : '?', dose: m?.dose ?? '' };
  }).filter((d) => medById.get(d.medicine_id)?.active || d.status !== 'pending');

  const moods = db.prepare('SELECT * FROM moods WHERE created_at >= ? ORDER BY created_at').all(today - 13 * DAY);
  const symptoms = db.prepare('SELECT * FROM symptoms WHERE created_at >= ? ORDER BY created_at DESC').all(now - 30 * DAY) as
    { normalized_symptom: string; created_at: number }[];
  // Early warning: the same symptom three or more times in a week.
  const weekCounts = new Map<string, number>();
  for (const s of symptoms) if (s.created_at >= now - 7 * DAY) weekCounts.set(s.normalized_symptom, (weekCounts.get(s.normalized_symptom) ?? 0) + 1);
  const repeated = [...weekCounts].filter(([, n]) => n >= 3).map(([label, count]) => ({ label, count }));
  const messages = db.prepare('SELECT * FROM messages ORDER BY created_at DESC LIMIT 20').all();

  return {
    ...base, shared: true,
    today: todayDoses,
    adherence: adherence(db, now),
    moods, symptoms, repeated, alerts, activeEmergency, messages, outbox,
    medicines: medicines.filter((m) => m.active), contacts: repo.listContacts(db),
    stats: stats(db, now),
  };
}

/** Data for the printable doctor report. */
export function buildReport(db: DB, now: number, days: number) {
  const elder = repo.getElder(db);
  const from = now - days * DAY;
  return {
    elder: { name: elder.name, age: elder.age, city: elder.city },
    generatedAt: now,
    days,
    medicines: repo.listMedicines(db),
    adherence: adherence(db, now, Math.min(days, 30)),
    symptoms: db.prepare('SELECT * FROM symptoms WHERE created_at >= ? ORDER BY created_at').all(from),
    moods: db.prepare('SELECT * FROM moods WHERE created_at >= ? ORDER BY created_at').all(from),
    missed: db.prepare(`SELECT d.scheduled_at, m.name FROM dose_events d JOIN medicines m ON m.id = d.medicine_id
      WHERE d.status = 'missed' AND d.scheduled_at >= ? ORDER BY d.scheduled_at`).all(from),
  };
}
