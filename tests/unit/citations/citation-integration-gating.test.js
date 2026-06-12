/**
 * @jest-environment jsdom
 *
 * The citation manager is OPT-IN: its in-page capture bar must stay hidden until the student
 * explicitly enables the feature. This locks the gate that decides that.
 */

import { citationEnabledFrom } from '../../../src/features/citations/citation-integration.js';

describe('citationEnabledFrom() — citation manager is off by default', () => {
  test('off when settings are absent (fresh install)', () => {
    expect(citationEnabledFrom(undefined)).toBe(false);
    expect(citationEnabledFrom(null)).toBe(false);
    expect(citationEnabledFrom({})).toBe(false);
  });

  test('off when the citation key is absent from the profile', () => {
    expect(citationEnabledFrom({ tts: { enabled: true } })).toBe(false);
  });

  test('off when present but not explicitly enabled', () => {
    expect(citationEnabledFrom({ citation: {} })).toBe(false);
    expect(citationEnabledFrom({ citation: { enabled: false } })).toBe(false);
  });

  test('on only when explicitly enabled', () => {
    expect(citationEnabledFrom({ citation: { enabled: true } })).toBe(true);
  });
});
