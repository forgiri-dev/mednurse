# Limitations: what is mocked, and what production would need

MedNurse is a demo-ready prototype. This file is the honest list of shortcuts.

## Mocked

| Area | What the prototype does | Production needs |
|---|---|---|
| Phone calls | The elder sees a call screen. `CallService` only writes to the outbox. `VITE_USE_TEL=1` opens the phone dialler, but she still has to press call. | A telephony provider (Exotel, Twilio) that calls the caregiver directly, or a native Android app with call permission. |
| SMS / WhatsApp | Text is written to the outbox table and shown on the dashboard. | An SMS gateway and the WhatsApp Business API, with approved templates and delivery receipts. |
| News | Fixed demo headlines, or any RSS feed via `NEWS_RSS_URL`. | A licensed news source, with Hindi text-to-speech-friendly summaries. |
| Music | Three melodies synthesised in the browser with Web Audio. | A licensed bhajan catalogue. |
| Phone numbers | Fake numbers (`+91 00000 0000x`). | Real, verified numbers. |

## Technical limits

- **Speech recognition sends audio to Google.** Chrome's `SpeechRecognition` streams audio to Google's servers for transcription. It is free, but production should consider an on-device or Indian-hosted engine such as Bhashini, behind the existing `SpeechToText` interface. MedNurse itself stores no audio.
- **The browser must be open.** Reminders are spoken only while the elder app is open (an installed PWA in the foreground). Production needs push notifications, a native app with alarms, or an IVR phone call for reminders.
- **The first sound needs a tap.** Browsers block audio until the user interacts. After a page load, the first reminder pulses the button until she taps it once.
- **Accuracy needs real voices.** The rule matcher reaches 100% on the 78-phrase test set, but those are typed phrases. Real elderly voices, regional accents and TV noise need field testing. Bhojpuri, Awadhi and other languages are not covered yet; add them in `shared/src/i18n/` and `shared/src/intent/lexicon.ts`.
- **Gemini free tier.** Google may use free-tier prompts to improve its products, and rate limits apply. For production, use a paid tier with data-use guarantees, or a self-hosted model. Only transcript text is ever sent.
- **Conversation state is in memory.** Each patient has an assistant holding what it is waiting for (a reminder reply, a yes/no). A server restart forgets that, though saved data stays. Production should keep it in the database or a cache.
- **One admin PIN.** There is a single admin role. Production needs named admin accounts, roles such as clinic staff or ASHA supervisor, and per-organisation scoping.
- **Server-side clock.** Times are IST. The demo clock can be skipped ahead, which shifts all server time. Production should remove the demo routes (`DEMO_MODE=0`).
- **SQLite.** This is fine for a pilot with a few families. For many users, move to Postgres with backups.

## Security and compliance (not production-grade)

- **Caregiver login is phone number + PIN.** PINs are hashed with scrypt, and wrong tries are rate-limited. Sessions are held in memory, so everyone logs in again after a restart. Production needs OTP login on the real phone number, HTTPS-only cookies and persistent sessions.
- **Elder phones are identified by a secret link.** Anyone with the link can act as her phone, so treat it like a password. The admin can replace it at any time. Production should pair the device once and keep a device key on it.
- **Health data.** Production would need encryption at rest, data retention rules, a privacy notice in Hindi, and compliance with India's Digital Personal Data Protection Act 2023. That includes recorded, revocable consent; consent can currently be given but not withdrawn by voice.
- **The emergency path depends on the network.** Detection works offline, but the alert reaches family only when the request gets through. Production should fall back to a direct SMS or call from the phone.
- **Not a medical device.** The app never diagnoses or advises. Red-flag detection is keyword-based and can miss things, so family and doctors must not rely on it as a clinical monitor.
