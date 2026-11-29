/**
 * Admin routes: manage every patient, caregiver and the links between them.
 * Every change is written to the audit log.
 */
import { Router } from 'express';
import * as repo from '../db/repo.ts';
import { tx } from '../db/db.ts';
import { hashPin, isValidPin } from '../auth.ts';
import { ADMIN_CHANNEL, elderChannel } from '../sse.ts';
import { tickPatient } from '../scheduler.ts';
import { buildAdminOverview } from '../dashboard.ts';
import { actor, parsePhone, requireAdmin, type AppCtx } from '../context.ts';

export function adminRoutes(ctx: AppCtx): Router {
  const r = Router();
  const { db, config, clock, bus, sessions, limiter } = ctx;
  const admin = requireAdmin(ctx);
  const log = (res: Parameters<typeof actor>[0], action: string, target: string, detail = '') =>
    repo.audit(db, actor(res), action, target, detail, clock.now());

  r.post('/api/admin/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (!config.adminPin) return res.status(503).json({ error: 'admin panel is locked: set ADMIN_PIN on the server' });
    if (limiter.blocked(ip)) return res.status(429).json({ error: 'too many tries, wait 15 minutes' });
    if (String(req.body?.pin ?? '') !== config.adminPin) {
      limiter.fail(ip);
      return res.status(401).json({ error: 'wrong admin PIN' });
    }
    limiter.succeed(ip);
    repo.audit(db, 'admin', 'admin.login', '', ip, clock.now());
    res.json({ token: sessions.create({ role: 'admin' }), role: 'admin' });
  });

  r.get('/api/admin/overview', admin, (_req, res) => {
    res.json({
      ...buildAdminOverview(db, clock.now(), (pid) => bus.count(elderChannel(pid)) > 0),
      demoMode: config.demoMode,
    });
  });

  r.get('/api/admin/events', admin, (_req, res) => {
    bus.attach(ADMIN_CHANNEL, res);
  });

  r.post('/api/admin/alerts/:id/ack', admin, (req, res) => {
    const alert = repo.getAlert(db, Number(req.params.id));
    if (!alert) return res.status(404).json({ error: 'not found' });
    const ok = ctx.assistantFor(alert.patient_id).acknowledge(alert.id, 'admin');
    if (ok) log(res, 'alert.ack', `patient ${alert.patient_id}`, `${alert.type} #${alert.id}`);
    res.json({ ok });
  });

  // --- Patients ----------------------------------------------------------------
  const patientOr404 = (id: number) => repo.getPatient(db, id);

  r.post('/api/admin/patients', admin, (req, res) => {
    const p = parsePatient(req.body);
    if ('error' in p) return res.status(400).json(p);
    const caregiverId = req.body?.caregiverId ? Number(req.body.caregiverId) : null;
    const caregiver = caregiverId ? repo.getCaregiver(db, caregiverId) : undefined;
    if (caregiverId && !caregiver) return res.status(400).json({ error: 'caregiver not found' });
    const relation = String(req.body?.relation ?? '').trim().slice(0, 30);
    const id = tx(db, () => {
      const pid = repo.insertPatient(db, p, clock.now());
      if (caregiver) linkWithContact(pid, caregiver, relation, true);
      return pid;
    });
    log(res, 'patient.create', `patient ${id}`, p.name);
    bus.adminChanged('patient');
    res.json({ id, deviceCode: repo.getPatient(db, id)!.device_code });
  });

  r.put('/api/admin/patients/:id', admin, (req, res) => {
    const id = Number(req.params.id);
    if (!patientOr404(id)) return res.status(404).json({ error: 'not found' });
    const p = parsePatient(req.body);
    if ('error' in p) return res.status(400).json(p);
    repo.updatePatient(db, id, p);
    log(res, 'patient.edit', `patient ${id}`, `${p.name}, ${p.age ?? '?'}, ${p.city ?? ''}`);
    bus.changed(id, 'patient');
    res.json({ ok: true });
  });

  r.post('/api/admin/patients/:id/active', admin, (req, res) => {
    const id = Number(req.params.id);
    const p = patientOr404(id);
    if (!p) return res.status(404).json({ error: 'not found' });
    const active = Boolean(req.body?.active);
    db.prepare('UPDATE patients SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
    if (active) {
      tickPatient(ctx.schedDeps, id);
    } else {
      // Stop reminders and disconnect her phone; it shows a "contact family" message.
      ctx.dropAssistant(id);
      bus.send(elderChannel(id), 'reload', {});
      bus.closeChannel(elderChannel(id));
    }
    log(res, active ? 'patient.enable' : 'patient.disable', `patient ${id}`, p.name);
    bus.changed(id, 'patient');
    res.json({ ok: true });
  });

  r.post('/api/admin/patients/:id/regenerate-code', admin, (req, res) => {
    const id = Number(req.params.id);
    const p = patientOr404(id);
    if (!p) return res.status(404).json({ error: 'not found' });
    const code = repo.newDeviceCode();
    db.prepare('UPDATE patients SET device_code = ? WHERE id = ?').run(code, id);
    // The old link stops working at once.
    bus.send(elderChannel(id), 'reload', {});
    bus.closeChannel(elderChannel(id));
    log(res, 'patient.new_link', `patient ${id}`, p.name);
    bus.changed(id, 'patient');
    res.json({ ok: true, deviceCode: code });
  });

  r.post('/api/admin/patients/:id/reset-consent', admin, (req, res) => {
    const id = Number(req.params.id);
    const p = patientOr404(id);
    if (!p) return res.status(404).json({ error: 'not found' });
    for (const k of ['consent', 'consent_text', 'consent_at']) repo.setPatientSetting(db, id, k, null);
    log(res, 'patient.reset_consent', `patient ${id}`, p.name);
    bus.changed(id, 'consent');
    res.json({ ok: true });
  });

  r.delete('/api/admin/patients/:id', admin, (req, res) => {
    const id = Number(req.params.id);
    const p = patientOr404(id);
    if (!p) return res.status(404).json({ error: 'not found' });
    // Deleting removes all of her history, so the caller must repeat her name.
    if (String(req.body?.confirmName ?? '') !== p.name) return res.status(400).json({ error: 'type the patient name to confirm' });
    ctx.dropAssistant(id);
    bus.send(elderChannel(id), 'reload', {});
    bus.closeChannel(elderChannel(id));
    db.prepare('DELETE FROM patients WHERE id = ?').run(id);
    log(res, 'patient.delete', `patient ${id}`, p.name);
    bus.adminChanged('patient');
    res.json({ ok: true });
  });

  // --- Caregivers --------------------------------------------------------------
  r.post('/api/admin/caregivers', admin, (req, res) => {
    const name = String(req.body?.name ?? '').trim().slice(0, 40);
    const phone = parsePhone(req.body?.phone);
    const pin = String(req.body?.pin ?? '');
    if (!name || !phone) return res.status(400).json({ error: 'name and a phone number are required' });
    if (!isValidPin(pin)) return res.status(400).json({ error: 'PIN must be 4 to 8 digits' });
    if (repo.getCaregiverLogin(db, phone)) return res.status(400).json({ error: 'a caregiver with this phone already exists' });
    const id = repo.insertCaregiver(db, { name, phone, pin_hash: hashPin(pin) }, clock.now());
    log(res, 'caregiver.create', `caregiver ${id}`, `${name} ${phone}`);
    bus.adminChanged('caregiver');
    res.json({ id });
  });

  r.put('/api/admin/caregivers/:id', admin, (req, res) => {
    const id = Number(req.params.id);
    if (!repo.getCaregiver(db, id)) return res.status(404).json({ error: 'not found' });
    const name = String(req.body?.name ?? '').trim().slice(0, 40);
    const phone = parsePhone(req.body?.phone);
    if (!name || !phone) return res.status(400).json({ error: 'name and a phone number are required' });
    const other = repo.getCaregiverLogin(db, phone);
    if (other && other.id !== id) return res.status(400).json({ error: 'another caregiver has this phone' });
    db.prepare('UPDATE caregivers SET name = ?, phone = ? WHERE id = ?').run(name, repo.normalizePhone(phone), id);
    log(res, 'caregiver.edit', `caregiver ${id}`, `${name} ${phone}`);
    bus.adminChanged('caregiver');
    res.json({ ok: true });
  });

  r.post('/api/admin/caregivers/:id/pin', admin, (req, res) => {
    const id = Number(req.params.id);
    const c = repo.getCaregiver(db, id);
    if (!c) return res.status(404).json({ error: 'not found' });
    const pin = String(req.body?.pin ?? '');
    if (!isValidPin(pin)) return res.status(400).json({ error: 'PIN must be 4 to 8 digits' });
    db.prepare('UPDATE caregivers SET pin_hash = ? WHERE id = ?').run(hashPin(pin), id);
    sessions.revokeCaregiver(id);
    log(res, 'caregiver.reset_pin', `caregiver ${id}`, c.name);
    res.json({ ok: true });
  });

  r.post('/api/admin/caregivers/:id/active', admin, (req, res) => {
    const id = Number(req.params.id);
    const c = repo.getCaregiver(db, id);
    if (!c) return res.status(404).json({ error: 'not found' });
    const active = Boolean(req.body?.active);
    db.prepare('UPDATE caregivers SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
    if (!active) sessions.revokeCaregiver(id);
    log(res, active ? 'caregiver.enable' : 'caregiver.disable', `caregiver ${id}`, c.name);
    bus.adminChanged('caregiver');
    res.json({ ok: true });
  });

  r.delete('/api/admin/caregivers/:id', admin, (req, res) => {
    const id = Number(req.params.id);
    const c = repo.getCaregiver(db, id);
    if (!c) return res.status(404).json({ error: 'not found' });
    sessions.revokeCaregiver(id);
    db.prepare('DELETE FROM caregivers WHERE id = ?').run(id);
    log(res, 'caregiver.delete', `caregiver ${id}`, c.name);
    bus.adminChanged('caregiver');
    res.json({ ok: true });
  });

  // --- Links -------------------------------------------------------------------
  /** Link a caregiver and, unless she already has their number, add them to her phone book. */
  const linkWithContact = (pid: number, c: repo.Caregiver, relation: string, primary: boolean) => {
    repo.linkCaregiver(db, pid, c.id, relation, clock.now());
    const existing = repo.listContacts(db, pid).find((x) => repo.normalizePhone(x.phone) === repo.normalizePhone(c.phone));
    if (existing) {
      if (primary) repo.setPrimaryContact(db, pid, existing.id);
    } else {
      const aliases = repo.aliasesForRelation(relation);
      repo.insertContact(db, pid, {
        name: c.name, phone: c.phone, relation_aliases: aliases,
        is_primary: primary || repo.listContacts(db, pid).length === 0,
      });
    }
  };

  r.post('/api/admin/links', admin, (req, res) => {
    const pid = Number(req.body?.patientId);
    const cid = Number(req.body?.caregiverId);
    const p = repo.getPatient(db, pid);
    const c = repo.getCaregiver(db, cid);
    if (!p || !c) return res.status(404).json({ error: 'patient or caregiver not found' });
    const relation = String(req.body?.relation ?? '').trim().slice(0, 30);
    tx(db, () => linkWithContact(pid, c, relation, Boolean(req.body?.primary)));
    log(res, 'link.add', `patient ${pid}`, `${c.name} (${relation || 'no relation'})${req.body?.primary ? ', primary' : ''}`);
    bus.changed(pid, 'link');
    res.json({ ok: true });
  });

  r.delete('/api/admin/links/:pid/:cid', admin, (req, res) => {
    const pid = Number(req.params.pid);
    const cid = Number(req.params.cid);
    const c = repo.getCaregiver(db, cid);
    repo.unlinkCaregiver(db, pid, cid);
    log(res, 'link.remove', `patient ${pid}`, c?.name ?? `caregiver ${cid}`);
    bus.changed(pid, 'link');
    res.json({ ok: true });
  });

  return r;
}

function parsePatient(body: unknown) {
  const o = (body ?? {}) as Record<string, unknown>;
  const name = String(o.name ?? '').trim().slice(0, 60);
  if (!name) return { error: 'name is required' };
  const ageNum = Number(o.age);
  const age = o.age === '' || o.age == null ? null : Number.isInteger(ageNum) && ageNum > 0 && ageNum < 130 ? ageNum : NaN;
  if (Number.isNaN(age)) return { error: 'age must be a whole number' };
  const city = String(o.city ?? '').trim().slice(0, 60) || null;
  return { name, age, city };
}
