/**
 * The intent JSON contract. Both the local rule matcher and the LLM parser
 * must return this shape (spec section 6).
 */

export type IntentName =
  | 'log_dose'
  | 'log_symptom'
  | 'emergency'
  | 'call_contact'
  | 'mood_reply'
  | 'reminder_reply'
  | 'play_music'
  | 'stop_music'
  | 'read_news'
  | 'read_messages'
  | 'yes'
  | 'no'
  | 'undo'
  | 'unknown';

export type DoseStatus = 'taken' | 'snooze' | 'skipped';
export type MoodLabel = 'good' | 'okay' | 'low';

export interface IntentEntities {
  /** Medicine name as it appears in the schedule (for example "BP tablet"). */
  medicine?: string;
  status?: DoseStatus;
  /** Normalised symptom label (for example "sar dard"). */
  symptom?: string;
  /** True when the symptom is a red flag (chest pain, breathlessness, fainting, slurred speech). */
  red_flag?: boolean;
  /** Contact name or relation as spoken / resolved (for example "beta"). */
  contact?: string;
  mood?: MoodLabel;
  /** "sab" / "dono": the person means every medicine being discussed. */
  all?: boolean;
}

export interface IntentResult {
  intent: IntentName;
  confidence: number;
  entities: IntentEntities;
  original_text: string;
  reply_text: string;
  /** Extra resolution hints. Not part of the LLM contract. */
  meta?: {
    source?: 'rules' | 'llm';
    /** Medicine ids that matched the words (more than one means ambiguous). */
    medicineIds?: number[];
    /** Contact id resolved from a name or relation. */
    contactId?: number;
  };
}

/** What the assistant is waiting for. Shapes how a short reply like "haan" is read. */
export type AwaitingKind =
  | 'reminder'
  | 'medicine_choice'
  | 'mood'
  | 'confirm_call'
  | 'call_choice'
  | 'consent'
  | 'message_reply';

export interface ParseContext {
  awaiting?: AwaitingKind | null;
  /** True for a short while after something was saved, so "galat" can undo it. */
  recentSave?: boolean;
}

/** Vocabulary the matcher needs about this elder's schedule and contacts. */
export interface MedicineVocab {
  id: number;
  name: string;
  nicknames: string[];
  /** "HH:MM" 24h, IST. */
  times: string[];
}

export interface ContactVocab {
  id: number;
  name: string;
  relation_aliases: string[];
  is_primary: boolean;
}

export interface Vocab {
  medicines: MedicineVocab[];
  contacts: ContactVocab[];
}

export const INTENT_NAMES: IntentName[] = [
  'log_dose', 'log_symptom', 'emergency', 'call_contact', 'mood_reply', 'reminder_reply',
  'play_music', 'stop_music', 'read_news', 'read_messages', 'yes', 'no', 'undo', 'unknown',
];
