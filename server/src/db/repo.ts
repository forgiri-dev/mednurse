/** Typed access to the tables. Keeps JSON parsing and row shapes in one place. */
import type { DB } from './db.ts';
import type { Vocab } from '../../../shared/src/intent/types.ts';
import { atIstTime } from '../time.ts';

export interface Person {
  id: number;
  role: 'elder' | 'caregiver';
  name: string;
  age: number | null;
  city: string | null;
  relation: string | null;
  phone: string | null;
}

export interface Medicine {
  id: number;
  name: string;
  nicknames: string[];
  dose: string;
  times: string[];
  active: boolean;
}

export interface Contact {
  id: number;
  name: string;
  relation_aliases: string[];
  phone: string;
  is_primary: boolean;
}

export type DoseStatus = 'pending' | 'taken' | 'skipped' | 'missed';

export interface DoseEvent {
  id: number;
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
  type: string;
  payload: Record<string, unknown>;
  created_at: number;
  acknowledged_at: number | null;
}

type Row = Record<string, unknown>;

const json = <T>(v: unknown, fallback: T): T => {
  try { return v == null ? fallback : (JSON.parse(String(v)) as T); } catch { return fallback; }
};

const toMedicine = (r: Row): Medicine => ({
  id: Number(r.id), name: String(r.name), nicknames: json(r.nicknames, []), dose: String(r.dose ?? ''),
  times: json(r.times, []), active: Boolean(r.active),
});

const toContact = (r: Row): Contact => ({
  id: Number(r.id), name: String(r.name), relation_aliases: json(r.relation_aliases, []),
  phone: String(r.phone), is_primary: Boolean(r.is_primary),
});

const toAlert = (r: Row): Alert => ({
  id: Number(r.id), type: String(r.type), payload: json(r.payload, {}), created_at: Number(r.created_at),
  acknowledged_at: r.acknowledged_at == null ? null : Number(r.acknowledged_at),
});

// --- People ---------------------------------------------------------------

export function getElder(db: DB): Person {
  return db.prepare("SELECT * FROM users WHERE role = 'elder' LIMIT 1").get() as unknown as Person;
}

export function getCaregiver(db: DB): Person {
  return db.prepare("SELECT * FROM users WHERE role = 'caregiver' LIMIT 1").get() as unknown as Person;
}

/** "Kamla Devi" → "Kamla", used as "Kamla ji". */
export function callName(p: Person): string {
  return p.name.split(' ')[0];
}

// --- Medicines ------------------------------------------------------------

export function listMedicines(db: DB, activeOnly = true): Medicine[] {
  const sql = activeOnly ? 'SELECT * FROM medicines WHERE active = 1 ORDER BY id' : 'SELECT * FROM medicines ORDER BY id';
  return (db.prepare(sql).all() as Row[]).map(toMedicine);
}

export function getMedicine(db: DB, id: number): Medicine | undefined {
  const r = db.prepare('SELECT * FROM medicines WHERE id = ?').get(id) as Row | undefined;
  return r ? toMedicine(r) : undefined;
}

/** The name used when speaking: the first nickname ("BP ki goli"), else the name. */
export function spokenName(m: Pick<Medicine, 'name' | 'nicknames'>): string {
  return m.nicknames[0] || m.name;
}

export function insertMedicine(db: DB, m: Omit<Medicine, 'id' | 'active'>, now: number): number {
  const r = db.prepare('INSERT INTO medicines (name, nicknames, dose, times, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(m.name, JSON.stringify(m.nicknames), m.dose, JSON.stringify(m.times), now);
  return Number(r.lastInsertRowid);
}

export function updateMedicine(db: DB, id: number, m: Omit<Medicine, 'id' | 'active'>): void {
  db.prepare('UPDATE medicines SET name = ?, nicknames = ?, dose = ?, times = ? WHERE id = ?')
    .run(m.name, JSON.stringify(m.nicknames), m.dose, JSON.stringify(m.times), id);
}

// --- Contacts -------------------------------------------------------------

export function listContacts(db: DB): Contact[] {
  return (db.prepare('SELECT * FROM contacts ORDER BY is_primary DESC, id').all() as Row[]).map(toContact);
}

export function getContact(db: DB, id: number): Contact | undefined {
  const r = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Row | undefined;
  return r ? toContact(r) : undefined;
}

export function primaryContact(db: DB): Contact | undefined {
  return listContacts(db)[0];
}

// --- Vocabulary for the intent parser ---------------------------------------

export function getVocab(db: DB): Vocab {
  return {
    medicines: listMedicines(db).map((m) => ({ id: m.id, name: m.name, nicknames: m.nicknames, times: m.times })),
    contacts: listContacts(db).map((c) => ({
      id: c.id, name: c.name, relation_aliases: c.relation_aliases, is_primary: c.is_primary,
    })),
  };
}

// --- Dose events ----------------------------------------------------------

/** Create the pending dose events for one IST day (idempotent). */
export function ensureDoseEvents(db: DB, dayStart: number): void {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO dose_events (medicine_id, scheduled_at, status) VALUES (?, ?, 'pending')",
  );
  for (const m of listMedicines(db)) {
    for (const t of m.times) insert.run(m.id, atIstTime(dayStart, t));
  }
}

export function dosesBetween(db: DB, from: number, to: number): DoseEvent[] {
  return db.prepare('SELECT * FROM dose_events WHERE scheduled_at >= ? AND scheduled_at < ? ORDER BY scheduled_at')
    .all(from, to) as unknown as DoseEvent[];
}

export function getDose(db: DB, id: number): DoseEvent | undefined {
  return db.prepare('SELECT * FROM dose_events WHERE id = ?').get(id) as unknown as DoseEvent | undefined;
}

export function setDoseStatus(db: DB, id: number, status: DoseStatus, confirmedAt: number | null, source: string): void {
  db.prepare('UPDATE dose_events SET status = ?, confirmed_at = ?, source = ? WHERE id = ?')
    .run(status, confirmedAt, source, id);
}

// --- Alerts and outbox ----------------------------------------------------

export function insertAlert(db: DB, type: string, payload: Record<string, unknown>, now: number): number {
  const r = db.prepare('INSERT INTO alerts (type, payload, created_at) VALUES (?, ?, ?)')
    .run(type, JSON.stringify(payload), now);
  return Number(r.lastInsertRowid);
}

export function listAlerts(db: DB, limit = 50): Alert[] {
  return (db.prepare('SELECT * FROM alerts ORDER BY created_at DESC, id DESC LIMIT ?').all(limit) as Row[]).map(toAlert);
}

export function getAlert(db: DB, id: number): Alert | undefined {
  const r = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Row | undefined;
  return r ? toAlert(r) : undefined;
}

export function insertOutbox(db: DB, channel: string, recipient: string, body: string, now: number): void {
  db.prepare('INSERT INTO outbox (channel, recipient, body, created_at) VALUES (?, ?, ?, ?)')
    .run(channel, recipient, body, now);
}
