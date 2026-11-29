# Dawa-Dua: A Companion That Listens

This file has two parts:

1. **Part A** is a prompt you can paste into an AI coding agent to build a working prototype.
2. **Part B** covers who benefits if the idea works, what changes for them, and how to measure it.

---

# Part A: Build Prompt for an AI Agent

> Copy everything from here to the end of Part A into your AI agent.

## 1. Your role

You are a senior full-stack engineer and accessibility-focused product designer. Build a **working, demo-ready prototype** of **Dawa-Dua**, a voice-first health and daily-life companion for elderly people in India. Favour a prototype that works end to end over one with polished but fake features. When a real integration (telephony, SMS, news) is too heavy for a prototype, build a clean mock behind an interface so it can be swapped for the real thing later.

## 2. Context and the user

**Primary user (persona): Kamla Devi, 68, Prayagraj.**
- She takes 5 medicines a day at different times.
- She cannot read small text and has shaky hands. Touchscreens are hard for her.
- She speaks Hindi (with a mix of English words, for example "BP ki goli"). She cannot type.
- She lives alone. Her son lives in Bengaluru and worries about her.

**Secondary user: the caregiver (her son).**
- He wants to know, without calling every hour, whether she took her medicines, how she feels, and whether she is safe.

**Core principle:** voice is the main interface. The elder should never need to read, type or navigate menus. Talking to the app should feel like talking to a caring family member.

## 3. What to build: scope

Build two surfaces that share one backend:

| Surface | Who uses it | Form |
|---|---|---|
| **Elder app** | Kamla Devi | Mobile-first web app (PWA), voice-first, one huge mic button |
| **Caregiver dashboard** | Son / family | Responsive web dashboard |

### 3.1 Must-have features (MVP)

Build these, in this priority order:

1. **Voice medicine logging**
   - "Maine BP ki goli kha li" → logs that dose as taken, with a timestamp.
   - Match the spoken medicine to her schedule by name, nickname ("BP ki goli", "sugar wali") or time of day.
   - Always confirm out loud: "Theek hai, BP ki goli 9 baje li gayi. Shabash!"
   - If it is unclear which medicine she means, ask one short follow-up question. Do not guess.

2. **Spoken reminders with natural replies**
   - At each scheduled time, the app speaks: "Kamla ji, sugar ki goli ka samay ho gaya hai."
   - She replies naturally: "haan le li" (taken), "thodi der mein" (snooze 15 min), "nahi leni" (skipped).
   - Re-remind once after the snooze. If there is still no confirmation 30 minutes after the scheduled time, mark the dose **missed** and alert the caregiver.

3. **Emergency phrase**
   - "Bachao", "madad karo" or "emergency" triggers emergency mode immediately. There is no confirmation step.
   - Emergency mode calls the primary caregiver, shares her live location (browser Geolocation API) with the caregiver dashboard, and sends a mocked SMS/WhatsApp alert.
   - The app speaks: "Ghabraiye mat, main Rahul ko phone kar rahi hoon."
   - This intent must work even if the LLM is unavailable. Use local keyword matching.

4. **Symptom timeline**
   - "Sar dard hai", "chakkar aa raha hai" or "neend nahi aayi" → logs a symptom entry with time and her original words.
   - Show a timeline in the dashboard. Allow export as a simple printable page or PDF to share with a doctor.
   - Do **not** diagnose or give medical advice. For red-flag symptoms (chest pain, breathlessness, fainting, slurred speech), say so gently and offer to call family.

5. **Call family by voice**
   - "Beta ko phone lagao" or "Rahul ko call karo" → resolve the relation or name to a saved contact → open a `tel:` link (or a mocked call screen).
   - The elder never sees a contact list or a dialer.

6. **Daily mood check-in**
   - Once a day, the app asks: "Aaj aapka mann kaisa hai?"
   - Classify the reply as good, okay or low. Store the label and her original words.
   - Alert the caregiver if mood is "low" on 2 or more days within any 3-day window.

7. **Caregiver dashboard**
   - Today's doses (taken / pending / missed / skipped), 7-day adherence %, mood trend, symptom timeline, last-active time, and an alert feed.
   - Caregiver can add or edit medicines (name, spoken nicknames, dose, times) and contacts.

### 3.2 Nice-to-have (build only after the MVP works)

- "Aaj ki khabar sunao" → reads 3 short local or national headlines (mock RSS feed is fine).
- "Bhajan chalao" → plays music from a small bundled playlist or a mocked source.
- Messages from family are read aloud. She replies by voice, and the reply is transcribed and sent.

### 3.3 Out of scope

- Real telephony or carrier integration (mock it).
- Medical diagnosis, dosage advice or drug-interaction checks.
- Native Android or iOS apps.
- Production authentication and compliance hardening. Use a simple demo login, and note what production would need.

## 4. Voice and language requirements

- **Speech-to-text:** Use the Web Speech API (`SpeechRecognition`, `lang="hi-IN"`) as the default. Hide it behind a `SpeechToText` interface so a better Indic engine (for example Bhashini or a cloud STT) can be swapped in.
- **Text-to-speech:** Use `speechSynthesis` with a Hindi voice. Speak slowly (rate about 0.85) in short sentences.
- **Languages:** Hindi and Hinglish first. Keep all prompts and replies in a translation file so more languages (Bhojpuri, Bengali, Tamil and others) can be added later.
- **Intent understanding:** Use a two-layer design:
  1. A **local rule-based matcher** (keywords and regex) for critical, common intents: emergency, dose taken, call family. It must work offline.
  2. An **LLM-based parser** for everything else. It returns strict JSON (see section 6). If the LLM fails or times out (more than 3 s), fall back to the rule-based matcher. If both fail, ask her to repeat in simpler words.
- **Always read back** what was understood before saving anything that matters. Emergency is the only exception: act first.
- **Mic UX:** Use tap-to-talk with a single giant button by default. Add an optional wake phrase ("Dawa-Dua") as a stretch goal.

## 5. Accessibility and UX rules for the elder app

- One screen. One giant mic button (at least 40% of screen height). High contrast.
- Show text no smaller than 28px. Text is only a backup to voice.
- No menus, no swiping, no small icons, no time-limited popups.
- Give every action spoken feedback **and** a clear visual state (listening / thinking / done).
- Use a warm, respectful tone. Address her as "Kamla ji". Never say "invalid input" or show technical errors.
- Tolerate pauses, repetition, background TV noise and mixed languages.

## 6. Suggested architecture

You may change the stack if you justify it, but keep it simple to run locally.

- **Frontend:** React + Vite, built as a PWA, with two routes: `/elder` and `/caregiver`.
- **Backend:** Node.js (Express) or Python (FastAPI).
- **Database:** SQLite.
- **Scheduler:** Server-side cron or interval job for reminders, missed-dose detection and mood-alert rules. The client polls the server or uses Server-Sent Events.
- **Integrations (all behind interfaces with mock implementations):** `CallService`, `MessageService` (SMS/WhatsApp), `NewsService`, `MusicService`, `LocationService`.

**Intent JSON contract** (LLM and rule-based parser must both return this shape):

```json
{
  "intent": "log_dose | log_symptom | emergency | call_contact | mood_reply | reminder_reply | play_music | read_news | unknown",
  "confidence": 0.0,
  "entities": {
    "medicine": "BP ki goli",
    "status": "taken | snooze | skipped",
    "symptom": "sar dard",
    "contact": "beta",
    "mood": "good | okay | low"
  },
  "original_text": "Maine BP ki goli kha li",
  "reply_text": "Theek hai, BP ki goli li gayi."
}
```

**Core data model (minimum):**
- `users` (elder, caregiver, relation)
- `medicines` (name, nicknames[], dose, times[])
- `dose_events` (medicine_id, scheduled_at, status, confirmed_at, source)
- `symptoms` (text, normalized_symptom, red_flag, created_at)
- `moods` (label, text, created_at)
- `contacts` (name, relation_aliases[], phone, is_primary)
- `alerts` (type, payload, created_at, acknowledged_at)
- `interactions` (raw transcript, parsed intent, success flag). Use this table for measuring the outcomes in Part B.

## 7. Safety and privacy rules

- Never give diagnosis, dosage changes or medical advice. Say: "Yeh baat doctor se poochhna theek rahega."
- Emergency detection must favour false positives over false negatives.
- Store only what is needed. Do not send audio to any server unless needed for transcription. Show the caregiver clearly what is shared.
- Get consent from the elder (by voice, recorded) before sharing data with family.
- Use seed or demo data only. Do not use real phone numbers.

## 8. Seed data for the demo

- Elder: Kamla Devi, 68, Prayagraj. Caregiver: Rahul (son), Bengaluru.
- Medicines (5): BP tablet 8:00 and 20:00, sugar tablet 9:00, thyroid tablet 7:00, calcium 14:00, cholesterol 21:00. Each has 1 or 2 Hindi nicknames.
- 7 days of history with mixed taken/missed doses, 3 symptoms and a mood trend, so the dashboard looks realistic.

## 9. Deliverables

1. Source code in a clean repo with a `README.md` that covers setup, run commands, architecture and how to swap mocks for real services.
2. A single command to start everything (for example `npm run dev` or `docker compose up`).
3. A **demo script** (`DEMO.md`) that walks through these 7 steps:
   1. Reminder plays → "haan le li" → dashboard updates.
   2. "Maine BP ki goli kha li" → confirmation spoken.
   3. Reminder ignored → missed-dose alert reaches the caregiver.
   4. "Sar dard hai" → appears in the timeline → export for the doctor.
   5. "Beta ko phone lagao" → call screen.
   6. "Bachao" → emergency alert with location.
   7. Mood check-in → "aaj mann theek nahi" → logged as low.
4. Automated tests for the intent parser, with at least 40 Hindi/Hinglish phrases that include spelling and phrasing variations. Also test missed-dose logic and emergency detection.
5. A short `LIMITATIONS.md` that lists what is mocked and what production would need.

## 10. Definition of done

- All 7 must-have features work end to end in Chrome on an Android phone and on desktop.
- The intent parser reaches at least 85% accuracy on the test phrase set. Emergency detection reaches 100% on its test phrases.
- An elder can complete the full demo script without touching anything except the mic button.
- The caregiver dashboard reflects elder actions within 5 seconds.
- If the LLM is unavailable, emergency, dose logging and calling family still work.

## 11. How to work

1. First, write a short plan: architecture, file structure and the order in which you will build the features. Then build.
2. Build the features in the priority order of section 3.1. Get each one working end to end before you start the next.
3. If a requirement is ambiguous, choose the option that is simplest for the elder, write down the assumption in `README.md`, and continue.

---

# Part B: Who Benefits, What Changes, and How You Would Know

## B1. Who benefits and what changes

### 1. The elder (primary beneficiary)
*Example: Kamla Devi, 68, living alone.*

| Before | After |
|---|---|
| Forgets or double-takes medicines. Cannot read labels or small app text. | Gets spoken reminders and logs doses by voice. Fewer missed or doubled doses. |
| Depends on others to dial calls or read messages. | Calls family and hears messages by speaking. Gains independence and dignity. |
| Has no fast way to get help in an emergency. | One word ("Bachao") alerts family and shares her location. |
| Feels lonely and has long silent days. | Has daily conversation, news, bhajans and a mood check-in. Feels someone is "listening". |
| Forgets symptoms by the time she sees the doctor. | Has a dated symptom record to show the doctor. |

### 2. Family caregivers (adult children who live far away)

| Before | After |
|---|---|
| Constant worry and repeated "dawai li?" calls. | Sees doses, mood and activity at a glance on the dashboard. |
| Learns about problems days later, or by accident. | Gets timely alerts for missed doses, low mood or an emergency. |
| Feels guilt and stress from distance. | Calls with her become about conversation, not checking up. |

### 3. Doctors and local health workers (ASHA workers, family physicians)
- Get a reliable adherence and symptom history instead of "yaad nahi".
- Can make better-informed decisions in short consultations.
- Can spot early warning signs (for example repeated dizziness) sooner.

### 4. Wider society and the health system
- Fewer avoidable hospital visits caused by non-adherence (for example uncontrolled BP or sugar).
- Less elder isolation, which is a known risk factor for depression and cognitive decline.
- Shows that voice-first, local-language design can include people that text-based apps leave out.

## B2. How you would know it is working

Measure in three layers: **does it work**, **do people use it**, and **does it change outcomes**. Most of these can be measured from the `interactions`, `dose_events`, `moods` and `alerts` tables in the prototype.

### Layer 1: Does it work? (prototype and usability testing)

| Signal | How to measure | Target |
|---|---|---|
| Voice understanding | % of spoken commands parsed to the correct intent | ≥ 85% overall; 100% for emergency phrases |
| Task success without help | % of tasks an elder completes alone in a usability test | ≥ 80% |
| Recovery from errors | % of misunderstood commands fixed within one follow-up | ≥ 70% |
| Alert speed | Time from a missed dose or emergency to the caregiver alert | < 1 min (emergency); < 35 min (missed dose) |

### Layer 2: Do people use it? (2–4 week pilot)

| Signal | How to measure | What good looks like |
|---|---|---|
| Daily use | Days with at least 1 voice interaction ÷ pilot days | ≥ 80% of days |
| Reminder response rate | Reminders answered by voice ÷ reminders sent | Rising over weeks 1 to 4 |
| Feature spread | Use of non-medicine features (calls, bhajan, news) | Elders use it for more than medicine, which shows companionship value |
| Caregiver engagement | Dashboard visits per week; time to acknowledge alerts | Regular visits; alerts acknowledged within 15 min |
| Retention | Elders still active in week 4 | ≥ 70% |

### Layer 3: Does it change outcomes? (pilot with before-and-after comparison)

| Outcome | How to measure | Evidence of success |
|---|---|---|
| **Medicine adherence** | Logged doses taken ÷ scheduled. Cross-check with pill counts at the start and the end. | Clear rise from baseline (for example 60% to 85% or more) |
| **Health stability** | BP and sugar readings at start vs end, recorded by a family member or ASHA worker | Fewer out-of-range readings |
| **Loneliness** | 3-item UCLA Loneliness Scale at week 0 and week 4 | Score drops |
| **Mood** | Share of "low" mood days in the app | Trend improves or stays stable; low days are caught and acted on |
| **Caregiver stress** | Short survey: worry level (1–5) and number of "checking" calls per week | Worry and checking calls both go down |
| **Emergency handling** | Time from a real or drill emergency to family contact | Minutes instead of hours |
| **Doctor usefulness** | Ask the doctor: "Did the symptom timeline help the consultation?" (yes/no + note) | Majority yes |

### Running a simple pilot

1. Recruit 10–15 elders (age 60+) and their caregivers. Include some who cannot read.
2. **Week 0 (baseline):** count pills, record BP and sugar, run the loneliness and caregiver-stress surveys. Do not use the app yet.
3. **Weeks 1–4:** use the app. Collect the Layer 1 and Layer 2 metrics automatically.
4. **End of week 4:** repeat the baseline measurements. Interview 5 elders and 5 caregivers. Ask: "What would you miss if we took it away?"

### Warning signs that it is not working

- Elders stop speaking to it after week 1. This suggests voice recognition or tone problems.
- Many false emergency alerts that make caregivers ignore alerts.
- Caregivers check the dashboard but still make the same number of "checking" calls. This suggests they do not trust the data.
- Elders need someone to help them use it. In that case, the voice-first promise is not being met.

**The one-line test:** if Kamla Devi uses it every day without help, takes her medicines more reliably, and her son worries less, Dawa-Dua works.
