/**
 * Every sentence MedNurse speaks, in Hindi / Hinglish (Roman script, which
 * hi-IN voices read well). To add a language, copy this file (for example
 * bho.ts for Bhojpuri), translate the strings, and register it in index.ts.
 *
 * Tone rules: warm, short sentences, address her as "<name> ji", never say
 * anything technical, never give medical advice.
 */

export interface Strings {
  greeting(name: string): string;
  consentAsk(caregiver: string): string;
  consentYes(caregiver: string): string;
  consentNo(caregiver: string): string;
  ready: string;

  doseTaken(medicine: string, time: string): string;
  dosesTaken(medicines: string[]): string;
  doseAlreadyTaken(medicine: string, time: string): string;
  doseWhich(options: string[]): string;
  doseNotOnList: string;
  doseSkipped(medicine: string): string;
  doseNotYet(medicine: string): string;

  reminder(name: string, medicine: string): string;
  reReminder(name: string, medicine: string): string;
  snoozed: string;

  emergency(caregiver: string): string;
  emergencyAck(caregiver: string): string;

  symptomLogged(symptom: string): string;
  redFlag(name: string, caregiver: string): string;

  calling(contact: string): string;
  callWho(options: string[]): string;
  noCall: string;

  moodAsk(name: string): string;
  moodGood: string;
  moodOkay: string;
  moodLow(caregiver: string): string;

  news(headlines: string[]): string;
  music(title: string): string;
  musicStopped: string;

  messageAnnounce(from: string, body: string): string;
  messageReplyPrompt(to: string): string;
  messageSent(to: string): string;
  noMessages: string;

  undone: string;
  nothingToUndo: string;
  notUnderstood: string;
  notHeard: string;
  okay: string;
  doctor: string;

  // Caregiver-side texts (sent by the mocked SMS / WhatsApp service).
  smsMissed(elder: string, medicine: string, time: string): string;
  smsEmergency(elder: string, mapUrl: string | null): string;
  smsLowMood(elder: string): string;
  smsRedFlag(elder: string, symptom: string, words: string): string;
}

/** "subah 9 baje", "shaam 5 baj kar 24 minute". 24h input, 12h speech with the part of the day. */
export function spokenTime(hours: number, minutes: number): string {
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  const part = hours >= 4 && hours < 12 ? 'subah' : hours >= 12 && hours < 16 ? 'dopahar' : hours >= 16 && hours < 20 ? 'shaam' : 'raat';
  if (minutes === 0) return `${part} ${h12} baje`;
  if (minutes === 30) return `${part} saadhe ${h12} baje`;
  return `${part} ${h12} baj kar ${minutes} minute`;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ya ${items[items.length - 1]}`;
}

function andList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} aur ${items[items.length - 1]}`;
}

export const hi: Strings = {
  greeting: (name) => `Namaste ${name} ji.`,
  consentAsk: (cg) =>
    `Kya aap ijaazat deti hain ki aapki dawai, mann aur sehat ki baatein ${cg} ko dikhen? Haan ya nahi boliye.`,
  consentYes: (cg) => `Dhanyavaad. Ab ${cg} aapki jaankari dekh payenge.`,
  consentNo: (cg) =>
    `Theek hai. Aapki jaankari kisi ko nahi dikhegi. Sirf emergency mein ${cg} ko khabar di jaayegi.`,
  ready: 'Boliye, main sun rahi hoon.',

  doseTaken: (med, time) => `Theek hai, ${med} ${time} li gayi. Shabash!`,
  dosesTaken: (meds) => `Theek hai, ${andList(meds)} li gayi. Shabash!`,
  doseAlreadyTaken: (med, time) => `${med} toh aaj ${time} pehle hi li ja chuki hai. Dobara mat lijiye.`,
  doseWhich: (options) => `Kaun si dawai li? ${list(options)}?`,
  doseNotOnList: 'Yeh dawai aapki suchi mein nahi hai. Ghar walon se jodne ko kahiye.',
  doseSkipped: (med) => `Theek hai, maine likh liya ki ${med} aaj nahi li. ${hi.doctor}`,
  doseNotYet: (med) => `Koi baat nahi. ${med} le lijiye, main thodi der mein phir yaad dilaungi.`,

  reminder: (name, med) => `${name} ji, ${med} ka samay ho gaya hai.`,
  reReminder: (name, med) => `${name} ji, yaad dila rahi hoon. ${med} lena hai.`,
  snoozed: 'Theek hai, main pandrah minute baad phir yaad dilaungi.',

  emergency: (cg) => `Ghabraiye mat, main ${cg} ko phone kar rahi hoon.`,
  emergencyAck: (cg) => `${cg} ne aapka sandesh dekh liya hai. Woh aapse sampark kar rahe hain.`,

  symptomLogged: (s) => `Maine likh liya ki aapko ${s} hai. Ghar walon ko bhi dikh jaayega. ${hi.doctor}`,
  redFlag: (name, cg) =>
    `${name} ji, yeh zaroori baat lag rahi hai. Kya main ${cg} ko phone karoon? Haan ya nahi boliye.`,

  calling: (c) => `${c} ko phone laga rahi hoon.`,
  callWho: (options) => `Kisko phone lagaun? ${list(options)}?`,
  noCall: 'Theek hai, phone nahi lagaya.',

  moodAsk: (name) => `${name} ji, aaj aapka mann kaisa hai?`,
  moodGood: 'Yeh sunkar bahut accha laga!',
  moodOkay: 'Theek hai. Main yahin hoon, jab mann ho baat kijiye.',
  moodLow: (cg) => `Sunkar dukh hua. Aap akeli nahi hain. Kya main ${cg} ko phone lagaun?`,

  news: (headlines) => `Aaj ki khabar. ${headlines.map((h, i) => `${i + 1}. ${h}`).join(' ')}`,
  music: (title) => `${title} chala rahi hoon. Rokne ke liye button dabaiye.`,
  musicStopped: 'Bhajan band kar diya.',

  messageAnnounce: (from, body) => `${from} ka sandesh aaya hai. ${body}. Kya aap jawab dena chahengi?`,
  messageReplyPrompt: (to) => `Boliye, main ${to} ko bhej dungi.`,
  messageSent: (to) => `Aapka sandesh ${to} ko bhej diya.`,
  noMessages: 'Koi naya sandesh nahi hai.',

  undone: 'Theek hai, maine woh hata diya.',
  nothingToUndo: 'Abhi hatane ke liye kuch nahi hai.',
  notUnderstood: 'Maaf kijiye, main samajh nahi paayi. Thoda aasaan shabdon mein phir se boliye.',
  notHeard: 'Mujhe sunai nahi diya. Button dabakar phir se boliye.',
  okay: 'Theek hai.',
  doctor: 'Yeh baat doctor se poochhna theek rahega.',

  smsMissed: (elder, med, time) => `MedNurse: ${elder} ji ne ${time} ki ${med} abhi tak nahi li hai.`,
  smsEmergency: (elder, url) =>
    `MedNurse EMERGENCY: ${elder} ji ne madad maangi hai.${url ? ` Location: ${url}` : ' Location agle sandesh mein aayegi.'}`,
  smsLowMood: (elder) => `MedNurse: ${elder} ji ka mann pichhle kuch dinon se udaas hai. Unse baat kar lijiye.`,
  smsRedFlag: (elder, symptom, words) =>
    `MedNurse: ${elder} ji ne "${words}" kaha (${symptom}). Kripya unse turant baat kijiye.`,
};
