/**
 * Tests for src/features/companion/rubric-checklist.js
 */

import {
  parseRubric,
  toChecklist,
  buildRephrasePrompt,
  parseRephraseResponse,
} from '../../../src/features/companion/rubric-checklist.js';

/** Build a DOM element from an HTML string (jsdom is available via jest-environment-jsdom). */
function fromHTML(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div;
}

describe('parseRubric', () => {
  test('parses a realistic full Canvas rubric table', () => {
    const root = fromHTML(`
      <table class="rubric_table">
        <thead>
          <tr><th>Criteria</th><th>Ratings</th><th>Pts</th></tr>
        </thead>
        <tbody>
          <tr class="criterion">
            <td class="criterion_description description">
              <div class="description_title">Thesis clarity and argument structure</div>
              <div class="long_description">The essay states a clear thesis.</div>
            </td>
            <td class="rating">
              <span class="points">10</span>
              <span class="rating_description">Excellent</span>
            </td>
            <td class="rating">
              <span class="points">5</span>
              <span class="rating_description">Needs work</span>
            </td>
            <td class="points_form">
              <span class="points_possible">10</span> pts
            </td>
          </tr>
          <tr class="criterion">
            <td class="criterion_description description">
              <div class="description_title">Grammar and spelling</div>
            </td>
            <td class="rating">
              <span class="points">5</span>
              <span class="rating_description">No errors</span>
            </td>
            <td class="points_form">
              <span class="points_possible">5</span> pts
            </td>
          </tr>
        </tbody>
      </table>
    `);

    const result = parseRubric(root);

    expect(result).toHaveLength(2);
    expect(result[0].criterion).toBe('Thesis clarity and argument structure');
    expect(result[0].points).toBe(10);
    expect(result[0].ratings).toHaveLength(2);
    expect(result[0].ratings[0]).toEqual({ label: 'Excellent', description: 'Excellent', points: 10 });
    expect(result[0].ratings[1]).toEqual({ label: 'Needs work', description: 'Needs work', points: 5 });

    expect(result[1].criterion).toBe('Grammar and spelling');
    expect(result[1].points).toBe(5);
    expect(result[1].ratings).toHaveLength(1);
  });

  test('falls back to scanning cell text for points when no points_possible hint exists', () => {
    const root = fromHTML(`
      <table>
        <tr class="criterion">
          <td>Includes at least 3 credible sources</td>
          <td>Full marks: 8 pts</td>
          <td>Partial: 4 pts</td>
        </tr>
      </table>
    `);

    const result = parseRubric(root);

    expect(result).toHaveLength(1);
    expect(result[0].criterion).toBe('Includes at least 3 credible sources');
    expect(result[0].points).toBe(8);
  });

  test('returns points: null when nothing points-shaped is present', () => {
    const root = fromHTML(`
      <table>
        <tr class="criterion">
          <td>Organisation and flow</td>
          <td>Reads logically from start to finish</td>
        </tr>
      </table>
    `);

    const result = parseRubric(root);

    expect(result).toHaveLength(1);
    expect(result[0].points).toBeNull();
  });

  test('parses ratings nested inside extra wrapper markup', () => {
    const root = fromHTML(`
      <table class="rubric_table">
        <tr class="criterion">
          <td class="description_title">Use of evidence</td>
          <td class="rating">
            <div class="rating-tier-wrapper">
              <div class="rating-tier">
                <span class="points">6</span>
                <div class="rating_description">Strong, well-integrated evidence</div>
              </div>
            </div>
          </td>
          <td class="points_form"><span class="points_possible">6</span></td>
        </tr>
      </table>
    `);

    const result = parseRubric(root);

    expect(result).toHaveLength(1);
    expect(result[0].ratings).toHaveLength(1);
    expect(result[0].ratings[0].label).toBe('Strong, well-integrated evidence');
    expect(result[0].ratings[0].points).toBe(6);
  });

  test('returns [] for null/undefined input without throwing', () => {
    expect(parseRubric(null)).toEqual([]);
    expect(parseRubric(undefined)).toEqual([]);
  });

  test('returns [] for a non-element value without throwing', () => {
    expect(parseRubric('not an element')).toEqual([]);
    expect(parseRubric(42)).toEqual([]);
  });

  test('returns [] for garbage/empty markup with no table', () => {
    const root = fromHTML('<div><p>No rubric here, just some text.</p></div>');
    expect(parseRubric(root)).toEqual([]);
  });

  test('skips header-only rows and rows with a single cell', () => {
    const root = fromHTML(`
      <table>
        <tr><th>Criteria</th><th>Ratings</th><th>Pts</th></tr>
        <tr><td>Just one lonely cell</td></tr>
        <tr class="criterion">
          <td>Formatting follows the style guide</td>
          <td>Consistent margins and font</td>
        </tr>
      </table>
    `);

    const result = parseRubric(root);

    expect(result).toHaveLength(1);
    expect(result[0].criterion).toBe('Formatting follows the style guide');
  });
});

describe('toChecklist', () => {
  test('keeps text that already leads with a recognised verb', () => {
    const items = toChecklist([{ criterion: 'Include three credible sources', points: 10, ratings: [] }]);
    expect(items[0].text).toBe('Include three credible sources');
  });

  test('prepends "Check" when the criterion is a noun phrase, not a verb', () => {
    const items = toChecklist([{ criterion: 'Thesis clarity', points: 10, ratings: [] }]);
    expect(items[0].text).toBe('Check thesis clarity');
  });

  test('strips a trailing "(N pts)" point value', () => {
    const items = toChecklist([{ criterion: 'Cites all quotations (10 pts)', points: 10, ratings: [] }]);
    expect(items[0].text).toBe('Cites all quotations');
  });

  test('strips a trailing "N / M pts" point value', () => {
    const items = toChecklist([{ criterion: 'Grammar and spelling 4 / 5 pts', points: 5, ratings: [] }]);
    expect(items[0].text).toBe('Check grammar and spelling');
  });

  test('strips a bare trailing "N points" value', () => {
    const items = toChecklist([{ criterion: 'Proper citation format 5 points', points: 5, ratings: [] }]);
    expect(items[0].text).toBe('Check proper citation format');
  });

  test('applies sentence case regardless of input casing', () => {
    const items = toChecklist([{ criterion: 'ORGANISATION AND FLOW', points: null, ratings: [] }]);
    expect(items[0].text).toBe('Check organisation and flow');
  });

  test('truncates long text on a word boundary with an ellipsis, staying <= 120 chars', () => {
    const longCriterion = 'Demonstrates a thorough and nuanced understanding of the assigned reading '
      + 'material including all major and minor themes discussed extensively in seminar';
    const items = toChecklist([{ criterion: longCriterion, points: null, ratings: [] }]);

    expect(items[0].text.length).toBeLessThanOrEqual(120);
    expect(items[0].text.endsWith('…')).toBe(true);
    // word boundary: the word immediately before the ellipsis must appear intact
    // somewhere in the original source text (i.e. it wasn't sliced mid-word).
    const beforeEllipsis = items[0].text.slice(0, -1).trim();
    const lastWord = beforeEllipsis.split(/\s+/).pop();
    expect(longCriterion).toContain(lastWord);
  });

  test('every checklist item starts with done: false and a stable id', () => {
    const items = toChecklist([
      { criterion: 'Include a bibliography', points: 5, ratings: [] },
      { criterion: 'Proofread for typos', points: 5, ratings: [] },
    ]);

    expect(items).toHaveLength(2);
    items.forEach((item) => expect(item.done).toBe(false));
    expect(items[0].id).not.toBe(items[1].id);
  });

  test('returns [] for non-array input', () => {
    expect(toChecklist(null)).toEqual([]);
    expect(toChecklist(undefined)).toEqual([]);
    expect(toChecklist('nope')).toEqual([]);
  });

  test('handles a criterion with an empty/missing description gracefully', () => {
    const items = toChecklist([{ criterion: '', points: null, ratings: [] }, {}]);
    expect(items).toHaveLength(2);
    items.forEach((item) => {
      expect(typeof item.text).toBe('string');
      expect(item.text.length).toBeGreaterThan(0);
    });
  });
});

describe('buildRephrasePrompt', () => {
  test('lists every criterion, numbered, and asks for a same-length strict JSON array', () => {
    const criteria = [
      { criterion: 'Thesis clarity', points: 10, ratings: [] },
      { criterion: 'Grammar and spelling', points: 5, ratings: [] },
    ];
    const prompt = buildRephrasePrompt(criteria);

    expect(prompt).toContain('1. Thesis clarity');
    expect(prompt).toContain('2. Grammar and spelling');
    expect(prompt).toContain('JSON array of exactly 2 strings');
  });

  test('handles an empty criteria list without throwing', () => {
    const prompt = buildRephrasePrompt([]);
    expect(typeof prompt).toBe('string');
    expect(prompt).toContain('JSON array of exactly 0 strings');
  });

  test('handles non-array input without throwing', () => {
    const prompt = buildRephrasePrompt(undefined);
    expect(typeof prompt).toBe('string');
    expect(prompt).toContain('JSON array of exactly 0 strings');
  });
});

describe('parseRephraseResponse', () => {
  test('round-trips a clean JSON array response', () => {
    const text = JSON.stringify(['Say what you actually think.', 'Fix typos before submitting.']);
    const result = parseRephraseResponse(text, 2);
    expect(result).toEqual(['Say what you actually think.', 'Fix typos before submitting.']);
  });

  test('strips markdown code fences before parsing', () => {
    const text = '```json\n["One clear sentence.", "Another clear sentence."]\n```';
    const result = parseRephraseResponse(text, 2);
    expect(result).toEqual(['One clear sentence.', 'Another clear sentence.']);
  });

  test('extracts a JSON array surrounded by extra prose', () => {
    const text = 'Sure, here you go:\n["Gloss one.", "Gloss two."]\nHope that helps!';
    const result = parseRephraseResponse(text, 2);
    expect(result).toEqual(['Gloss one.', 'Gloss two.']);
  });

  test('returns null when the array length does not match expectedCount', () => {
    const text = JSON.stringify(['Only one item.']);
    expect(parseRephraseResponse(text, 2)).toBeNull();
  });

  test('returns null for malformed JSON', () => {
    expect(parseRephraseResponse('[not valid json', 1)).toBeNull();
  });

  test('returns null when the payload is not an array', () => {
    expect(parseRephraseResponse(JSON.stringify({ a: 1 }), undefined)).toBeNull();
  });

  test('returns null when array items are not all strings', () => {
    const text = JSON.stringify(['fine', 42]);
    expect(parseRephraseResponse(text, 2)).toBeNull();
  });

  test('returns null for non-string input', () => {
    expect(parseRephraseResponse(null, 1)).toBeNull();
    expect(parseRephraseResponse(undefined, 1)).toBeNull();
  });

  test('skips the length check when expectedCount is omitted', () => {
    const text = JSON.stringify(['a', 'b', 'c']);
    expect(parseRephraseResponse(text)).toEqual(['a', 'b', 'c']);
  });
});
