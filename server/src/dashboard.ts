/** Builds the dashboard, report and admin overview payloads from the database. */
import type { DB } from './db/db.ts';
import * as repo from './db/repo.ts';
import { DAY, istDayStart, istParts } from './time.ts';

const SAFETY_ALERTS = new Set(['emergency', 'red_flag_symptom']);

export function adherence(db: DB, patientId: number, now: number, days = 7) {
  const today = istDayStart(now);
  const out: { date: string; taken: number; total: number }[] = [];
  let taken = 0;
  let total = 0;
  for (let d = days - 1; d >= 0; d--) {
    const start = today - d * DAY;
    // Only count doses whose outcome is known (not future or still pending).
    const doses = repo.dosesBetween(db, patientId, start, start + DAY).filter((x) => x.status !== 'pending');
    const t = doses.filter((x) => x.status === 'taken').length;
    out.push({ date: istParts(start).dateKey, taken: t, total: doses.length });
    taken += t;
    total += doses.length;
  }
  return { percent: total ? Math.round((taken / total) * 100) : null, days: out };
}

export function stats(db: DB, patientId: number, now: number) {
  const from = now - 7 * DAY;
  const rows = db.prepare(`SELECT intent, success, corrected, created_at FROM interactions
    WHERE patient_id = ? AND created_at >= ? AND source != 'event'`)
    .all(patientId, from) as { intent: string; success: number; corrected: number; created_at: number }[];
  const reminded = db.prepare('SELECT status, confirmed_at, reminded_at FROM dose_events WHERE patient_id = ? AND reminded_at >= ?')
    .all(patientId, from) as { status: string; confirmed_at: number | null; reminded_at: number }[];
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

export function buildDashboard(db: DB, patientId: number, now: number, extra: Record<string, unknown>) {
  const patient = repo.getPatient(db, patientId)!;
  const ps = (k: string) => repo.getPatientSetting(db, patientId, k);
  const consent = ps('consent');
  const links = repo.linksOfPatient(db, patientId);
  const alerts = repo.listAlerts(db, patientId, 50);
  const activeEmergency = alerts.find((a) => a.type === 'emergency' && !a.acknowledged_at) ?? null;
  const outbox = db.prepare('SELECT * FROM outbox WHERE patient_id = ? ORDER BY id DESC LIMIT 15').all(patientId);
  const base = {
    now, consent, patientId,
    elder: { name: patient.name, age: patient.age, city: patient.city, active: patient.active },
    caregiver: links[0] ? { name: links[0].name, relation: links[0].relation } : null,
    lastActive: Number(ps('last_active') ?? 0) || null,
    consentText: ps('consent_text'), consentAt: Number(ps('consent_at') ?? 0) || null,
    ...extra,
  };

  // Without her consent the family sees only safety alerts (emergencies, red-flag symptoms).
  if (consent !== 'given') {
    return {
      ...base, shared: false,
      alerts: alerts.filter((a) => SAFETY_ALERTS.has(a.type)),
      activeEmergency, outbox,
      medicines: repo.listMedicines(db, patientId), contacts: repo.listContacts(db, patientId),
    };
  }

  const today = istDayStart(now);
  const medicines = repo.listMedicines(db, patientId, false);
  const medById = new Map(medicines.map((m) => [m.id, m]));
  const todayDoses = repo.dosesBetween(db, patientId, today, today + DAY).map((d) => {
    const m = medById.get(d.medicine_id);
    return { ...d, medicine: m?.name ?? '?', spoken: m ? repo.spokenName(m) : '?', dose: m?.dose ?? '' };
  }).filter((d) => medById.get(d.medicine_id)?.active || d.status !== 'pending');

  const moods = db.prepare('SELECT * FROM moods WHERE patient_id = ? AND created_at >= ? ORDER BY created_at').all(patientId, today - 13 * DAY);
  const symptoms = db.prepare('SELECT * FROM symptoms WHERE patient_id = ? AND created_at >= ? ORDER BY created_at DESC')
    .all(patientId, now - 30 * DAY) as { normalized_symptom: string; created_at: number }[];
  // Early warning: the same symptom three or more times in a week.
  const weekCounts = new Map<string, number>();
  for (const s of symptoms) if (s.created_at >= now - 7 * DAY) weekCounts.set(s.normalized_symptom, (weekCounts.get(s.normalized_symptom) ?? 0) + 1);
  const repeated = [...weekCounts].filter(([, n]) => n >= 3).map(([label, count]) => ({ label, count }));
  const messages = db.prepare('SELECT * FROM messages WHERE patient_id = ? ORDER BY created_at DESC LIMIT 20').all(patientId);

  return {
    ...base, shared: true,
    today: todayDoses,
    adherence: adherence(db, patientId, now),
    moods, symptoms, repeated, alerts, activeEmergency, messages, outbox,
    medicines: medicines.filter((m) => m.active), contacts: repo.listContacts(db, patientId),
    stats: stats(db, patientId, now),
  };
}

/** Data for the printable doctor report. */
export function buildReport(db: DB, patientId: number, now: number, days: number) {
  const p = repo.getPatient(db, patientId)!;
  const from = now - days * DAY;
  return {
    elder: { name: p.name, age: p.age, city: p.city },
    generatedAt: now,
    days,
    medicines: repo.listMedicines(db, patientId),
    adherence: adherence(db, patientId, now, Math.min(days, 30)),
    symptoms: db.prepare('SELECT * FROM symptoms WHERE patient_id = ? AND created_at >= ? ORDER BY created_at').all(patientId, from),
    moods: db.prepare('SELECT * FROM moods WHERE patient_id = ? AND created_at >= ? ORDER BY created_at').all(patientId, from),
    missed: db.prepare(`SELECT d.scheduled_at, m.name FROM dose_events d JOIN medicines m ON m.id = d.medicine_id
      WHERE d.patient_id = ? AND d.status = 'missed' AND d.scheduled_at >= ? ORDER BY d.scheduled_at`).all(patientId, from),
  };
}

/** Everything the admin panel lists: every patient, caregiver, open alert and recent change. */
export function buildAdminOverview(db: DB, now: number, isElderOnline: (patientId: number) => boolean) {
  const patients = repo.listPatients(db).map((p) => {
    const ps = (k: string) => repo.getPatientSetting(db, p.id, k);
    const openAlerts = repo.listAlerts(db, p.id, 100).filter((a) => !a.acknowledged_at);
    return {
      ...p,
      consent: ps('consent'),
      lastActive: Number(ps('last_active') ?? 0) || null,
      online: isElderOnline(p.id),
      adherence: adherence(db, p.id, now).percent,
      medicines: repo.listMedicines(db, p.id).length,
      contacts: repo.listContacts(db, p.id).length,
      openAlerts: openAlerts.length,
      emergency: openAlerts.some((a) => a.type === 'emergency'),
      caregivers: repo.linksOfPatient(db, p.id).map((l) => ({ id: l.caregiver_id, name: l.name, relation: l.relation, active: l.active })),
    };
  });
  const caregivers = repo.listCaregivers(db).map((c) => ({
    ...c,
    patients: repo.linksOfCaregiver(db, c.id).map((l) => ({ id: l.patient_id, name: l.name, relation: l.relation })),
  }));
  const names = new Map(patients.map((p) => [p.id, p.name]));
  const openAlerts = repo.listAlerts(db, null, 200).filter((a) => !a.acknowledged_at)
    .map((a) => ({ ...a, patientName: names.get(a.patient_id) ?? '?' }));
  return {
    now,
    counts: {
      patients: patients.length,
      activePatients: patients.filter((p) => p.active).length,
      caregivers: caregivers.length,
      activeCaregivers: caregivers.filter((c) => c.active).length,
      openAlerts: openAlerts.length,
      emergencies: openAlerts.filter((a) => a.type === 'emergency').length,
      online: patients.filter((p) => p.online).length,
    },
    patients, caregivers, openAlerts,
    audit: repo.listAudit(db, 100),
  };
}
