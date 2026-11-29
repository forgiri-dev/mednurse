-- MedNurse schema (SQLite), version 2: many patients and caregivers.
-- All timestamps are epoch milliseconds (UTC). JSON columns hold arrays as text.
-- Every patient-owned row carries patient_id, so one caregiver never sees another family's data.

CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  age INTEGER,
  city TEXT,
  language TEXT NOT NULL DEFAULT 'hi',
  device_code TEXT NOT NULL UNIQUE,     -- secret part of the elder link /elder/<code>
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS caregivers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,           -- login id
  pin_hash TEXT NOT NULL,               -- scrypt hash, never the PIN itself
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

-- Which caregiver may see which patient.
CREATE TABLE IF NOT EXISTS patient_caregivers (
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  caregiver_id INTEGER NOT NULL REFERENCES caregivers(id) ON DELETE CASCADE,
  relation TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (patient_id, caregiver_id)
);

CREATE TABLE IF NOT EXISTS medicines (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  nicknames TEXT NOT NULL DEFAULT '[]',   -- JSON array; the first one is used when speaking
  dose TEXT NOT NULL DEFAULT '',
  times TEXT NOT NULL DEFAULT '[]',       -- JSON array of "HH:MM" (IST)
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  -- No dose events are created before this time, so adding or editing a medicine
  -- mid-day does not instantly produce "missed" doses for earlier times.
  schedule_from INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dose_events (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  medicine_id INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'taken', 'skipped', 'missed')),
  confirmed_at INTEGER,
  source TEXT,              -- 'voice' | 'reminder' | 'seed' | 'scheduler'
  reminded_at INTEGER,
  snoozed_until INTEGER,
  re_reminded_at INTEGER,
  UNIQUE (medicine_id, scheduled_at)
);
CREATE INDEX IF NOT EXISTS dose_events_patient_time ON dose_events (patient_id, scheduled_at);

CREATE TABLE IF NOT EXISTS symptoms (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  text TEXT NOT NULL,                     -- her own words
  normalized_symptom TEXT NOT NULL,
  red_flag INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS moods (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (label IN ('good', 'okay', 'low')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- The elder's phone book for "beta ko phone lagao". The primary contact is called in an emergency.
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relation_aliases TEXT NOT NULL DEFAULT '[]',  -- JSON array ("beta", "bete", ...)
  phone TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  type TEXT NOT NULL,       -- 'emergency' | 'missed_dose' | 'low_mood' | 'red_flag_symptom'
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER,
  acknowledged_by TEXT
);
CREATE INDEX IF NOT EXISTS alerts_patient ON alerts (patient_id, created_at);

-- Every voice interaction. Used to measure the Part B outcomes (understanding rate, recovery, use).
CREATE TABLE IF NOT EXISTS interactions (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  transcript TEXT NOT NULL,
  alternatives TEXT NOT NULL DEFAULT '[]',
  parsed TEXT NOT NULL DEFAULT '{}',
  intent TEXT NOT NULL,
  source TEXT NOT NULL,     -- 'rules' | 'llm' | 'client' | 'event'
  awaiting TEXT,
  success INTEGER NOT NULL,
  corrected INTEGER NOT NULL DEFAULT 0,  -- set when she said "galat" right after
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('to_elder', 'from_elder')),
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);

-- What the mocked call / SMS / WhatsApp services "sent". Shown on the dashboard.
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,    -- 'call' | 'sms' | 'whatsapp'
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Location is stored only during an emergency.
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  alert_id INTEGER REFERENCES alerts(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  accuracy REAL,
  created_at INTEGER NOT NULL
);

-- Per-patient state: consent, last active time, mood check-in date.
CREATE TABLE IF NOT EXISTS patient_settings (
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (patient_id, key)
);

-- Global key/value settings.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- Who changed what in the admin panel and dashboards.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  actor TEXT NOT NULL,      -- 'admin' or 'caregiver:<id> <name>'
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
