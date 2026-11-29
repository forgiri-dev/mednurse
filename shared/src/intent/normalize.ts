/**
 * Text normalisation for Hindi / Hinglish voice transcripts.
 *
 * Chrome's hi-IN recogniser returns Devanagari most of the time, but mixes in
 * Latin words ("BP", "sugar") and sometimes returns romanised Hindi. People
 * also spell Hinglish in many ways ("kha li", "khaa li", "khali").
 *
 * The approach: turn every word into a "skeleton" that keeps the consonant
 * shape of the word and drops the parts that vary most between spellings
 * (vowels, aspiration, doubled letters). Keywords go through the same
 * function, so "बचाओ", "bachao" and "bachaooo" all become "bC".
 */

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  'क़': 'k', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};

const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o',
};

const VIRAMA = '्';
const NUKTA = '़';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const VISARGA = 'ः';
const DEVANAGARI_DIGITS = '०१२३४५६७८९';

function isDevanagari(ch: string | undefined): boolean {
  if (!ch) return false;
  const c = ch.codePointAt(0) ?? 0;
  return c >= 0x0900 && c <= 0x097f;
}

/** Rough Devanagari → Latin transliteration. Good enough for matching, not for display. */
export function transliterate(input: string): string {
  const chars = Array.from(input.normalize('NFC'));
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i];
    if (chars[i + 1] === NUKTA) {
      // Decomposed nukta forms (ड + ़). Use the precomposed key if we know it.
      const combined = ch + NUKTA;
      if (CONSONANTS[combined]) ch = combined;
      i++;
    }
    const consonant = CONSONANTS[ch];
    if (consonant) {
      out += consonant;
      const next = chars[i + 1];
      if (next && MATRAS[next]) {
        out += MATRAS[next];
        i++;
      } else if (next === VIRAMA) {
        i++;
      } else if (isDevanagari(next)) {
        // Inherent vowel inside a word. At the end of a word Hindi drops it ("राहुल" → "rahul").
        out += 'a';
      }
      continue;
    }
    if (VOWELS[ch]) { out += VOWELS[ch]; continue; }
    if (MATRAS[ch]) { out += MATRAS[ch]; continue; }
    if (ch === ANUSVARA || ch === CHANDRABINDU) { out += 'n'; continue; }
    if (ch === VISARGA || ch === VIRAMA || ch === NUKTA) continue;
    const digit = DEVANAGARI_DIGITS.indexOf(ch);
    if (digit >= 0) { out += String(digit); continue; }
    if (ch === '।' || ch === '॥') { out += ' '; continue; }
    out += ch;
  }
  return out;
}

/** Spellings that should be treated as one word before matching. */
const CANONICAL: Record<string, string> = {
  nahin: 'nahi', naheen: 'nahi', nahee: 'nahi', nai: 'nahi', nhi: 'nahi', nahii: 'nahi',
  haa: 'haan', han: 'haan', ha: 'haan', haanji: 'haan ji', hanji: 'haan ji', hn: 'haan',
};

/** Lowercase, transliterate, strip punctuation, and join spelled-out letters ("b. p." → "bp"). */
export function cleanText(input: string): string {
  let s = transliterate(input).toLowerCase();
  s = s.replace(/[^a-z0-9\s]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // Join runs of single Latin letters: "b p ki goli" → "bp ki goli".
  s = s.replace(/\b([a-z])(?: ([a-z])\b)+/g, (m) => m.replace(/ /g, ''));
  return s
    .split(' ')
    .map((w) => CANONICAL[w] ?? w)
    .join(' ');
}

/** Skeleton of one already-cleaned word. */
export function skeletonWord(word: string): string {
  let w = word;
  // Group "ch" sounds first so the c→k / c→s rule below does not split them.
  w = w.replace(/chchh|cchh|cch|chh|ch/g, 'C');
  w = w.replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k');
  w = w.replace(/q/g, 'k').replace(/x/g, 'ks').replace(/w/g, 'v').replace(/z/g, 'j');
  w = w.replace(/ph/g, 'f').replace(/sh/g, 's');
  // Drop aspiration: kh→k, gh→g, th→t, dh→d, bh→b, jh→j, rh→r.
  w = w.replace(/([kgtdbjr])h/g, '$1');
  // Drop vowels and y (y mostly appears as a glide between vowels in Hinglish spellings).
  w = w.replace(/[aeiouy]/g, '');
  // Collapse doubled letters: "chakkar" → "Ckr", "bachaooo" → "bC".
  w = w.replace(/(.)\1+/g, '$1');
  return w;
}

/** Skeleton tokens of a phrase. Empty tokens (words that were only vowels) are dropped. */
export function skeletonTokens(input: string): string[] {
  return cleanText(input)
    .split(' ')
    .map(skeletonWord)
    .filter((t) => t.length > 0);
}

/**
 * "Soft" form of a word: keeps vowels (so "beta" and "beti" stay different) but
 * folds long vowels, aspiration and doubled letters. Used for names and relations.
 */
export function softWord(word: string): string {
  let w = word;
  w = w.replace(/chh/g, 'ch').replace(/c(?!h)(?=[eiy])/g, 's').replace(/c(?!h)/g, 'k');
  w = w.replace(/ph/g, 'f').replace(/q/g, 'k').replace(/w/g, 'v').replace(/z/g, 'j').replace(/x/g, 'ks');
  w = w.replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/([kgtdbj])h/g, '$1');
  w = w.replace(/(.)\1+/g, '$1');
  return w;
}

export function softTokens(input: string): string[] {
  return cleanText(input).split(' ').filter(Boolean).map(softWord);
}

/** Classic Levenshtein distance, small strings only. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Strict comparison for names: exact, or one edit for long names ("beta" and "beti" must differ). */
export function nameMatches(text: string, key: string): boolean {
  if (text === key) return true;
  return key.length >= 6 && text.length >= 6 && editDistance(text, key) <= 1;
}

/** Two tokens match exactly, or within one edit when both are long enough to be distinctive. */
export function tokenMatches(text: string, key: string): boolean {
  if (text === key) return true;
  if (key.length >= 4 && text.length >= 4) return editDistance(text, key) <= 1;
  return false;
}

/** A pre-computed phrase: its skeleton tokens. */
export type Phrase = string[];

export function phrase(p: string): Phrase {
  return skeletonTokens(p);
}

/**
 * Index of the first place where `needle` appears as a contiguous token run in `hay`, or -1.
 * A one-token needle also matches two adjacent tokens written together, because
 * recognisers split words unpredictably ("बी पी" vs "बीपी", "sar dard" vs "sardard").
 */
export function findPhrase(
  hay: string[], needle: Phrase, match: (text: string, key: string) => boolean = tokenMatches,
): number {
  if (needle.length === 0) return -1;
  if (needle.length === 1 && needle[0].length >= 2) {
    for (let i = 0; i + 1 < hay.length; i++) {
      if (hay[i] + hay[i + 1] === needle[0]) return i;
    }
  }
  if (needle.length > hay.length) return -1;
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (!match(hay[i + j], needle[j])) continue outer;
    }
    return i;
  }
  return -1;
}

export function hasAny(hay: string[], needles: Phrase[]): boolean {
  return needles.some((n) => findPhrase(hay, n) >= 0);
}
