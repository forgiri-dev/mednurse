/**
 * Speech-to-text behind an interface, so a better Indic engine (Bhashini, a cloud
 * STT) can replace the browser one without touching the app.
 */

export interface SttResult {
  /** Best guess first, then the recogniser's alternatives. Empty when nothing was heard. */
  transcripts: string[];
}

export interface SpeechToText {
  readonly supported: boolean;
  listen(opts?: { onInterim?: (text: string) => void }): Promise<SttResult>;
  /** Stop and return what was heard so far. */
  stop(): void;
  /** Stop and discard. */
  abort(): void;
}

export class SttPermissionError extends Error {}

// The Web Speech API is not in TypeScript's DOM lib yet; this is the part we use.
interface RecognitionAlternative { transcript: string; confidence: number }
interface RecognitionResult { isFinal: boolean; length: number; [i: number]: RecognitionAlternative }
interface RecognitionEvent { resultIndex: number; results: { length: number; [i: number]: RecognitionResult } }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function getCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/**
 * Chrome's recogniser (it sends audio to Google for transcription; see LIMITATIONS.md).
 * Elderly speakers pause mid-sentence, so we keep the session open until a quiet
 * gap of `silenceMs` after the last words, or `maxMs` in total.
 */
export class WebSpeechSTT implements SpeechToText {
  readonly supported = !!getCtor();
  private rec: Recognition | null = null;
  private lang: string;
  private silenceMs: number;
  private maxMs: number;

  constructor(lang = 'hi-IN', silenceMs = 1800, maxMs = 12000) {
    this.lang = lang;
    this.silenceMs = silenceMs;
    this.maxMs = maxMs;
  }

  listen(opts: { onInterim?: (text: string) => void } = {}): Promise<SttResult> {
    const Ctor = getCtor();
    if (!Ctor) return Promise.resolve({ transcripts: [] });
    this.abort();

    return new Promise<SttResult>((resolve, reject) => {
      const rec = new Ctor();
      this.rec = rec;
      rec.lang = this.lang;
      // Continuous mode lets her pause mid-sentence. Chrome on Android repeats words in
      // continuous mode, so there we rely on its own end-of-speech detection instead.
      rec.continuous = !/Android/i.test(navigator.userAgent);
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      // Final segments joined in order; alternatives kept for the last segment only.
      const finals: string[] = [];
      let lastAlternatives: string[] = [];
      let interim = '';
      let silenceTimer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const maxTimer = setTimeout(() => rec.stop(), this.maxMs);

      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(maxTimer);
        clearTimeout(silenceTimer);
        const head = finals.join(' ').trim() || interim.trim();
        const prefix = finals.slice(0, -1).join(' ');
        const alts = lastAlternatives.slice(1).map((a) => `${prefix} ${a}`.trim());
        resolve({ transcripts: head ? [head, ...alts.filter((a) => a && a !== head)] : [] });
      };

      rec.onresult = (e) => {
        interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) {
            finals.push(r[0].transcript);
            lastAlternatives = Array.from({ length: r.length }, (_, k) => r[k].transcript);
          } else {
            interim += r[0].transcript;
          }
        }
        opts.onInterim?.([...finals, interim].join(' ').trim());
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(() => rec.stop(), this.silenceMs);
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          done = true;
          clearTimeout(maxTimer);
          reject(new SttPermissionError(e.error));
        }
        // 'no-speech', 'aborted', 'network': fall through to onend with whatever we have.
      };
      rec.onend = finish;
      try {
        rec.start();
      } catch (err) {
        clearTimeout(maxTimer);
        reject(err);
      }
    });
  }

  stop() {
    this.rec?.stop();
  }

  abort() {
    this.rec?.abort();
    this.rec = null;
  }
}
