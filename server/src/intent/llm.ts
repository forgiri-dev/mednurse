/**
 * Layer 2 of intent understanding: an optional LLM that returns the same strict
 * JSON contract as the rule matcher. Only the transcript text is sent, never audio.
 *
 * The default provider is Google Gemini on its free tier. Any other model can be
 * added by implementing LlmProvider.
 */
import { INTENT_NAMES, type IntentResult, type ParseContext, type Vocab } from '../../../shared/src/intent/types.ts';

export interface LlmProvider {
  readonly name: string;
  /** Returns null when the model fails, times out or returns something invalid. */
  parse(text: string, ctx: ParseContext, vocab: Vocab, timeoutMs: number): Promise<IntentResult | null>;
}

export class NoLlm implements LlmProvider {
  readonly name = 'none';
  async parse() {
    return null;
  }
}

const SYSTEM_PROMPT = `You are the language understanding layer of MedNurse, a voice companion for an elderly
woman in India who speaks Hindi and Hinglish. You receive one transcribed utterance (Devanagari or Roman
script, possibly with recognition errors) plus context, and return ONLY a JSON object.

Intents:
- log_dose: she says she took (or did not take / will skip) a medicine. entities.status = taken|snooze|skipped.
  "snooze" means not yet / later. Set entities.medicine to the exact "name" from the medicine list when you can tell.
- reminder_reply: reply to a medicine reminder (only when awaiting is "reminder").
- log_symptom: she reports a symptom. entities.symptom = short Hinglish label like "sar dard".
  entities.red_flag = true ONLY for chest pain, breathlessness, fainting, slurred speech or one-sided weakness.
- emergency: she asks for help or is in danger (bachao, madad, gir gayi, emergency).
- call_contact: she wants to call someone. entities.contact = the exact contact "name" from the list.
- mood_reply: how she feels emotionally. entities.mood = good|okay|low.
- play_music, stop_music, read_news, read_messages: companionship features.
- yes / no: a bare agreement or refusal (for consent or "shall I call?" questions).
- undo: she says the last thing saved was wrong.
- unknown: anything else, including small talk.

Rules:
- Never diagnose, never suggest a dose or a medicine. Do not invent medicines or contacts.
- confidence is 0..1. Use below 0.5 when unsure.
- reply_text: only for "unknown" small talk, one short warm Hinglish sentence addressing her as "<name> ji",
  with no medical advice. Otherwise "".`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: { type: 'STRING', enum: INTENT_NAMES },
    confidence: { type: 'NUMBER' },
    entities: {
      type: 'OBJECT',
      properties: {
        medicine: { type: 'STRING' },
        status: { type: 'STRING', enum: ['taken', 'snooze', 'skipped'] },
        symptom: { type: 'STRING' },
        red_flag: { type: 'BOOLEAN' },
        contact: { type: 'STRING' },
        mood: { type: 'STRING', enum: ['good', 'okay', 'low'] },
        all: { type: 'BOOLEAN' },
      },
    },
    reply_text: { type: 'STRING' },
  },
  required: ['intent', 'confidence', 'entities', 'reply_text'],
};

/** Strict validation: anything off-contract is rejected, and the rules are used instead. */
export function validateLlmOutput(raw: unknown, text: string, vocab: Vocab): IntentResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.intent !== 'string' || !INTENT_NAMES.includes(o.intent as never)) return null;
  const confidence = typeof o.confidence === 'number' ? Math.max(0, Math.min(1, o.confidence)) : 0.5;
  const e = (o.entities && typeof o.entities === 'object' ? o.entities : {}) as Record<string, unknown>;
  const entities: IntentResult['entities'] = {};
  if (typeof e.medicine === 'string' && e.medicine) entities.medicine = e.medicine;
  if (e.status === 'taken' || e.status === 'snooze' || e.status === 'skipped') entities.status = e.status;
  if (typeof e.symptom === 'string' && e.symptom) entities.symptom = e.symptom.slice(0, 60);
  if (typeof e.red_flag === 'boolean') entities.red_flag = e.red_flag;
  if (typeof e.contact === 'string' && e.contact) entities.contact = e.contact;
  if (e.mood === 'good' || e.mood === 'okay' || e.mood === 'low') entities.mood = e.mood;
  if (e.all === true) entities.all = true;

  const meta: IntentResult['meta'] = { source: 'llm' };
  if (entities.medicine) {
    const m = vocab.medicines.find((x) => x.name.toLowerCase() === entities.medicine!.toLowerCase());
    meta.medicineIds = m ? [m.id] : [];
  }
  if (entities.contact) {
    const c = vocab.contacts.find((x) => x.name.toLowerCase() === entities.contact!.toLowerCase());
    if (c) meta.contactId = c.id;
  }
  const reply = typeof o.reply_text === 'string' ? o.reply_text.slice(0, 200) : '';
  return { intent: o.intent as IntentResult['intent'], confidence, entities, original_text: text, reply_text: reply, meta };
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';
  private apiKey: string;
  private model: string;
  private elderName: string;
  /** Some models reject thinkingConfig; remember that after the first 400. */
  private sendThinkingConfig = true;

  constructor(apiKey: string, model: string, elderName = 'Kamla') {
    this.apiKey = apiKey;
    this.model = model;
    this.elderName = elderName;
  }

  async parse(text: string, ctx: ParseContext, vocab: Vocab, timeoutMs: number): Promise<IntentResult | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    const input = {
      utterance: text,
      awaiting: ctx.awaiting ?? null,
      elder_name: this.elderName,
      medicines: vocab.medicines.map((m) => ({ name: m.name, nicknames: m.nicknames, times: m.times })),
      contacts: vocab.contacts.map((c) => ({ name: c.name, relations: c.relation_aliases })),
    };
    const signal = AbortSignal.timeout(timeoutMs);
    const request = () => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          // Intent parsing needs no long reasoning; keep latency inside the 3 s budget.
          ...(this.sendThinkingConfig ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    });
    try {
      let res = await request();
      if (res.status === 400 && this.sendThinkingConfig) {
        this.sendThinkingConfig = false;
        res = await request();
      }
      if (!res.ok) {
        console.warn(`[llm] gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const out = body.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!out) return null;
      return validateLlmOutput(JSON.parse(out), text, vocab);
    } catch (err) {
      console.warn(`[llm] gemini failed: ${(err as Error).name === 'TimeoutError' ? 'timeout' : (err as Error).message}`);
      return null;
    }
  }
}
