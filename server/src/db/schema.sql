-- MedNurse schema (SQLite). All timestamps are epoch milliseconds (UTC).
-- JSON columns hold arrays as text. One elder per database in this prototype.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('elder', 'caregiver')),
  name TEXT NOT NULL,
  age INTEGER,
  city TEXT,
  relation TEXT,            -- caregiver's relation to the elder ("son")
  phone TEXT
);

CREATE TABLE IF NOT EXISTS medicines (
  id INTEGER PRIMARY KEY,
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
CREATE INDEX IF NOT EXISTS dose_events_time ON dose_events (scheduled_at);

CREATE TABLE IF NOT EXISTS symptoms (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,                     -- her own words
  normalized_symptom TEXT NOT NULL,
  red_flag INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS moods (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL CHECK (label IN ('good', 'okay', 'low')),
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  relation_aliases TEXT NOT NULL DEFAULT '[]',  -- JSON array ("beta", "bete", ...)
  phone TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,       -- 'emergency' | 'missed_dose' | 'low_mood' | 'red_flag_symptom'
  payload TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER
);

-- Every voice interaction. Used to measure the Part B outcomes (understanding rate, recovery, use).
CREATE TABLE IF NOT EXISTS interactions (
  id INTEGER PRIMARY KEY,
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
  direction TEXT NOT NULL CHECK (direction IN ('to_elder', 'from_elder')),
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);

-- What the mocked call / SMS / WhatsApp services "sent". Shown on the dashboard.
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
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

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
