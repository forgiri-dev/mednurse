/**
 * The conversation engine. Turns what Kamla ji says into saved records, spoken
 * replies and caregiver alerts. One elder per server in this prototype, so the
 * conversation state (what we are waiting for, what was just saved) lives in memory.
 */
import type { DB } from './db/db.ts';
import { tx } from './db/db.ts';
import * as repo from './db/repo.ts';
import type { Contact, DoseEvent, Medicine } from './db/repo.ts';
import type { Clock } from './clock.ts';
import { elderChannel, type EventBus } from './sse.ts';
import type { GeoPoint, Services, Track } from './services/index.ts';
import type { LlmProvider } from './intent/llm.ts';
import type { Config } from './config.ts';
import { hi, spokenTime } from '../../shared/src/i18n/hi.ts';
import { isEmergency, matchContact, parseAlternatives, parseWithRules } from '../../shared/src/intent/rules.ts';
import type { AwaitingKind, IntentResult, MoodLabel, ParseContext } from '../../shared/src/intent/types.ts';
import { DAY, HOUR, MINUTE, istDayStart, istParts } from './time.ts';

export type Action =
  | { type: 'call'; name: string; phone: string }
  | { type: 'emergency'; call: { name: string; phone: string } | null; alertId: number }
  | { type: 'play_music'; track: Track }
  | { type: 'stop_music' };

export interface Reply {
  say: string;
  /** Start listening again after speaking (a follow-up question was asked). */
  listen: boolean;
  intent: string;
  action?: Action;
}

export interface Prompt {
  say: string;
  listen: boolean;
  kind: 'reminder' | 'mood' | 'message' | 'emergency_ack' | 'consent';
}

interface Awaiting {
  kind: AwaitingKind;
  at: number;
  doseId?: number;
  medicineIds?: number[];
  contactId?: number;
  messageId?: number;
  from?: string;
}

interface LastSave {
  kind: 'dose' | 'symptom' | 'mood';
  ids: number[];
  prev: { status: string; confirmed_at: number | null; source: string | null }[];
  at: number;
  interactionId?: number;
}

const AWAIT_TTL = 10 * MINUTE;
const UNDO_WINDOW = 2 * MINUTE;
const SNOOZE = 15 * MINUTE;
/** Doses this far either side of "now" count as the ones she probably means. */
const DUE_BEFORE = 3 * HOUR;
const DUE_AFTER = 1 * HOUR;
const RULES_CONFIDENT = 0.75;

export interface AssistantDeps {
  patientId: number;
  db: DB;
  clock: Clock;
  bus: EventBus;
  services: Services;
  llm: LlmProvider;
  config: Config;
}

/** One Assistant per patient. It holds that patient's conversation state. */
export class Assistant {
  readonly patientId: number;
  private db: DB;
  private clock: Clock;
  private bus: EventBus;
  private services: Services;
  private llm: LlmProvider;
  private config: Config;

  awaiting: Awaiting | null = null;
  private lastSave: LastSave | null = null;
  private unknownStreak = 0;

  constructor(deps: AssistantDeps) {
    this.patientId = deps.patientId;
    this.db = deps.db;
    this.clock = deps.clock;
    this.bus = deps.bus;
    this.services = deps.services;
    this.llm = deps.llm;
    this.config = deps.config;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private now() {
    return this.clock.now();
  }

  private get pid() {
    return this.patientId;
  }

  private get patient() {
    return repo.getPatient(this.db, this.pid)!;
  }

  private get elderName() {
    return repo.callName(this.patient);
  }

  /** The person she thinks of as "family": the primary contact, else the first linked caregiver. */
  private get caregiverName() {
    return repo.primaryContact(this.db, this.pid)?.name ?? repo.linksOfPatient(this.db, this.pid)[0]?.name ?? 'ghar walon';
  }

  private timeNow() {
    const p = istParts(this.now());
    return spokenTime(p.hours, p.minutes);
  }

  private touch() {
    repo.setPatientSetting(this.db, this.pid, 'last_active', String(this.now()));
  }

  consent(): 'given' | 'declined' | null {
    const v = repo.getPatientSetting(this.db, this.pid, 'consent');
    return v === 'given' || v === 'declined' ? v : null;
  }

  private setAwaiting(a: Omit<Awaiting, 'at'> | null) {
    this.awaiting = a ? { ...a, at: this.now() } : null;
  }

  private currentAwaiting(): Awaiting | null {
    const a = this.awaiting;
    if (!a) return null;
    if (a.kind === 'reminder') {
      const d = a.doseId ? repo.getDose(this.db, a.doseId) : undefined;
      if (!d || d.status !== 'pending') this.awaiting = null;
    } else if (this.now() - a.at > AWAIT_TTL) {
      this.awaiting = null;
    }
    return this.awaiting;
  }

  private parseContext(): ParseContext {
    const a = this.currentAwaiting();
    return {
      awaiting: a?.kind ?? null,
      recentSave: !!this.lastSave && this.now() - this.lastSave.at < UNDO_WINDOW,
    };
  }

  private logInteraction(texts: string[], parsed: IntentResult | null, intent: string, source: string, success: boolean) {
    const r = this.db.prepare(
      'INSERT INTO interactions (patient_id, transcript, alternatives, parsed, intent, source, awaiting, success, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(this.pid, texts[0] ?? '', JSON.stringify(texts.slice(1)), JSON.stringify(parsed ?? {}), intent, source,
      this.awaiting?.kind ?? null, success ? 1 : 0, this.now());
    return Number(r.lastInsertRowid);
  }

  private notifyCaregiver(body: string) {
    const cg = repo.primaryContact(this.db, this.pid);
    if (!cg) return;
    void this.services.message.send(this.pid, 'sms', cg, body);
    void this.services.message.send(this.pid, 'whatsapp', cg, body);
  }

  // -------------------------------------------------------------------------
  // Session start and prompts pushed by the server
  // -------------------------------------------------------------------------

  /** What she should hear right now if she opens the app (an unanswered reminder, a new message...). */
  pendingPrompt(): Prompt | null {
    const a = this.currentAwaiting();
    if (a?.kind === 'reminder' && a.doseId) {
      const d = repo.getDose(this.db, a.doseId);
      const m = d && repo.getMedicine(this.db, d.medicine_id);
      if (m) return { say: hi.reminder(this.elderName, repo.spokenName(m)), listen: true, kind: 'reminder' };
    }
    if (a?.kind === 'mood') return { say: hi.moodAsk(this.elderName), listen: true, kind: 'mood' };
    const unread = this.db.prepare("SELECT * FROM messages WHERE patient_id = ? AND direction = 'to_elder' AND read_at IS NULL ORDER BY created_at LIMIT 1")
      .get(this.pid) as { id: number; sender: string; body: string } | undefined;
    if (unread) return this.messagePrompt(unread);
    return null;
  }

  /** First tap of a session: greet, ask for consent once, or replay what is pending. */
  start(): Reply {
    this.touch();
    const greet = hi.greeting(this.elderName);
    if (this.consent() === null) {
      this.setAwaiting({ kind: 'consent' });
      return { say: `${greet} ${hi.consentAsk(this.caregiverName)}`, listen: true, intent: 'consent' };
    }
    const pending = this.pendingPrompt();
    if (pending) return { say: `${greet} ${pending.say}`, listen: pending.listen, intent: pending.kind };
    return { say: `${greet} ${hi.ready}`, listen: true, intent: 'start' };
  }

  /** Called by the scheduler at the dose time, and again 15 minutes later. */
  remind(dose: DoseEvent, again: boolean) {
    const m = repo.getMedicine(this.db, dose.medicine_id);
    if (!m) return;
    this.setAwaiting({ kind: 'reminder', doseId: dose.id });
    const say = again ? hi.reReminder(this.elderName, repo.spokenName(m)) : hi.reminder(this.elderName, repo.spokenName(m));
    this.bus.send(elderChannel(this.pid), 'prompt', { say, listen: true, kind: 'reminder' } satisfies Prompt);
  }

  /** Daily mood check-in. */
  askMood() {
    this.setAwaiting({ kind: 'mood' });
    repo.setPatientSetting(this.db, this.pid, 'mood_asked_date', istParts(this.now()).dateKey);
    this.bus.send(elderChannel(this.pid), 'prompt', { say: hi.moodAsk(this.elderName), listen: true, kind: 'mood' } satisfies Prompt);
  }

  private messagePrompt(msg: { id: number; sender: string; body: string }): Prompt {
    this.db.prepare('UPDATE messages SET read_at = ? WHERE id = ?').run(this.now(), msg.id);
    this.setAwaiting({ kind: 'message_reply', messageId: msg.id, from: msg.sender });
    this.bus.changed(this.pid, 'message_read');
    return { say: hi.messageAnnounce(msg.sender, msg.body), listen: true, kind: 'message' };
  }

  /** A family member sent a message from the dashboard. Read it out now if she is not mid-conversation. */
  deliverMessage(sender: string, body: string) {
    const r = this.db.prepare("INSERT INTO messages (patient_id, direction, sender, body, created_at) VALUES (?, 'to_elder', ?, ?, ?)")
      .run(this.pid, sender, body, this.now());
    const busy = this.currentAwaiting() && this.awaiting?.kind !== 'message_reply';
    if (!busy && this.bus.count(elderChannel(this.pid)) > 0) {
      const prompt = this.messagePrompt({ id: Number(r.lastInsertRowid), sender, body });
      this.bus.send(elderChannel(this.pid), 'prompt', prompt);
    }
    this.bus.changed(this.pid, 'message');
  }

  // -------------------------------------------------------------------------
  // Main entry: she said something
  // -------------------------------------------------------------------------

  async interact(texts: string[]): Promise<Reply> {
    const clean = texts.map((t) => t.trim()).filter(Boolean);
    if (clean.length === 0) return { say: hi.notHeard, listen: false, intent: 'silence' };
    this.touch();

    // Emergency first, on every alternative, before anything else and without the LLM.
    const emergencyText = clean.find(isEmergency);
    if (emergencyText) return this.emergency(emergencyText, null, 'rules');

    const ctx = this.parseContext();
    const vocab = repo.getVocab(this.db, this.pid);

    // A spoken reply to a family message is captured as-is.
    if (ctx.awaiting === 'message_reply' && this.awaiting) {
      const r = parseWithRules(clean[0], ctx, vocab);
      const to = this.awaiting.from ?? this.caregiverName;
      this.setAwaiting(null);
      if (r.intent === 'no') {
        this.logInteraction(clean, r, 'no', 'rules', true);
        return { say: hi.okay, listen: false, intent: 'no' };
      }
      this.db.prepare("INSERT INTO messages (patient_id, direction, sender, body, created_at) VALUES (?, 'from_elder', ?, ?, ?)")
        .run(this.pid, this.patient.name, clean[0], this.now());
      const cg = repo.listContacts(this.db, this.pid).find((c) => c.name === to) ?? repo.primaryContact(this.db, this.pid);
      if (cg) void this.services.message.send(this.pid, 'whatsapp', cg, `${this.elderName} ji: ${clean[0]}`);
      this.bus.changed(this.pid, 'message_reply');
      this.logInteraction(clean, null, 'message_reply', 'rules', true);
      return { say: `Aapne kaha: ${clean[0]}. ${hi.messageSent(to)}`, listen: false, intent: 'message_reply' };
    }

    const parsed = await this.parse(clean, ctx);
    if (parsed.intent === 'emergency') return this.emergency(clean[0], null, parsed.meta?.source ?? 'llm');

    if (parsed.intent === 'read_news') this.headlines = await this.services.news.headlines(3);
    const reply = this.dispatch(parsed);
    const success = reply.intent !== 'unknown';
    const id = this.logInteraction(clean, parsed, reply.intent, parsed.meta?.source ?? 'rules', success);
    if (this.lastSave && this.lastSave.interactionId === undefined) this.lastSave.interactionId = id;
    this.unknownStreak = success ? 0 : this.unknownStreak + 1;
    // After two misunderstandings in a row, stop auto-listening so she is not stuck in a loop.
    if (!success && this.unknownStreak > 1) reply.listen = false;
    return reply;
  }

  /** Two layers: rules first (fast, offline), then the LLM for anything the rules are unsure about. */
  private async parse(texts: string[], ctx: ParseContext): Promise<IntentResult> {
    const vocab = repo.getVocab(this.db, this.pid);
    const rules = parseAlternatives(texts, ctx, vocab);
    if (rules.intent !== 'unknown' && rules.confidence >= RULES_CONFIDENT) return rules;
    if (this.llm.name !== 'none') {
      const llm = await this.llm.parse(texts[0], ctx, vocab, this.config.llmTimeoutMs);
      if (llm && llm.intent !== 'unknown' && llm.confidence >= 0.5) return llm;
      if (rules.intent !== 'unknown') return rules;
      if (llm) return llm;
    }
    return rules;
  }

  private dispatch(p: IntentResult): Reply {
    switch (p.intent) {
      case 'log_dose':
      case 'reminder_reply':
        return this.handleDose(p);
      case 'log_symptom':
        return this.handleSymptom(p);
      case 'call_contact':
        return this.handleCall(p);
      case 'mood_reply':
        return this.handleMood(p);
      case 'yes':
      case 'no':
        return this.handleYesNo(p.intent === 'yes', p);
      case 'undo':
        return this.handleUndo();
      case 'play_music': {
        const track = this.services.music.pick(p.original_text);
        return { say: hi.music(track.title), listen: false, intent: 'play_music', action: { type: 'play_music', track } };
      }
      case 'stop_music':
        return { say: hi.musicStopped, listen: false, intent: 'stop_music', action: { type: 'stop_music' } };
      case 'read_news':
        return this.handleNews();
      case 'read_messages':
        return this.handleReadMessages();
      default: {
        // Small talk from the LLM, if it gave a safe one-line reply.
        const say = p.meta?.source === 'llm' && p.reply_text ? p.reply_text : hi.notUnderstood;
        return { say, listen: true, intent: p.reply_text ? 'chat' : 'unknown' };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Medicines
  // -------------------------------------------------------------------------

  /** Pending (or recently missed) doses today, nearest first. */
  private candidateDoses(medicineIds?: number[]): DoseEvent[] {
    const now = this.now();
    const from = istDayStart(now);
    return repo.dosesBetween(this.db, this.pid, from, from + DAY)
      .filter((d) => d.status === 'pending' || (d.status === 'missed' && d.scheduled_at > now - DUE_BEFORE))
      .filter((d) => !medicineIds || medicineIds.includes(d.medicine_id))
      .sort((a, b) => Math.abs(a.scheduled_at - now) - Math.abs(b.scheduled_at - now));
  }

  private dueDoses(medicineIds?: number[]): DoseEvent[] {
    const now = this.now();
    return this.candidateDoses(medicineIds)
      .filter((d) => d.scheduled_at >= now - DUE_BEFORE && d.scheduled_at <= now + DUE_AFTER);
  }

  private medicine(id: number): Medicine {
    return repo.getMedicine(this.db, id)!;
  }

  private handleDose(p: IntentResult): Reply {
    const status = p.entities.status ?? 'taken';
    const ids = p.meta?.medicineIds ?? [];
    const a = this.awaiting;

    // Which doses is she talking about?
    let targets: DoseEvent[] = [];
    if (a?.kind === 'reminder' && a.doseId && ids.length === 0) {
      const d = repo.getDose(this.db, a.doseId);
      if (d) targets = [d];
    } else if (a?.kind === 'medicine_choice' && (p.entities.all || ids.length)) {
      const pool = a.medicineIds ?? [];
      const chosen = p.entities.all ? pool : ids.filter((id) => pool.includes(id));
      targets = this.dueDoses(chosen.length ? chosen : ids).filter((d, i, arr) =>
        arr.findIndex((x) => x.medicine_id === d.medicine_id) === i);
      if (!targets.length) targets = this.candidateDoses(chosen.length ? chosen : ids).slice(0, 1);
    } else if (p.entities.all) {
      targets = this.dueDoses();
    } else if (ids.length === 1) {
      const resolved = this.resolveOne(ids[0]);
      if ('reply' in resolved) return resolved.reply;
      targets = [resolved.dose];
    } else {
      const due = this.dueDoses(ids.length ? ids : undefined);
      const uniqueMeds = [...new Set(due.map((d) => d.medicine_id))];
      if (uniqueMeds.length === 1) targets = [due[0]];
      else {
        // Ambiguous: ask one short question. Never guess.
        const options = (uniqueMeds.length ? uniqueMeds : [...new Set(this.candidateDoses(ids.length ? ids : undefined).map((d) => d.medicine_id))])
          .slice(0, 3);
        if (!options.length) {
          return ids.length || p.entities.medicine
            ? { say: hi.doseNotOnList, listen: false, intent: 'log_dose' }
            : { say: 'Aaj ki saari dawaiyan li ja chuki hain. Shabash!', listen: false, intent: 'log_dose' };
        }
        this.setAwaiting({ kind: 'medicine_choice', medicineIds: options });
        return { say: hi.doseWhich(options.map((id) => repo.spokenName(this.medicine(id)))), listen: true, intent: 'log_dose' };
      }
    }

    if (!targets.length) {
      if (p.entities.medicine && ids.length === 0) return { say: hi.doseNotOnList, listen: false, intent: 'log_dose' };
      return { say: hi.notUnderstood, listen: true, intent: 'unknown' };
    }

    const names = targets.map((d) => repo.spokenName(this.medicine(d.medicine_id)));
    const fromReminder = a?.kind === 'reminder' && targets.some((d) => d.id === a.doseId);

    if (status === 'snooze') {
      for (const d of targets) {
        if (d.status === 'pending' && !d.re_reminded_at) {
          this.db.prepare('UPDATE dose_events SET snoozed_until = ? WHERE id = ?').run(this.now() + SNOOZE, d.id);
        }
      }
      this.setAwaiting(null);
      this.bus.changed(this.pid, 'dose_snoozed');
      return { say: fromReminder ? hi.snoozed : hi.doseNotYet(names[0]), listen: false, intent: p.intent };
    }

    const newStatus = status === 'skipped' ? 'skipped' : 'taken';
    this.saveDoses(targets, newStatus, fromReminder ? 'reminder' : 'voice');
    this.setAwaiting(null);
    if (newStatus === 'skipped') return { say: hi.doseSkipped(names.join(', ')), listen: false, intent: p.intent };
    const say = targets.length === 1 ? hi.doseTaken(names[0], this.timeNow()) : hi.dosesTaken(names);
    return { say, listen: false, intent: p.intent };
  }

  /** One named medicine: find the dose she means, or catch a double dose. */
  private resolveOne(medId: number): { dose: DoseEvent } | { reply: Reply } {
    const now = this.now();
    const med = this.medicine(medId);
    const from = istDayStart(now);
    const today = repo.dosesBetween(this.db, this.pid, from, from + DAY).filter((d) => d.medicine_id === medId);
    const candidates = this.candidateDoses([medId]);
    const lastTaken = today.filter((d) => d.status === 'taken' && d.confirmed_at)
      .sort((a, b) => (b.confirmed_at ?? 0) - (a.confirmed_at ?? 0))[0];
    const tookRecently = lastTaken && now - (lastTaken.confirmed_at ?? 0) < DUE_BEFORE;
    const nearest = candidates[0];

    if (!nearest || (tookRecently && nearest.scheduled_at - now > 2 * HOUR)) {
      if (lastTaken) {
        const p = istParts(lastTaken.confirmed_at!);
        return { reply: { say: hi.doseAlreadyTaken(repo.spokenName(med), spokenTime(p.hours, p.minutes)), listen: false, intent: 'log_dose' } };
      }
      return { reply: { say: hi.doseNotOnList, listen: false, intent: 'log_dose' } };
    }
    return { dose: nearest };
  }

  private saveDoses(doses: DoseEvent[], status: 'taken' | 'skipped', source: string) {
    const now = this.now();
    tx(this.db, () => {
      for (const d of doses) repo.setDoseStatus(this.db, d.id, status, now, source);
    });
    this.lastSave = {
      kind: 'dose', ids: doses.map((d) => d.id), at: now,
      prev: doses.map((d) => ({ status: d.status, confirmed_at: d.confirmed_at, source: d.source })),
    };
    this.bus.changed(this.pid, 'dose');
  }

  // -------------------------------------------------------------------------
  // Symptoms, mood, calls
  // -------------------------------------------------------------------------

  private handleSymptom(p: IntentResult): Reply {
    const label = p.entities.symptom ?? 'tabiyat theek nahi';
    const red = !!p.entities.red_flag;
    const r = this.db.prepare('INSERT INTO symptoms (patient_id, text, normalized_symptom, red_flag, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(this.pid, p.original_text, label, red ? 1 : 0, this.now());
    this.lastSave = { kind: 'symptom', ids: [Number(r.lastInsertRowid)], prev: [], at: this.now() };
    this.bus.changed(this.pid, 'symptom');
    if (red) {
      // Safety alerts go to family even without data-sharing consent.
      repo.insertAlert(this.db, this.pid, 'red_flag_symptom', { symptom: label, text: p.original_text }, this.now());
      this.notifyCaregiver(hi.smsRedFlag(this.elderName, label, p.original_text));
      this.bus.changed(this.pid, 'alert');
      const primary = repo.primaryContact(this.db, this.pid);
      this.setAwaiting({ kind: 'confirm_call', contactId: primary?.id });
      return { say: hi.redFlag(this.elderName, primary?.name ?? this.caregiverName), listen: true, intent: 'log_symptom' };
    }
    return { say: hi.symptomLogged(label), listen: false, intent: 'log_symptom' };
  }

  private handleMood(p: IntentResult): Reply {
    const mood: MoodLabel = p.entities.mood ?? 'okay';
    const r = this.db.prepare('INSERT INTO moods (patient_id, label, text, created_at) VALUES (?, ?, ?, ?)')
      .run(this.pid, mood, p.original_text, this.now());
    repo.setPatientSetting(this.db, this.pid, 'mood_asked_date', istParts(this.now()).dateKey);
    this.lastSave = { kind: 'mood', ids: [Number(r.lastInsertRowid)], prev: [], at: this.now() };
    this.setAwaiting(null);
    this.bus.changed(this.pid, 'mood');
    if (mood === 'low') {
      checkLowMood(this.db, this.pid, this.now(), (body) => this.notifyCaregiver(body), this.elderName);
      this.bus.changed(this.pid, 'alert');
      const primary = repo.primaryContact(this.db, this.pid);
      this.setAwaiting({ kind: 'confirm_call', contactId: primary?.id });
      return { say: hi.moodLow(primary?.name ?? this.caregiverName), listen: true, intent: 'mood_reply' };
    }
    return { say: mood === 'good' ? hi.moodGood : hi.moodOkay, listen: false, intent: 'mood_reply' };
  }

  private handleCall(p: IntentResult): Reply {
    const contacts = repo.listContacts(this.db, this.pid);
    let contact: Contact | undefined;
    if (p.meta?.contactId) contact = repo.getContact(this.db, p.meta.contactId);
    if (!contact && p.entities.contact) {
      const v = repo.getVocab(this.db, this.pid).contacts;
      const c = matchContact(p.entities.contact, v);
      if (c) contact = repo.getContact(this.db, c.id);
    }
    if (!contact) {
      this.setAwaiting({ kind: 'call_choice' });
      return { say: hi.callWho(contacts.slice(0, 3).map((c) => c.name)), listen: true, intent: 'call_contact' };
    }
    return this.callContact(contact);
  }

  private callContact(contact: Contact): Reply {
    this.setAwaiting(null);
    void this.services.call.call(this.pid, contact, `${this.elderName} ji ne phone lagane ko kaha`);
    this.bus.changed(this.pid, 'call');
    return {
      say: hi.calling(contact.name), listen: false, intent: 'call_contact',
      action: { type: 'call', name: contact.name, phone: contact.phone },
    };
  }

  private handleYesNo(yes: boolean, p: IntentResult): Reply {
    const a = this.currentAwaiting();
    if (a?.kind === 'consent') {
      repo.setPatientSetting(this.db, this.pid, 'consent', yes ? 'given' : 'declined');
      repo.setPatientSetting(this.db, this.pid, 'consent_text', p.original_text);
      repo.setPatientSetting(this.db, this.pid, 'consent_at', String(this.now()));
      this.setAwaiting(null);
      this.bus.changed(this.pid, 'consent');
      return { say: yes ? hi.consentYes(this.caregiverName) : hi.consentNo(this.caregiverName), listen: false, intent: yes ? 'yes' : 'no' };
    }
    if (a?.kind === 'confirm_call') {
      const contact = a.contactId ? repo.getContact(this.db, a.contactId) : repo.primaryContact(this.db, this.pid);
      if (yes && contact) return this.callContact(contact);
      this.setAwaiting(null);
      return { say: hi.noCall, listen: false, intent: 'no' };
    }
    if (a?.kind === 'reminder') {
      return this.handleDose({ ...p, intent: 'reminder_reply', entities: { status: yes ? 'taken' : 'snooze' } });
    }
    this.setAwaiting(null);
    return { say: hi.okay, listen: false, intent: p.intent };
  }

  private handleUndo(): Reply {
    const s = this.lastSave;
    if (!s || this.now() - s.at > UNDO_WINDOW) return { say: hi.nothingToUndo, listen: false, intent: 'undo' };
    tx(this.db, () => {
      if (s.kind === 'dose') {
        s.ids.forEach((id, i) => {
          const prev = s.prev[i];
          this.db.prepare('UPDATE dose_events SET status = ?, confirmed_at = ?, source = ? WHERE id = ?')
            .run(prev.status, prev.confirmed_at, prev.source, id);
        });
      } else {
        const table = s.kind === 'symptom' ? 'symptoms' : 'moods';
        for (const id of s.ids) this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      }
      if (s.interactionId) this.db.prepare('UPDATE interactions SET corrected = 1 WHERE id = ?').run(s.interactionId);
    });
    this.lastSave = null;
    this.bus.changed(this.pid, 'undo');
    return { say: hi.undone, listen: true, intent: 'undo' };
  }

  /** Fetched in interact() just before dispatch, because the news service is async. */
  private headlines: string[] = [];

  private handleNews(): Reply {
    return { say: hi.news(this.headlines), listen: false, intent: 'read_news' };
  }

  private handleReadMessages(): Reply {
    const unread = this.db.prepare("SELECT * FROM messages WHERE patient_id = ? AND direction = 'to_elder' AND read_at IS NULL ORDER BY created_at LIMIT 1")
      .get(this.pid) as { id: number; sender: string; body: string } | undefined;
    const msg = unread ?? (this.db.prepare("SELECT * FROM messages WHERE patient_id = ? AND direction = 'to_elder' ORDER BY created_at DESC LIMIT 1")
      .get(this.pid) as { id: number; sender: string; body: string } | undefined);
    if (!msg) return { say: hi.noMessages, listen: false, intent: 'read_messages' };
    const prompt = this.messagePrompt(msg);
    return { say: unread ? prompt.say : `Pichhla sandesh: ${prompt.say}`, listen: true, intent: 'read_messages' };
  }

  // -------------------------------------------------------------------------
  // Emergency
  // -------------------------------------------------------------------------

  /**
   * Emergency mode. Acts first, no confirmation. Repeated triggers within two
   * minutes reuse the same alert so family is not flooded.
   */
  emergency(text: string, location: GeoPoint | null, source: string): Reply {
    const now = this.now();
    this.touch();
    this.setAwaiting(null);
    const primary = repo.primaryContact(this.db, this.pid);
    const open = this.db.prepare("SELECT id FROM alerts WHERE patient_id = ? AND type = 'emergency' AND acknowledged_at IS NULL AND created_at > ? ORDER BY id DESC LIMIT 1")
      .get(this.pid, now - 2 * MINUTE) as { id: number } | undefined;

    let alertId: number;
    if (open) {
      alertId = open.id;
    } else {
      alertId = repo.insertAlert(this.db, this.pid, 'emergency', { text, location }, now);
      if (primary) void this.services.call.call(this.pid, primary, `EMERGENCY: ${this.elderName} ji ne madad maangi`);
      this.notifyCaregiver(hi.smsEmergency(this.elderName, location ? this.services.location.mapUrl(location) : null));
    }
    if (location) this.addEmergencyLocation(alertId, location, !open);
    this.logInteraction([text], null, 'emergency', source, true);
    this.bus.send('caregiver', 'emergency', { alertId });
    this.bus.changed(this.pid, 'emergency');
    return {
      say: hi.emergency(primary?.name ?? this.caregiverName), listen: false, intent: 'emergency',
      action: { type: 'emergency', call: primary ? { name: primary.name, phone: primary.phone } : null, alertId },
    };
  }

  /** Location arrives a moment after the alert (GPS takes time). The first fix is sent to family. */
  addEmergencyLocation(alertId: number, loc: GeoPoint, alreadySent = false) {
    const alert = repo.getAlert(this.db, alertId);
    if (!alert || alert.type !== 'emergency' || alert.patient_id !== this.pid) return false;
    const hadLocation = !!alert.payload.location;
    this.db.prepare('INSERT INTO locations (alert_id, lat, lng, accuracy, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(alertId, loc.lat, loc.lng, loc.accuracy ?? null, this.now());
    const payload = { ...alert.payload, location: loc, map_url: this.services.location.mapUrl(loc) };
    this.db.prepare('UPDATE alerts SET payload = ? WHERE id = ?').run(JSON.stringify(payload), alertId);
    if (!hadLocation && !alreadySent) {
      this.notifyCaregiver(`MedNurse: ${this.elderName} ji ki location: ${payload.map_url}`);
    }
    this.bus.changed(this.pid, 'location');
    return true;
  }

  /** Caregiver pressed "acknowledge". For emergencies, tell her help is on the way. */
  acknowledge(alertId: number, by: string) {
    const alert = repo.getAlert(this.db, alertId);
    if (!alert || alert.acknowledged_at || alert.patient_id !== this.pid) return false;
    this.db.prepare('UPDATE alerts SET acknowledged_at = ?, acknowledged_by = ? WHERE id = ?').run(this.now(), by, alertId);
    if (alert.type === 'emergency') {
      this.bus.send(elderChannel(this.pid), 'prompt', { say: hi.emergencyAck(this.caregiverName), listen: false, kind: 'emergency_ack' } satisfies Prompt);
    }
    this.bus.changed(this.pid, 'ack');
    return true;
  }
}

/**
 * Low mood rule: alert the caregiver when mood is "low" on 2 or more days within
 * the last 3 days (today and the two before). At most one such alert per day.
 */
export function checkLowMood(db: DB, patientId: number, now: number, notify: (body: string) => void, elderName: string): boolean {
  const from = istDayStart(now) - 2 * DAY;
  const rows = db.prepare("SELECT created_at FROM moods WHERE patient_id = ? AND label = 'low' AND created_at >= ?")
    .all(patientId, from) as { created_at: number }[];
  const days = new Set(rows.map((r) => istParts(r.created_at).dateKey));
  if (days.size < 2) return false;
  const recent = db.prepare("SELECT id FROM alerts WHERE patient_id = ? AND type = 'low_mood' AND created_at >= ?")
    .get(patientId, istDayStart(now));
  if (recent) return false;
  repo.insertAlert(db, patientId, 'low_mood', { days: [...days].sort() }, now);
  notify(hi.smsLowMood(elderName));
  return true;
}
