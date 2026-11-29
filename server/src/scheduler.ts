/**
 * Server-side scheduler. Every tick it:
 *  1. creates today's dose events,
 *  2. speaks a reminder at the scheduled time,
 *  3. re-reminds once (15 minutes later, or when a snooze ends),
 *  4. marks the dose missed 30 minutes after the scheduled time and alerts the caregiver,
 *  5. asks the daily mood question.
 */
import type { DB } from './db/db.ts';
import { getSetting } from './db/db.ts';
import * as repo from './db/repo.ts';
import type { Clock } from './clock.ts';
import type { EventBus } from './sse.ts';
import type { Assistant } from './assistant.ts';
import type { Services } from './services/index.ts';
import { hi, spokenTime } from '../../shared/src/i18n/hi.ts';
import { DAY, MINUTE, atIstTime, istDayStart, istParts } from './time.ts';

export const REMIND_AGAIN_AFTER = 15 * MINUTE;
export const MISSED_AFTER = 30 * MINUTE;

export interface SchedulerDeps {
  db: DB;
  clock: Clock;
  bus: EventBus;
  assistant: Assistant;
  services: Services;
  moodCheckinTime: string;
}

export function tick(deps: SchedulerDeps): void {
  const { db, clock, assistant } = deps;
  const now = clock.now();
  const today = istDayStart(now);
  repo.ensureDoseEvents(db, today);

  // Look back one day so a dose just before midnight is still handled.
  const due = repo.dosesBetween(db, today - DAY, now + 1).filter((d) => d.status === 'pending');
  for (const d of due) {
    const age = now - d.scheduled_at;
    if (age >= MISSED_AFTER) {
      markMissed(deps, d);
    } else if (!d.reminded_at) {
      db.prepare('UPDATE dose_events SET reminded_at = ? WHERE id = ?').run(now, d.id);
      assistant.remind(d, false);
    } else if (!d.re_reminded_at) {
      const snoozeOver = d.snoozed_until !== null && now >= d.snoozed_until;
      const ignored = d.snoozed_until === null && age >= REMIND_AGAIN_AFTER;
      if (snoozeOver || ignored) {
        db.prepare('UPDATE dose_events SET re_reminded_at = ? WHERE id = ?').run(now, d.id);
        assistant.remind(d, true);
      }
    }
  }

  // Daily mood check-in, once the elder app is open and nothing else is pending.
  const p = istParts(now);
  const checkinAt = atIstTime(today, deps.moodCheckinTime);
  const asked = getSetting(db, 'mood_asked_date') === p.dateKey;
  const answered = db.prepare('SELECT 1 FROM moods WHERE created_at >= ?').get(today);
  if (now >= checkinAt && !asked && !answered && !assistant.awaiting && deps.bus.count('elder') > 0) {
    assistant.askMood();
  }
}

function markMissed(deps: SchedulerDeps, d: repo.DoseEvent): void {
  const { db, clock, bus, services } = deps;
  const now = clock.now();
  const med = repo.getMedicine(db, d.medicine_id);
  repo.setDoseStatus(db, d.id, 'missed', null, 'scheduler');
  if (deps.assistant.awaiting?.doseId === d.id) deps.assistant.awaiting = null;
  if (!med) return;
  const t = istParts(d.scheduled_at);
  const time = spokenTime(t.hours, t.minutes);
  repo.insertAlert(db, 'missed_dose', {
    medicine: med.name, spoken: repo.spokenName(med), scheduled_at: d.scheduled_at, time, dose_id: d.id,
  }, now);
  const elder = repo.callName(repo.getElder(db));
  const cg = repo.primaryContact(db);
  if (cg) void services.message.send('sms', cg, hi.smsMissed(elder, repo.spokenName(med), time));
  bus.changed('missed_dose');
}

export function startScheduler(deps: SchedulerDeps, intervalMs = 15_000): () => void {
  const run = () => {
    try {
      tick(deps);
    } catch (err) {
      console.error('[scheduler]', err);
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  return () => clearInterval(timer);
}
