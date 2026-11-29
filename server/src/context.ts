/** Shared server context and the auth helpers every route file uses. */
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db/db.ts';
import * as repo from './db/repo.ts';
import type { Clock } from './clock.ts';
import type { EventBus } from './sse.ts';
import type { Services } from './services/index.ts';
import type { LlmProvider } from './intent/llm.ts';
import type { Config } from './config.ts';
import type { Assistant } from './assistant.ts';
import type { SchedulerDeps } from './scheduler.ts';
import { actorOf, type LoginLimiter, type Session, type Sessions } from './auth.ts';

export interface AppCtx {
  db: DB;
  config: Config;
  clock: Clock;
  bus: EventBus;
  services: Services;
  llm: LlmProvider;
  sessions: Sessions;
  limiter: LoginLimiter;
  schedDeps: SchedulerDeps;
  assistantFor(patientId: number): Assistant;
  dropAssistant(patientId: number): void;
}

export function tokenOf(req: Request): string | undefined {
  const header = req.headers.authorization?.replace(/^Bearer /, '');
  if (header) return header;
  return typeof req.query.token === 'string' ? req.query.token : undefined;
}

export function session(res: Response): Session {
  return res.locals.session as Session;
}

export function actor(res: Response): string {
  return actorOf(session(res));
}

/** Any logged-in user (admin or caregiver). */
export const requireLogin = (ctx: AppCtx) => (req: Request, res: Response, next: NextFunction) => {
  const s = ctx.sessions.get(tokenOf(req));
  if (!s) return res.status(401).json({ error: 'login required' });
  if (s.role === 'caregiver' && !repo.getCaregiver(ctx.db, s.caregiverId)?.active) {
    return res.status(401).json({ error: 'account disabled' });
  }
  res.locals.session = s;
  next();
};

export const requireAdmin = (ctx: AppCtx) => (req: Request, res: Response, next: NextFunction) => {
  const s = ctx.sessions.get(tokenOf(req));
  if (!s || s.role !== 'admin') return res.status(401).json({ error: 'admin login required' });
  res.locals.session = s;
  next();
};

/**
 * For /api/patients/:pid/... routes. Admins see every patient; a caregiver sees only
 * the patients linked to them, and only while the patient is active.
 */
export const requirePatientAccess = (ctx: AppCtx) => (req: Request, res: Response, next: NextFunction) => {
  const s = res.locals.session as Session | undefined;
  const pid = Number(req.params.pid);
  const patient = Number.isInteger(pid) ? repo.getPatient(ctx.db, pid) : undefined;
  if (!s || !patient) return res.status(404).json({ error: 'patient not found' });
  if (s.role === 'caregiver') {
    if (!repo.isLinked(ctx.db, pid, s.caregiverId)) return res.status(403).json({ error: 'not your patient' });
    if (!patient.active) return res.status(403).json({ error: 'this patient has been disabled by the admin' });
  }
  res.locals.patientId = pid;
  next();
};

export function patientId(res: Response): number {
  return res.locals.patientId as number;
}

// --- Input validation ---------------------------------------------------------

export const strList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((x) => String(x).trim()).filter(Boolean).slice(0, 10);

export function parsePhone(v: unknown): string | null {
  const phone = String(v ?? '').trim();
  return /^\+?[0-9 -]{6,16}$/.test(phone) ? phone : null;
}

export function parseLocation(v: unknown) {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const accuracy = Number.isFinite(Number(o.accuracy)) ? Number(o.accuracy) : null;
  return { lat, lng, accuracy };
}
