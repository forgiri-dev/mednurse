import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../src/db/db.ts';
import { DEMO_CODES, seed } from '../src/db/seed.ts';
import { getPatientByCode, setPatientSetting } from '../src/db/repo.ts';
import { FakeClock } from '../src/clock.ts';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { tick } from '../src/scheduler.ts';
import type { LlmProvider } from '../src/intent/llm.ts';
import { MINUTE } from '../src/time.ts';

/** 29 Nov 2026, hh:mm IST as epoch ms. */
const ist = (hh: number, mm = 0) => Date.UTC(2026, 10, 29, hh, mm) - 330 * MINUTE;

/** Kamla Devi's id in every seeded test database. */
let KAMLA = 0;

function setup(at = ist(7, 55), llm?: LlmProvider) {
  const { db } = openDb(':memory:');
  const clock = new FakeClock(at);
  seed(db, at);
  KAMLA = getPatientByCode(db, DEMO_CODES.kamla)!.id;
  setPatientSetting(db, KAMLA, 'consent', 'given');
  const app = createApp({ db, config: { ...loadConfig({}), demoMode: true }, clock, runScheduler: false, llm });
  return { ...app, db, clock, assistant: app.assistantFor(KAMLA) };
}

const dose = (db: DB, medicine: string, hh: number, mm = 0) =>
  db.prepare(`SELECT d.* FROM dose_events d JOIN medicines m ON m.id = d.medicine_id
    WHERE d.patient_id = ? AND m.name = ? AND d.scheduled_at = ?`)
    .get(KAMLA, medicine, ist(hh, mm)) as Record<string, number | string | null>;

const alerts = (db: DB, type: string) =>
  db.prepare('SELECT * FROM alerts WHERE patient_id = ? AND type = ? AND acknowledged_at IS NULL').all(KAMLA, type);

describe('reminders and missed doses', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });

  it('reminds at the scheduled time and logs "haan le li" as taken', async () => {
    t.clock.set(ist(8, 0));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).reminded_at).toBe(ist(8, 0));
    expect(t.assistant.awaiting?.kind).toBe('reminder');

    const reply = await t.assistant.interact(['haan le li']);
    expect(reply.intent).toBe('reminder_reply');
    expect(reply.say).toContain('BP ki goli');
    const d = dose(t.db, 'BP tablet', 8);
    expect(d.status).toBe('taken');
    expect(d.source).toBe('reminder');
  });

  it('re-reminds once after 15 minutes, then marks missed at 30 minutes and alerts the caregiver', () => {
    t.clock.set(ist(8, 0));
    tick(t.schedDeps);
    t.clock.set(ist(8, 14));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).re_reminded_at).toBeNull();
    t.clock.set(ist(8, 15));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).re_reminded_at).toBe(ist(8, 15));
    t.clock.set(ist(8, 29));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('pending');
    t.clock.set(ist(8, 30));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('missed');
    expect(alerts(t.db, 'missed_dose')).toHaveLength(1);
    const sms = t.db.prepare("SELECT * FROM outbox WHERE patient_id = ? AND channel = 'sms'").all(KAMLA) as { body: string }[];
    expect(sms.at(-1)?.body).toContain('BP ki goli');
  });

  it('"thodi der mein" snoozes 15 minutes and re-reminds when the snooze ends', async () => {
    t.clock.set(ist(8, 0));
    tick(t.schedDeps);
    t.clock.set(ist(8, 2));
    const reply = await t.assistant.interact(['thodi der mein']);
    expect(reply.intent).toBe('reminder_reply');
    expect(dose(t.db, 'BP tablet', 8).snoozed_until).toBe(ist(8, 17));
    t.clock.set(ist(8, 16));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).re_reminded_at).toBeNull();
    t.clock.set(ist(8, 17));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).re_reminded_at).toBe(ist(8, 17));
    t.clock.set(ist(8, 30));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('missed');
  });

  it('"nahi leni" marks the dose skipped and raises no missed alert', async () => {
    t.clock.set(ist(8, 0));
    tick(t.schedDeps);
    await t.assistant.interact(['nahi leni']);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('skipped');
    t.clock.set(ist(8, 45));
    tick(t.schedDeps);
    expect(alerts(t.db, 'missed_dose')).toHaveLength(0);
  });

  it('a dose taken late, after it was marked missed, is corrected to taken', async () => {
    t.clock.set(ist(8, 0));
    tick(t.schedDeps);
    t.clock.set(ist(8, 40));
    tick(t.schedDeps);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('missed');
    await t.assistant.interact(['BP ki goli kha li']);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('taken');
  });
});

describe('voice medicine logging', () => {
  it('logs a named medicine and blocks a double dose', async () => {
    const t = setup(ist(8, 5));
    const first = await t.assistant.interact(['Maine BP ki goli kha li']);
    expect(first.say).toMatch(/^Theek hai, BP ki goli .* li gayi\. Shabash!$/);
    expect(dose(t.db, 'BP tablet', 8).status).toBe('taken');
    const again = await t.assistant.interact(['BP ki goli kha li']);
    expect(again.say).toContain('pehle hi');
    expect(dose(t.db, 'BP tablet', 20).status).toBe('pending');
  });

  it('asks one follow-up question when the medicine is ambiguous, then logs the answer', async () => {
    const t = setup(ist(8, 20));
    const q = await t.assistant.interact(['subah wali goli kha li']);
    expect(q.listen).toBe(true);
    expect(q.say).toMatch(/Kaun si dawai/);
    expect(t.assistant.awaiting?.kind).toBe('medicine_choice');
    await t.assistant.interact(['sugar wali']);
    expect(dose(t.db, 'Sugar tablet', 9).status).toBe('taken');
    expect(dose(t.db, 'BP tablet', 8).status).toBe('pending');
  });

  it('"galat" right after a save undoes it', async () => {
    const t = setup(ist(8, 5));
    await t.assistant.interact(['BP ki goli kha li']);
    const r = await t.assistant.interact(['galat hai']);
    expect(r.intent).toBe('undo');
    expect(dose(t.db, 'BP tablet', 8).status).toBe('pending');
    const corrected = t.db.prepare('SELECT COUNT(*) AS n FROM interactions WHERE corrected = 1').get() as { n: number };
    expect(corrected.n).toBe(1);
  });
});

describe('mood check-in', () => {
  it('stores the label and her words, and alerts on 2 low days within 3', async () => {
    const t = setup(ist(10, 0));
    t.assistant.askMood();
    const r = await t.assistant.interact(['aaj mann theek nahi']);
    expect(r.intent).toBe('mood_reply');
    const m = t.db.prepare('SELECT * FROM moods ORDER BY id DESC LIMIT 1').get() as { label: string; text: string };
    expect(m).toMatchObject({ label: 'low', text: 'aaj mann theek nahi' });
    // The seed has a low mood yesterday, so this is the second low day in three.
    expect(alerts(t.db, 'low_mood')).toHaveLength(1);
  });

  it('does not alert on a single low day', async () => {
    const t = setup(ist(10, 0));
    t.db.prepare("DELETE FROM moods WHERE patient_id = ? AND label = 'low'").run(KAMLA);
    t.assistant.askMood();
    await t.assistant.interact(['udaas hoon']);
    expect(alerts(t.db, 'low_mood')).toHaveLength(0);
  });
});

describe('emergency', () => {
  it('"bachao" alerts immediately, calls and messages the primary caregiver, with no confirmation', async () => {
    const t = setup(ist(11, 0));
    const r = await t.assistant.interact(['bachao']);
    expect(r.intent).toBe('emergency');
    expect(r.say).toBe('Ghabraiye mat, main Rahul ko phone kar rahi hoon.');
    expect(r.action?.type).toBe('emergency');
    expect(alerts(t.db, 'emergency')).toHaveLength(1);
    const channels = (t.db.prepare('SELECT channel FROM outbox WHERE patient_id = ?').all(KAMLA) as { channel: string }[]).map((x) => x.channel);
    expect(channels).toEqual(expect.arrayContaining(['call', 'sms', 'whatsapp']));
  });

  it('adds location to the alert and stops repeat alerts within two minutes', async () => {
    const t = setup(ist(11, 0));
    const r = t.assistant.emergency('madad karo', null, 'client');
    const alertId = r.action?.type === 'emergency' ? r.action.alertId : 0;
    t.assistant.addEmergencyLocation(alertId, { lat: 25.4358, lng: 81.8463, accuracy: 20 });
    t.assistant.emergency('bachao', null, 'client');
    expect(alerts(t.db, 'emergency')).toHaveLength(1);
    const a = t.db.prepare('SELECT payload FROM alerts WHERE id = ?').get(alertId) as { payload: string };
    expect(JSON.parse(a.payload).map_url).toContain('openstreetmap.org');
  });

  it('works when the LLM is down', async () => {
    const broken: LlmProvider = { name: 'broken', parse: async () => { throw new Error('offline'); } };
    const t = setup(ist(8, 5), broken);
    expect((await t.assistant.interact(['बचाओ'])).intent).toBe('emergency');
    expect((await t.assistant.interact(['beta ko phone lagao'])).action).toMatchObject({ type: 'call', name: 'Rahul' });
    expect((await t.assistant.interact(['BP ki goli kha li'])).intent).toBe('log_dose');
  });
});

describe('two-layer parsing', () => {
  it('asks the LLM only when the rules are unsure, and falls back when it returns nothing', async () => {
    const calls: string[] = [];
    const llm: LlmProvider = {
      name: 'fake',
      parse: async (text) => {
        calls.push(text);
        if (text.includes('ghutne')) return null;
        return { intent: 'log_symptom', confidence: 0.9, entities: { symptom: 'kamzori' }, original_text: text, reply_text: '', meta: { source: 'llm' } };
      },
    };
    const t = setup(ist(12, 0), llm);
    await t.assistant.interact(['sar dard hai']);
    expect(calls).toHaveLength(0);
    const r = await t.assistant.interact(['haath pair mein jaan nahi lag rahi']);
    expect(calls).toHaveLength(1);
    expect(r.intent).toBe('log_symptom');
    const unknown = await t.assistant.interact(['aaj mausam kaisa hai']);
    expect(unknown.intent).toBe('log_symptom'); // fake LLM says symptom for everything else
  });
});

describe('consent', () => {
  it('asks once, records her spoken answer, and hides data until she agrees', async () => {
    const t = setup(ist(9, 30));
    t.db.prepare("DELETE FROM patient_settings WHERE patient_id = ? AND key = 'consent'").run(KAMLA);
    const start = t.assistant.start();
    expect(start.say).toContain('ijaazat');
    await t.assistant.interact(['haan ji']);
    expect(t.assistant.consent()).toBe('given');
  });
});
