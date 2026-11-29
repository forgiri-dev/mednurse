/**
 * Layer 1 of intent understanding: a local, rule-based matcher.
 *
 * It runs in the browser (so emergency works with no network) and on the
 * server (as the fallback when the LLM is off, slow or wrong). It returns the
 * same IntentResult shape as the LLM parser.
 */
import {
  cleanText, findPhrase, hasAny, nameMatches, phrase, skeletonTokens, softTokens,
} from './normalize.ts';
import * as L from './lexicon.ts';
import type {
  ContactVocab, IntentEntities, IntentName, IntentResult, MedicineVocab, MoodLabel,
  ParseContext, Vocab,
} from './types.ts';

interface Tokens {
  raw: string;
  skel: string[];
  soft: string[];
  words: string[];
}

function tokenize(text: string): Tokens {
  return { raw: text, skel: skeletonTokens(text), soft: softTokens(text), words: cleanText(text).split(' ') };
}

function result(
  t: Tokens, intent: IntentName, confidence: number, entities: IntentEntities = {},
  meta: IntentResult['meta'] = {},
): IntentResult {
  return { intent, confidence, entities, original_text: t.raw, reply_text: '', meta: { source: 'rules', ...meta } };
}

/** Emergency check on its own, so callers can run it before anything else (and offline). */
export function isEmergency(text: string): boolean {
  const t = tokenize(text);
  return hasAny(t.soft, L.EMERGENCY_SOFT) || hasAny(t.skel, L.EMERGENCY);
}

// ---------------------------------------------------------------------------
// Medicines
// ---------------------------------------------------------------------------

/** Core tokens of a nickname: "BP ki goli" → ["bp"]. */
function coreTokens(nickname: string): string[] {
  return phrase(nickname).filter((tok) => !L.NICKNAME_STOPWORDS.has(tok));
}

function hourFromText(t: Tokens): number | null {
  // "8 baje wali", "aath baje". A bare number ("10 minute") is not an hour.
  for (let i = 0; i < t.words.length; i++) {
    const w = t.words[i];
    const n = /^\d{1,2}$/.test(w) ? Number(w) : L.NUMBER_WORDS[w];
    if (n === undefined) continue;
    const next = t.words[i + 1] ?? '';
    if (/^(baje|bje|bajey|baj|wali|vali|wala|vala)$/.test(next) && n >= 0 && n <= 23) return n;
  }
  return null;
}

function inRange(hour: number, from: number, to: number): boolean {
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

/**
 * Medicines the words point to, by nickname first, then by time of day.
 * More than one id means the words were ambiguous.
 */
export function matchMedicines(text: string, medicines: MedicineVocab[]): number[] {
  return matchMedicinesTokens(tokenize(text), medicines).ids;
}

function matchMedicinesTokens(t: Tokens, medicines: MedicineVocab[]): { ids: number[]; byName: boolean } {
  const byName = medicines
    .filter((m) => [m.name, ...m.nicknames].some((n) => {
      const core = coreTokens(n);
      return core.length > 0 && findPhrase(t.skel, core) >= 0;
    }))
    .map((m) => m.id);

  let byTime: number[] = [];
  const hour = hourFromText(t);
  const hours = (m: MedicineVocab) => m.times.map((x) => Number(x.split(':')[0]));
  if (hour !== null) {
    // "9 baje" means 9:00 if a medicine is due then, otherwise 21:00.
    byTime = medicines.filter((m) => hours(m).includes(hour)).map((m) => m.id);
    if (!byTime.length) byTime = medicines.filter((m) => hours(m).includes(hour + 12)).map((m) => m.id);
  } else {
    for (const tod of L.TIME_OF_DAY) {
      if (hasAny(t.skel, tod.words)) {
        byTime = medicines.filter((m) => hours(m).some((h) => inRange(h, tod.from, tod.to))).map((m) => m.id);
        break;
      }
    }
  }

  if (byName.length && byTime.length) {
    const both = byName.filter((id) => byTime.includes(id));
    return { ids: both.length ? both : byName, byName: true };
  }
  return byName.length ? { ids: byName, byName: true } : { ids: byTime, byName: false };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export function matchContact(text: string, contacts: ContactVocab[]): ContactVocab | undefined {
  return matchContactTokens(tokenize(text), contacts);
}

function matchContactTokens(t: Tokens, contacts: ContactVocab[]): ContactVocab | undefined {
  for (const c of contacts) {
    for (const alias of [c.name, ...c.relation_aliases]) {
      const key = softTokens(alias);
      if (key.length && findPhrase(t.soft, key, nameMatches) >= 0) return c;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Symptoms and mood
// ---------------------------------------------------------------------------

export function matchSymptom(text: string): { label: string; red_flag: boolean } | undefined {
  const t = tokenize(text);
  const def = L.SYMPTOMS.find((s) => hasAny(t.skel, s.phrases));
  return def ? { label: def.label, red_flag: def.red_flag } : undefined;
}

export function classifyMood(text: string): MoodLabel | undefined {
  return classifyMoodTokens(tokenize(text));
}

function classifyMoodTokens(t: Tokens): MoodLabel | undefined {
  if (hasAny(t.skel, L.MOOD_LOW)) return 'low';
  const neg = hasAny(t.skel, L.NEGATION);
  const good = hasAny(t.skel, L.MOOD_GOOD);
  const okay = hasAny(t.skel, L.MOOD_OKAY);
  // "accha nahi lag raha", "theek nahi hai" → low.
  if (neg && (good || okay)) return 'low';
  if (good && !hasAny(t.skel, [phrase('theek'), phrase('thik')])) return 'good';
  if (good && hasAny(t.skel, [phrase('bahut'), phrase('ekdum'), phrase('bilkul')])) return 'good';
  if (okay || good) return 'okay';
  return undefined;
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

const EMPTY_VOCAB: Vocab = { medicines: [], contacts: [] };

export function parseWithRules(text: string, ctx: ParseContext = {}, vocab: Vocab = EMPTY_VOCAB): IntentResult {
  const t = tokenize(text);
  const has = (list: string[][]) => hasAny(t.skel, list);

  if (t.skel.length === 0) return result(t, 'unknown', 0);

  // 1. Emergency always wins, whatever we were waiting for.
  if (isEmergency(text)) return result(t, 'emergency', 1);

  // 2. "Galat" right after a save undoes it.
  if (ctx.recentSave && has(L.UNDO)) return result(t, 'undo', 0.9);

  const medMatch = matchMedicinesTokens(t, vocab.medicines);
  const medIds = medMatch.ids;
  const medName = medIds.length === 1 ? vocab.medicines.find((m) => m.id === medIds[0])?.name : undefined;
  // A time of day alone ("kal raat") is not a mention of medicine; a name or "goli" is.
  const mentionsMedicine = medMatch.byName || has(L.MEDICINE_WORDS);
  const negated = has(L.NEGATION);
  const skip = has(L.SKIP);
  const snooze = has(L.SNOOZE);
  const strongTaken = has(L.TAKEN);
  const weakTaken = has(L.TAKEN_WEAK);
  const all = has(L.ALL_WORDS);
  const yes = has(L.YES);
  const no = has(L.NO);
  const doseEntities = (status: IntentEntities['status']): IntentEntities => ({
    status, ...(medName ? { medicine: medName } : {}), ...(all ? { all: true } : {}),
  });
  const doseMeta = { medicineIds: medIds };

  // 3. Replies that only make sense because of what we just asked.
  switch (ctx.awaiting) {
    case 'reminder': {
      if (skip) return result(t, 'reminder_reply', 0.9, doseEntities('skipped'), doseMeta);
      if (snooze || (negated && (strongTaken || weakTaken))) {
        return result(t, 'reminder_reply', 0.9, doseEntities('snooze'), doseMeta);
      }
      if (strongTaken || weakTaken || has(L.TAKEN_REMINDER) || yes) {
        return result(t, 'reminder_reply', 0.9, doseEntities('taken'), doseMeta);
      }
      if (no) return result(t, 'reminder_reply', 0.7, doseEntities('snooze'), doseMeta);
      break;
    }
    case 'medicine_choice': {
      if (medIds.length || all) return result(t, 'log_dose', 0.9, doseEntities('taken'), doseMeta);
      if (no) return result(t, 'no', 0.8);
      break;
    }
    case 'mood': {
      const mood = classifyMoodTokens(t);
      if (mood) return result(t, 'mood_reply', 0.9, { mood });
      break;
    }
    case 'call_choice': {
      const c = matchContactTokens(t, vocab.contacts);
      if (c) return result(t, 'call_contact', 0.9, { contact: c.name }, { contactId: c.id });
      if (no) return result(t, 'no', 0.8);
      break;
    }
    case 'confirm_call':
    case 'consent': {
      // Check "no" first: "nahi" contains nothing that looks like yes, but "theek nahi" contains "theek".
      if (no || negated) return result(t, 'no', 0.9);
      if (yes) return result(t, 'yes', 0.9);
      break;
    }
    default:
      break;
  }

  // 4. Calling family.
  const contact = matchContactTokens(t, vocab.contacts);
  if (has(L.CALL_VERBS)) {
    return result(t, 'call_contact', contact ? 0.95 : 0.75, contact ? { contact: contact.name } : {},
      contact ? { contactId: contact.id } : {});
  }

  // 5. Medicines.
  if (skip && mentionsMedicine) return result(t, 'log_dose', 0.85, doseEntities('skipped'), doseMeta);
  if (strongTaken || (weakTaken && mentionsMedicine)) {
    // "BP ki goli nahi li" → not taken yet: treat like a snooze so she is reminded again.
    if (negated) return result(t, 'log_dose', 0.8, doseEntities('snooze'), doseMeta);
    return result(t, 'log_dose', medIds.length === 1 || all ? 0.95 : 0.8, doseEntities('taken'), doseMeta);
  }

  // 6. Symptoms.
  const symptom = L.SYMPTOMS.find((s) => hasAny(t.skel, s.phrases));
  if (symptom) {
    return result(t, 'log_symptom', 0.9, { symptom: symptom.label, red_flag: symptom.red_flag });
  }

  // 7. Mood said without being asked ("aaj mann udaas hai").
  const mood = classifyMoodTokens(t);
  if (mood && (has(L.MOOD_LOW) || has(L.MOOD_CUES))) return result(t, 'mood_reply', 0.8, { mood });

  // 8. Companionship features.
  if (has(L.STOP_MUSIC)) return result(t, 'stop_music', 0.85);
  if (has(L.MUSIC)) return result(t, 'play_music', 0.9);
  if (has(L.NEWS)) return result(t, 'read_news', 0.9);
  if (has(L.MESSAGES)) return result(t, 'read_messages', 0.85);

  // 9. A bare yes / no with nothing pending. Low confidence; the server decides what it means.
  if (no) return result(t, 'no', 0.5);
  if (yes) return result(t, 'yes', 0.5);

  return result(t, 'unknown', 0);
}

/** Run the matcher over several recogniser alternatives and keep the most confident result. */
export function parseAlternatives(texts: string[], ctx: ParseContext = {}, vocab: Vocab = EMPTY_VOCAB): IntentResult {
  const clean = texts.map((x) => x.trim()).filter(Boolean);
  if (clean.length === 0) return parseWithRules('', ctx, vocab);
  // Emergency in any alternative counts: false positives are safer than false negatives.
  const emergency = clean.find(isEmergency);
  if (emergency) return parseWithRules(emergency, ctx, vocab);
  let best = parseWithRules(clean[0], ctx, vocab);
  for (const alt of clean.slice(1)) {
    if (best.confidence >= 0.9) break;
    const r = parseWithRules(alt, ctx, vocab);
    if (r.confidence > best.confidence) best = r;
  }
  return best;
}

