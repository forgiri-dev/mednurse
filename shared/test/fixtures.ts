import type { Vocab } from '../src/intent/types.ts';

/** Same medicines and contacts as the demo seed (server/src/db/seed.ts). */
export const vocab: Vocab = {
  medicines: [
    { id: 1, name: 'BP tablet', nicknames: ['BP ki goli', 'blood pressure wali'], times: ['08:00', '20:00'] },
    { id: 2, name: 'Sugar tablet', nicknames: ['sugar ki goli', 'diabetes wali'], times: ['09:00'] },
    { id: 3, name: 'Thyroid tablet', nicknames: ['thyroid ki goli', 'thyroid wali'], times: ['07:00'] },
    { id: 4, name: 'Calcium', nicknames: ['calcium ki goli', 'haddi wali'], times: ['14:00'] },
    { id: 5, name: 'Cholesterol tablet', nicknames: ['cholesterol ki goli', 'kolestrol wali'], times: ['21:00'] },
  ],
  contacts: [
    { id: 1, name: 'Rahul', relation_aliases: ['beta', 'bete', 'betu', 'ladka', 'son', 'bada beta'], is_primary: true },
    { id: 2, name: 'Priya', relation_aliases: ['beti', 'bitiya', 'ladki', 'daughter'], is_primary: false },
    { id: 3, name: 'Dr. Sharma', relation_aliases: ['doctor', 'doctor sahab', 'daktar', 'sharma ji'], is_primary: false },
  ],
};
