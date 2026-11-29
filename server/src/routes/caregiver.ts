/**
 * Caregiver routes: login, and everything under /api/patients/:pid/ that a
 * dashboard needs. Admins can use these too, for any patient.
 */
import { Router } from 'express';
import * as repo from '../db/repo.ts';
import { seed } from '../db/seed.ts';
import { verifyPin } from '../auth.ts';
import { OffsetClock } from '../clock.ts';
import { caregiverChannel } from '../sse.ts';
import { tick, tickPatient } from '../scheduler.ts';
import { buildDashboard, buildReport } from '../dashboard.ts';
import { DAY, MINUTE, isValidTime, istDayStart, normalizeTime } from '../time.ts';
import {
  actor, parsePhone, patientId, requireLogin, requirePatientAccess, session, strList, type AppCtx,
} from '../context.ts';

export function caregiverRoutes(ctx: AppCtx): Router {
  const r = Router();
  const { db, config, clock, bus, sessions, limiter } = ctx;
  const login = requireLogin(ctx);
  const access = requirePatientAccess(ctx);
  const P = '/api/patients/:pid';

  r.post('/api/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (limiter.blocked(ip)) return res.status(429).json({ error: 'too many tries, wait 15 minutes' });
    const c = repo.getCaregiverLogin(db, String(req.body?.phone ?? ''));
    const ok = !!c && c.active && verifyPin(String(req.body?.pin ?? ''), c.pin_hash);
    if (!ok || !c) {
      limiter.fail(ip);
      return res.status(401).json({ error: c && !c.active ? 'account disabled' : 'wrong phone number or PIN' });
    }
    limiter.succeed(ip);
    db.prepare('UPDATE caregivers SET last_login_at = ? WHERE id = ?').run(clock.now(), c.id);
    res.json({ token: sessions.create({ role: 'caregiver', caregiverId: c.id, name: c.name }), role: 'caregiver' });
  });

  r.post('/api/logout', (req, res) => {
    const t = req.headers.authorization?.replace(/^Bearer /, '');
    if (t) sessions.revoke(t);
    res.json({ ok: true });
  });

  r.get('/api/me', login, (_req, res) => {
    const s = session(res);
    if (s.role === 'admin') {
      return res.json({
        role: 'admin', name: 'Admin', demoMode: config.demoMode,
        patients: repo.listPatients(db).map((p) => ({ id: p.id, name: p.name, relation: '', active: p.active })),
      });
    }
    res.json({
      role: 'caregiver', name: s.name, demoMode: config.demoMode,
      patients: repo.linksOfCaregiver(db, s.caregiverId).map((l) => ({
        id: l.patient_id, name: l.name, relation: l.relation, active: repo.getPatient(db, l.patient_id)?.active ?? false,
      })),
    });
  });

  r.get(`${P}/dashboard`, login, access, (_req, res) => {
    const pid = patientId(res);
    res.json(buildDashboard(db, pid, clock.now(), {
      demoMode: config.demoMode,
      clockOffsetMs: clock instanceof OffsetClock ? clock.offsetMs : 0,
      llm: ctx.llm.name,
      elderConnected: bus.count(`elder:${pid}`) > 0,
      viewer: session(res).role,
    }));
  });

  r.get(`${P}/events`, login, access, (_req, res) => {
    bus.attach(caregiverChannel(patientId(res)), res);
  });

  r.get(`${P}/report`, login, access, (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days ?? 30)));
    res.json(buildReport(db, patientId(res), clock.now(), days));
  });

  r.post(`${P}/alerts/:id/ack`, login, access, (req, res) => {
    const ok = ctx.assistantFor(patientId(res)).acknowledge(Number(req.params.id), actor(res));
    if (ok) repo.audit(db, actor(res), 'alert.ack', `alert ${req.params.id}`, '', clock.now());
    res.json({ ok });
  });

  r.post(`${P}/messages`, login, access, (req, res) => {
    const body = String(req.body?.body ?? '').trim().slice(0, 300);
    if (!body) return res.status(400).json({ error: 'message is empty' });
    const s = session(res);
    ctx.assistantFor(patientId(res)).deliverMessage(s.role === 'admin' ? 'Admin' : s.name, body);
    res.json({ ok: true });
  });

  // --- Medicines -----------------------------------------------------------
  const ownMedicine = (pid: number, id: number) => {
    const m = repo.getMedicine(db, id);
    return m && m.patient_id === pid ? m : undefined;
  };

  r.post(`${P}/medicines`, login, access, (req, res) => {
    const m = parseMedicine(req.body);
    if ('error' in m) return res.status(400).json(m);
    const pid = patientId(res);
    const id = repo.insertMedicine(db, pid, m, clock.now());
    tickPatient(ctx.schedDeps, pid);
    repo.audit(db, actor(res), 'medicine.add', `patient ${pid}`, `${m.name} at ${m.times.join(', ')}`, clock.now());
    bus.changed(pid, 'medicine');
    res.json({ id });
  });

  r.put(`${P}/medicines/:id`, login, access, (req, res) => {
    const pid = patientId(res);
    const id = Number(req.params.id);
    if (!ownMedicine(pid, id)) return res.status(404).json({ error: 'not found' });
    const m = parseMedicine(req.body);
    if ('error' in m) return res.status(400).json(m);
    repo.updateMedicine(db, id, m, clock.now());
    tickPatient(ctx.schedDeps, pid);
    repo.audit(db, actor(res), 'medicine.edit', `patient ${pid}`, `${m.name} at ${m.times.join(', ')}`, clock.now());
    bus.changed(pid, 'medicine');
    res.json({ ok: true });
  });

  r.delete(`${P}/medicines/:id`, login, access, (req, res) => {
    const pid = patientId(res);
    const m = ownMedicine(pid, Number(req.params.id));
    if (!m) return res.status(404).json({ error: 'not found' });
    repo.deactivateMedicine(db, m.id, clock.now());
    repo.audit(db, actor(res), 'medicine.remove', `patient ${pid}`, m.name, clock.now());
    bus.changed(pid, 'medicine');
    res.json({ ok: true });
  });

  // --- Contacts --------------------------------------------------------------
  const ownContact = (pid: number, id: number) => {
    const c = repo.getContact(db, id);
    return c && c.patient_id === pid ? c : undefined;
  };

  r.post(`${P}/contacts`, login, access, (req, res) => {
    const c = parseContact(req.body);
    if ('error' in c) return res.status(400).json(c);
    const pid = patientId(res);
    const id = repo.insertContact(db, pid, c);
    repo.audit(db, actor(res), 'contact.add', `patient ${pid}`, c.name, clock.now());
    bus.changed(pid, 'contact');
    res.json({ id });
  });

  r.put(`${P}/contacts/:id`, login, access, (req, res) => {
    const pid = patientId(res);
    const id = Number(req.params.id);
    if (!ownContact(pid, id)) return res.status(404).json({ error: 'not found' });
    const c = parseContact(req.body);
    if ('error' in c) return res.status(400).json(c);
    db.prepare('UPDATE contacts SET name = ?, relation_aliases = ?, phone = ? WHERE id = ?')
      .run(c.name, JSON.stringify(c.relation_aliases), c.phone, id);
    if (c.is_primary) repo.setPrimaryContact(db, pid, id);
    repo.audit(db, actor(res), 'contact.edit', `patient ${pid}`, c.name, clock.now());
    bus.changed(pid, 'contact');
    res.json({ ok: true });
  });

  r.delete(`${P}/contacts/:id`, login, access, (req, res) => {
    const pid = patientId(res);
    const c = ownContact(pid, Number(req.params.id));
    if (!c) return res.status(404).json({ error: 'not found' });
    if (repo.listContacts(db, pid).length <= 1) return res.status(400).json({ error: 'keep at least one contact' });
    db.prepare('DELETE FROM contacts WHERE id = ?').run(c.id);
    if (c.is_primary) {
      const next = repo.listContacts(db, pid)[0];
      if (next) repo.setPrimaryContact(db, pid, next.id);
    }
    repo.audit(db, actor(res), 'contact.remove', `patient ${pid}`, c.name, clock.now());
    bus.changed(pid, 'contact');
    res.json({ ok: true });
  });

  // --- Demo controls (DEMO_MODE=1) -------------------------------------------
  if (config.demoMode) {
    r.post(`${P}/demo/reminder`, login, access, (req, res) => {
      // Move the next pending dose (optionally of one medicine) to "now" and fire its reminder.
      const pid = patientId(res);
      const now = clock.now();
      const medicineId = req.body?.medicineId ? Number(req.body.medicineId) : null;
      const day = istDayStart(now);
      const next = repo.dosesBetween(db, pid, day, day + 2 * DAY)
        .filter((d) => d.status === 'pending' && (!medicineId || d.medicine_id === medicineId))
        .sort((a, b) => Math.abs(a.scheduled_at - now) - Math.abs(b.scheduled_at - now))[0];
      if (!next) return res.status(404).json({ error: 'no pending dose' });
      db.prepare('UPDATE dose_events SET scheduled_at = ?, reminded_at = NULL, re_reminded_at = NULL, snoozed_until = NULL WHERE id = ?')
        .run(now, next.id);
      tickPatient(ctx.schedDeps, pid);
      res.json({ ok: true, doseId: next.id });
    });

    r.post(`${P}/demo/mood`, login, access, (_req, res) => {
      const pid = patientId(res);
      ctx.assistantFor(pid).askMood();
      res.json({ ok: true, elderConnected: bus.count(`elder:${pid}`) > 0 });
    });

    // The demo clock is shared by every patient.
    r.post('/api/demo/advance', login, (req, res) => {
      const minutes = Math.min(24 * 60, Math.max(1, Number(req.body?.minutes ?? 30)));
      if (!(clock instanceof OffsetClock)) return res.status(400).json({ error: 'clock is fixed' });
      clock.advance(minutes * MINUTE);
      tick(ctx.schedDeps);
      for (const p of repo.listPatients(db)) bus.changed(p.id, 'clock');
      res.json({ ok: true, offsetMs: clock.offsetMs });
    });

    // Wipes everyone's data, so only the admin may do it.
    r.post('/api/demo/reset', login, (_req, res) => {
      if (session(res).role !== 'admin') return res.status(403).json({ error: 'only the admin can reset demo data' });
      const before = repo.listPatients(db);
      if (clock instanceof OffsetClock) clock.reset();
      seed(db, clock.now(), config.caregiverPin);
      for (const p of before) {
        ctx.dropAssistant(p.id);
        bus.send(`elder:${p.id}`, 'reload', {});
        bus.changed(p.id, 'reset');
      }
      bus.adminChanged('reset');
      res.json({ ok: true });
    });
  }

  return r;
}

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
  const phone = parsePhone(o.phone);
  if (!name || !phone) return { error: 'name and a phone number are required' };
  return { name: name.slice(0, 40), phone, relation_aliases: strList(o.relation_aliases), is_primary: Boolean(o.is_primary) };
}
