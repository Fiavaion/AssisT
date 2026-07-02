/**
 * Tests for social-scripts.js — deterministic fill-in-the-blank message starters that lower the
 * social-initiation cost of replying to a discussion post or kicking off/coordinating group work.
 */

import {
  replyStarters,
  groupScripts,
  listGroupScriptKinds,
} from '../../../src/features/companion/social-scripts.js';

/** Every template blank must be marked with «guillemets» so a student knows what to fill in. */
function hasPlaceholder(text) {
  return /«[^»]+»/.test(text);
}

describe('replyStarters', () => {
  test('returns between 3 and 5 starters when called with no post', () => {
    const starters = replyStarters();
    expect(starters.length).toBeGreaterThanOrEqual(3);
    expect(starters.length).toBeLessThanOrEqual(5);
  });

  test('every starter contains at least one «placeholder»', () => {
    const starters = replyStarters();
    for (const starter of starters) {
      expect(hasPlaceholder(starter)).toBe(true);
    }
  });

  test('includes an agreement form', () => {
    const starters = replyStarters();
    expect(starters.some((s) => /agree/i.test(s))).toBe(true);
  });

  test('includes a "building on" form', () => {
    const starters = replyStarters();
    expect(starters.some((s) => /building on/i.test(s))).toBe(true);
  });

  test('includes a respectful-disagreement form', () => {
    const starters = replyStarters();
    expect(starters.some((s) => /differently|disagree/i.test(s))).toBe(true);
  });

  test('includes a question form', () => {
    const starters = replyStarters();
    expect(starters.some((s) => s.includes('?'))).toBe(true);
  });

  test('substitutes the author name when a post is provided', () => {
    const starters = replyStarters({ author: 'Priya' });
    expect(starters.some((s) => s.includes('Priya'))).toBe(true);
    // No leftover placeholder token for the author itself.
    expect(starters.every((s) => !s.includes('{author}'))).toBe(true);
  });

  test('falls back to generic phrasing when no author is provided', () => {
    const withAuthor = replyStarters({ author: 'Priya' });
    const withoutAuthor = replyStarters();
    expect(withoutAuthor.some((s) => s.includes('Priya'))).toBe(false);
    expect(withAuthor.length).toBe(withoutAuthor.length);
  });

  test('falls back to generic phrasing when author is blank/whitespace-only', () => {
    const starters = replyStarters({ author: '   ' });
    expect(starters.some((s) => s.includes('   '))).toBe(false);
  });

  test('never throws on garbage input', () => {
    expect(() => replyStarters(null)).not.toThrow();
    expect(() => replyStarters(undefined)).not.toThrow();
    expect(() => replyStarters('not an object')).not.toThrow();
    expect(() => replyStarters(42)).not.toThrow();
    expect(replyStarters(null).length).toBeGreaterThanOrEqual(3);
  });
});

describe('groupScripts', () => {
  const kinds = ['kickoff', 'divide-work', 'check-in', 'ask-help', 'deadline-reminder'];

  test.each(kinds)('returns a non-empty {title, template} for kind "%s"', (kind) => {
    const script = groupScripts(kind);
    expect(typeof script.title).toBe('string');
    expect(script.title.length).toBeGreaterThan(0);
    expect(typeof script.template).toBe('string');
    expect(script.template.length).toBeGreaterThan(0);
  });

  test.each(kinds)('template for "%s" contains at least one «placeholder»', (kind) => {
    const script = groupScripts(kind);
    expect(hasPlaceholder(script.template)).toBe(true);
  });

  test.each(kinds)('template for "%s" is warm/direct and at most 4 sentences', (kind) => {
    const script = groupScripts(kind);
    // Rough sentence count via terminal punctuation — a proxy for "not a wall of text".
    const sentenceCount = (script.template.match(/[.!?]+(?:\s|$)/g) || []).length;
    expect(sentenceCount).toBeGreaterThan(0);
    expect(sentenceCount).toBeLessThanOrEqual(4);
  });

  test('throws a clear error for an unknown kind', () => {
    expect(() => groupScripts('not-a-real-kind')).toThrow();
  });

  test('throws for missing/garbage kind rather than returning something silently wrong', () => {
    expect(() => groupScripts()).toThrow();
    expect(() => groupScripts(null)).toThrow();
  });
});

describe('listGroupScriptKinds', () => {
  test('lists exactly the 5 expected kinds', () => {
    const list = listGroupScriptKinds();
    expect(list).toHaveLength(5);
    const kinds = list.map((entry) => entry.kind);
    expect(kinds).toEqual(['kickoff', 'divide-work', 'check-in', 'ask-help', 'deadline-reminder']);
  });

  test('every entry has a non-empty label matching its groupScripts title', () => {
    const list = listGroupScriptKinds();
    for (const entry of list) {
      expect(typeof entry.label).toBe('string');
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.label).toBe(groupScripts(entry.kind).title);
    }
  });
});
