import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = DatabaseSync;

const SCHEMA = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
export const SCHEMA_VERSION = 2;

/** Tables from every schema version, dropped when an older database is upgraded. */
const ALL_TABLES = [
  'audit_log', 'settings', 'patient_settings', 'locations', 'outbox', 'messages', 'interactions', 'alerts',
  'contacts', 'moods', 'symptoms', 'dose_events', 'medicines', 'patient_caregivers', 'caregivers', 'patients', 'users',
];

/**
 * Open (or create) the database. A database from an older schema version is rebuilt
 * from scratch (this prototype only holds demo data); `fresh` tells the caller to seed it.
 */
export function openDb(file: string): { db: DB; fresh: boolean } {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const hasTables = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
  let fresh = !hasTables;
  if (hasTables && version < SCHEMA_VERSION) {
    console.log(`Upgrading database from schema v${version} to v${SCHEMA_VERSION}: demo data will be re-created.`);
    db.exec('PRAGMA foreign_keys = OFF;');
    for (const t of ALL_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
    db.exec('PRAGMA foreign_keys = ON;');
    fresh = true;
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return { db, fresh };
}

export const DEFAULT_DB_FILE = fileURLToPath(new URL('../../data/mednurse.db', import.meta.url));

/** Run `fn` inside a transaction. */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string | null } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: DB, key: string, value: string | null): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}
