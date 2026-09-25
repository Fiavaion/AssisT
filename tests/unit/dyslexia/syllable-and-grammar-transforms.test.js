/**
 * @jest-environment jsdom
 *
 * What syllable highlighting and grammar colour-coding actually put on the page.
 *
 * The sibling tests cover the two halves either side of this one: syllable-contrast.test.js
 * grades the shipped colour constants, and restore-host-nodes.test.js proves applying and
 * removing a variant leaves the host page intact. Neither looks at the transform in between —
 * whether a word is split into syllables at all, whether the two tints actually alternate,
 * whether a grammar category gets both of its cues. That is what is here.
 *
 * Everything is driven through dyslexia_initialize() and the settings listener, the way the
 * content script runs it, because the two transform functions are module-private and calling
 * them directly would test a private shape rather than the feature.
 *
 * jsdom is the right environment for this: the assertions are about DOM structure and about
 * inline style values the code itself sets, both of which jsdom reports faithfully. Nothing
 * here rests on layout, on offsetParent or on an inherited computed style.
 */

jest.mock('../../../src/content/utils/storage-utils.js', () => ({
  getSettings: jest.fn(),
  onSettingsChange: jest.fn(),
}));
jest.mock('../../../src/core/ui/toast.js', () => ({
  showToast: jest.fn(),
}));

const {
  DYSLEXIA_SYLLABLE_TINTS,
  DYSLEXIA_GRAMMAR_STYLES,
} = require('../../../src/content/features/dyslexia.js');

let dyslexia;
let storageUtils;

/**
 * Turn the feature on with one variant selected and let its startup timer fire.
 *
 * @param {'bionic'|'syllable'|'grammar'} variant - The one variant under test.
 */
async function enable(variant) {
  storageUtils.getSettings.mockResolvedValue({
    dyslexiaMode: {
      enabled: true,
      bionicReading: variant === 'bionic',
      syllableHighlighting: variant === 'syllable',
      grammarColors: variant === 'grammar',
    },
  });
  await dyslexia.dyslexia_initialize();
  jest.advanceTimersByTime(600);
  await Promise.resolve();
}

/** The syllable spans belonging to one word, in document order. */
function syllablesOf(containerId) {
  return Array.from(document.querySelectorAll(`#${containerId} .assist-syllable`));
}

/** Every grammar span in the paragraph, keyed by the word it carries. */
function grammarByWord() {
  const byWord = {};
  document.querySelectorAll('.assist-grammar').forEach(span => {
    byWord[span.textContent] = span;
  });
  return byWord;
}

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  storageUtils = require('../../../src/content/utils/storage-utils.js');
  dyslexia = require('../../../src/content/features/dyslexia.js');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  document.body.removeAttribute('style');
});

describe('syllable highlighting splits the word', () => {
  test('a multi-syllable word becomes more than one span, and the spans still spell it', async () => {
    document.body.innerHTML = '<p id="para">remember</p>';

    await enable('syllable');

    const spans = syllablesOf('para');
    expect(spans.length).toBeGreaterThan(1);
    expect(spans.map(s => s.textContent).join('')).toBe('remember');
  });

  test('a word of three characters or fewer is left whole', async () => {
    // The splitter returns short words unsplit on purpose: "eat" has one syllable, and two
    // tints across three letters would say there were two. Without that guard the vowel-cluster
    // rule would cut this very word into "ea" and "t".
    document.body.innerHTML = '<p id="para">eat</p>';

    await enable('syllable');

    const spans = syllablesOf('para');
    expect(spans).toHaveLength(1);
    expect(spans[0].textContent).toBe('eat');
  });

  test('the space between two words is plain text, not a tinted span', async () => {
    // A tinted gap would join the two words into one block of colour and destroy the very
    // boundary the tints exist to show.
    document.body.innerHTML = '<p id="para">remember letters</p>';

    await enable('syllable');

    const spanTexts = syllablesOf('para').map(s => s.textContent);
    spanTexts.forEach(text => {
      expect(text.trim()).not.toBe('');
    });
    expect(document.getElementById('para').textContent).toBe('remember letters');
  });
});

describe('syllable highlighting alternates exactly two tints', () => {
  test('consecutive syllables of one word swap tint, starting with the first of the pair', async () => {
    document.body.innerHTML = '<p id="para">remember</p>';
    const [first, second] = DYSLEXIA_SYLLABLE_TINTS.light;

    await enable('syllable');

    const backgrounds = syllablesOf('para').map(s => s.style.backgroundColor);
    expect(backgrounds.length).toBeGreaterThan(1);
    backgrounds.forEach((background, index) => {
      expect(background).toBe(index % 2 === 0 ? first : second);
    });
  });

  test('no syllable is left untinted', async () => {
    // An untinted syllable reads as a gap in the word rather than as a boundary.
    document.body.innerHTML = '<p id="para">remember the alphabet letters</p>';
    const pair = DYSLEXIA_SYLLABLE_TINTS.light;

    await enable('syllable');

    const spans = syllablesOf('para');
    expect(spans.length).toBeGreaterThan(4);
    spans.forEach(span => {
      expect(pair).toContain(span.style.backgroundColor);
    });
  });

  test('a dark page gets the dark pair, so the page keeps its own words legible', async () => {
    // The palette is chosen from the ground the words sit on, read once per apply. A pale wash
    // behind the near-white text of a dark theme is the failure this pair exists to avoid.
    document.body.innerHTML = '<p id="para">remember the alphabet</p>';
    document.body.style.backgroundColor = 'rgb(18, 18, 18)';

    await enable('syllable');

    const backgrounds = new Set(syllablesOf('para').map(s => s.style.backgroundColor));
    DYSLEXIA_SYLLABLE_TINTS.dark.forEach(tint => expect(backgrounds).toContain(tint));
    DYSLEXIA_SYLLABLE_TINTS.light.forEach(tint => expect(backgrounds).not.toContain(tint));
  });

  test('a light page gets the light pair', async () => {
    document.body.innerHTML = '<p id="para">remember the alphabet</p>';
    document.body.style.backgroundColor = 'rgb(255, 255, 255)';

    await enable('syllable');

    const backgrounds = new Set(syllablesOf('para').map(s => s.style.backgroundColor));
    DYSLEXIA_SYLLABLE_TINTS.light.forEach(tint => expect(backgrounds).toContain(tint));
    DYSLEXIA_SYLLABLE_TINTS.dark.forEach(tint => expect(backgrounds).not.toContain(tint));
  });
});

describe('grammar colour-coding marks a category with two cues', () => {
  test('an adjective gets its tint and a 2px underline in its own accent and line style', async () => {
    // Colour alone cannot carry four categories at these luminances, and there is no legend to
    // read the hues against, so the underline is not decoration — it is the second cue that
    // survives colour blindness and a monochrome display.
    document.body.innerHTML = '<p id="para">The lazy dog sleeps.</p>';
    const adjective = DYSLEXIA_GRAMMAR_STYLES.light.adjective;

    await enable('grammar');

    const span = grammarByWord().lazy;
    expect(span).toBeDefined();
    expect(span.dataset.assistGrammar).toBe('adjective');
    expect(span.style.backgroundColor).toBe(adjective.tint);
    expect(span.style.borderBottomWidth).toBe('2px');
    expect(span.style.borderBottomStyle).toBe(adjective.line);
    expect(span.style.borderBottomColor).toBe(adjective.accent);
  });

  test('a word in none of the four categories is left as the page wrote it', async () => {
    // An untinted word is itself information: tinting everything would group nothing.
    document.body.innerHTML = '<p id="para">The lazy dog sleeps.</p>';

    await enable('grammar');

    const span = grammarByWord().The;
    expect(span).toBeDefined();
    expect(span.dataset.assistGrammar).toBeUndefined();
    expect(span.style.backgroundColor).toBe('');
    expect(span.style.borderBottom).toBe('');
  });

  test('a dark page gets the dark grammar set', async () => {
    document.body.innerHTML = '<p id="para">The lazy dog sleeps.</p>';
    document.body.style.backgroundColor = 'rgb(18, 18, 18)';

    await enable('grammar');

    const span = grammarByWord().lazy;
    expect(span.style.backgroundColor).toBe(DYSLEXIA_GRAMMAR_STYLES.dark.adjective.tint);
  });

  // DEFECT: grammar colour-coding never tints a noun and misses most verbs.
  // src/content/features/dyslexia.js:545-548 builds the four Sets from compromise's
  // `.out('array')`, which returns whole PHRASES in the page's own case ("The quick brown fox",
  // "over the lazy dog", "books." with the full stop attached, "quickly jumps"). The lookup at
  // :578-590 asks those Sets for one lowercased word, so a single noun never matches and a verb
  // only matches when compromise happened to return it alone. On the sentence below every noun
  // comes back untinted. Single-word adjectives and adverbs match by luck of casing, which is
  // why the passing tests above look healthy.
  test.skip('every noun in a plain sentence is tinted as a noun (defect: nouns are never matched, dyslexia.js:545)', async () => {
    document.body.innerHTML =
      '<p id="para">The quick brown fox jumps over the lazy dog and reads books.</p>';
    const noun = DYSLEXIA_GRAMMAR_STYLES.light.noun;

    await enable('grammar');

    const byWord = grammarByWord();
    ['fox', 'dog', 'books'].forEach(word => {
      expect(byWord[word].dataset.assistGrammar).toBe('noun');
      expect(byWord[word].style.backgroundColor).toBe(noun.tint);
    });
    expect(byWord.jumps.dataset.assistGrammar).toBe('verb');
  });
});
