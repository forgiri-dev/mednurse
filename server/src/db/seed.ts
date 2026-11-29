/**
 * Demo seed: two families, so the admin panel has something to manage.
 *
 *   Kamla Devi (68, Prayagraj)   caregivers: Rahul (son, primary), Priya (daughter)
 *   Ramesh Kumar (74, Varanasi)  caregiver:  Sunita (daughter)
 *
 * Each patient gets medicines with Hindi nicknames and 7 days of realistic history.
 * Run directly to reset the database:  npm run seed
 * All phone numbers are fake (+91 00000 0000x).
 */
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DB_FILE, openDb, tx, type DB } from './db.ts';
import * as repo from './repo.ts';
import { hashPin } from '../auth.ts';
import { DAY, HOUR, MINUTE, atIstTime, istDayStart, istParts } from '../time.ts';
import { spokenTime } from '../../../shared/src/i18n/hi.ts';

/** Fixed demo elder links, so DEMO.md and the README can point at them. */
export const DEMO_CODES = { kamla: 'demo-kamla', ramesh: 'demo-ramesh' };

/** Demo logins. Rahul's PIN follows CAREGIVER_PIN so a deployed demo is not left on a known PIN. */
export function demoCaregivers(rahulPin: string) {
  return [
    { key: 'rahul', name: 'Rahul', phone: '+910000000001', pin: rahulPin },
    { key: 'priya', name: 'Priya', phone: '+910000000002', pin: '2468' },
    { key: 'sunita', name: 'Sunita', phone: '+910000000004', pin: '5678' },
  ];
}

interface PatientSeed {
  name: string;
  age: number;
  city: string;
  code: string;
  consent: boolean;
  medicines: { name: string; nicknames: string[]; dose: string; times: string[] }[];
  contacts: { name: string; aliases: string[]; phone: string; primary: boolean }[];
  caregivers: { key: string; relation: string }[];
  symptoms: [number, string, string][];
  moods: [number, 'good' | 'okay' | 'low', string][];
  message?: string;
}

const PATIENTS: PatientSeed[] = [
  {
    name: 'Kamla Devi', age: 68, city: 'Prayagraj', code: DEMO_CODES.kamla,
    // No consent yet, so the demo starts with the spoken consent question.
    consent: false,
    medicines: [
      { name: 'BP tablet', nicknames: ['BP ki goli', 'blood pressure wali'], dose: '1 tablet (Amlodipine 5 mg)', times: ['08:00', '20:00'] },
      { name: 'Sugar tablet', nicknames: ['sugar ki goli', 'diabetes wali'], dose: '1 tablet (Metformin 500 mg)', times: ['09:00'] },
      { name: 'Thyroid tablet', nicknames: ['thyroid ki goli', 'thyroid wali'], dose: '1 tablet, empty stomach', times: ['07:00'] },
      { name: 'Calcium', nicknames: ['calcium ki goli', 'haddi wali'], dose: '1 tablet after lunch', times: ['14:00'] },
      { name: 'Cholesterol tablet', nicknames: ['cholesterol ki goli', 'kolestrol wali'], dose: '1 tablet at bedtime', times: ['21:00'] },
    ],
    contacts: [
      { name: 'Rahul', aliases: ['beta', 'bete', 'betu', 'ladka', 'son', 'bada beta'], phone: '+910000000001', primary: true },
      { name: 'Priya', aliases: ['beti', 'bitiya', 'ladki', 'daughter'], phone: '+910000000002', primary: false },
      { name: 'Dr. Sharma', aliases: ['doctor', 'doctor sahab', 'daktar', 'sharma ji'], phone: '+910000000003', primary: false },
    ],
    caregivers: [{ key: 'rahul', relation: 'son' }, { key: 'priya', relation: 'daughter' }],
    symptoms: [
      [5, 'sar dard ho raha hai subah se', 'sar dard'],
      [3, 'aaj subah chakkar aa raha tha', 'chakkar'],
      [1, 'kal raat neend nahi aayi', 'neend nahi aayi'],
    ],
    // Low yesterday: a second low day today triggers the 2-in-3-days alert.
    moods: [
      [7, 'good', 'aaj mann bahut accha hai'], [6, 'okay', 'theek hai'], [5, 'okay', 'thoda sar dard hai par theek hoon'],
      [4, 'good', 'Priya ka phone aaya, khush hoon'], [3, 'okay', 'theek thaak'], [2, 'good', 'badhiya'],
      [1, 'low', 'akela lagta hai aaj kal'],
    ],
    message: 'Maa, Sunday ko main aapse video call karunga',
  },
  {
    name: 'Ramesh Kumar', age: 74, city: 'Varanasi', code: DEMO_CODES.ramesh, consent: true,
    medicines: [
      { name: 'BP tablet', nicknames: ['BP ki goli', 'pressure wali'], dose: '1 tablet (Telmisartan 40 mg)', times: ['09:00', '21:00'] },
      { name: 'Sugar tablet', nicknames: ['sugar ki goli'], dose: '1 tablet before breakfast', times: ['08:30'] },
      { name: 'Vitamin D', nicknames: ['vitamin wali'], dose: '1 capsule after lunch', times: ['13:30'] },
    ],
    contacts: [
      { name: 'Sunita', aliases: ['beti', 'bitiya', 'ladki', 'daughter'], phone: '+910000000004', primary: true },
      { name: 'Dr. Verma', aliases: ['doctor', 'doctor sahab', 'daktar'], phone: '+910000000005', primary: false },
    ],
    caregivers: [{ key: 'sunita', relation: 'daughter' }],
    symptoms: [[4, 'ghutno mein dard hai', 'ghutno mein dard'], [2, 'thakan lag rahi hai', 'kamzori / thakan']],
    moods: [
      [6, 'good', 'accha hai'], [5, 'good', 'badhiya'], [4, 'okay', 'theek hai'], [3, 'okay', 'chal raha hai'],
      [2, 'good', 'mast'], [1, 'okay', 'theek thaak'],
    ],
  },
];

/** Small deterministic PRNG so every reset gives the same believable history. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const DATA_TABLES = ['audit_log', 'locations', 'outbox', 'messages', 'interactions', 'alerts', 'contacts', 'moods', 'symptoms',
  'dose_events', 'medicines', 'patient_caregivers', 'patient_settings', 'caregivers', 'patients', 'settings'];

export function seed(db: DB, now: number, rahulPin = process.env.CAREGIVER_PIN ?? '1234'): void {
  tx(db, () => {
    for (const t of DATA_TABLES) db.exec(`DELETE FROM ${t}`);

    const caregiverIds = new Map<string, number>();
    for (const c of demoCaregivers(rahulPin)) {
      caregiverIds.set(c.key, repo.insertCaregiver(db, { name: c.name, phone: c.phone, pin_hash: hashPin(c.pin) }, now - 30 * DAY));
    }

    PATIENTS.forEach((p, i) => seedPatient(db, p, now, caregiverIds, rng(68 + i)));
    repo.audit(db, 'system', 'seed', 'all', 'Demo data loaded', now);
  });
}

function seedPatient(db: DB, p: PatientSeed, now: number, caregiverIds: Map<string, number>, rand: () => number) {
  const created = now - 30 * DAY;
  const pid = repo.insertPatient(db, { name: p.name, age: p.age, city: p.city, device_code: p.code }, created);
  for (const m of p.medicines) repo.insertMedicine(db, pid, m, created, created);
  for (const c of p.contacts) repo.insertContact(db, pid, { name: c.name, phone: c.phone, relation_aliases: c.aliases, is_primary: c.primary });
  for (const c of p.caregivers) repo.linkCaregiver(db, pid, caregiverIds.get(c.key)!, c.relation, created);
  if (p.consent) {
    repo.setPatientSetting(db, pid, 'consent', 'given');
    repo.setPatientSetting(db, pid, 'consent_text', 'haan ji');
    repo.setPatientSetting(db, pid, 'consent_at', String(created));
  }

  // --- 7 days of dose history, plus today up to now ---
  const today = istDayStart(now);
  const meds = repo.listMedicines(db, pid);
  const update = db.prepare('UPDATE dose_events SET status = ?, confirmed_at = ?, source = ?, reminded_at = ? WHERE medicine_id = ? AND scheduled_at = ?');
  for (let d = 7; d >= 0; d--) {
    const dayStart = today - d * DAY;
    repo.ensureDoseEvents(db, pid, dayStart);
    for (const m of meds) {
      for (const t of m.times) {
        const at = atIstTime(dayStart, t);
        // Leave anything less than 30 minutes old (or in the future) pending for the scheduler.
        if (at > now - 30 * MINUTE) continue;
        const r = rand();
        // Evening doses are missed more often, which is a common real pattern.
        const missChance = t >= '20:00' ? 0.25 : 0.1;
        let status = 'taken';
        if (r < missChance) status = 'missed';
        else if (r < missChance + 0.04) status = 'skipped';
        const confirmed = status === 'missed' ? null : at + Math.floor(rand() * 20) * MINUTE;
        update.run(status, confirmed, status === 'missed' ? 'scheduler' : 'seed', at, m.id, at);
        if (status === 'missed') {
          const ip = istParts(at);
          const alertId = repo.insertAlert(db, pid, 'missed_dose', {
            medicine: m.name, spoken: repo.spokenName(m), scheduled_at: at, time: spokenTime(ip.hours, ip.minutes),
          }, at + 30 * MINUTE);
          db.prepare("UPDATE alerts SET acknowledged_at = ?, acknowledged_by = 'seed' WHERE id = ?").run(at + 2 * HOUR, alertId);
        }
      }
    }
  }

  const insSym = db.prepare('INSERT INTO symptoms (patient_id, text, normalized_symptom, red_flag, created_at) VALUES (?, ?, ?, 0, ?)');
  for (const [d, text, label] of p.symptoms) insSym.run(pid, text, label, today - d * DAY + 9 * HOUR + Math.floor(rand() * 90) * MINUTE);

  const insMood = db.prepare('INSERT INTO moods (patient_id, label, text, created_at) VALUES (?, ?, ?, ?)');
  for (const [d, label, text] of p.moods) insMood.run(pid, label, text, today - d * DAY + 10 * HOUR + 5 * MINUTE);

  if (p.message) {
    const from = repo.linksOfPatient(db, pid)[0]?.name ?? 'Family';
    db.prepare("INSERT INTO messages (patient_id, direction, sender, body, created_at, read_at) VALUES (?, 'to_elder', ?, ?, ?, ?)")
      .run(pid, from, p.message, today - DAY + 18 * HOUR, today - DAY + 18 * HOUR + 5 * MINUTE);
  }
}

// Run as a script: `node server/src/db/seed.ts [--reset]`
const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (isMain) {
  // DB_FILE lets Docker (and anyone else) keep the database outside the source tree.
  const file = process.env.DB_FILE || DEFAULT_DB_FILE;
  if (process.argv.includes('--reset') && existsSync(file)) {
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
  }
  const { db } = openDb(file);
  seed(db, Date.now());
  console.log(`Seeded demo data into ${file}`);
}
