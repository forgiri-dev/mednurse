/**
 * The elder app: one screen, one giant mic button. Everything is spoken; text is
 * only a large backup. No menus, no swiping, no time-limited popups.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import './elder.css';
import { ApiError, api, store } from '../api.ts';
import { WebSpeechSTT, SttPermissionError } from '../speech/SpeechToText.ts';
import { BrowserTTS } from '../speech/TextToSpeech.ts';
import * as music from './music.ts';
import { hi } from '../../../shared/src/i18n/hi.ts';
import { isEmergency, parseWithRules } from '../../../shared/src/intent/rules.ts';
import type { Vocab } from '../../../shared/src/intent/types.ts';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking' | 'done';

interface Prompt { say: string; listen: boolean; kind: string }
interface Reply {
  say: string;
  listen: boolean;
  intent: string;
  action?:
    | { type: 'call'; name: string; phone: string }
    | { type: 'emergency'; call: { name: string; phone: string } | null; alertId: number }
    | { type: 'play_music'; track: { id: string; title: string } }
    | { type: 'stop_music' };
}
interface ElderState {
  deviceCode: string;
  elderName: string;
  caregiverName: string;
  consent: string | null;
  primary: { name: string; phone: string } | null;
  vocab: Vocab;
  contacts: { id: number; name: string; phone: string }[];
  pendingPrompt: Prompt | null;
}
interface QueuedRequest { path: string; body: unknown }

const stt = new WebSpeechSTT('hi-IN');
const tts = new BrowserTTS('hi-IN', 0.85);
const USE_TEL = import.meta.env.VITE_USE_TEL === '1';
const DEBUG = new URLSearchParams(location.search).has('debug');
const STATE_KEY = 'mednurse.elder.state';
const QUEUE_KEY = 'mednurse.elder.queue';
const CODE_KEY = 'mednurse.elder.code';

/**
 * The device code identifies whose phone this is. It comes from the link the family
 * opened (/elder/<code>) and is remembered, so the installed app (which starts at /elder)
 * keeps working.
 */
let deviceCode: string | null = (() => {
  const m = location.pathname.match(/^\/elder\/([^/?#]+)/);
  if (m) {
    store.set(CODE_KEY, m[1]);
    return m[1];
  }
  return store.get<string | null>(CODE_KEY, null);
})();

const NOT_LINKED = 'Yeh phone abhi kisi se juda nahi hai. Ghar walon se naya link khulwaiye.';
const DISABLED = 'MedNurse abhi band hai. Ghar walon se baat kijiye.';

const LABELS: Record<Phase, string> = {
  idle: 'Boliye',
  listening: 'Sun rahi hoon…',
  thinking: 'Ek pal…',
  speaking: 'Bol rahi hoon…',
  done: 'Ho gaya',
};

function getLocation(timeoutMs = 10000): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 },
    );
  });
}

export function ElderApp() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState('');
  const [message, setMessage] = useState('Button dabakar boliye.');
  const [info, setInfo] = useState<ElderState | null>(() => store.get<ElderState | null>(STATE_KEY, null));
  const [pending, setPending] = useState<Prompt | null>(null);
  const [emergency, setEmergency] = useState<{ name: string; located: 'finding' | 'sent' | 'none' } | null>(null);
  const [call, setCall] = useState<{ name: string; phone: string } | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [debugText, setDebugText] = useState('');

  const unlocked = useRef(false);
  const phaseRef = useRef<Phase>('idle');
  const queuedPrompt = useRef<Prompt | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const infoRef = useRef(info);
  infoRef.current = info;

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  // --- Server state, cached for offline use -------------------------------
  const refresh = async () => {
    try {
      const s = await api<ElderState>('/api/elder/state', { code: deviceCode });
      if (s.deviceCode !== deviceCode) {
        deviceCode = s.deviceCode;
        store.set(CODE_KEY, s.deviceCode);
      }
      setInfo(s);
      store.set(STATE_KEY, s);
      if (s.pendingPrompt && !unlocked.current) {
        setPending(s.pendingPrompt);
        setMessage(s.pendingPrompt.say);
      }
      return true;
    } catch (err) {
      // Unknown or disabled phone: say so in plain words. Offline: keep the cached copy.
      if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
        setMessage(err.status === 404 ? NOT_LINKED : DISABLED);
      }
      return false;
    }
  };

  const flushQueue = async () => {
    const q = store.get<QueuedRequest[]>(QUEUE_KEY, []);
    if (!q.length) return;
    const rest: QueuedRequest[] = [];
    for (const item of q) {
      try { await api(item.path, { body: item.body, code: deviceCode }); } catch { rest.push(item); }
    }
    store.set(QUEUE_KEY, rest);
  };

  const enqueue = (item: QueuedRequest) => store.set(QUEUE_KEY, [...store.get<QueuedRequest[]>(QUEUE_KEY, []), item]);

  // --- Speaking and listening ---------------------------------------------
  const say = async (text: string, listenAfter: boolean) => {
    clearTimeout(doneTimer.current);
    go('speaking');
    setMessage(text);
    await tts.speak(text);
    if (phaseRef.current !== 'speaking') return; // she tapped to interrupt
    if (queuedPrompt.current) {
      const p = queuedPrompt.current;
      queuedPrompt.current = null;
      return say(p.say, p.listen);
    }
    if (listenAfter) return listen();
    go('done');
    doneTimer.current = setTimeout(() => { if (phaseRef.current === 'done') go('idle'); }, 4000);
  };

  const listen = async () => {
    clearTimeout(doneTimer.current);
    if (!stt.supported) {
      go('idle');
      setMessage('Is browser mein awaaz pehchanne ki suvidha nahi hai. Kripya Chrome mein kholiye.');
      return;
    }
    go('listening');
    setHeard('');
    try {
      const r = await stt.listen({ onInterim: setHeard });
      if (phaseRef.current !== 'listening') return;
      await handleHeard(r.transcripts);
    } catch (err) {
      go('idle');
      setMessage(err instanceof SttPermissionError
        ? 'Microphone ki ijaazat chahiye. Ghar walon se Chrome mein microphone chalu karwa lijiye.'
        : hi.notHeard);
    }
  };

  const handleHeard = async (texts: string[]) => {
    if (!texts.length) return say(hi.notHeard, false);
    setHeard(texts[0]);
    // Emergency is decided here, on the phone, before any network call.
    const emergencyText = texts.find(isEmergency);
    if (emergencyText) return startEmergency(emergencyText);
    go('thinking');
    try {
      const reply = await api<Reply>('/api/interact', { body: { texts }, code: deviceCode, timeoutMs: 7000 });
      await handleReply(reply);
    } catch {
      await offlineReply(texts);
    }
  };

  const handleReply = async (reply: Reply) => {
    const a = reply.action;
    if (a?.type === 'emergency') return startEmergency(reply.say, a.alertId);
    if (a?.type === 'call') openCall(a.name, a.phone);
    if (a?.type === 'stop_music') { music.stop(); setPlaying(null); }
    await say(reply.say, reply.listen);
    if (a?.type === 'play_music') {
      setPlaying(a.track.title);
      music.play(a.track.id, () => setPlaying(null));
    }
  };

  /** No server: still handle calling family; queue dose logs; never show an error. */
  const offlineReply = async (texts: string[]) => {
    const s = infoRef.current;
    const r = parseWithRules(texts[0], {}, s?.vocab ?? { medicines: [], contacts: [] });
    if (r.intent === 'call_contact' && s) {
      const c = s.contacts.find((x) => x.id === r.meta?.contactId) ?? s.contacts[0];
      if (c) {
        openCall(c.name, c.phone);
        return say(hi.calling(c.name), false);
      }
    }
    if (r.intent === 'log_dose' || r.intent === 'log_symptom' || r.intent === 'mood_reply') {
      enqueue({ path: '/api/interact', body: { texts } });
      return say('Theek hai, maine sun liya. Internet aate hi likh dungi.', false);
    }
    return say("Abhi internet nahi chal raha. Thodi der baad boliye. Zaroorat ho toh 'bachao' boliye.", false);
  };

  // --- Calls and emergency ---------------------------------------------------
  const openCall = (name: string, phone: string) => {
    setCall({ name, phone });
    if (USE_TEL) window.location.href = `tel:${phone}`;
    setTimeout(() => setCall((c) => (c?.phone === phone ? null : c)), 30000);
  };

  const startEmergency = async (text: string, knownAlertId?: number) => {
    const s = infoRef.current;
    const name = s?.primary?.name ?? s?.caregiverName ?? 'ghar walon';
    setEmergency({ name, located: 'finding' });
    if (s?.primary) openCall(s.primary.name, s.primary.phone);
    const spoken = say(hi.emergency(name), false);
    const loc = getLocation();

    let alertId = knownAlertId;
    if (alertId === undefined) {
      try {
        const r = await api<Reply>('/api/emergency', { body: { text }, code: deviceCode, timeoutMs: 5000 });
        if (r.action?.type === 'emergency') alertId = r.action.alertId;
      } catch { /* offline: queued below with the location */ }
    }
    const p = await loc;
    setEmergency((e) => (e ? { ...e, located: p ? 'sent' : 'none' } : e));
    if (alertId !== undefined) {
      if (p) api(`/api/emergency/${alertId}/location`, { body: p, code: deviceCode }).catch(() => {});
    } else {
      enqueue({ path: '/api/emergency', body: { text, location: p } });
    }
    await spoken;
  };

  // --- Prompts pushed by the server (reminders, mood, messages) --------------
  const onPrompt = (p: Prompt) => {
    if (p.kind === 'emergency_ack') {
      setEmergency(null);
      if (unlocked.current) void say(p.say, false);
      else setMessage(p.say);
      return;
    }
    if (!unlocked.current) {
      // Browsers block sound until the first tap; show it and pulse the button.
      setPending(p);
      setMessage(p.say);
      return;
    }
    if (phaseRef.current === 'listening' || phaseRef.current === 'thinking' || phaseRef.current === 'speaking') {
      queuedPrompt.current = p;
      return;
    }
    void say(p.say, p.listen);
  };
  const onPromptRef = useRef(onPrompt);
  onPromptRef.current = onPrompt;

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    // Fetch state first: in demo mode it tells us the device code to listen on.
    void refresh().then((ok) => {
      if (closed || (!ok && !deviceCode)) return;
      es = new EventSource(`/api/events/elder${deviceCode ? `?code=${encodeURIComponent(deviceCode)}` : ''}`);
      es.addEventListener('prompt', (e) => onPromptRef.current(JSON.parse((e as MessageEvent).data)));
      es.addEventListener('reload', () => location.reload());
      es.onopen = () => {
        setOnline(true);
        void flushQueue();
      };
    });
    const up = () => { setOnline(true); void flushQueue(); void refresh(); };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const retry = setInterval(() => { void flushQueue(); }, 15000);
    return () => {
      closed = true;
      es?.close();
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      clearInterval(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- The one button --------------------------------------------------------
  const onTap = async () => {
    if (playing) {
      music.stop();
      setPlaying(null);
      go('idle');
      setMessage(hi.musicStopped);
      return;
    }
    if (call && !emergency) setCall(null);
    const ph = phaseRef.current;
    if (ph === 'listening') return stt.stop();
    if (ph === 'thinking') return;
    if (ph === 'speaking') {
      tts.cancel();
      return listen();
    }
    if (!unlocked.current) {
      unlocked.current = true;
      tts.unlock();
      music.unlockAudio();
      const s = infoRef.current;
      if (!s || s.consent === null || s.consent === undefined || pending) {
        setPending(null);
        try {
          go('thinking');
          const reply = await api<Reply>('/api/interact', { body: { event: 'start' }, code: deviceCode, timeoutMs: 5000 });
          return handleReply(reply);
        } catch {
          return listen();
        }
      }
    }
    if (pending) {
      const p = pending;
      setPending(null);
      return say(p.say, p.listen);
    }
    return listen();
  };

  const onDebugSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = debugText.trim();
    if (!text) return;
    if (!unlocked.current) { unlocked.current = true; tts.unlock(); music.unlockAudio(); }
    setDebugText('');
    tts.cancel();
    void handleHeard([text]);
  };

  const name = info?.elderName ?? 'Kamla';
  const visualPhase = playing ? 'music' : phase;
  const buttonLabel = playing ? 'Rokne ke liye dabaiye' : pending && phase === 'idle' ? 'Sunne ke liye dabaiye' : LABELS[phase];

  return (
    <main className={`elder ${emergency ? 'is-emergency' : ''}`}>
      <header className="elder-top">
        <p className="elder-greet">Namaste {name} ji</p>
        {!online && <p className="elder-offline">Internet nahi hai. Emergency phir bhi chalega.</p>}
      </header>

      {emergency && (
        <section className="elder-emergency" aria-live="assertive">
          <p className="big">Madad aa rahi hai</p>
          <p>{emergency.name} ko khabar di gayi.</p>
          <p>{emergency.located === 'finding' ? 'Aapki jagah dhoondh rahi hoon…' : emergency.located === 'sent' ? 'Aapki jagah bhej di gayi.' : 'Jagah nahi mili, phir bhi khabar di gayi.'}</p>
        </section>
      )}

      <button
        type="button"
        className={`mic mic-${visualPhase} ${pending && phase === 'idle' ? 'mic-attention' : ''}`}
        onClick={onTap}
        aria-label={buttonLabel}
      >
        <span className="mic-icon" aria-hidden="true">
          {phase === 'done' && !playing ? (
            <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          ) : playing ? (
            <svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" /></svg>
          ) : (
            <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" /><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          )}
        </span>
        <span className="mic-label">{buttonLabel}</span>
      </button>

      <section className="elder-text" aria-live="polite">
        {heard && (phase === 'listening' || phase === 'thinking') ? (
          <p className="heard">“{heard}”</p>
        ) : (
          <p className="said">{playing ? `${playing} chal raha hai` : message}</p>
        )}
      </section>

      {call && (
        <div className={`call-screen ${emergency ? 'call-emergency' : ''}`} role="dialog" aria-label={`${call.name} ko phone`} onClick={() => setCall(null)}>
          {emergency && <p className="call-alarm">Madad aa rahi hai</p>}
          <div className="call-ring" aria-hidden="true" />
          <p className="call-name">{call.name}</p>
          <p className="call-status">Phone lag raha hai…</p>
          {emergency && <p className="call-status">{emergency.located === 'finding' ? 'Aapki jagah dhoondh rahi hoon…' : emergency.located === 'sent' ? 'Aapki jagah bhej di gayi.' : 'Khabar bhej di gayi.'}</p>}
          <p className="call-note">{USE_TEL ? call.phone : 'Demo: asli phone nahi lagaya gaya'}</p>
          <a className="call-dial" href={`tel:${call.phone}`} onClick={(e) => e.stopPropagation()}>Phone karein</a>
        </div>
      )}

      {(DEBUG || !stt.supported) && (
        <form className="elder-debug" onSubmit={onDebugSubmit}>
          <label htmlFor="debug-text">Demo only: type what she would say</label>
          <div>
            <input id="debug-text" value={debugText} onChange={(e) => setDebugText(e.target.value)} placeholder="Maine BP ki goli kha li" />
            <button type="submit">Say</button>
          </div>
        </form>
      )}
    </main>
  );
}
