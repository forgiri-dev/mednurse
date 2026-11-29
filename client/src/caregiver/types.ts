/** Shapes returned by GET /api/dashboard. */

export interface Dose {
  id: number;
  medicine_id: number;
  medicine: string;
  spoken: string;
  dose: string;
  scheduled_at: number;
  status: 'pending' | 'taken' | 'skipped' | 'missed';
  confirmed_at: number | null;
  source: string | null;
  reminded_at: number | null;
  snoozed_until: number | null;
}

export interface Medicine {
  id: number;
  name: string;
  nicknames: string[];
  dose: string;
  times: string[];
}

export interface Contact {
  id: number;
  name: string;
  relation_aliases: string[];
  phone: string;
  is_primary: boolean;
}

export interface Alert {
  id: number;
  type: 'emergency' | 'missed_dose' | 'low_mood' | 'red_flag_symptom' | string;
  payload: Record<string, unknown>;
  created_at: number;
  acknowledged_at: number | null;
}

export interface Mood { id: number; label: 'good' | 'okay' | 'low'; text: string; created_at: number }
export interface Symptom { id: number; text: string; normalized_symptom: string; red_flag: number; created_at: number }
export interface Message { id: number; direction: 'to_elder' | 'from_elder'; sender: string; body: string; created_at: number; read_at: number | null }
export interface Outbox { id: number; channel: string; recipient: string; body: string; created_at: number }

export interface Dashboard {
  now: number;
  shared: boolean;
  consent: string | null;
  consentText: string | null;
  consentAt: number | null;
  elder: { name: string; age: number; city: string };
  patientId: number;
  viewer: 'admin' | 'caregiver';
  caregiver: { name: string; relation: string } | null;
  lastActive: number | null;
  elderConnected: boolean;
  demoMode: boolean;
  clockOffsetMs: number;
  llm: string;
  alerts: Alert[];
  activeEmergency: Alert | null;
  outbox: Outbox[];
  medicines: Medicine[];
  contacts: Contact[];
  // Present only when she has consented to sharing.
  today?: Dose[];
  adherence?: { percent: number | null; days: { date: string; taken: number; total: number }[] };
  moods?: Mood[];
  symptoms?: Symptom[];
  repeated?: { label: string; count: number }[];
  messages?: Message[];
  stats?: {
    interactions: number;
    understoodPercent: number | null;
    corrected: number;
    activeDays: number;
    reminderResponsePercent: number | null;
    byIntent: Record<string, number>;
  };
}
