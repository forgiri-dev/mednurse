# MedNurse — Implementation Plan

MedNurse is the Dawa-Dua prototype (see `Dawa-Dua_Prototype_Prompt.md`) built under a new name.
It is a voice-first medicine and daily-life companion for elderly Hindi speakers, plus a caregiver dashboard.

Constraint: **everything must be free** — no paid APIs, no paid hosting, no paid libraries.

---

## 1. Free stack

| Concern | Choice | Why it is free / fits |
|---|---|---|
| Frontend | React 18 + Vite + `vite-plugin-pwa` | Open source. Two routes: `/elder`, `/caregiver`. |
| Backend | Node.js 22.13+ + Express + TypeScript (Node's built-in type stripping) | Open source, one language across the repo, no build step for the server. |
| Database | SQLite via Node's built-in `node:sqlite` | File-based, zero setup, no native module to compile. |
| Realtime | Server-Sent Events (SSE) | Built into browsers. Meets "dashboard updates within 5 s". |
| Scheduler | In-process interval job (every 15 s) | No external cron or queue service needed. |
| Speech-to-text | Web Speech API `SpeechRecognition`, `lang="hi-IN"` | Free in Chrome (desktop and Android). Hidden behind a `SpeechToText` interface. |
| Text-to-speech | `speechSynthesis`, Hindi voice, rate 0.85 | Free, built into the browser. Hidden behind a `TextToSpeech` interface. |
| Intent layer 1 | Local rule matcher (keywords + regex) | Runs offline, in the browser **and** the server. |
| Intent layer 2 | Optional LLM behind an `LlmProvider` interface | **Google Gemini free tier** (chosen). Off when no key is set. 3 s timeout, then fall back to rules. |
| PDF export | Printable HTML page + `window.print()` ("Save as PDF") | No PDF library or service needed. |
| Telephony / SMS / WhatsApp / news / music | Mock services behind interfaces | Spec puts real telephony out of scope. `tel:` link for the call. |
| Location | Browser Geolocation API | Free. |
| Tests | Vitest | Open source. |
| Phone testing over HTTPS | `@vitejs/plugin-basic-ssl` or a free Cloudflare quick tunnel (`cloudflared tunnel --url`) | Mic and Geolocation need a secure context on Android. |

> Status (29 Nov 2026): implemented. See README.md, DEMO.md and LIMITATIONS.md. File names below were the plan; the final layout is in README.md.
| Optional hosting | Render free web service (Express serves the built client) | Free tier. SQLite resets on redeploy, which is acceptable for a demo. |

The app works fully with **no API keys at all**. The LLM only improves understanding of unusual phrasing.

---

## 2. Repository layout

```
mednurse/
├── package.json            # npm workspaces + "npm run dev" (concurrently)
├── README.md               # setup, run, architecture, swapping mocks, assumptions
├── DEMO.md                 # the 7-step demo script
├── LIMITATIONS.md          # what is mocked, what production needs
├── .env.example            # LLM_PROVIDER=none|ollama|gemini|groq, keys, DEMO_MODE
├── shared/                 # used by both client and server
│   ├── src/intent/types.ts         # Intent JSON contract (section 6 of the spec)
│   ├── src/intent/normalize.ts     # lowercasing, Devanagari↔Roman variants, spelling folding
│   ├── src/intent/rules.ts         # rule-based matcher (emergency, dose, call, symptom, mood, reminder reply)
│   ├── src/intent/lexicon.ts       # keyword lists: emergency words, red-flag symptoms, mood words
│   ├── src/i18n/hi.ts              # every spoken prompt and reply (Hindi/Hinglish)
│   └── test/                       # 40+ phrase tests, emergency tests
├── server/
│   ├── src/index.ts                # Express app, serves API + built client
│   ├── src/db/schema.sql           # tables from spec section 6
│   ├── src/db/seed.ts              # Kamla Devi, Rahul, 5 medicines, 7 days of history
│   ├── src/intent/parse.ts         # LLM first (3 s timeout) → rules fallback → "please repeat"
│   ├── src/intent/llm/*.ts         # NoopProvider, OllamaProvider, GeminiProvider, GroqProvider
│   ├── src/scheduler.ts            # reminders, snooze re-remind, missed-dose, mood-alert rule
│   ├── src/clock.ts                # injectable clock (real time or demo fast-forward)
│   ├── src/sse.ts                  # event bus → /api/events/elder and /api/events/caregiver
│   ├── src/services/               # CallService, MessageService, NewsService, MusicService, LocationService (mocks)
│   ├── src/routes/                 # interact, doses, medicines, contacts, symptoms, moods, alerts, emergency, demo
│   └── test/                       # missed-dose logic, mood-alert rule, dose matching
└── client/
    ├── src/speech/SpeechToText.ts  # interface + WebSpeechSTT
    ├── src/speech/TextToSpeech.ts  # interface + BrowserTTS (picks hi-IN voice)
    ├── src/elder/ElderApp.tsx      # one screen, giant mic, state: idle/listening/thinking/done
    ├── src/elder/useAssistant.ts   # mic → local rules (emergency first) → server /api/interact → speak
    ├── src/caregiver/              # dashboard, medicine/contact editors, symptom export page, alert feed
    └── public/                     # PWA icons, bundled bhajan clips (royalty-free / CC0)
```

**Key design point:** the rule matcher lives in `shared/`. The elder app runs it **in the browser before anything else**. So "Bachao" triggers emergency even when the server or the LLM is down. The server runs the same code as its fallback.

---

## 3. How a voice command flows

1. Kamla ji taps the mic. The screen turns to "Sun rahi hoon…" (listening).
2. `WebSpeechSTT` returns a transcript (several alternatives when available).
3. The browser runs the local rule matcher.
   - If the intent is `emergency`: act at once (tel: link to primary caregiver, send location, POST `/api/emergency`, speak "Ghabraiye mat, main Rahul ko phone kar rahi hoon."). If the POST fails, queue it and retry.
4. Otherwise POST `/api/interact` with the transcript and current context (for example "a reminder for sugar tablet is active").
5. Server: LLM parse (if enabled, 3 s timeout) → else rules → else `unknown`.
6. Server resolves entities (medicine by name / nickname / time of day; contact by relation alias / name).
   - Ambiguous medicine → one short follow-up question, keep the pending context.
7. Read back and save (emergency is the only "act first" case). Every interaction is logged in `interactions`.
8. Server pushes an SSE event. The caregiver dashboard updates.
9. The browser speaks `reply_text`. Screen shows "Ho gaya" (done).

**Read-back rule:** dose, symptom and mood are confirmed by speaking what was saved ("Theek hai, BP ki goli 9 baje li gayi. Shabash!"). If she says "nahi" / "galat" right after, the last save is undone. This keeps her from needing a second confirmation tap on every action.

---

## 4. Scheduler logic (server)

Runs every 15 s against an injectable clock (timezone Asia/Kolkata).

| Moment | Action |
|---|---|
| Start of each day | Create `dose_events` rows (status `pending`) for every medicine time. |
| Scheduled time T | Push `reminder` SSE to elder: "Kamla ji, sugar ki goli ka samay ho gaya hai." |
| Reply "haan le li" | Status `taken`, `confirmed_at`, `source=reminder`. |
| Reply "thodi der mein" | Mark snoozed, re-remind once at T+15. |
| Reply "nahi leni" | Status `skipped`. Caregiver sees it; no alarm. |
| T+30, still not taken/skipped | Status `missed`. Create alert. Mock SMS/WhatsApp to caregiver. SSE to dashboard. |
| Once a day (default 10:00) | Mood check-in: "Aaj aapka mann kaisa hai?" |
| After every mood save | If `low` on ≥2 of the last 3 days → `low_mood` alert. |

**Demo mode** (`DEMO_MODE=1`): the dashboard shows a small demo panel with "Trigger reminder now", "Advance clock 30 min" and "Trigger mood check-in". This lets the 7-step demo run in minutes, not hours. The elder screen never shows these controls.

**Browser audio caveat:** browsers block speech and mic until the user has tapped once. The first mic tap of the session unlocks audio and records voice consent (spec section 7). After that, reminders are spoken automatically and the mic button pulses so she knows to tap and answer.

---

## 5. Build order

Each phase ends with a working, tested slice. Phases follow the priority order of spec section 3.1.

| # | Phase | Output |
|---|---|---|
| 0 | Scaffold | Workspaces, Vite + Express + SQLite, `npm run dev`, Vitest, lint, `.env.example`, README skeleton. |
| 1 | Shared intent core | Types, normalizer, rule matcher, Hindi strings, 40+ phrase tests, emergency tests (100% target). |
| 2 | Data | Schema, seed (5 medicines with nicknames, 7 days of mixed history, 3 symptoms, mood trend, contacts). |
| 3 | Elder shell + speech | Giant mic screen, STT/TTS interfaces, visual states, PWA manifest + service worker. |
| 4 | F1 Voice dose logging | `/api/interact`, medicine matcher, ambiguity follow-up, spoken confirmation, undo. |
| 5 | F2 Reminders | Scheduler, SSE, reminder replies (taken / snooze / skipped), missed-dose alert. |
| 6 | F3 Emergency | Client-side detection, tel:, geolocation, mock SMS/WhatsApp, emergency banner + map link on dashboard. |
| 7 | F4 Symptoms | Logging with original words, red-flag handling (no diagnosis), timeline, printable doctor export. |
| 8 | F5 Call family | Contact resolution by relation/name, tel: link or mocked call screen. |
| 9 | F6 Mood check-in | Daily prompt, good/okay/low classification, 2-in-3-days alert rule. |
| 10 | F7 Caregiver dashboard | Today's doses, 7-day adherence %, mood trend, symptom timeline, last active, alert feed + acknowledge, medicine and contact editors, demo PIN login. |
| 11 | Optional LLM | `LlmProvider` with Ollama / Gemini / Groq, strict JSON validation, 3 s timeout, fallback tests. |
| 12 | Nice-to-haves | News (mock RSS), bhajan player (bundled CC0 clips), family messages read aloud + voice reply. |
| 13 | Docs + polish | README, DEMO.md, LIMITATIONS.md, accuracy report script over `interactions`, phone test via HTTPS tunnel. |

---

## 6. Testing and definition of done

- `shared/test/phrases.test.ts`: at least 40 Hindi/Hinglish phrases with spelling and phrasing variants (for example "kha li", "khaa li", "le li", "le liya", "goli kha li maine"). Reports accuracy; fails below 85%.
- `shared/test/emergency.test.ts`: every emergency phrase must match (100%). Includes noisy variants ("bachaooo", "koi madad karo", "help help").
- `server/test/scheduler.test.ts`: uses the fake clock to test reminder → snooze → re-remind → missed at T+30, and skipped / taken paths.
- `server/test/mood.test.ts`: the 2-of-3-days low mood rule.
- Manual checks from spec section 10: Chrome desktop and Chrome Android, dashboard updates within 5 s, LLM disabled still handles emergency, dose logging and calling.

---

## 7. Assumptions (also go into README)

- One elder and one caregiver per deployment for the prototype.
- Rule matcher accepts both Roman Hinglish and Devanagari, because Chrome `hi-IN` often returns Devanagari text.
- "Nahi leni" means skipped, not missed. Only silence leads to `missed`.
- Read-back with voice undo replaces a separate "are you sure?" step, which is simpler for the elder.
- Caregiver login is a demo PIN. Production needs real auth, encryption at rest and consent records (listed in LIMITATIONS.md).
- Chrome's `SpeechRecognition` sends audio to Google for transcription. This is free but is noted in LIMITATIONS.md and shown to the caregiver.

---

## 8. Git and two-account commits

Commits will be authored by two GitHub accounts (details to be provided).

**How it works:** GitHub links a commit to an account by the **author email**. So each commit is made with that account's name and email. No passwords or tokens are needed to make the commits, only to push.

Per-commit identity (no global config changes):

```bash
git -c user.name="<Name A>" -c user.email="<email A>" commit -m "..."
git -c user.name="<Name B>" -c user.email="<email B>" commit -m "..."
```

Requirements for both accounts to show the commits on their profiles:
1. Each email must be verified on its account. The GitHub noreply address (`<id>+<username>@users.noreply.github.com`, from GitHub → Settings → Emails) is the safest choice, because it keeps real emails private.
2. The repo is created under one account (or an org). The other account is added as a collaborator.
3. Commits land on the default branch (`main`).
4. Pushing is done once, with the credentials of the account that owns the repo (via `gh auth login` or Git Credential Manager on your machine).

**Proposed split** (each phase is several small Conventional Commits):

| Account A (backend-leaning) | Account B (frontend-leaning) |
|---|---|
| 0 Scaffold | 1 Shared intent core + tests |
| 2 Data + seed | 3 Elder shell + speech |
| 4 F1 server side, 5 Scheduler + missed-dose | 4 F1 client side, 5 Reminder UI |
| 6 Emergency API + mock services | 6 Emergency client flow |
| 7 Symptoms API, 9 Mood rules | 7 Timeline + export, 8 Call family |
| 11 LLM providers | 10 Caregiver dashboard |
| 13 README, LIMITATIONS | 12 Nice-to-haves, DEMO.md |

---

## 9. Info needed before building

1. Account A: display name + commit email (noreply recommended) + GitHub username.
2. Account B: same three items.
3. Which account owns the repo, the repo name (default `mednurse`), and public or private.
4. Optional: which free LLM to wire first (Ollama, Gemini or Groq), or leave LLM off.
