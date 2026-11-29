import { describe, expect, it } from 'vitest';
import { parseWithRules } from '../src/intent/rules.ts';
import type { AwaitingKind, IntentEntities, IntentName } from '../src/intent/types.ts';
import { vocab } from './fixtures.ts';

interface Case {
  text: string;
  intent: IntentName;
  awaiting?: AwaitingKind;
  /** Entity values that must match exactly. */
  expect?: Partial<IntentEntities>;
  /** Several medicines matched (ambiguous), so the app must ask a follow-up. */
  ambiguous?: boolean;
}

/**
 * The phrase set from spec section 9.4: Hindi (Devanagari, as Chrome returns it)
 * and Hinglish (Roman) with spelling and phrasing variations.
 */
const CASES: Case[] = [
  // --- Voice medicine logging ---
  { text: 'Maine BP ki goli kha li', intent: 'log_dose', expect: { medicine: 'BP tablet', status: 'taken' } },
  { text: 'मैंने बीपी की गोली खा ली', intent: 'log_dose', expect: { medicine: 'BP tablet', status: 'taken' } },
  { text: 'bp wali goli le li', intent: 'log_dose', expect: { medicine: 'BP tablet', status: 'taken' } },
  { text: 'b.p. ki dawai le liya', intent: 'log_dose', expect: { medicine: 'BP tablet', status: 'taken' } },
  { text: 'blood pressure wali dawai le li', intent: 'log_dose', expect: { medicine: 'BP tablet' } },
  { text: 'sugar ki goli kha li hai', intent: 'log_dose', expect: { medicine: 'Sugar tablet', status: 'taken' } },
  { text: 'शुगर वाली दवाई ले ली', intent: 'log_dose', expect: { medicine: 'Sugar tablet', status: 'taken' } },
  { text: 'raat wali cholesterol ki goli kha li', intent: 'log_dose', expect: { medicine: 'Cholesterol tablet', status: 'taken' } },
  { text: 'maine thyroid ki dawai le liya', intent: 'log_dose', expect: { medicine: 'Thyroid tablet' } },
  { text: 'थायराइड की गोली खा ली', intent: 'log_dose', expect: { medicine: 'Thyroid tablet' } },
  { text: 'calcium wali tablet kha chuki hoon', intent: 'log_dose', expect: { medicine: 'Calcium' } },
  { text: 'कैल्शियम ले लिया', intent: 'log_dose', expect: { medicine: 'Calcium' } },
  { text: 'cholesterol ki goli kha li', intent: 'log_dose', expect: { medicine: 'Cholesterol tablet' } },
  { text: 'कोलेस्ट्रॉल की गोली ले ली', intent: 'log_dose', expect: { medicine: 'Cholesterol tablet' } },
  { text: 'dopahar wali goli le li', intent: 'log_dose', expect: { medicine: 'Calcium' } },
  { text: '9 baje wali goli kha li', intent: 'log_dose', expect: { medicine: 'Sugar tablet' } },
  { text: 'subah wali goli kha li', intent: 'log_dose', ambiguous: true },
  { text: 'goli kha li', intent: 'log_dose', expect: { status: 'taken' } },
  { text: 'दवाई खा ली', intent: 'log_dose', expect: { status: 'taken' } },
  { text: 'goli kha li maine', intent: 'log_dose', expect: { status: 'taken' } },
  { text: 'BP ki goli nahi li abhi', intent: 'log_dose', expect: { medicine: 'BP tablet', status: 'snooze' } },
  { text: 'aaj sugar wali nahi leni', intent: 'log_dose', expect: { medicine: 'Sugar tablet', status: 'skipped' } },

  // --- Replies to a spoken reminder ---
  { text: 'haan le li', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'taken' } },
  { text: 'हाँ ले ली', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'taken' } },
  { text: 'haan', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'taken' } },
  { text: 'ha kha li', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'taken' } },
  { text: 'ho gaya', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'taken' } },
  { text: 'thodi der mein', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'snooze' } },
  { text: 'थोड़ी देर में', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'snooze' } },
  { text: 'baad mein le lungi', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'snooze' } },
  { text: 'abhi nahi', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'snooze' } },
  { text: 'nahi leni', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'skipped' } },
  { text: 'नहीं लेनी', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'skipped' } },
  { text: 'aaj nahi khani', awaiting: 'reminder', intent: 'reminder_reply', expect: { status: 'skipped' } },

  // --- Symptoms ---
  { text: 'sar dard hai', intent: 'log_symptom', expect: { symptom: 'sar dard', red_flag: false } },
  { text: 'सिर में दर्द है', intent: 'log_symptom', expect: { symptom: 'sar dard' } },
  { text: 'sardard ho raha hai', intent: 'log_symptom', expect: { symptom: 'sar dard' } },
  { text: 'chakkar aa raha hai', intent: 'log_symptom', expect: { symptom: 'chakkar' } },
  { text: 'चक्कर आ रहा है', intent: 'log_symptom', expect: { symptom: 'chakkar' } },
  { text: 'kal raat neend nahi aayi', intent: 'log_symptom', expect: { symptom: 'neend nahi aayi' } },
  { text: 'नींद नहीं आई', intent: 'log_symptom', expect: { symptom: 'neend nahi aayi' } },
  { text: 'bukhar lag raha hai', intent: 'log_symptom', expect: { symptom: 'bukhar' } },
  { text: 'pet mein dard hai', intent: 'log_symptom', expect: { symptom: 'pet dard' } },
  { text: 'seene mein dard ho raha hai', intent: 'log_symptom', expect: { red_flag: true } },
  { text: 'सांस लेने में दिक्कत हो रही है', intent: 'log_symptom', expect: { red_flag: true } },
  { text: 'chhati mein dard hai', intent: 'log_symptom', expect: { red_flag: true } },
  { text: 'bolne mein dikkat ho rahi hai', intent: 'log_symptom', expect: { red_flag: true } },

  // --- Calling family ---
  { text: 'beta ko phone lagao', intent: 'call_contact', expect: { contact: 'Rahul' } },
  { text: 'Rahul ko call karo', intent: 'call_contact', expect: { contact: 'Rahul' } },
  { text: 'बेटे को फोन लगाओ', intent: 'call_contact', expect: { contact: 'Rahul' } },
  { text: 'राहुल को फ़ोन करो', intent: 'call_contact', expect: { contact: 'Rahul' } },
  { text: 'beti se baat karao', intent: 'call_contact', expect: { contact: 'Priya' } },
  { text: 'प्रिया को फ़ोन करो', intent: 'call_contact', expect: { contact: 'Priya' } },
  { text: 'doctor sahab ko phone karo', intent: 'call_contact', expect: { contact: 'Dr. Sharma' } },
  { text: 'phone lagao', intent: 'call_contact' },

  // --- Mood check-in ---
  { text: 'aaj mann theek nahi', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'low' } },
  { text: 'आज मन ठीक नहीं है', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'low' } },
  { text: 'bahut accha hai', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'good' } },
  { text: 'मन अच्छा है', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'good' } },
  { text: 'theek hai', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'okay' } },
  { text: 'ठीक ठाक', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'okay' } },
  { text: 'udaas hoon', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'low' } },
  { text: 'akela lagta hai', awaiting: 'mood', intent: 'mood_reply', expect: { mood: 'low' } },
  { text: 'aaj mann bahut udaas hai', intent: 'mood_reply', expect: { mood: 'low' } },

  // --- Companionship ---
  { text: 'bhajan chalao', intent: 'play_music' },
  { text: 'भजन सुनाओ', intent: 'play_music' },
  { text: 'aaj ki khabar sunao', intent: 'read_news' },
  { text: 'समाचार सुनाओ', intent: 'read_news' },
  { text: 'koi sandesh aaya kya', intent: 'read_messages' },
  { text: 'band karo', intent: 'stop_music' },

  // --- Consent / confirmation ---
  { text: 'haan', awaiting: 'consent', intent: 'yes' },
  { text: 'ji haan bilkul', awaiting: 'consent', intent: 'yes' },
  { text: 'nahi', awaiting: 'consent', intent: 'no' },
  { text: 'नहीं', awaiting: 'confirm_call', intent: 'no' },
  { text: 'haan lagao', awaiting: 'confirm_call', intent: 'yes' },

  // --- Follow-up answers ---
  { text: 'sugar wali', awaiting: 'medicine_choice', intent: 'log_dose', expect: { medicine: 'Sugar tablet' } },
  { text: 'dono', awaiting: 'medicine_choice', intent: 'log_dose', expect: { all: true } },
  { text: 'Priya ko', awaiting: 'call_choice', intent: 'call_contact', expect: { contact: 'Priya' } },
];

function check(c: Case): string | null {
  const r = parseWithRules(c.text, { awaiting: c.awaiting ?? null }, vocab);
  if (r.intent !== c.intent) return `intent ${r.intent}, expected ${c.intent}`;
  for (const [k, v] of Object.entries(c.expect ?? {})) {
    const got = (r.entities as Record<string, unknown>)[k];
    if (got !== v) return `${k}=${String(got)}, expected ${String(v)}`;
  }
  if (c.ambiguous && (r.meta?.medicineIds?.length ?? 0) < 2) return 'expected several medicine candidates';
  return null;
}

describe('rule-based intent parser', () => {
  it('has at least 40 test phrases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40);
  });

  it('reaches at least 85% accuracy on the phrase set', () => {
    const failures = CASES.map((c) => ({ c, err: check(c) })).filter((x) => x.err);
    const accuracy = 1 - failures.length / CASES.length;
    if (failures.length) {
      console.log(failures.map((f) => `  "${f.c.text}" → ${f.err}`).join('\n'));
    }
    console.log(`Intent accuracy: ${(accuracy * 100).toFixed(1)}% (${CASES.length - failures.length}/${CASES.length})`);
    expect(accuracy).toBeGreaterThanOrEqual(0.85);
  });

  // Each phrase as its own test, so a regression points at the exact phrase.
  for (const c of CASES) {
    it(`${c.awaiting ? `[${c.awaiting}] ` : ''}${c.text}`, () => {
      expect(check(c)).toBeNull();
    });
  }
});
