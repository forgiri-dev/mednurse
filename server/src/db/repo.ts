/** Typed access to the tables. Every patient-owned query takes a patient id. */
import { randomBytes } from 'node:crypto';
import type { DB } from './db.ts';
import type { Vocab } from '../../../shared/src/intent/types.ts';
import { atIstTime } from '../time.ts';

export interface Patient {
  id: number;
  name: string;
  age: number | null;
  city: string | null;
  language: string;
  device_code: string;
  active: boolean;
  created_at: number;
}

export interface Caregiver {
  id: number;
  name: string;
  phone: string;
  active: boolean;
  created_at: number;
  last_login_at: number | null;
}

export interface Link {
  patient_id: number;
  caregiver_id: number;
  relation: string;
}

export interface Medicine {
  id: number;
  patient_id: number;
  name: string;
  nicknames: string[];
  dose: string;
  times: string[];
  active: boolean;
  schedule_from: number;
}

export interface Contact {
  id: number;
  patient_id: number;
  name: string;
  relation_aliases: string[];
  phone: string;
  is_primary: boolean;
}

export type DoseStatus = 'pending' | 'taken' | 'skipped' | 'missed';

export interface DoseEvent {
  id: number;
  patient_id: number;
  medicine_id: number;
  scheduled_at: number;
  status: DoseStatus;
  confirmed_at: number | null;
  source: string | null;
  reminded_at: number | null;
  snoozed_until: number | null;
  re_reminded_at: number | null;
}

export interface Alert {
  id: number;
  patient_id: number;
  type: string;
  payload: Record<string, unknown>;
  created_at: number;
  acknowledged_at: number | null;
  acknowledged_by: string | null;
}

type Row = Record<string, unknown>;

const json = <T>(v: unknown, fallback: T): T => {
  try { return v == null ? fallback : (JSON.parse(String(v)) as T); } catch { return fallback; }
};

const toPatient = (r: Row): Patient => ({
  id: Number(r.id), name: String(r.name), age: r.age == null ? null : Number(r.age), city: r.city == null ? null : String(r.city),
  language: String(r.language ?? 'hi'), device_code: String(r.device_code), active: Boolean(r.active), created_at: Number(r.created_at),
});

const toCaregiver = (r: Row): Caregiver => ({
  id: Number(r.id), name: String(r.name), phone: String(r.phone), active: Boolean(r.active),
  created_at: Number(r.created_at), last_login_at: r.last_login_at == null ? null : Number(r.last_login_at),
});

const toMedicine = (r: Row): Medicine => ({
  id: Number(r.id), patient_id: Number(r.patient_id), name: String(r.name), nicknames: json(r.nicknames, []),
  dose: String(r.dose ?? ''), times: json(r.times, []), active: Boolean(r.active), schedule_from: Number(r.schedule_from ?? 0),
});

const toContact = (r: Row): Contact => ({
  id: Number(r.id), patient_id: Number(r.patient_id), name: String(r.name), relation_aliases: json(r.relation_aliases, []),
  phone: String(r.phone), is_primary: Boolean(r.is_primary),
});

const toAlert = (r: Row): Alert => ({
  id: Number(r.id), patient_id: Number(r.patient_id), type: String(r.type), payload: json(r.payload, {}),
  created_at: Number(r.created_at), acknowledged_at: r.acknowledged_at == null ? null : Number(r.acknowledged_at),
  acknowledged_by: r.acknowledged_by == null ? null : String(r.acknowledged_by),
});

// --- Patients ---------------------------------------------------------------

/** A short, unguessable code for the elder link. Avoids look-alike characters. */
export function newDeviceCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function listPatients(db: DB, activeOnly = false): Patient[] {
  const sql = activeOnly ? 'SELECT * FROM patients WHERE active = 1 ORDER BY id' : 'SELECT * FROM patients ORDER BY id';
  return (db.prepare(sql).all() as Row[]).map(toPatient);
}

export function getPatient(db: DB, id: number): Patient | undefined {
  const r = db.prepare('SELECT * FROM patients WHERE id = ?').get(id) as Row | undefined;
  return r ? toPatient(r) : undefined;
}

export function getPatientByCode(db: DB, code: string): Patient | undefined {
  const r = db.prepare('SELECT * FROM patients WHERE device_code = ?').get(code) as Row | undefined;
  return r ? toPatient(r) : undefined;
}

export function insertPatient(db: DB, p: { name: string; age: number | null; city: string | null; device_code?: string }, now: number): number {
  const r = db.prepare('INSERT INTO patients (name, age, city, device_code, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(p.name, p.age, p.city, p.device_code ?? newDeviceCode(), now);
  return Number(r.lastInsertRowid);
}

export function updatePatient(db: DB, id: number, p: { name: string; age: number | null; city: string | null }): void {
  db.prepare('UPDATE patients SET name = ?, age = ?, city = ? WHERE id = ?').run(p.name, p.age, p.city, id);
}

/** "Kamla Devi" → "Kamla", used as "Kamla ji". */
export function callName(p: Pick<Patient, 'name'>): string {
  return p.name.split(' ')[0];
}

export function getPatientSetting(db: DB, patientId: number, key: string): string | null {
  const row = db.prepare('SELECT value FROM patient_settings WHERE patient_id = ? AND key = ?').get(patientId, key) as
    { value: string | null } | undefined;
  return row?.value ?? null;
}

export function setPatientSetting(db: DB, patientId: number, key: string, value: string | null): void {
  db.prepare(`INSERT INTO patient_settings (patient_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(patient_id, key) DO UPDATE SET value = excluded.value`).run(patientId, key, value);
}

// --- Caregivers -------------------------------------------------------------

export function listCaregivers(db: DB): Caregiver[] {
  return (db.prepare('SELECT * FROM caregivers ORDER BY id').all() as Row[]).map(toCaregiver);
}

export function getCaregiver(db: DB, id: number): Caregiver | undefined {
  const r = db.prepare('SELECT * FROM caregivers WHERE id = ?').get(id) as Row | undefined;
  return r ? toCaregiver(r) : undefined;
}

/** Login lookup. Phone numbers are compared without spaces and dashes. */
export function getCaregiverLogin(db: DB, phone: string): (Caregiver & { pin_hash: string }) | undefined {
  const key = normalizePhone(phone);
  const rows = db.prepare('SELECT * FROM caregivers').all() as Row[];
  const r = rows.find((x) => normalizePhone(String(x.phone)) === key);
  return r ? { ...toCaregiver(r), pin_hash: String(r.pin_hash) } : undefined;
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[\s-]/g, '');
}

export function insertCaregiver(db: DB, c: { name: string; phone: string; pin_hash: string }, now: number): number {
  const r = db.prepare('INSERT INTO caregivers (name, phone, pin_hash, active, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(c.name, normalizePhone(c.phone), c.pin_hash, now);
  return Number(r.lastInsertRowid);
}

// --- Links ------------------------------------------------------------------

export function linksOfPatient(db: DB, patientId: number): (Link & { name: string; phone: string; active: boolean })[] {
  return (db.prepare(`SELECT l.patient_id, l.caregiver_id, l.relation, c.name, c.phone, c.active
    FROM patient_caregivers l JOIN caregivers c ON c.id = l.caregiver_id WHERE l.patient_id = ? ORDER BY l.created_at`)
    .all(patientId) as Row[]).map((r) => ({
    patient_id: Number(r.patient_id), caregiver_id: Number(r.caregiver_id), relation: String(r.relation),
    name: String(r.name), phone: String(r.phone), active: Boolean(r.active),
  }));
}

export function linksOfCaregiver(db: DB, caregiverId: number): (Link & { name: string })[] {
  return (db.prepare(`SELECT l.patient_id, l.caregiver_id, l.relation, p.name
    FROM patient_caregivers l JOIN patients p ON p.id = l.patient_id WHERE l.caregiver_id = ? ORDER BY p.id`)
    .all(caregiverId) as Row[]).map((r) => ({
    patient_id: Number(r.patient_id), caregiver_id: Number(r.caregiver_id), relation: String(r.relation), name: String(r.name),
  }));
}

export function isLinked(db: DB, patientId: number, caregiverId: number): boolean {
  return !!db.prepare('SELECT 1 FROM patient_caregivers WHERE patient_id = ? AND caregiver_id = ?').get(patientId, caregiverId);
}

export function linkCaregiver(db: DB, patientId: number, caregiverId: number, relation: string, now: number): void {
  db.prepare(`INSERT INTO patient_caregivers (patient_id, caregiver_id, relation, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(patient_id, caregiver_id) DO UPDATE SET relation = excluded.relation`).run(patientId, caregiverId, relation, now);
}

export function unlinkCaregiver(db: DB, patientId: number, caregiverId: number): void {
  db.prepare('DELETE FROM patient_caregivers WHERE patient_id = ? AND caregiver_id = ?').run(patientId, caregiverId);
}

/** Words she might use for this relation, so "beta ko phone lagao" reaches the right person. */
export function aliasesForRelation(relation: string): string[] {
  const r = relation.toLowerCase();
  if (/son|beta/.test(r)) return ['beta', 'bete', 'ladka', 'son'];
  if (/daughter|beti/.test(r)) return ['beti', 'bitiya', 'ladki', 'daughter'];
  if (/doctor/.test(r)) return ['doctor', 'doctor sahab', 'daktar'];
  if (/wife|husband|spouse|pati|patni/.test(r)) return ['pati', 'patni', 'ji'];
  if (/grand/.test(r)) return ['pota', 'poti', 'nati', 'natin'];
  if (/brother|bhai/.test(r)) return ['bhai', 'bhaiya'];
  if (/sister|behen/.test(r)) return ['behen', 'didi'];
  if (/nurse|asha/.test(r)) return ['nurse', 'asha', 'didi'];
  return [];
}

// --- Medicines --------------------------------------------------------------

export function listMedicines(db: DB, patientId: number, activeOnly = true): Medicine[] {
  const sql = activeOnly
    ? 'SELECT * FROM medicines WHERE patient_id = ? AND active = 1 ORDER BY id'
    : 'SELECT * FROM medicines WHERE patient_id = ? ORDER BY id';
  return (db.prepare(sql).all(patientId) as Row[]).map(toMedicine);
}

export function getMedicine(db: DB, id: number): Medicine | undefined {
  const r = db.prepare('SELECT * FROM medicines WHERE id = ?').get(id) as Row | undefined;
  return r ? toMedicine(r) : undefined;
}

/** The name used when speaking: the first nickname ("BP ki goli"), else the name. */
export function spokenName(m: Pick<Medicine, 'name' | 'nicknames'>): string {
  return m.nicknames[0] || m.name;
}

export type MedicineInput = Pick<Medicine, 'name' | 'nicknames' | 'dose' | 'times'>;

export function insertMedicine(db: DB, patientId: number, m: MedicineInput, now: number, scheduleFrom = now): number {
  const r = db.prepare(`INSERT INTO medicines (patient_id, name, nicknames, dose, times, active, created_at, schedule_from)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)`)
    .run(patientId, m.name, JSON.stringify(m.nicknames), m.dose, JSON.stringify(m.times), now, scheduleFrom);
  return Number(r.lastInsertRowid);
}

/**
 * Update a medicine. If the times change, today's not-yet-reminded pending doses are
 * dropped and rebuilt from the new times (only from now on).
 */
export function updateMedicine(db: DB, id: number, m: MedicineInput, now: number): void {
  const old = getMedicine(db, id);
  db.prepare('UPDATE medicines SET name = ?, nicknames = ?, dose = ?, times = ? WHERE id = ?')
    .run(m.name, JSON.stringify(m.nicknames), m.dose, JSON.stringify(m.times), id);
  if (old && JSON.stringify(old.times) !== JSON.stringify(m.times)) {
    db.prepare("DELETE FROM dose_events WHERE medicine_id = ? AND status = 'pending' AND reminded_at IS NULL AND scheduled_at >= ?")
      .run(id, now);
    db.prepare('UPDATE medicines SET schedule_from = ? WHERE id = ?').run(now, id);
  }
}

/** Soft delete: history stays, future pending doses go. */
export function deactivateMedicine(db: DB, id: number, now: number): void {
  db.prepare('UPDATE medicines SET active = 0 WHERE id = ?').run(id);
  db.prepare("DELETE FROM dose_events WHERE medicine_id = ? AND status = 'pending' AND scheduled_at >= ?").run(id, now);
}

// --- Contacts ---------------------------------------------------------------

export function listContacts(db: DB, patientId: number): Contact[] {
  return (db.prepare('SELECT * FROM contacts WHERE patient_id = ? ORDER BY is_primary DESC, id').all(patientId) as Row[]).map(toContact);
}

export function getContact(db: DB, id: number): Contact | undefined {
  const r = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Row | undefined;
  return r ? toContact(r) : undefined;
}

export function primaryContact(db: DB, patientId: number): Contact | undefined {
  return listContacts(db, patientId)[0];
}

export function insertContact(db: DB, patientId: number, c: { name: string; phone: string; relation_aliases: string[]; is_primary: boolean }): number {
  const r = db.prepare('INSERT INTO contacts (patient_id, name, relation_aliases, phone, is_primary) VALUES (?, ?, ?, ?, ?)')
    .run(patientId, c.name, JSON.stringify(c.relation_aliases), c.phone, c.is_primary ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  if (c.is_primary) setPrimaryContact(db, patientId, id);
  return id;
}

export function setPrimaryContact(db: DB, patientId: number, id: number): void {
  db.prepare('UPDATE contacts SET is_primary = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE patient_id = ?').run(id, patientId);
}

// --- Vocabulary for the intent parser ------------------------------------------

export function getVocab(db: DB, patientId: number): Vocab {
  return {
    medicines: listMedicines(db, patientId).map((m) => ({ id: m.id, name: m.name, nicknames: m.nicknames, times: m.times })),
    contacts: listContacts(db, patientId).map((c) => ({
      id: c.id, name: c.name, relation_aliases: c.relation_aliases, is_primary: c.is_primary,
    })),
  };
}

// --- Dose events ------------------------------------------------------------

/** Create the pending dose events for one patient and one IST day (idempotent). */
export function ensureDoseEvents(db: DB, patientId: number, dayStart: number): void {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO dose_events (patient_id, medicine_id, scheduled_at, status) VALUES (?, ?, ?, 'pending')",
  );
  for (const m of listMedicines(db, patientId)) {
    for (const t of m.times) {
      const at = atIstTime(dayStart, t);
      if (at >= m.schedule_from) insert.run(patientId, m.id, at);
    }
  }
}

export function dosesBetween(db: DB, patientId: number, from: number, to: number): DoseEvent[] {
  return db.prepare('SELECT * FROM dose_events WHERE patient_id = ? AND scheduled_at >= ? AND scheduled_at < ? ORDER BY scheduled_at')
    .all(patientId, from, to) as unknown as DoseEvent[];
}

export function getDose(db: DB, id: number): DoseEvent | undefined {
  return db.prepare('SELECT * FROM dose_events WHERE id = ?').get(id) as unknown as DoseEvent | undefined;
}

export function setDoseStatus(db: DB, id: number, status: DoseStatus, confirmedAt: number | null, source: string): void {
  db.prepare('UPDATE dose_events SET status = ?, confirmed_at = ?, source = ? WHERE id = ?')
    .run(status, confirmedAt, source, id);
}

// --- Alerts, outbox, audit --------------------------------------------------

export function insertAlert(db: DB, patientId: number, type: string, payload: Record<string, unknown>, now: number): number {
  const r = db.prepare('INSERT INTO alerts (patient_id, type, payload, created_at) VALUES (?, ?, ?, ?)')
    .run(patientId, type, JSON.stringify(payload), now);
  return Number(r.lastInsertRowid);
}

/** Alerts for one patient, or for everyone when patientId is null (admin). */
export function listAlerts(db: DB, patientId: number | null, limit = 50): Alert[] {
  const rows = patientId === null
    ? db.prepare('SELECT * FROM alerts ORDER BY created_at DESC, id DESC LIMIT ?').all(limit)
    : db.prepare('SELECT * FROM alerts WHERE patient_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(patientId, limit);
  return (rows as Row[]).map(toAlert);
}

export function getAlert(db: DB, id: number): Alert | undefined {
  const r = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Row | undefined;
  return r ? toAlert(r) : undefined;
}

export function insertOutbox(db: DB, patientId: number, channel: string, recipient: string, body: string, now: number): void {
  db.prepare('INSERT INTO outbox (patient_id, channel, recipient, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(patientId, channel, recipient, body, now);
}

export function audit(db: DB, actor: string, action: string, target: string, detail: string, now: number): void {
  db.prepare('INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(actor, action, target, detail, now);
}

export function listAudit(db: DB, limit = 100) {
  return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as
    { id: number; actor: string; action: string; target: string; detail: string; created_at: number }[];
}
