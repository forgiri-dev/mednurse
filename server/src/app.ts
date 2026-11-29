/** Wires the database, clock, services, assistants, scheduler and HTTP routes together. */
import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DB } from './db/db.ts';
import { OffsetClock, type Clock } from './clock.ts';
import { EventBus } from './sse.ts';
import { createServices, type Services } from './services/index.ts';
import { GeminiProvider, NoLlm, type LlmProvider } from './intent/llm.ts';
import { Assistant } from './assistant.ts';
import { startScheduler, tickPatient, type SchedulerDeps } from './scheduler.ts';
import { LoginLimiter, Sessions } from './auth.ts';
import type { Config } from './config.ts';
import type { AppCtx } from './context.ts';
import { elderRoutes } from './routes/elder.ts';
import { caregiverRoutes } from './routes/caregiver.ts';
import { adminRoutes } from './routes/admin.ts';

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
  const llm = deps.llm ?? (config.llmProvider === 'gemini'
    ? new GeminiProvider(config.geminiApiKey, config.geminiModel)
    : new NoLlm());

  // One assistant (conversation state) per patient, created on first use.
  const assistants = new Map<number, Assistant>();
  const assistantFor = (patientId: number) => {
    let a = assistants.get(patientId);
    if (!a) {
      a = new Assistant({ patientId, db, clock, bus, services, llm, config });
      assistants.set(patientId, a);
    }
    return a;
  };

  const schedDeps: SchedulerDeps = { db, clock, bus, services, moodCheckinTime: config.moodCheckinTime, assistantFor };
  const ctx: AppCtx = {
    db, config, clock, bus, services, llm, schedDeps, assistantFor,
    sessions: new Sessions(),
    limiter: new LoginLimiter(),
    dropAssistant: (id) => { assistants.delete(id); },
  };

  const stopScheduler = deps.runScheduler === false ? () => {} : startScheduler(schedDeps);
  // When her phone connects, run her schedule at once (a pending reminder or mood check-in).
  bus.onElderPresence = (patientId, n) => {
    if (n > 0) setTimeout(() => { try { tickPatient(schedDeps, patientId); } catch (err) { console.error(err); } }, 300);
  };

  const app = express();
  // Behind Render's (or any) proxy, use the client IP from X-Forwarded-For for rate limiting.
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50kb' }));

  // defaultPin / defaultAdminPin let login pages show demo hints only while the PINs are unchanged.
  app.get('/api/health', (_req, res) => res.json({
    ok: true, llm: llm.name, now: clock.now(), demoMode: config.demoMode,
    defaultPin: config.caregiverPin === '1234', defaultAdminPin: config.adminPin === '0000',
  }));

  app.use(elderRoutes(ctx));
  app.use(caregiverRoutes(ctx));
  app.use(adminRoutes(ctx));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not found' }));

  // --- Built client (production) ---------------------------------------------
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(`${dist}/index.html`);
    });
  }

  return { app, ctx, assistantFor, bus, clock, schedDeps, stopScheduler };
}
