# MedNurse

MedNurse is a voice-first health and daily-life companion for elderly people in India, paired with a live dashboard for family caregivers and an admin panel for multi-family management. An elder presses one big button and speaks in Hindi or Hinglish; her family sees doses, mood, symptoms, and alerts in real time.

It runs end to end with zero required API keys and zero paid external services.

| Surface | Route | Who uses it |
|---|---|---|
| Landing page | `/` | Pick any surface during a demo. |
| Elder app (installable PWA) | `/elder/<code>` | The elder. One screen, one giant mic button, everything spoken. Each elder has a private link. |
| Caregiver dashboard | `/caregiver` | Family. Doses, adherence, mood, symptoms, alerts, editors. Log in with phone number and PIN. |
| Doctor report | `/caregiver/report` | Printable / "Save as PDF" adherence and symptom diary for the doctor. |
| Admin panel | `/admin` | Service operator. Every patient, caregiver, link, elder link, open alert, and activity log. |

## Quick start

### With Docker (one command)

Requirements: Docker Desktop (or Docker Engine with the Compose plugin). Node.js is not needed.

```bash
docker compose up --build
```

- Starts cleanly with no `.env` file and no API keys required.
- Open http://localhost:3001: landing page at `/`, elder app at `/elder/demo-kamla`, dashboard at `/caregiver`, and admin panel at `/admin`.
- **Data persists** in the `mednurse-data` Docker volume (`/data/mednurse.db`). Demo data is seeded automatically on first start.
- **Settings:** optionally copy `.env.example` to `.env` to override defaults (`HOST_PORT`, `ADMIN_PIN`, `CAREGIVER_PIN`, `GEMINI_API_KEY`, `NEWS_RSS_URL`, etc.).

| Command | What it does |
|---|---|
| `docker compose up --build -d` | Build and start in the background |
| `docker compose logs -f` | Follow server logs |
| `docker compose down` | Stop (database volume is kept) |
| `docker compose exec mednurse node server/src/db/seed.ts --reset` | Reload fresh demo data |
| `docker compose down -v` | Stop and **delete all data** |

> On Windows, if Docker build stops with `additional privileges requested: pass "--allow=fs.read=Dockerfile"`, make sure your terminal path uses a capital drive letter (`cd C:\path\to\mednurse`).

### With Node.js (local development)

Requirements: **Node.js 22.13 or newer** (Node 24 recommended) and **Chrome** (desktop or Android). SQLite uses Node's built-in `node:sqlite`, so there is no native build step.

```bash
npm install
npm run dev
```

- Elder app: http://localhost:5173/elder/demo-kamla (or `/elder/demo-ramesh`)
- Caregiver dashboard: http://localhost:5173/caregiver
- Admin panel: http://localhost:5173/admin (PIN `0000`)

| Command | What it does |
|---|---|
| `npm run dev` | API on `:3001` (auto-restart) + Vite client on `:5173` |
| `npm start` | Builds the client and serves everything from `:3001` |
| `npm test` | Runs all 141 automated tests (intent rules, emergency, scheduler, doses, LLM fallback, admin, access control) |
| `npm run typecheck` | TypeScript check across `shared`, `server`, and `client` |
| `npm run seed` | Wipes `server/data/mednurse.db` and reloads demo data |

To test without a microphone, open `/elder/demo-kamla?debug=1` to reveal a "type what she would say" box below the mic button.

### Demo logins

All phone numbers in seed data are fake:

| Who | Login | PIN | Access |
|---|---|---|---|
| Admin | – | `0000` (`ADMIN_PIN`) | All patients & caregivers |
| Rahul (Kamla's son) | `+910000000001` | `1234` (`CAREGIVER_PIN`) | Kamla Devi |
| Priya (Kamla's daughter) | `+910000000002` | `2468` | Kamla Devi |
| Sunita (Ramesh's daughter) | `+910000000004` | `5678` | Ramesh Kumar |

### On an Android phone (HTTPS)

Browser microphone and geolocation require HTTPS (or `localhost`).

1. **Self-signed HTTPS (dev):** run `VITE_HTTPS=1 npm run dev` (PowerShell: `$env:VITE_HTTPS=1; npm run dev`) and open `https://<your-PC-LAN-IP>:5173/elder/demo-kamla`.
2. **Tunnel:** run `npm start`, then `cloudflared tunnel --url http://localhost:3001` and open the printed `https://…trycloudflare.com/elder/demo-kamla` link.

Use Chrome's **Add to Home screen** to install the elder PWA.

### Deploy on Render

[render.yaml](render.yaml) defines a free web service serving both the API and built client over HTTPS:

1. In Render, choose **New → Blueprint** and select this repository.
2. Set non-default `ADMIN_PIN` and `CAREGIVER_PIN` values; `GEMINI_API_KEY` is optional.
3. Open `https://<service-name>.onrender.com/admin` once deployed.

Note that Render's free plan sleeps after 15 minutes of inactivity and resets its ephemeral disk on restarts/deploys (re-seeding demo data automatically). Five failed login attempts from one IP lock login for 15 minutes.

## Demo walkthrough

Keep `/elder/demo-kamla?debug=1` and `/caregiver` (logged in as Rahul: `+910000000001` / `1234`) open side by side. The **Demo controls** card sits at the bottom of the dashboard when `DEMO_MODE=1`.

1. **Voice consent:** Tap the big button on the elder screen and say **"haan"** to share data with Rahul.
2. **Reminder → voice reply:** Press **Play next reminder now** on the dashboard. Say **"haan le li"** (taken), **"thodi der mein"** (snooze 15 min), or **"nahi leni"** (skipped).
3. **Spoken dose logging & double-dose guard:** Say **"Maine sugar ki goli kha li"**. Repeat it to hear the double-dose warning. Say **"galat"** within 2 minutes to undo the last save.
4. **Missed-dose alert:** Press **Play next reminder now**, wait or click **Skip 15 min** twice (+30 min). The dose becomes **Missed**, raising a dashboard alert and mock SMS.
5. **Symptom timeline & doctor PDF:** Say **"sar dard hai"** (recorded verbatim with *"Yeh baat doctor se poochhna theek rahega"* — no diagnosis). Say **"seene mein dard ho raha hai"** to trigger a red-flag alert. Click **Print for the doctor** for the PDF-ready view.
6. **Voice calling:** Say **"beta ko phone lagao"** or **"doctor sahab ko phone karo"** to open the call screen directly without a contact list.
7. **Emergency + location:** Say **"bachao"** (or **"madad karo"** / **"main gir gayi"**). Without confirmation, the screen turns red, calls the primary contact, attaches browser GPS (OpenStreetMap link), and beeps on the dashboard. Click **I'm handling it** to notify the elder screen. Works offline via queued sync.
8. **Mood check-in:** Press **Ask mood now** and say **"aaj mann theek nahi"**. Logs as `low` and triggers a low-mood alert when 2 of the last 3 days are low.
9. **Extras:** Try **"aaj ki khabar sunao"** (news), **"bhajan chalao"** (synthesized melody), family messages from the dashboard, and multi-patient management in `/admin`.

## Optional Gemini LLM setup

MedNurse runs completely on local rules by default (`LLM_PROVIDER=none` whenever `GEMINI_API_KEY` is unset). To enable Gemini as a Layer 2 fallback for unusual phrasing:

1. Create a free API key at https://aistudio.google.com/apikey.
2. Copy `.env.example` to `.env` and set `LLM_PROVIDER=gemini` and `GEMINI_API_KEY=...`.
3. Restart the app. Only transcript text is sent (never audio). On any timeout (>3s), error, or invalid JSON, MedNurse falls back to local rules.

## Architecture

```
 Elder phone (Chrome PWA)                         Family browser
 ┌──────────────────────────────┐                ┌───────────────────────────┐
 │ Mic ─► Web Speech API (hi-IN)│                │ Caregiver dashboard (React)│
 │  │                           │                │  ▲  SSE "update"/"emergency"│
 │  ├─► local rule matcher ──► EMERGENCY (offline, │  │  REST: meds, contacts,   │
 │  │   (shared/)               │  tel:, GPS)     │  │  alerts, messages, demo  │
 │  └─► POST /api/interact      │                └──┼──────────────────────────┘
 │  ◄── reply text ─► speechSynthesis (rate 0.85)   │
 │  ◄── SSE "prompt" (reminders, mood, messages)    │
 └──────────────┬───────────────┘                   │
                ▼                                   │
 Express API (Node, TypeScript) ────────────────────┘
  ├─ Assistant: rules first ─► Gemini if unsure (3 s timeout) ─► rules fallback
  ├─ Scheduler (every 15 s): reminders, re-remind, missed at +30 min, mood check-in
  ├─ Services: CallService, MessageService (SMS/WhatsApp), News, Music, Location
  └─ SQLite (node:sqlite): patients, caregivers, medicines, dose_events, symptoms,
     moods, contacts, alerts, interactions, messages, outbox, locations, settings, audit_log
```

### Repository layout

```
shared/src/intent/    Intent types, Hinglish normaliser, keyword lexicon, rule matcher
shared/src/i18n/      Spoken Hindi/Hinglish prompts (hi.ts)
shared/test/          78-phrase intent accuracy test set & 34 emergency tests
server/src/           app.ts, assistant.ts, scheduler.ts, dashboard.ts, auth.ts, config.ts
server/src/routes/    elder.ts (device code), caregiver.ts, admin.ts
server/src/db/        schema.sql, db.ts, repo.ts, seed.ts
server/src/intent/    llm.ts (Gemini provider + strict JSON schema validation)
server/src/services/  Service interfaces and mock/RSS/OSM implementations
server/test/          Reminders, missed doses, mood alerts, emergency, LLM fallback, admin
client/src/elder/     One-button elder screen + Web Audio bhajan synthesiser
client/src/caregiver/ Dashboard, adherence charts, editors, printable doctor report
client/src/admin/     Multi-patient/caregiver admin panel & activity log
client/src/speech/    SpeechToText / TextToSpeech interfaces & browser implementations
```

### How intent understanding works

1. **Normalise:** Hindi Devanagari transcripts are transliterated and reduced to consonant skeletons so variations like `बचाओ`, `bachao`, and `bachaooo` match reliably while preserving vowels on contact names (`beta` vs. `beti`).
2. **Rules (Layer 1):** [shared/src/intent/rules.ts](shared/src/intent/rules.ts) parses emergencies, doses, reminder replies, symptoms, calls, mood, music, news, and messages offline using conversation context.
3. **LLM (Layer 2, optional):** Queried only when rules are uncertain, returning strict validated JSON.
4. **Act & read back:** Every saved action is spoken back with a 2-minute **"galat"** voice undo window (except emergencies, which act immediately).

### Swapping mocks for production services

Integrations live behind clean interfaces in [server/src/services/index.ts](server/src/services/index.ts) and [client/src/speech/](client/src/speech/SpeechToText.ts):

| Interface | Prototype implementation | Production replacement |
|---|---|---|
| `CallService` | Writes to `outbox`; shows call screen (or `tel:` when `VITE_USE_TEL=1`) | Exotel / Twilio click-to-call or IVR |
| `MessageService` | Writes SMS / WhatsApp text to `outbox` | MSG91 / Twilio SMS, WhatsApp Business API |
| `NewsService` | Demo headlines or `NEWS_RSS_URL` RSS feed | Licensed Hindi news feed |
| `MusicService` | Three Web Audio melodies synthesised in browser | Licensed bhajan catalogue |
| `LocationService` | OpenStreetMap share links (no key required) | Same, or a maps provider |
| `SpeechToText` | Chrome Web Speech API (`hi-IN`) | Bhashini ASR or self-hosted Whisper/IndicConformer |
| `LlmProvider` | Optional Gemini free tier (`NoLlm` when unset) | Any model returning the intent JSON contract |

## Key assumptions & prototype limitations

- **Mocked telecom & messaging:** Calls, SMS, and WhatsApp write to the `outbox` table rather than placing real carrier calls/messages. Phone numbers in seed data are fake.
- **Browser audio constraints:** Browsers block TTS until the first user tap, and Chrome's Web Speech API streams microphone audio to Google for transcription (MedNurse itself stores no audio). Reminders play while the PWA is open in the foreground; production needs push notifications or IVR.
- **Safety & privacy:** MedNurse never diagnoses or advises on dosage. Emergency and red-flag detection runs on-device first and reaches family even before voice consent is granted.
- **Prototype state & storage:** Assistant conversation state and login sessions are held in memory; SQLite (`node:sqlite`) is used for persistence. Set `DEMO_MODE=0` and custom `ADMIN_PIN` / `CAREGIVER_PIN` before exposing publicly.

## Outcome tracking & pitch deck

Every voice utterance is logged in `interactions` (transcript, parsed intent, source, success flag, and corrections) and surfaced on the dashboard's **Is it working?** card alongside adherence, mood, and alert metrics in `dose_events`, `moods`, and `alerts`.

See [MedNurse_Pitch_Deck.pdf](MedNurse_Pitch_Deck.pdf) for the full project pitch covering problem/solution, target users & market size, dependencies & fallbacks, and launch plan.
