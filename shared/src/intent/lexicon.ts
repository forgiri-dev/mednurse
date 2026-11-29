/**
 * Keyword lists for the rule-based matcher. Write entries the way people
 * would type them in Roman Hinglish; Devanagari input is handled by the
 * normaliser, so "बचाओ" matches "bachao" without listing it.
 *
 * To add a phrase: add it here, then add a test case in shared/test.
 */
import { phrase, softTokens, type Phrase } from './normalize.ts';

const P = (list: string[]): Phrase[] => list.map(phrase).filter((p) => p.length > 0);
/** Soft phrases keep vowels. Used where the skeleton would collide ("bachao" vs "bachcha", "gir" vs "ghar"). */
const S = (list: string[]): Phrase[] => list.map(softTokens).filter((p) => p.length > 0);

/**
 * Emergency. Favour false positives: a missed cry for help is worse than a false alarm.
 * EMERGENCY_SOFT is matched on soft tokens, EMERGENCY on skeleton tokens.
 */
export const EMERGENCY_SOFT = S([
  'bachao', 'bachav', 'bachaiye', 'bachaie', 'bachaiae', 'bacha lo', 'bachalo', 'bachaa lo',
  'madad', 'madat', 'madad karo', 'help', 'halp', 'helap', 'hailp',
  'gir gayi', 'gir gai', 'gir gaya', 'gir gaye', 'gir padi', 'gir pada', 'gir pari',
  'jaan ja rahi', 'mar rahi hun', 'mar jaungi',
]);

export const EMERGENCY = P([
  'emergency', 'imarjensi', 'emarjensi', 'emergensi',
  'ambulance', 'embulens', 'ambulens', 'police bulao',
]);

/** Clear "I have taken it" phrases. */
export const TAKEN = P([
  'kha li', 'kha liya', 'kha lia', 'kha li hai', 'khaa li', 'kha lee',
  'le li', 'le liya', 'le lia', 'le li hai', 'le liya hai', 'li hai', 'li thi', 'le lee',
  'kha chuki', 'le chuki', 'kha chuka', 'le chuka', 'kha chuki hoon', 'kha liye', 'le liye',
  'taken',
]);

/** Weaker "taken" words. They count only when a medicine is named or a reminder is active. */
export const TAKEN_WEAK = P(['li', 'le', 'kha']);

/**
 * Extra "done" words that count only as a reply to a reminder, because elsewhere they
 * collide with common words ("khali" vs "kal", "ho gaya" in "dard ho gaya").
 */
export const TAKEN_REMINDER = P(['khali', 'khaali', 'ho gaya', 'ho gayi', 'done', 'kar liya', 'kar li']);

/** "Not now, remind me later." */
export const SNOOZE = P([
  'thodi der', 'thori der', 'thodi der mein', 'thodi der baad', 'der se', 'der',
  'baad mein', 'baad me', 'abhi nahi', 'ruko', 'ruk jao', 'thoda ruko', 'ek minute',
  'das minute', 'paanch minute', 'pandrah minute', '5 minute', '10 minute', '15 minute',
  'later', 'abhi leti hoon', 'le rahi hoon', 'le leti hoon', 'le lungi', 'kha lungi',
  'lungi', 'khaungi', 'abhi khati hoon', 'kha rahi hoon',
]);

/** "I will not take it." Checked before SNOOZE because "nahi lungi" contains "lungi". */
export const SKIP = P([
  'nahi leni', 'nahi lena', 'nahi lungi', 'nahi khani', 'nahi khana', 'nahi khaungi',
  'nahi chahiye', 'skip', 'chhod do', 'chhod di', 'chod do', 'rehne do', 'rahne do',
  'aaj nahi', 'nahi leni hai', 'mann nahi',
]);

export const YES = P([
  'haan', 'haan ji', 'ji haan', 'ji', 'theek hai', 'thik hai', 'zaroor', 'jaroor', 'bilkul',
  'kar do', 'lagao', 'laga do', 'ok', 'okay', 'yes', 'sahi', 'chalega',
]);

export const NO = P([
  'nahi', 'na', 'nako', 'mat', 'no', 'nahi chahiye', 'rehne do', 'zaroorat nahi', 'mat karo',
]);

export const UNDO = P([
  'galat', 'galti', 'galat hai', 'cancel', 'hata do', 'wapas lo', 'undo', 'galat likha',
]);

/** Words that mean "medicine" in general. */
export const MEDICINE_WORDS = P([
  'goli', 'goliyan', 'dawai', 'dawa', 'dava', 'davai', 'tablet', 'medicine', 'capsule', 'dose',
]);

/** "All of them": "dono le li", "sab kha li". */
export const ALL_WORDS = P(['sab', 'sabhi', 'dono', 'teeno', 'saari goliyan', 'sab goli', 'all of them']);

/** Stop-words removed from medicine nicknames before matching ("BP ki goli" → "BP"). */
export const NICKNAME_STOPWORDS = new Set(
  ['ki', 'ka', 'ke', 'wali', 'wala', 'vali', 'vala', 'goli', 'dawai', 'dava', 'tablet', 'medicine']
    .flatMap((w) => phrase(w)),
);

export const CALL_VERBS = P([
  'phone lagao', 'phone laga do', 'phone karo', 'phone kar do', 'phone milao', 'phone lagaiye',
  'call karo', 'call lagao', 'call kar do', 'call milao', 'call karna', 'call karke',
  'baat karao', 'baat karni hai', 'baat karwa do', 'baat karwao', 'baat karna',
  'phone', 'fone', 'phone milana',
]);

export const MUSIC = P([
  'bhajan', 'bhajan chalao', 'bhajan sunao', 'gaana', 'gana', 'gaane', 'geet', 'music',
  'sangeet', 'kirtan', 'aarti chalao', 'aarti sunao', 'gana bajao',
]);

export const STOP_MUSIC = P(['band karo', 'bandh karo', 'bas karo', 'stop', 'chup', 'band kar do']);

export const NEWS = P(['khabar', 'khabren', 'khabrein', 'samachar', 'news', 'nyuz', 'akhbaar', 'akhbar']);

export const MESSAGES = P([
  'sandesh', 'sandesa', 'message', 'mesej', 'msg', 'chitthi', 'kya kaha', 'kya bola', 'kya likha',
]);

export const NEGATION = P(['nahi', 'na', 'mat', 'not', 'no']);

/** Mood words, checked in this order: low, then good, then okay. */
export const MOOD_LOW = P([
  'udaas', 'udas', 'dukhi', 'dukh', 'bura', 'bura lag', 'akela lagta', 'akeli hoon', 'akela hoon',
  'akelapan', 'pareshan', 'rona', 'ro rahi', 'mann nahi lag', 'man nahi lagta', 'dil nahi lag',
  'chinta', 'tension', 'bekar', 'kharab', 'sad', 'not good', 'ghabrahat', 'thik nahi', 'theek nahi',
  'accha nahi', 'achha nahi', 'acha nahi',
]);

export const MOOD_GOOD = P([
  'accha', 'achha', 'acha', 'bahut accha', 'badhiya', 'badiya', 'khush', 'mast', 'anand', 'maza',
  'shandar', 'good', 'fine', 'ekdum theek', 'bilkul theek', 'khushi', 'bahut badhiya', 'happy',
]);

export const MOOD_OKAY = P([
  'theek', 'thik', 'theek hai', 'theek thaak', 'thik thak', 'normal', 'chal raha', 'thoda', 'so so',
  'jaisa roz', 'theek hi',
]);

/** Words that show a sentence is about her mood even without a check-in question. */
export const MOOD_CUES = P(['mann', 'man', 'dil', 'mood', 'mahsoos', 'lag raha']);

export interface SymptomDef {
  label: string;
  red_flag: boolean;
  phrases: Phrase[];
}

/** Red flags first, so "chakkar aakar gir gayi" style sentences are caught as serious. */
export const SYMPTOMS: SymptomDef[] = [
  {
    label: 'seene mein dard', red_flag: true,
    phrases: P(['seene mein dard', 'sine mein dard', 'chhati mein dard', 'chhaati mein dard',
      'chest pain', 'chest mein dard', 'dil mein dard', 'seene me dard', 'chhati me dard']),
  },
  {
    label: 'saans lene mein dikkat', red_flag: true,
    phrases: P(['saans', 'sans', 'saans nahi', 'saans phool', 'saans lene mein', 'dam ghut',
      'breathing', 'saans ki dikkat']),
  },
  {
    label: 'behoshi', red_flag: true,
    phrases: P(['behosh', 'behoshi', 'faint', 'aankhon ke aage andhera', 'andhera chha', 'hosh']),
  },
  {
    label: 'bolne mein dikkat / lakwa ke lakshan', red_flag: true,
    phrases: P(['bolne mein dikkat', 'bol nahi pa', 'zubaan ladkhada', 'zuban', 'ladkhada',
      'munh tedha', 'chehra tedha', 'haath sunn', 'lakwa', 'paralysis', 'haath nahi utha']),
  },
  {
    label: 'sar dard', red_flag: false,
    phrases: P(['sar dard', 'sir dard', 'sardard', 'sar mein dard', 'sir mein dard', 'sar me dard',
      'headache', 'sar phat', 'sir phat']),
  },
  {
    label: 'chakkar', red_flag: false,
    phrases: P(['chakkar', 'chakar', 'sar ghoom', 'sir ghoom', 'dizzy', 'ghoomna']),
  },
  {
    label: 'neend nahi aayi', red_flag: false,
    phrases: P(['neend nahi', 'nind nahi', 'neend nahi aayi', 'so nahi payi', 'so nahi pai', 'sleep nahi',
      'neend', 'nind']),
  },
  { label: 'bukhar', red_flag: false, phrases: P(['bukhar', 'bukhaar', 'fever', 'taap', 'badan garam']) },
  { label: 'khansi', red_flag: false, phrases: P(['khansi', 'khaansi', 'cough']) },
  { label: 'pet dard', red_flag: false, phrases: P(['pet dard', 'pet mein dard', 'pet kharab', 'stomach']) },
  { label: 'kamar dard', red_flag: false, phrases: P(['kamar dard', 'kamar mein dard', 'peeth dard', 'back pain']) },
  {
    label: 'ghutno mein dard', red_flag: false,
    phrases: P(['ghutno mein dard', 'ghutne', 'ghutna', 'ghutno', 'jodon mein dard', 'joint pain']),
  },
  { label: 'kamzori / thakan', red_flag: false, phrases: P(['kamzori', 'kamjori', 'thakan', 'thakaan', 'weakness']) },
  { label: 'ulti / ji machalna', red_flag: false, phrases: P(['ulti', 'ji machal', 'jee machal', 'matli', 'vomit']) },
  { label: 'dast', red_flag: false, phrases: P(['dast', 'loose motion']) },
  { label: 'sardi / zukam', red_flag: false, phrases: P(['zukam', 'jukam', 'sardi', 'naak beh']) },
  { label: 'ghabrahat', red_flag: false, phrases: P(['ghabrahat', 'ghabrahat ho rahi', 'bechaini']) },
  {
    label: 'tabiyat theek nahi', red_flag: false,
    phrases: P(['tabiyat kharab', 'tabiyat theek nahi', 'tabiyat thik nahi', 'tabiyat bigad']),
  },
  { label: 'dard', red_flag: false, phrases: P(['dard', 'dukh raha', 'body pain']) },
];

/** Hour ranges (IST, 24h) for time-of-day words. End is exclusive; ranges may wrap midnight. */
export const TIME_OF_DAY: { words: Phrase[]; from: number; to: number }[] = [
  { words: P(['subah', 'savere', 'morning', 'nashte']), from: 4, to: 12 },
  { words: P(['dopahar', 'dopehar', 'afternoon', 'khane ke baad']), from: 12, to: 16 },
  { words: P(['shaam', 'sham', 'evening']), from: 16, to: 21 },
  { words: P(['raat', 'rat', 'night', 'sone se pehle']), from: 19, to: 4 },
];

export const NUMBER_WORDS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6,
  saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, baarah: 12,
};
