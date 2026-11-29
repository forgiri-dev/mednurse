/** Text-to-speech behind an interface; the default uses the browser's speechSynthesis. */

export interface TextToSpeech {
  readonly supported: boolean;
  speak(text: string): Promise<void>;
  cancel(): void;
  /** Must be called from a tap: browsers block speech until the user has interacted. */
  unlock(): void;
}

export class BrowserTTS implements TextToSpeech {
  readonly supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  private voice: SpeechSynthesisVoice | null = null;
  private lang: string;
  private rate: number;
  private token = 0;

  constructor(lang = 'hi-IN', rate = 0.85) {
    this.lang = lang;
    this.rate = rate;
    if (this.supported) {
      this.pickVoice();
      speechSynthesis.addEventListener?.('voiceschanged', () => this.pickVoice());
    }
  }

  private pickVoice() {
    const voices = speechSynthesis.getVoices();
    const hindi = voices.filter((v) => v.lang.toLowerCase().startsWith('hi'));
    // Prefer a female Google voice (warmer, and matches "main ... kar rahi hoon").
    this.voice = hindi.find((v) => /google/i.test(v.name)) ?? hindi[0]
      ?? voices.find((v) => v.lang === 'en-IN') ?? null;
  }

  unlock() {
    if (!this.supported) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }

  /** Speaks short sentences one by one (Chrome cuts off long utterances after ~15 s). */
  async speak(text: string): Promise<void> {
    if (!this.supported || !text.trim()) return;
    this.cancel();
    const my = ++this.token;
    const parts = text.split(/(?<=[.?!।])\s+/).map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      if (my !== this.token) return;
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(part);
        u.lang = this.voice?.lang ?? this.lang;
        if (this.voice) u.voice = this.voice;
        u.rate = this.rate;
        u.pitch = 1;
        // Safety net: some browsers never fire onend.
        const timer = setTimeout(resolve, 2500 + part.length * 110);
        u.onend = u.onerror = () => {
          clearTimeout(timer);
          resolve();
        };
        speechSynthesis.speak(u);
      });
    }
  }

  cancel() {
    this.token++;
    if (this.supported) speechSynthesis.cancel();
  }
}
