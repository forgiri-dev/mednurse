import { describe, expect, it } from 'vitest';
import { isEmergency, parseAlternatives, parseWithRules } from '../src/intent/rules.ts';
import { vocab } from './fixtures.ts';

/** Every one of these must trigger emergency mode (spec: 100% on emergency phrases). */
const EMERGENCY_PHRASES = [
  'bachao',
  'बचाओ',
  'bachaooo',
  'बचाओ बचाओ',
  'koi bachao mujhe',
  'mujhe bacha lo',
  'bachaiye',
  'बचाइए',
  'madad karo',
  'मदद करो',
  'koi madad karo',
  'madad chahiye',
  'emergency',
  'इमरजेंसी',
  'emergency hai',
  'help',
  'help help',
  'हेल्प',
  'help me please',
  'ambulance bulao',
  'एंबुलेंस बुलाओ',
  'main gir gayi',
  'मैं गिर गई',
  'bathroom mein gir gayi hoon',
  'BACHAO!',
];

/** Common sentences that must not raise a false alarm. */
const NOT_EMERGENCY = [
  'Maine BP ki goli kha li',
  'main ghar gayi thi',
  'bachche ka phone aaya tha',
  'char baje wali goli',
  'sar dard hai',
  'beta ko phone lagao',
  'aaj ki khabar sunao',
];

describe('emergency detection', () => {
  for (const text of EMERGENCY_PHRASES) {
    it(`detects "${text}"`, () => {
      expect(isEmergency(text)).toBe(true);
      expect(parseWithRules(text, {}, vocab).intent).toBe('emergency');
    });
  }

  it('wins over any pending question', () => {
    for (const awaiting of ['reminder', 'mood', 'consent', 'confirm_call', 'medicine_choice'] as const) {
      expect(parseWithRules('bachao', { awaiting }, vocab).intent).toBe('emergency');
    }
  });

  it('triggers when only one recogniser alternative contains the word', () => {
    expect(parseAlternatives(['bacha', 'bachao', 'bacho'], {}, vocab).intent).toBe('emergency');
  });

  for (const text of NOT_EMERGENCY) {
    it(`does not alarm on "${text}"`, () => {
      expect(isEmergency(text)).toBe(false);
    });
  }
});
