/**
 * Demo seed: Kamla Devi (68, Prayagraj), her son Rahul (Bengaluru), five medicines,
 * and 7 days of realistic history so the dashboard has something to show.
 *
 * Run directly to reset the database:  npm run seed
 * All phone numbers are fake (+91 00000 0000x).
 */
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DB_FILE, openDb, tx, type DB } from './db.ts';
import { ensureDoseEvents, insertAlert, listMedicines, spokenName } from './repo.ts';
import { DAY, HOUR, MINUTE, atIstTime, istDayStart, istParts } from '../time.ts';
import { spokenTime } from '../../../shared/src/i18n/hi.ts';

const MEDICINES = [
  { name: 'BP tablet', nicknames: ['BP ki goli', 'blood pressure wali'], dose: '1 tablet (Amlodipine 5 mg)', times: ['08:00', '20:00'] },
  { name: 'Sugar tablet', nicknames: ['sugar ki goli', 'diabetes wali'], dose: '1 tablet (Metformin 500 mg)', times: ['09:00'] },
  { name: 'Thyroid tablet', nicknames: ['thyroid ki goli', 'thyroid wali'], dose: '1 tablet, empty stomach', times: ['07:00'] },
  { name: 'Calcium', nicknames: ['calcium ki goli', 'haddi wali'], dose: '1 tablet after lunch', times: ['14:00'] },
  { name: 'Cholesterol tablet', nicknames: ['cholesterol ki goli', 'kolestrol wali'], dose: '1 tablet at bedtime', times: ['21:00'] },
];

const CONTACTS = [
  { name: 'Rahul', aliases: ['beta', 'bete', 'betu', 'ladka', 'son', 'bada beta'], phone: '+910000000001', primary: 1 },
  { name: 'Priya', aliases: ['beti', 'bitiya', 'ladki', 'daughter'], phone: '+910000000002', primary: 0 },
  { name: 'Dr. Sharma', aliases: ['doctor', 'doctor sahab', 'daktar', 'sharma ji'], phone: '+910000000003', primary: 0 },
];

/** Small deterministic PRNG so every reset gives the same believable history. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export function seed(db: DB, now: number): void {
  const rand = rng(68);
  tx(db, () => {
    for (const t of ['users', 'medicines', 'dose_events', 'symptoms', 'moods', 'contacts', 'alerts',
      'interactions', 'messages', 'outbox', 'locations', 'settings']) {
      db.exec(`DELETE FROM ${t}`);
    }

    db.prepare("INSERT INTO users (role, name, age, city, relation, phone) VALUES ('elder', 'Kamla Devi', 68, 'Prayagraj', NULL, NULL)").run();
    db.prepare("INSERT INTO users (role, name, age, city, relation, phone) VALUES ('caregiver', 'Rahul', 41, 'Bengaluru', 'son', '+910000000001')").run();

    const insMed = db.prepare('INSERT INTO medicines (name, nicknames, dose, times, active, created_at, schedule_from) VALUES (?, ?, ?, ?, 1, ?, ?)');
    for (const m of MEDICINES) insMed.run(m.name, JSON.stringify(m.nicknames), m.dose, JSON.stringify(m.times), now - 30 * DAY, now - 30 * DAY);

    const insContact = db.prepare('INSERT INTO contacts (name, relation_aliases, phone, is_primary) VALUES (?, ?, ?, ?)');
    for (const c of CONTACTS) insContact.run(c.name, JSON.stringify(c.aliases), c.phone, c.primary);

    // --- 7 days of dose history, plus today up to now ---
    const today = istDayStart(now);
    const meds = listMedicines(db);
    const update = db.prepare('UPDATE dose_events SET status = ?, confirmed_at = ?, source = ?, reminded_at = ? WHERE medicine_id = ? AND scheduled_at = ?');
    for (let d = 7; d >= 0; d--) {
      const dayStart = today - d * DAY;
      ensureDoseEvents(db, dayStart);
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
            const p = istParts(at);
            const alertId = insertAlert(db, 'missed_dose', {
              medicine: m.name, spoken: spokenName(m), scheduled_at: at, time: spokenTime(p.hours, p.minutes),
            }, at + 30 * MINUTE);
            db.prepare('UPDATE alerts SET acknowledged_at = ? WHERE id = ?').run(at + 2 * HOUR, alertId);
          }
        }
      }
    }

    // --- Symptoms (her own words) ---
    const insSym = db.prepare('INSERT INTO symptoms (text, normalized_symptom, red_flag, created_at) VALUES (?, ?, 0, ?)');
    insSym.run('sar dard ho raha hai subah se', 'sar dard', today - 5 * DAY + 10 * HOUR + 15 * MINUTE);
    insSym.run('aaj subah chakkar aa raha tha', 'chakkar', today - 3 * DAY + 8 * HOUR + 40 * MINUTE);
    insSym.run('kal raat neend nahi aayi', 'neend nahi aayi', today - 1 * DAY + 7 * HOUR + 5 * MINUTE);

    // --- Mood trend: mostly fine, low yesterday. A second low today will trigger the 2-in-3-days alert. ---
    const insMood = db.prepare('INSERT INTO moods (label, text, created_at) VALUES (?, ?, ?)');
    const moods: [number, string, string][] = [
      [7, 'good', 'aaj mann bahut accha hai'],
      [6, 'okay', 'theek hai'],
      [5, 'okay', 'thoda sar dard hai par theek hoon'],
      [4, 'good', 'Priya ka phone aaya, khush hoon'],
      [3, 'okay', 'theek thaak'],
      [2, 'good', 'badhiya'],
      [1, 'low', 'akela lagta hai aaj kal'],
    ];
    for (const [d, label, text] of moods) insMood.run(label, text, today - d * DAY + 10 * HOUR + 5 * MINUTE);

    db.prepare("INSERT INTO messages (direction, sender, body, created_at, read_at) VALUES ('to_elder', 'Rahul', ?, ?, ?)")
      .run('Maa, Sunday ko main aapse video call karunga', today - DAY + 18 * HOUR, today - DAY + 18 * HOUR + 5 * MINUTE);

    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded_at', ?)").run(String(now));
  });
}

// Run as a script: `node server/src/db/seed.ts [--reset]`
const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (isMain) {
  if (process.argv.includes('--reset') && existsSync(DEFAULT_DB_FILE)) {
    for (const f of [DEFAULT_DB_FILE, `${DEFAULT_DB_FILE}-wal`, `${DEFAULT_DB_FILE}-shm`]) rmSync(f, { force: true });
  }
  const db = openDb(DEFAULT_DB_FILE);
  seed(db, Date.now());
  console.log(`Seeded demo data into ${DEFAULT_DB_FILE}`);
}
