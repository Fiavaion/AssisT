/**
 * @jest-environment jsdom
 *
 * Syllable highlighting tinted the background behind the page's own words, so the tint
 * decides whether those words still pass SC 1.4.3. The shipped washes were translucent
 * (alpha 0.58), which made the result depend on whatever the page painted underneath:
 * on Wikipedia a default link, rgb(51, 102, 204), came out at 3.43:1 on the blue wash
 * and 4.37:1 on the yellow — every link in the article under the 4.5:1 line.
 *
 * The tints are therefore opaque, so the ratio is a property of the shipped values and
 * not of the page, and there are two sets: a light page keeps dark text on pale tints,
 * a dark page keeps light text on deep ones. Every ratio below is computed from the
 * shipped constants with the same contrast maths the annotation palette is graded by.
 */

jest.mock('../../../src/content/utils/storage-utils.js', () => ({
  getSettings: jest.fn(),
  onSettingsChange: jest.fn(),
}));
jest.mock('../../../src/content/utils/dom-utils.js', () => ({
  showToast: jest.fn(),
}));

import {
  contrastRatio,
  parseCssColor,
} from '../../../src/features/annotations/annotation-colors.js';
import {
  DYSLEXIA_SYLLABLE_TINTS,
  dyslexia_resolveSyllableTints,
} from '../../../src/content/features/dyslexia.js';

/** The colours a student's words actually arrive in on a light page. */
const LIGHT_PAGE_TEXT = {
  'a default link': 'rgb(51, 102, 204)',
  'Wikipedia body text': 'rgb(32, 33, 34)',
  'black body text': '#000000',
};

/** ...and on a dark one. */
const DARK_PAGE_TEXT = {
  'a dark-theme link': 'rgb(102, 153, 255)',
  'dark-theme body text': '#eaecf0',
};

const rgb = value => {
  const parsed = parseCssColor(value);
  return [parsed.r, parsed.g, parsed.b];
};

const AA_TEXT = 4.5;

describe('syllable tints are opaque, so their contrast is not the page s to decide', () => {
  test.each([...DYSLEXIA_SYLLABLE_TINTS.light, ...DYSLEXIA_SYLLABLE_TINTS.dark])(
    '%s carries no alpha',
    tint => {
      expect(parseCssColor(tint).a).toBe(1);
    }
  );
});

describe('light-page tints keep page text at 4.5:1', () => {
  const cases = DYSLEXIA_SYLLABLE_TINTS.light.flatMap(tint =>
    Object.entries(LIGHT_PAGE_TEXT).map(([label, color]) => [tint, label, color])
  );

  test.each(cases)('%s under %s', (tint, _label, color) => {
    expect(contrastRatio(rgb(color), rgb(tint))).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('dark-page tints keep page text at 4.5:1', () => {
  const cases = DYSLEXIA_SYLLABLE_TINTS.dark.flatMap(tint =>
    Object.entries(DARK_PAGE_TEXT).map(([label, color]) => [tint, label, color])
  );

  test.each(cases)('%s under %s', (tint, _label, color) => {
    expect(contrastRatio(rgb(color), rgb(tint))).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('the two tints in a pair stay distinguishable from each other', () => {
  test.each([['light'], ['dark']])('%s pair differs in hue and luminance', variant => {
    const [first, second] = DYSLEXIA_SYLLABLE_TINTS[variant].map(rgb);
    expect(first).not.toEqual(second);
    expect(contrastRatio(first, second)).toBeGreaterThan(1.05);
  });
});

describe('which pair a page gets', () => {
  test('a white page gets the light pair', () => {
    expect(dyslexia_resolveSyllableTints({ backgroundColor: 'rgb(255, 255, 255)' })).toBe(
      DYSLEXIA_SYLLABLE_TINTS.light
    );
  });

  test('a dark page gets the dark pair', () => {
    expect(dyslexia_resolveSyllableTints({ backgroundColor: 'rgb(16, 20, 24)' })).toBe(
      DYSLEXIA_SYLLABLE_TINTS.dark
    );
  });

  test('an unreadable background falls back to the text colour: light text means a dark page', () => {
    expect(
      dyslexia_resolveSyllableTints({
        backgroundColor: 'rgba(0, 0, 0, 0)',
        textColor: 'rgb(240, 240, 240)',
      })
    ).toBe(DYSLEXIA_SYLLABLE_TINTS.dark);
  });

  test('with nothing readable it stays on the light pair', () => {
    expect(dyslexia_resolveSyllableTints()).toBe(DYSLEXIA_SYLLABLE_TINTS.light);
  });
});
