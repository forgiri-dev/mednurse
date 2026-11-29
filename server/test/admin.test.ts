import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { openDb, type DB } from '../src/db/db.ts';
import { DEMO_CODES, seed } from '../src/db/seed.ts';
import { getPatientByCode } from '../src/db/repo.ts';
import { FakeClock } from '../src/clock.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { tick } from '../src/scheduler.ts';
import { MINUTE } from '../src/time.ts';

const at = Date.UTC(2026, 10, 29, 8, 0) - 330 * MINUTE; // 08:00 IST

let server: Server;
let base = '';
let db: DB;
let app: ReturnType<typeof createApp>;
let kamla = 0;
let ramesh = 0;

async function call(path: string, opts: { method?: string; body?: unknown; token?: string; code?: string } = {}) {
  const res = await fetch(base + path, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.code ? { 'X-Device-Code': opts.code } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

const adminToken = async () => (await call('/api/admin/login', { body: { pin: '0000' } })).body.token as string;
const caregiverToken = async (phone: string, pin: string) => (await call('/api/login', { body: { phone, pin } })).body.token as string;

beforeEach(async () => {
  db = openDb(':memory:').db;
  seed(db, at, '1234');
  kamla = getPatientByCode(db, DEMO_CODES.kamla)!.id;
  ramesh = getPatientByCode(db, DEMO_CODES.ramesh)!.id;
  app = createApp({ db, config: { ...loadConfig({}), demoMode: false }, clock: new FakeClock(at), runScheduler: false });
  server = app.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe('logins', () => {
  it('admin needs the admin PIN; caregivers need phone and PIN', async () => {
    expect((await call('/api/admin/login', { body: { pin: '1111' } })).status).toBe(401);
    expect(await adminToken()).toBeTruthy();
    expect((await call('/api/login', { body: { phone: '+910000000001', pin: '9999' } })).status).toBe(401);
    expect(await caregiverToken('+91 00000 00001', '1234')).toBeTruthy();
  });

  it('a caregiver cannot use admin routes', async () => {
    const t = await caregiverToken('+910000000001', '1234');
    expect((await call('/api/admin/overview', { token: t })).status).toBe(401);
  });
});

it('the admin panel stays locked on a hosted server until ADMIN_PIN is set', () => {
  expect(loadConfig({ RENDER: 'true' }).adminPin).toBe('');
  expect(loadConfig({ RENDER: 'true', ADMIN_PIN: '7391' }).adminPin).toBe('7391');
  expect(loadConfig({}).adminPin).toBe('0000');
});

describe('caregiver scope', () => {
  it('a caregiver sees only linked patients; the admin sees everyone', async () => {
    const rahul = await caregiverToken('+910000000001', '1234');
    const me = await call('/api/me', { token: rahul });
    expect(me.body.patients.map((p: { name: string }) => p.name)).toEqual(['Kamla Devi']);
    expect((await call(`/api/patients/${kamla}/dashboard`, { token: rahul })).status).toBe(200);
    expect((await call(`/api/patients/${ramesh}/dashboard`, { token: rahul })).status).toBe(403);
    const admin = await adminToken();
    expect((await call(`/api/patients/${ramesh}/dashboard`, { token: admin })).status).toBe(200);
  });

  it('a caregiver cannot edit another patient\'s medicine through their own patient id', async () => {
    const rahul = await caregiverToken('+910000000001', '1234');
    const rameshMed = db.prepare('SELECT id FROM medicines WHERE patient_id = ? LIMIT 1').get(ramesh) as { id: number };
    const r = await call(`/api/patients/${kamla}/medicines/${rameshMed.id}`, {
      method: 'PUT', token: rahul, body: { name: 'x', times: ['08:00'] },
    });
    expect(r.status).toBe(404);
  });
});

describe('admin manages patients, caregivers and links', () => {
  it('creates a patient and caregiver, links them, and the caregiver can then see her', async () => {
    const admin = await adminToken();
    const p = await call('/api/admin/patients', { token: admin, body: { name: 'Shanti Bai', age: 80, city: 'Indore' } });
    expect(p.status).toBe(200);
    expect(p.body.deviceCode).toMatch(/^[a-z2-9]{10}$/);
    const c = await call('/api/admin/caregivers', { token: admin, body: { name: 'Vikram', phone: '+91 00000 00009', pin: '4321' } });
    expect(c.status).toBe(200);
    expect((await call('/api/admin/caregivers', { token: admin, body: { name: 'Dup', phone: '+910000000009', pin: '4321' } })).status).toBe(400);
    await call('/api/admin/links', { token: admin, body: { patientId: p.body.id, caregiverId: c.body.id, relation: 'son', primary: true } });

    const vikram = await caregiverToken('+910000000009', '4321');
    const me = await call('/api/me', { token: vikram });
    expect(me.body.patients.map((x: { name: string }) => x.name)).toEqual(['Shanti Bai']);
    // Linking added him to her phone book, so "beta ko phone lagao" reaches him.
    const contacts = (await call(`/api/patients/${p.body.id}/dashboard`, { token: vikram })).body.contacts;
    expect(contacts[0]).toMatchObject({ name: 'Vikram', is_primary: true });
    expect(contacts[0].relation_aliases).toContain('beta');

    const overview = await call('/api/admin/overview', { token: admin });
    expect(overview.body.counts.patients).toBe(3);
    expect(overview.body.audit.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['patient.create', 'caregiver.create', 'link.add']),
    );
  });

  it('disabling a caregiver or resetting their PIN logs them out', async () => {
    const admin = await adminToken();
    const rahul = await caregiverToken('+910000000001', '1234');
    const rahulId = (db.prepare("SELECT id FROM caregivers WHERE name = 'Rahul'").get() as { id: number }).id;

    await call(`/api/admin/caregivers/${rahulId}/pin`, { token: admin, body: { pin: '8888' } });
    expect((await call('/api/me', { token: rahul })).status).toBe(401);
    expect((await call('/api/login', { body: { phone: '+910000000001', pin: '1234' } })).status).toBe(401);
    const again = await caregiverToken('+910000000001', '8888');
    expect(again).toBeTruthy();

    await call(`/api/admin/caregivers/${rahulId}/active`, { token: admin, body: { active: false } });
    expect((await call('/api/me', { token: again })).status).toBe(401);
    expect((await call('/api/login', { body: { phone: '+910000000001', pin: '8888' } })).body.error).toBe('account disabled');
  });

  it('disabling a patient blocks her phone, her caregivers and her reminders', async () => {
    const admin = await adminToken();
    const sunita = await caregiverToken('+910000000004', '5678');
    await call(`/api/admin/patients/${ramesh}/active`, { token: admin, body: { active: false } });
    expect((await call('/api/elder/state', { code: DEMO_CODES.ramesh })).status).toBe(403);
    expect((await call(`/api/patients/${ramesh}/dashboard`, { token: sunita })).status).toBe(403);
    tick(app.schedDeps);
    const reminded = db.prepare('SELECT COUNT(*) AS n FROM dose_events WHERE patient_id = ? AND reminded_at = ?').get(ramesh, at) as { n: number };
    expect(reminded.n).toBe(0);
  });

  it('a new elder link replaces the old one', async () => {
    const admin = await adminToken();
    const r = await call(`/api/admin/patients/${kamla}/regenerate-code`, { token: admin, body: {} });
    expect((await call('/api/elder/state', { code: DEMO_CODES.kamla })).status).toBe(404);
    expect((await call('/api/elder/state', { code: r.body.deviceCode })).status).toBe(200);
  });

  it('deleting a patient needs her name typed, then removes all her data', async () => {
    const admin = await adminToken();
    expect((await call(`/api/admin/patients/${ramesh}`, { method: 'DELETE', token: admin, body: { confirmName: 'Ramesh' } })).status).toBe(400);
    expect((await call(`/api/admin/patients/${ramesh}`, { method: 'DELETE', token: admin, body: { confirmName: 'Ramesh Kumar' } })).status).toBe(200);
    const left = db.prepare('SELECT COUNT(*) AS n FROM dose_events WHERE patient_id = ?').get(ramesh) as { n: number };
    expect(left.n).toBe(0);
  });
});

describe('elder devices are isolated', () => {
  it('each phone logs to its own patient only', async () => {
    db.prepare("INSERT INTO patient_settings (patient_id, key, value) VALUES (?, 'consent', 'given')").run(kamla);
    const before = db.prepare("SELECT COUNT(*) AS n FROM dose_events WHERE patient_id = ? AND status = 'taken'").get(kamla) as { n: number };
    const r = await call('/api/interact', { code: DEMO_CODES.ramesh, body: { texts: ['sugar ki goli kha li'] } });
    expect(r.body.intent).toBe('log_dose');
    const after = db.prepare("SELECT COUNT(*) AS n FROM dose_events WHERE patient_id = ? AND status = 'taken'").get(kamla) as { n: number };
    expect(after.n).toBe(before.n);
    const rameshSugar = db.prepare(`SELECT d.status FROM dose_events d JOIN medicines m ON m.id = d.medicine_id
      WHERE d.patient_id = ? AND m.name = 'Sugar tablet' AND d.scheduled_at = ?`).get(ramesh, at + 30 * MINUTE) as { status: string };
    expect(rameshSugar.status).toBe('taken');
  });

  it('an unknown device code is refused when demo mode is off', async () => {
    expect((await call('/api/elder/state', { code: 'nope' })).status).toBe(404);
    expect((await call('/api/elder/state')).status).toBe(404);
  });
});
