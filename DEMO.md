# MedNurse demo script

This demo takes about 10 minutes. It follows the 7 steps in the brief (section 9.3). Kamla ji only ever touches the mic button.

## Setup (once)

1. Run `npm run dev`, or `npm start` for a single port.
2. Reset the data: run `npm run seed`, or press **Reset demo data** on the dashboard.
3. **Elder screen:** open `/elder/demo-kamla` in Chrome, on a phone or in a narrow window. Allow the microphone. If you have no microphone, use `/elder/demo-kamla?debug=1` and type the sentences instead.
4. **Caregiver screen:** open `/caregiver` in a second window or on a laptop and log in as Rahul: phone `+910000000001`, PIN `1234`. Keep both screens visible.
5. **Consent:** tap the big button. MedNurse greets her and asks for permission to share her data with Rahul. Say **"haan"**. The dashboard switches from "Waiting for permission" to her full data within a second.

The **Demo controls** card is at the bottom of the dashboard.

## 1. Reminder → "haan le li" → dashboard updates

1. On the dashboard, press **Play next reminder now**. This moves the next pending dose to the current time.
2. The elder screen says: *"Kamla ji, BP ki goli ka samay ho gaya hai."* The button pulses. If this is the first sound since the page opened, tap the button once to hear it.
3. MedNurse starts listening automatically. Say **"haan le li"**.
4. It replies: *"Theek hai, BP ki goli … li gayi. Shabash!"*
5. On the dashboard, the dose turns **✓ Taken (reminder)** within a second.

Also try **"thodi der mein"** (snoozes 15 minutes) and **"nahi leni"** (marks the dose skipped).

## 2. "Maine BP ki goli kha li" → spoken confirmation

1. Tap the button and say **"Maine sugar ki goli kha li"**, or name any medicine that is still pending.
2. MedNurse confirms out loud with the time, and the dashboard updates.
3. Say the same sentence again. MedNurse warns that the dose was already taken. This is the double-dose guard.
4. Say **"subah wali goli kha li"**. MedNurse asks one short question ("Kaun si dawai li? …"). Answer with a name, for example **"sugar wali"**.
5. Say **"galat"** within two minutes of any save to undo it.

## 3. Reminder ignored → missed-dose alert reaches the caregiver

1. Press **Play next reminder now** and do not answer.
2. Press **Skip 15 min**. The reminder repeats once.
3. Press **Skip 15 min** again (30 minutes have now passed).
4. The dashboard shows **✕ Missed**, a new **Missed dose** alert, and an SMS in **Sent on your behalf (mock)**.

## 4. "Sar dard hai" → timeline → export for the doctor

1. Tap the button and say **"sar dard hai"**.
2. MedNurse confirms and adds: *"Yeh baat doctor se poochhna theek rahega."* It gives no advice.
3. The entry appears at the top of **Symptom timeline**, in her own words.
4. Press **Print for the doctor**, then **Print / Save as PDF**.
5. Optional red-flag check: say **"seene mein dard ho raha hai"**. MedNurse gently offers to call Rahul, and a red-flag alert reaches the dashboard straight away.

## 5. "Beta ko phone lagao" → call screen

1. Tap the button and say **"beta ko phone lagao"**.
2. A full-screen call screen shows **Rahul – Phone lag raha hai…**. She never sees a contact list. Tap anywhere to close it.
3. Also try **"Priya ko call karo"** or **"doctor sahab ko phone karo"**.

## 6. "Bachao" → emergency alert with location

1. Tap the button and say **"bachao"**. You can also say "madad karo", "emergency" or "main gir gayi".
2. Without any confirmation step, the elder screen turns red and says *"Ghabraiye mat, main Rahul ko phone kar rahi hoon."*
3. It opens the call screen and asks the browser for her location. Allow it.
4. The dashboard beeps and shows a red **Emergency** banner with an **Open her location on the map** link. Mock call, SMS and WhatsApp entries appear in the outbox.
5. Press **I'm handling it**. The elder screen says *"Rahul ne aapka sandesh dekh liya hai…"*.

Emergency works offline too: detection runs on the phone, and the request is queued until the network returns.

## 7. Mood check-in → "aaj mann theek nahi" → logged as low

1. Press **Ask mood now**. The elder screen asks *"Kamla ji, aaj aapka mann kaisa hai?"*
2. Say **"aaj mann theek nahi"**.
3. MedNurse replies with sympathy and offers to call Rahul. Say **"nahi"** or **"haan"**.
4. The dashboard mood strip shows today as **Low**. The seed data has a low day yesterday, so a **Low mood on 2 of the last 3 days** alert also appears.

## 8. Admin panel (many families)

1. Open `/admin` and log in with PIN `0000`. The overview shows both demo patients (Kamla Devi and Ramesh Kumar), three caregivers, live counts and every open alert. An emergency from step 6 appears at the top.
2. **Caregivers → Add caregiver:** Vikram, `+91 00000 00009`, PIN `4321`.
3. **Patients → Add patient:** Shanti Bai, 80, Indore. Pick Vikram as the main caregiver with relation "son".
4. Press **Copy elder link** on Shanti Bai and open it in another window. She is greeted by name, and "beta ko phone lagao" calls Vikram.
5. Log in at `/caregiver` as Vikram. He sees only Shanti Bai. Rahul still sees only Kamla Devi.
6. Back in the admin panel, use **More → Disable** on Shanti Bai. Her elder screen says MedNurse is switched off, and Vikram loses access. **Enable** brings both back.
7. **Activity log** lists every change you just made.

## Extras

- **"Aaj ki khabar sunao":** reads three headlines.
- **"Bhajan chalao":** plays a synthesised bhajan melody. Tap the button to stop it.
- **Family messages:** type a message in the dashboard's **Messages** card. The elder app reads it aloud and asks if she wants to reply. Her spoken reply appears on the dashboard.
- **LLM off:** emergency, dose logging and calling family all work with `LLM_PROVIDER=none`. This is the default.
