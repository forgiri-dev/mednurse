# MedNurse

MedNurse is a voice-first health and daily-life companion for elderly people in India. Kamla ji presses one big button and speaks in Hindi or Hinglish. Her family sees a live dashboard.

It is a working prototype of the "Dawa-Dua" brief in [Dawa-Dua_Prototype_Prompt.md](Dawa-Dua_Prototype_Prompt.md), built to run entirely on free tools.

| Surface | Route | Who uses it |
|---|---|---|
| Elder app (installable PWA) | `/elder/<code>` | The elder. One screen, one giant mic button, everything spoken. Each elder has a private link. |
| Caregiver dashboard | `/caregiver` | Family. Doses, adherence, mood, symptoms, alerts, editors. Log in with phone number and PIN. |
| Admin panel | `/admin` | Whoever runs the service. Every patient, caregiver, link, elder link, open alert and change. |
| Doctor report | `/caregiver/report` | Printable / "Save as PDF" diary for the doctor. |

## Quick start

Requirements: **Node.js 22.13 or newer** (Node 24 recommended) and **Chrome** (desktop or Android). Nothing else: the database is SQLite through Node's built-in `node:sqlite`, so there is no native build step.

```bash
npm install
npm run dev
```

- Elder app: http://localhost:5173/elder/demo-kamla (or /elder/demo-ramesh)
- Dashboard: http://localhost:5173/caregiver
- Admin panel: http://localhost:5173/admin (PIN `0000`)

Demo logins (all numbers are fake):

| Who | Login | PIN | Sees |
|---|---|---|---|
| Admin | – | `0000` (`ADMIN_PIN`) | Everyone |
| Rahul (Kamla's son) | `+910000000001` | `1234` (`CAREGIVER_PIN`) | Kamla Devi |
| Priya (Kamla's daughter) | `+910000000002` | `2468` | Kamla Devi |
| Sunita (Ramesh's daughter) | `+910000000004` | `5678` | Ramesh Kumar |

The first run creates `server/data/mednurse.db` with demo data: Kamla Devi, her son Rahul, five medicines and seven days of history. To reset it, run `npm run seed`, or use **Reset demo data** on the dashboard.

| Command | What it does |
|---|---|
| `npm run dev` | API on :3001 (auto-restart) plus the Vite client on :5173 |
| `npm start` | Builds the client and serves everything from :3001 |
| `npm test` | 141 tests: intent phrases, emergency detection, scheduler, dose logic, LLM fallback, admin and access control |
| `npm run typecheck` | TypeScript check of shared, server and client code |
| `npm run seed` | Wipes the database and reloads the demo data |

To try it without a microphone, open `/elder/demo-kamla?debug=1`. A small "type what she would say" box appears under the button. It is for demos only.

### With Docker

Requirements: Docker Desktop (or Docker Engine with the Compose plugin). Node.js is not needed.

```bash
docker compose up --build
```

- The first run builds the image (about 1–2 minutes). Then open http://localhost:3001: the elder app is at `/elder/demo-kamla`, the dashboard at `/caregiver` and the admin panel at `/admin`.
- **Data persists.** The database lives in the `mednurse-data` Docker volume, so it survives `docker compose down`, restarts and rebuilds. The demo data is created only on the very first start.
- **Settings.** Copy `.env.example` to `.env` and edit it; Compose reads it automatically. Set `ADMIN_PIN` and `CAREGIVER_PIN` before anyone else can reach the port. `HOST_PORT` changes the port on your computer (default 3001).

| Command | What it does |
|---|---|
| `docker compose up --build -d` | Build and start in the background |
| `docker compose logs -f` | Follow the server log |
| `docker compose down` | Stop (data is kept) |
| `docker compose exec mednurse node server/src/db/seed.ts` | Reload the demo data (wipes current data) |
| `docker compose down -v` | Stop and **delete all data** |

The container runs as a non-root user, has a health check on `/api/health`, and restarts itself unless you stop it. The microphone and location work on `localhost`; to use a phone, put HTTPS in front of it (see the next section).

On Windows, if the build stops with `additional privileges requested: pass "--allow=fs.read=Dockerfile"`, your terminal has opened the folder with a lowercase drive letter (`c:\...`), which VS Code sometimes does. Run `cd C:\path\to\mednurse`, with a capital `C`, and try again.

### On an Android phone

The microphone and location only work on a secure origin (HTTPS or localhost). Use either of these free options:

1. **Self-signed HTTPS:** run `VITE_HTTPS=1 npm run dev` (PowerShell: `$env:VITE_HTTPS=1; npm run dev`). Open `https://<your-PC-LAN-IP>:5173/elder/demo-kamla` on the phone and accept the certificate warning.
2. **Free tunnel:** run `npm start`, then `cloudflared tunnel --url http://localhost:3001` (a Cloudflare quick tunnel, no account needed). Open the printed `https://…trycloudflare.com/elder/demo-kamla` link.

In Chrome, use **Add to Home screen** to install the elder app.

### Deploy free on Render

[render.yaml](render.yaml) describes one free web service that serves both the API and the built client over HTTPS, so the microphone and location work on phones.

1. Sign in at https://render.com with the GitHub account that owns the repo. No card is needed for the free plan.
2. Choose **New → Blueprint**, pick this repository, and confirm.
3. When asked, set `ADMIN_PIN` and `CAREGIVER_PIN` (do not use 0000 or 1234 on a public URL). `GEMINI_API_KEY` is optional.
4. Wait for the first build (about 3–5 minutes), then open `https://<service-name>.onrender.com/admin`.

Every push to `main` redeploys automatically. Free-plan limits:

- **Sleep:** the service sleeps after 15 minutes without traffic. The next visit takes up to a minute to wake it, and no reminders fire while it sleeps. To keep it awake for a demo, add a free monitor (for example cron-job.org or UptimeRobot) that requests `/api/health` every 10 minutes. One always-on service fits inside Render's 750 free hours a month.
- **Data:** the disk is wiped on every restart and deploy, so the app starts again with fresh demo data. This is fine for a demo, not for real use.
- **Login:** five wrong PIN tries from one IP lock the login for 15 minutes. This applies to both caregiver and admin logins.
- **Admin PIN:** on Render the admin panel stays locked until `ADMIN_PIN` is set. If the service was created before the admin panel existed, add `ADMIN_PIN` under the service's **Environment** settings.

### Admin panel

Open `/admin` and log in with `ADMIN_PIN`. The admin can:

- **Patients:** add, edit, disable or enable, and delete (you must type her full name to delete). Disabling stops her reminders, shows "contact family" on her phone, and blocks her caregivers.
- **Elder links:** copy her private link (`/elder/<code>`) and open it once on her phone; the installed app remembers it. **New elder link** makes the old link stop working, for example if a phone is lost.
- **Consent:** reset it, so she is asked again by voice.
- **Caregivers:** add (name, phone, PIN), edit, reset a PIN, disable or enable, and delete. A PIN reset or disable logs that person out everywhere.
- **Links:** link or unlink caregivers and patients, with a relation (son, daughter, doctor…). Linking also adds the caregiver to her phone book, with matching spoken words ("beta", "beti"…), so "beta ko phone lagao" reaches them. **Primary** makes them the emergency contact.
- **Open any patient's dashboard,** with the same medicine, contact, message and alert controls a caregiver has.
- **Overview:** live counts, every open alert across all patients (emergencies at the top), and adherence and last-active time per patient.
- **Activity log:** every admin change, plus medicine, contact and alert changes made from dashboards.

Caregivers see only the patients they are linked to. The server checks this on every request, not just in the UI.

### Turning on Gemini (optional, free tier)

The app understands everything in the demo with local rules alone. Gemini helps with unusual phrasing.

1. Get a free API key at https://aistudio.google.com/apikey.
2. Copy `.env.example` to `.env` and set `LLM_PROVIDER=gemini` and `GEMINI_API_KEY=…`.
3. Restart. The server log says `LLM layer: Gemini (gemini-flash-latest)`. You can change the model with `GEMINI_MODEL`.

Only the transcript text is sent to Gemini, never audio. If Gemini is slow (more than 3 s), fails or returns anything off-contract, the rules answer instead.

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
  ├─ Mock services: CallService, MessageService (SMS/WhatsApp), News, Music, Location
  └─ SQLite (node:sqlite): users, medicines, dose_events, symptoms, moods,
     contacts, alerts, interactions, messages, outbox, locations, settings
```

### Repository layout

```
shared/src/intent/   intent contract (types.ts), Hinglish normaliser, keyword lexicon, rule matcher
shared/src/i18n/     every sentence the app speaks (hi.ts)
shared/test/         78-phrase intent test set + emergency tests
server/src/          app.ts, assistant.ts (one per patient), scheduler.ts, dashboard.ts, auth.ts
server/src/routes/   elder.ts (device code), caregiver.ts, admin.ts
server/src/db/       schema.sql, repo.ts, seed.ts
server/src/intent/   llm.ts (Gemini provider + strict JSON validation)
server/src/services/  service interfaces and mock implementations
server/test/         reminders, missed doses, mood rule, emergency, LLM fallback, consent
client/src/elder/    the one-button elder screen, Web Audio bhajan player
client/src/caregiver/ dashboard, charts, editors, doctor report
client/src/admin/    admin panel (patients, caregivers, links, alerts, activity log)
client/src/speech/   SpeechToText / TextToSpeech interfaces and browser implementations
```

### How understanding works

1. **Normalise.** Chrome usually returns Devanagari (`मैंने बीपी की गोली खा ली`). Each word is transliterated, then reduced to a consonant "skeleton". This makes `बचाओ`, `bachao` and `bachaooo` match the same keyword. Names keep their vowels, so "beta" and "beti" stay different.
2. **Rules.** The keyword matcher in [shared/src/intent/rules.ts](shared/src/intent/rules.ts) handles emergency, doses, reminder replies, symptoms, calls, mood, music, news and messages. It knows what the app is waiting for (a reminder reply, a mood answer, a yes/no), so a short "haan" is read correctly.
3. **LLM (optional).** The LLM is asked only when the rules are not confident. It returns the same JSON contract (spec section 6), which is validated strictly.
4. **Act and read back.** The app always says what it saved ("Theek hai, BP ki goli subah 9 baje li gayi. Shabash!"). If she says "galat" within two minutes, the save is undone. Emergency is the one exception: it acts first.

Emergency is checked first on every recogniser alternative, in the browser and again on the server. False alarms are preferred over missed cries for help.

### Swapping mocks for real services

All integrations are interfaces in [server/src/services/index.ts](server/src/services/index.ts). Implement one and return it from `createServices()`:

| Interface | Mock today | Production option |
|---|---|---|
| `CallService` | Writes to the outbox; the elder sees a call screen | Exotel / Twilio click-to-call, or an IVR call to the caregiver |
| `MessageService` | Writes SMS / WhatsApp text to the outbox | MSG91 / Twilio SMS, WhatsApp Business Cloud API |
| `NewsService` | Fixed headlines (set `NEWS_RSS_URL` for any RSS feed) | A licensed Hindi news feed |
| `MusicService` | Three melodies synthesised in the browser | A licensed bhajan catalogue or streaming API |
| `LocationService` | OpenStreetMap links | Same, or a maps provider with sharing links |
| `SpeechToText` (client) | Chrome Web Speech API | Bhashini ASR or a cloud Indic STT |
| `LlmProvider` | Gemini free tier, or off | Any model that can return the JSON contract |

## Assumptions

These are written down as the brief asks (section 11.3). Where the brief was open, the simplest option for the elder was chosen.

- **Many patients, many caregivers.** Each patient has her own data, conversation state and private elder link. A caregiver can be linked to several patients, and a patient can have several caregivers.
- **Plain `/elder` in demo mode** opens the first patient, so old links keep working. With `DEMO_MODE=0` it refuses and asks for the private link.
- **Consent.** The first tap asks for consent by voice. Her answer and the time are stored. Until she says yes, the dashboard shows only safety alerts (emergencies and red-flag symptoms). These always reach family, because safety comes before privacy here.
- **Reminders.** A reminder plays at the scheduled time and is repeated once, either 15 minutes later or when a snooze ends. At +30 minutes the dose is marked **missed** and the caregiver gets an SMS. "Nahi leni" marks it **skipped**, which is not an alarm. A dose taken late is corrected from missed to taken.
- **Which dose she means.** A named medicine picks its nearest pending dose today. If she already took that medicine in the last 3 hours and the next dose is more than 2 hours away, she is told it was already taken. This guards against double doses. "Subah wali goli" with several matches leads to one short question.
- **"BP ki goli nahi li"** means not yet. The app reminds her again instead of marking the dose skipped.
- **Read-back plus voice undo** replaces a separate "are you sure?" step for doses, symptoms and mood.
- **The mood check-in** is asked once a day after `MOOD_CHECKIN_TIME` (default 10:00), the first time the app is open. A low mood alert fires when 2 of the last 3 days were low, at most once a day.
- **The browser cannot place real calls.** Calls show a mocked call screen. Set `VITE_USE_TEL=1` to also open the phone dialler with a `tel:` link. Demo numbers are fake (`+91 00000 0000x`).
- **Demo controls** (on the dashboard when `DEMO_MODE=1`) move the next dose to "now" or skip the clock ahead, so the whole demo fits in a few minutes.

See [DEMO.md](DEMO.md) for the 7-step demo and [LIMITATIONS.md](LIMITATIONS.md) for what is mocked and what production needs.

## Measuring outcomes (Part B)

Every voice interaction is stored in `interactions` with the transcript, parsed intent, source (rules or LLM), success flag, and whether she corrected it. The dashboard's **Is it working?** card shows:

- understanding rate
- reminder response rate
- days used
- corrections

The `dose_events`, `moods` and `alerts` tables hold the rest of the Layer 1 to 3 metrics.
