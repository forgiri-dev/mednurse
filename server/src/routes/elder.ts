/**
 * Routes used by the elder's phone. The phone is identified by its device code
 * (the secret part of /elder/<code>), sent as the X-Device-Code header or ?code=.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import * as repo from '../db/repo.ts';
import { elderChannel } from '../sse.ts';
import { parseLocation, type AppCtx } from '../context.ts';

export function elderRoutes(ctx: AppCtx): Router {
  const r = Router();
  const { db, bus, config } = ctx;

  const requireDevice = (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers['x-device-code'];
    const code = typeof header === 'string' ? header : typeof req.query.code === 'string' ? req.query.code : '';
    let patient = code ? repo.getPatientByCode(db, code) : undefined;
    // Demo convenience: plain /elder opens the first patient.
    if (!code && config.demoMode) patient = repo.listPatients(db, true)[0];
    if (!patient) return res.status(404).json({ error: 'unknown device' });
    if (!patient.active) return res.status(403).json({ error: 'disabled' });
    res.locals.patientId = patient.id;
    res.locals.deviceCode = patient.device_code;
    next();
  };

  r.get('/api/elder/state', requireDevice, (_req, res) => {
    const pid = res.locals.patientId as number;
    const patient = repo.getPatient(db, pid)!;
    const contacts = repo.listContacts(db, pid);
    const assistant = ctx.assistantFor(pid);
    res.json({
      deviceCode: res.locals.deviceCode,
      elderName: repo.callName(patient),
      caregiverName: contacts[0]?.name ?? repo.linksOfPatient(db, pid)[0]?.name ?? '',
      consent: repo.getPatientSetting(db, pid, 'consent'),
      primary: contacts[0] ? { name: contacts[0].name, phone: contacts[0].phone } : null,
      // Cached by the app so calling family and emergency work offline.
      vocab: repo.getVocab(db, pid),
      contacts: contacts.map((c) => ({ id: c.id, name: c.name, phone: c.phone })),
      pendingPrompt: assistant.pendingPrompt(),
    });
  });

  r.post('/api/interact', requireDevice, async (req, res) => {
    const assistant = ctx.assistantFor(res.locals.patientId as number);
    const body = req.body ?? {};
    if (body.event === 'start') return res.json(assistant.start());
    const texts = Array.isArray(body.texts) ? body.texts.filter((t: unknown) => typeof t === 'string').slice(0, 5) : [];
    res.json(await assistant.interact(texts));
  });

  r.post('/api/emergency', requireDevice, (req, res) => {
    const assistant = ctx.assistantFor(res.locals.patientId as number);
    const text = typeof req.body?.text === 'string' ? req.body.text : 'emergency';
    res.json(assistant.emergency(text, parseLocation(req.body?.location), 'client'));
  });

  r.post('/api/emergency/:id/location', requireDevice, (req, res) => {
    const loc = parseLocation(req.body);
    if (!loc) return res.status(400).json({ error: 'lat/lng required' });
    res.json({ ok: ctx.assistantFor(res.locals.patientId as number).addEmergencyLocation(Number(req.params.id), loc) });
  });

  r.get('/api/events/elder', requireDevice, (_req, res) => {
    bus.attach(elderChannel(res.locals.patientId as number), res);
  });

  return r;
}
