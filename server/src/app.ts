/** Wires the database, clock, services, assistant, scheduler and HTTP routes together. */
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DB } from './db/db.ts';
import { getSetting } from './db/db.ts';
import * as repo from './db/repo.ts';
import { seed } from './db/seed.ts';
import { OffsetClock, type Clock } from './clock.ts';
import { EventBus } from './sse.ts';
import { createServices, type Services } from './services/index.ts';
import { GeminiProvider, NoLlm, type LlmProvider } from './intent/llm.ts';
import { Assistant } from './assistant.ts';
import { startScheduler, tick } from './scheduler.ts';
import { buildDashboard, buildReport } from './dashboard.ts';
import type { Config } from './config.ts';
import { MINUTE, isValidTime, normalizeTime, istDayStart, DAY } from './time.ts';

export interface AppDeps {
  db: DB;
  config: Config;
  clock?: Clock;
  services?: Services;
  llm?: LlmProvider;
  /** Set false in tests to drive the scheduler by hand. */
  runScheduler?: boolean;
}

export function createApp(deps: AppDeps) {
  const { db, config } = deps;
  const clock = deps.clock ?? new OffsetClock();
  const bus = new EventBus();
  const services = deps.services ?? createServices(db, clock);
  const elderName = repo.getElder(db) ? repo.callName(repo.getElder(db)) : 'Kamla';
  const llm = deps.llm ?? (config.llmProvider === 'gemini'
    ? new GeminiProvider(config.geminiApiKey, config.geminiModel, elderName)
    : new NoLlm());
  const assistant = new Assistant({ db, clock, bus, services, llm, config });
  const schedDeps = { db, clock, bus, assistant, services, moodCheckinTime: config.moodCheckinTime };
  const stopScheduler = deps.runScheduler === false ? () => {} : startScheduler(schedDeps);
  bus.onElderPresence = (n) => {
    if (n > 0) setImmediateSafe(() => tick(schedDeps));
  };

  const app = express();
  // Behind Render's (or any) proxy, use the client IP from X-Forwarded-For for rate limiting.
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50kb' }));

  // --- Caregiver demo auth -------------------------------------------------
  // Production would need real accounts, hashed credentials and HTTPS-only cookies (see LIMITATIONS.md).
  const tokens = new Set<string>();
  const requireCaregiver = (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization?.replace(/^Bearer /, '');
    const token = header ?? (typeof req.query.token === 'string' ? req.query.token : '');
    if (token && tokens.has(token)) return next();
    res.status(401).json({ error: 'login required' });
  };

  // A short PIN on a public URL can be guessed, so allow 5 wrong tries per IP per 15 minutes.
  const failures = new Map<string, { count: number; until: number }>();
  app.post('/api/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    const f = failures.get(ip);
    if (f && f.until > now && f.count >= 5) return res.status(429).json({ error: 'too many tries, wait 15 minutes' });
    if (String(req.body?.pin ?? '') !== config.caregiverPin) {
      const next = f && f.until > now ? { count: f.count + 1, until: f.until } : { count: 1, until: now + 15 * MINUTE };
      failures.set(ip, next);
      return res.status(401).json({ error: 'wrong PIN' });
    }
    failures.delete(ip);
    const token = randomBytes(18).toString('base64url');
    tokens.add(token);
    res.json({ token });
  });

  // defaultPin lets the login page show the demo PIN hint only while the PIN is still the default.
  app.get('/api/health', (_req, res) => res.json({
    ok: true, llm: llm.name, now: clock.now(), defaultPin: config.caregiverPin === '1234',
  }));

  // --- Elder app ------------------------------------------------------------
  app.get('/api/elder/state', (_req, res) => {
    const elder = repo.getElder(db);
    const contacts = repo.listContacts(db);
    res.json({
      elderName: repo.callName(elder),
      caregiverName: repo.getCaregiver(db).name,
      consent: getSetting(db, 'consent'),
      primary: contacts[0] ? { name: contacts[0].name, phone: contacts[0].phone } : null,
      // Cached by the app so calling family and emergency work offline.
      vocab: repo.getVocab(db),
      contacts: contacts.map((c) => ({ id: c.id, name: c.name, phone: c.phone })),
      pendingPrompt: assistant.pendingPrompt(),
    });
  });

  app.post('/api/interact', async (req, res) => {
    const body = req.body ?? {};
    if (body.event === 'start') return res.json(assistant.start());
    const texts = Array.isArray(body.texts) ? body.texts.filter((t: unknown) => typeof t === 'string').slice(0, 5) : [];
    res.json(await assistant.interact(texts));
  });

  app.post('/api/emergency', (req, res) => {
    const loc = parseLocation(req.body?.location);
    const text = typeof req.body?.text === 'string' ? req.body.text : 'emergency';
    res.json(assistant.emergency(text, loc, 'client'));
  });

  app.post('/api/emergency/:id/location', (req, res) => {
    const loc = parseLocation(req.body);
    if (!loc) return res.status(400).json({ error: 'lat/lng required' });
    res.json({ ok: assistant.addEmergencyLocation(Number(req.params.id), loc) });
  });

  app.get('/api/events/elder', (_req, res) => {
    bus.attach('elder', res);
  });

  // --- Caregiver dashboard --------------------------------------------------
  app.get('/api/events/caregiver', requireCaregiver, (_req, res) => {
    bus.attach('caregiver', res);
  });

  app.get('/api/dashboard', requireCaregiver, (_req, res) => {
    res.json({
      ...buildDashboard(db, clock.now(), {
        demoMode: config.demoMode, clockOffsetMs: clock instanceof OffsetClock ? clock.offsetMs : 0, llm: llm.name,
      }),
      elderConnected: bus.count('elder') > 0,
    });
  });

  app.get('/api/report', requireCaregiver, (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30)));
    res.json(buildReport(db, clock.now(), days));
  });

  app.post('/api/alerts/:id/ack', requireCaregiver, (req, res) => {
    res.json({ ok: assistant.acknowledge(Number(req.params.id)) });
  });

  app.post('/api/messages', requireCaregiver, (req, res) => {
    const body = String(req.body?.body ?? '').trim().slice(0, 300);
    if (!body) return res.status(400).json({ error: 'message is empty' });
    assistant.deliverMessage(repo.getCaregiver(db).name, body);
    res.json({ ok: true });
  });

  app.post('/api/medicines', requireCaregiver, (req, res) => {
    const m = parseMedicine(req.body);
    if ('error' in m) return res.status(400).json(m);
    const id = repo.insertMedicine(db, m, clock.now());
    tick(schedDeps);
    bus.changed('medicine');
    res.json({ id });
  });

  app.put('/api/medicines/:id', requireCaregiver, (req, res) => {
    const id = Number(req.params.id);
    if (!repo.getMedicine(db, id)) return res.status(404).json({ error: 'not found' });
    const m = parseMedicine(req.body);
    if ('error' in m) return res.status(400).json(m);
    repo.updateMedicine(db, id, m, clock.now());
    tick(schedDeps);
    bus.changed('medicine');
    res.json({ ok: true });
  });

  app.delete('/api/medicines/:id', requireCaregiver, (req, res) => {
    repo.deactivateMedicine(db, Number(req.params.id), clock.now());
    bus.changed('medicine');
    res.json({ ok: true });
  });

  app.post('/api/contacts', requireCaregiver, (req, res) => {
    const c = parseContact(req.body);
    if ('error' in c) return res.status(400).json(c);
    const r = db.prepare('INSERT INTO contacts (name, relation_aliases, phone, is_primary) VALUES (?, ?, ?, ?)')
      .run(c.name, JSON.stringify(c.relation_aliases), c.phone, c.is_primary ? 1 : 0);
    if (c.is_primary) setPrimary(db, Number(r.lastInsertRowid));
    bus.changed('contact');
    res.json({ id: Number(r.lastInsertRowid) });
  });

  app.put('/api/contacts/:id', requireCaregiver, (req, res) => {
    const id = Number(req.params.id);
    const c = parseContact(req.body);
    if ('error' in c) return res.status(400).json(c);
    db.prepare('UPDATE contacts SET name = ?, relation_aliases = ?, phone = ? WHERE id = ?')
      .run(c.name, JSON.stringify(c.relation_aliases), c.phone, id);
    if (c.is_primary) setPrimary(db, id);
    bus.changed('contact');
    res.json({ ok: true });
  });

  app.delete('/api/contacts/:id', requireCaregiver, (req, res) => {
    const id = Number(req.params.id);
    if (repo.listContacts(db).length <= 1) return res.status(400).json({ error: 'keep at least one contact' });
    const wasPrimary = repo.getContact(db, id)?.is_primary;
    db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    if (wasPrimary) {
      const next = repo.listContacts(db)[0];
      if (next) setPrimary(db, next.id);
    }
    bus.changed('contact');
    res.json({ ok: true });
  });

  // --- Demo controls (DEMO_MODE=1) -------------------------------------------
  if (config.demoMode) {
    app.post('/api/demo/reminder', requireCaregiver, (req, res) => {
      // Move the next pending dose (optionally of one medicine) to "now" and fire its reminder.
      const now = clock.now();
      const medicineId = req.body?.medicineId ? Number(req.body.medicineId) : null;
      const day = istDayStart(now);
      const next = repo.dosesBetween(db, day, day + 2 * DAY)
        .filter((d) => d.status === 'pending' && (!medicineId || d.medicine_id === medicineId))
        .sort((a, b) => Math.abs(a.scheduled_at - now) - Math.abs(b.scheduled_at - now))[0];
      if (!next) return res.status(404).json({ error: 'no pending dose' });
      db.prepare('UPDATE dose_events SET scheduled_at = ?, reminded_at = NULL, re_reminded_at = NULL, snoozed_until = NULL WHERE id = ?')
        .run(now, next.id);
      tick(schedDeps);
      res.json({ ok: true, doseId: next.id });
    });

    app.post('/api/demo/advance', requireCaregiver, (req, res) => {
      const minutes = Math.min(24 * 60, Math.max(1, Number(req.body?.minutes ?? 30)));
      if (!(clock instanceof OffsetClock)) return res.status(400).json({ error: 'clock is fixed' });
      clock.advance(minutes * MINUTE);
      tick(schedDeps);
      bus.changed('clock');
      res.json({ ok: true, offsetMs: clock.offsetMs });
    });

    app.post('/api/demo/mood', requireCaregiver, (_req, res) => {
      assistant.askMood();
      res.json({ ok: true, elderConnected: bus.count('elder') > 0 });
    });

    app.post('/api/demo/reset', requireCaregiver, (_req, res) => {
      if (clock instanceof OffsetClock) clock.reset();
      seed(db, clock.now());
      assistant.awaiting = null;
      bus.send('elder', 'reload', {});
      bus.changed('reset');
      res.json({ ok: true });
    });
  }

  // --- Built client (production) ---------------------------------------------
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.sendFile(`${dist}/index.html`);
    });
  }

  return { app, assistant, bus, clock, schedDeps, stopScheduler };
}

function setImmediateSafe(fn: () => void) {
  setTimeout(() => {
    try { fn(); } catch (err) { console.error(err); }
  }, 300);
}

function setPrimary(db: DB, id: number) {
  db.prepare('UPDATE contacts SET is_primary = CASE WHEN id = ? THEN 1 ELSE 0 END').run(id);
}

function parseLocation(v: unknown) {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const accuracy = Number.isFinite(Number(o.accuracy)) ? Number(o.accuracy) : null;
  return { lat, lng, accuracy };
}

const strList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((x) => String(x).trim()).filter(Boolean).slice(0, 10);

function parseMedicine(body: unknown): repo.MedicineInput | { error: string } {
  const o = (body ?? {}) as Record<string, unknown>;
  const name = String(o.name ?? '').trim();
  if (!name) return { error: 'name is required' };
  const times = strList(o.times);
  if (!times.length || !times.every(isValidTime)) return { error: 'times must be like 08:00, 20:00' };
  return {
    name: name.slice(0, 60),
    nicknames: strList(o.nicknames).map((n) => n.slice(0, 40)),
    dose: String(o.dose ?? '').trim().slice(0, 80),
    times: [...new Set(times.map(normalizeTime))].sort(),
  };
}

function parseContact(body: unknown) {
  const o = (body ?? {}) as Record<string, unknown>;
  const name = String(o.name ?? '').trim();
  const phone = String(o.phone ?? '').trim();
  if (!name || !/^\+?[0-9 -]{6,16}$/.test(phone)) return { error: 'name and a phone number are required' };
  return { name: name.slice(0, 40), phone, relation_aliases: strList(o.relation_aliases), is_primary: Boolean(o.is_primary) };
}
