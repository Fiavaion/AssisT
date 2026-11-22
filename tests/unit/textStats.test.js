/**
 * Text Statistics Engine Tests
 *
 * Comprehensive unit tests for text analysis algorithms
 */

import { TextStats } from '../../src/features/textStats/textStats.js';

describe('TextStats', () => {
  let textStats;

  beforeEach(() => {
    textStats = new TextStats();
  });

  describe('Initialization', () => {
    test('should initialize with default values', async () => {
      await textStats.initialize();
      expect(textStats.enabled).toBe(true);
      expect(textStats.targetWordCount).toBe(0);
      expect(textStats.readingSpeed).toBe(225);
    });

    test('should initialize with custom settings', async () => {
      await textStats.initialize({
        enabled: false,
        targetWordCount: 500,
        readingSpeed: 250,
      });
      expect(textStats.enabled).toBe(false);
      expect(textStats.targetWordCount).toBe(500);
      expect(textStats.readingSpeed).toBe(250);
    });
  });

  describe('countWords()', () => {
    test('should count words correctly', () => {
      expect(textStats.countWords('Hello world')).toBe(2);
      expect(textStats.countWords('One two three four five')).toBe(5);
    });

    test('should handle multiple spaces', () => {
      expect(textStats.countWords('Hello    world')).toBe(2);
      expect(textStats.countWords('  Leading and trailing  ')).toBe(3);
    });

    test('should filter punctuation-only strings', () => {
      expect(textStats.countWords('Hello, world!')).toBe(2);
      expect(textStats.countWords('Test... another test')).toBe(3);
    });

    test('should handle empty strings', () => {
      expect(textStats.countWords('')).toBe(0);
      expect(textStats.countWords('   ')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.countWords(null)).toBe(0);
      expect(textStats.countWords(undefined)).toBe(0);
    });

    test('should handle contractions', () => {
      expect(textStats.countWords("Don't can't won't")).toBe(3);
    });

    test('should handle numbers', () => {
      expect(textStats.countWords('123 456 789')).toBe(3);
      expect(textStats.countWords('There are 5 apples')).toBe(4);
    });
  });

  describe('countCharacters()', () => {
    test('should count characters with spaces', () => {
      expect(textStats.countCharacters('Hello world', true)).toBe(11);
      expect(textStats.countCharacters('Test', true)).toBe(4);
    });

    test('should count characters without spaces', () => {
      expect(textStats.countCharacters('Hello world', false)).toBe(10);
      expect(textStats.countCharacters('A B C', false)).toBe(3);
    });

    test('should handle empty strings', () => {
      expect(textStats.countCharacters('', true)).toBe(0);
      expect(textStats.countCharacters('', false)).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.countCharacters(null, true)).toBe(0);
      expect(textStats.countCharacters(undefined, false)).toBe(0);
    });

    test('should handle newlines and tabs', () => {
      expect(textStats.countCharacters('Hello\nWorld', true)).toBe(11);
      expect(textStats.countCharacters('Hello\nWorld', false)).toBe(10);
    });
  });

  describe('countSentences()', () => {
    test('should count sentences with periods', () => {
      expect(textStats.countSentences('Hello world. How are you?')).toBe(2);
      expect(textStats.countSentences('One. Two. Three.')).toBe(3);
    });

    test('should count sentences with multiple terminators', () => {
      expect(textStats.countSentences('Hello! How are you? Fine.')).toBe(3);
    });

    test('should handle sentence without trailing terminator', () => {
      expect(textStats.countSentences('Hello world')).toBe(1);
    });

    test('should handle empty strings', () => {
      expect(textStats.countSentences('')).toBe(0);
      expect(textStats.countSentences('   ')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.countSentences(null)).toBe(0);
      expect(textStats.countSentences(undefined)).toBe(0);
    });

    test('should handle multiple spaces after terminators', () => {
      expect(textStats.countSentences('First.   Second.    Third.')).toBe(3);
    });
  });

  describe('countParagraphs()', () => {
    test('should count paragraphs separated by double newlines', () => {
      const text = 'Paragraph 1.\n\nParagraph 2.\n\nParagraph 3.';
      expect(textStats.countParagraphs(text)).toBe(3);
    });

    test('should handle single paragraph', () => {
      expect(textStats.countParagraphs('Single paragraph.')).toBe(1);
    });

    test('should ignore single newlines', () => {
      const text = 'Line 1\nLine 2\nLine 3';
      expect(textStats.countParagraphs(text)).toBe(1);
    });

    test('should handle empty strings', () => {
      expect(textStats.countParagraphs('')).toBe(0);
      expect(textStats.countParagraphs('   ')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.countParagraphs(null)).toBe(0);
      expect(textStats.countParagraphs(undefined)).toBe(0);
    });

    test('should handle paragraphs with extra whitespace', () => {
      const text = 'Para 1.\n\n\nPara 2.\n  \n  \nPara 3.';
      expect(textStats.countParagraphs(text)).toBe(3);
    });
  });

  describe('estimateReadingTime()', () => {
    test('should estimate reading time at 225 WPM', () => {
      const text = 'word '.repeat(225); // 225 words
      expect(textStats.estimateReadingTime(text)).toBe(1.0);
    });

    test('should estimate reading time for longer text', () => {
      const text = 'word '.repeat(450); // 450 words
      expect(textStats.estimateReadingTime(text)).toBe(2.0);
    });

    test('should round to 1 decimal place', () => {
      const text = 'word '.repeat(112); // ~0.5 minutes
      expect(textStats.estimateReadingTime(text)).toBe(0.5);
    });

    test('should handle empty text', () => {
      expect(textStats.estimateReadingTime('')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.estimateReadingTime(null)).toBe(0);
      expect(textStats.estimateReadingTime(undefined)).toBe(0);
    });

    test('should use custom reading speed', () => {
      textStats.setReadingSpeed(200);
      const text = 'word '.repeat(200); // 200 words
      expect(textStats.estimateReadingTime(text)).toBe(1.0);
    });
  });

  describe('countUniqueWords()', () => {
    test('should count unique words (case-insensitive)', () => {
      expect(textStats.countUniqueWords('Hello world hello')).toBe(2);
      expect(textStats.countUniqueWords('The the THE')).toBe(1);
    });

    test('should handle punctuation', () => {
      expect(textStats.countUniqueWords('Hello, world! Hello.')).toBe(2);
    });

    test('should handle empty strings', () => {
      expect(textStats.countUniqueWords('')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.countUniqueWords(null)).toBe(0);
      expect(textStats.countUniqueWords(undefined)).toBe(0);
    });

    test('should handle contractions', () => {
      expect(textStats.countUniqueWords("don't can't don't")).toBe(2);
    });
  });

  describe('calculateAverageWordLength()', () => {
    test('should calculate average word length', () => {
      // 'cat' (3) + 'dog' (3) = 6 / 2 = 3.0
      expect(textStats.calculateAverageWordLength('cat dog')).toBe(3.0);
    });

    test('should round to 1 decimal place', () => {
      // 'I' (1) + 'am' (2) + 'here' (4) = 7 / 3 = 2.33... → 2.3
      expect(textStats.calculateAverageWordLength('I am here')).toBe(2.3);
    });

    test('should handle empty strings', () => {
      expect(textStats.calculateAverageWordLength('')).toBe(0);
    });

    test('should handle null/undefined', () => {
      expect(textStats.calculateAverageWordLength(null)).toBe(0);
      expect(textStats.calculateAverageWordLength(undefined)).toBe(0);
    });

    test('should ignore punctuation', () => {
      expect(textStats.calculateAverageWordLength('Hello, world!')).toBe(5.0);
    });
  });

  describe('analyzeText()', () => {
    test('should return complete statistics object', () => {
      const text = 'Hello world. How are you?\n\nI am fine.';
      const stats = textStats.analyzeText(text);

      expect(stats).toHaveProperty('words');
      expect(stats).toHaveProperty('characters');
      expect(stats).toHaveProperty('charactersNoSpaces');
      expect(stats).toHaveProperty('sentences');
      expect(stats).toHaveProperty('paragraphs');
      expect(stats).toHaveProperty('readingTime');
      expect(stats).toHaveProperty('uniqueWords');
      expect(stats).toHaveProperty('averageWordLength');
      expect(stats).toHaveProperty('timestamp');
    });

    test('should have correct values', () => {
      const text = 'Hello world';
      const stats = textStats.analyzeText(text);

      expect(stats.words).toBe(2);
      expect(stats.characters).toBe(11);
      expect(stats.charactersNoSpaces).toBe(10);
      expect(stats.sentences).toBe(1);
      expect(stats.paragraphs).toBe(1);
      expect(stats.uniqueWords).toBe(2);
    });

    test('should include ISO timestamp', () => {
      const stats = textStats.analyzeText('Test');
      expect(stats.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe('calculateProgress()', () => {
    test('should return "none" status when no target set', () => {
      textStats.setTargetWordCount(0);
      const progress = textStats.calculateProgress(100);

      expect(progress.percentage).toBe(0);
      expect(progress.remaining).toBe(0);
      expect(progress.status).toBe('none');
    });

    test('should calculate progress correctly', () => {
      textStats.setTargetWordCount(100);
      const progress = textStats.calculateProgress(50);

      expect(progress.percentage).toBe(50);
      expect(progress.remaining).toBe(50);
      expect(progress.status).toBe('under');
    });

    test('should show "target" status when reached', () => {
      textStats.setTargetWordCount(100);
      const progress = textStats.calculateProgress(100);

      expect(progress.percentage).toBe(100);
      expect(progress.remaining).toBe(0);
      expect(progress.status).toBe('target');
    });

    test('should show "over" status when exceeded by 10%', () => {
      textStats.setTargetWordCount(100);
      const progress = textStats.calculateProgress(120);

      expect(progress.percentage).toBe(100); // Capped at 100
      expect(progress.remaining).toBe(-20);
      expect(progress.status).toBe('over');
    });
  });

  describe('Settings', () => {
    test('should enable/disable engine', () => {
      textStats.enable();
      expect(textStats.enabled).toBe(true);

      textStats.disable();
      expect(textStats.enabled).toBe(false);
    });

    test('should set reading speed', () => {
      textStats.setReadingSpeed(200);
      expect(textStats.readingSpeed).toBe(200);
    });

    test('should clamp invalid reading speeds', () => {
      textStats.setReadingSpeed(10); // Too low
      expect(textStats.readingSpeed).toBe(225); // Default

      textStats.setReadingSpeed(2000); // Too high
      expect(textStats.readingSpeed).toBe(225); // Default
    });

    test('should set target word count', () => {
      textStats.setTargetWordCount(500);
      expect(textStats.targetWordCount).toBe(500);
    });

    test('should handle negative target word count', () => {
      textStats.setTargetWordCount(-100);
      expect(textStats.targetWordCount).toBe(0);
    });
  });

  describe('Edge Cases', () => {
    test('should handle very long text', () => {
      const text = 'word '.repeat(10000); // 10,000 words
      const stats = textStats.analyzeText(text);
      expect(stats.words).toBe(10000);
      expect(stats.readingTime).toBe(44.4); // 10000 / 225 = 44.44
    });

    test('should handle text with only punctuation', () => {
      const stats = textStats.analyzeText('... !!! ???');
      expect(stats.words).toBe(0);
      expect(stats.sentences).toBeGreaterThan(0);
    });

    test('should handle text with emoji', () => {
      const stats = textStats.analyzeText('Hello 👋 world 🌍');
      expect(stats.words).toBe(2);
    });

    test('should handle text with URLs', () => {
      const stats = textStats.analyzeText('Visit https://example.com today');
      expect(stats.words).toBe(3);
    });

    test('should handle text with special characters', () => {
      const stats = textStats.analyzeText('Test @#$% test');
      expect(stats.words).toBe(2);
    });
  });
});

describe('the text statistics chip in the dock', () => {
  let TextStatsUI;
  let textStatsEngine;
  let resetRails;
  let dockExtent;
  let unmountDock;
  let ui;

  const CHIPS = '#assist-companion-dock-chips';
  const chipEl = () => document.getElementById('assist-textstats-chip');
  const panelEl = () => document.getElementById('assist-textstats-panel');

  /** Enter on a control: the shared helper activates on it, as a browser does for a button. */
  const enter = el =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const escape = el => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event;
  };

  function stats(words, readingTime) {
    return {
      words,
      readingTime,
      characters: 0,
      charactersNoSpaces: 0,
      sentences: 0,
      paragraphs: 0,
      uniqueWords: 0,
      averageWordLength: 0,
    };
  }

  beforeAll(async () => {
    // The module self-initialises on import; give it storage to read and let it settle so the
    // auto-created chip does not leak into these cases.
    chrome.storage.local.get.mockResolvedValue({});
    ({ TextStatsUI } = await import('../../src/features/textStats/textStats-ui.js'));
    ({ textStatsEngine } = await import('../../src/features/textStats/textStats.js'));
    ({ resetRails } = await import('../../src/utils/corner-slots.js'));
    ({ dockExtent, unmountDock } = await import('../../src/features/companion/chip-dock.js'));
  });

  beforeEach(() => {
    document.body.innerHTML = '';
    resetRails();
    chrome.storage.local.get.mockResolvedValue({});
    chrome.storage.local.set.mockResolvedValue(undefined);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    // jsdom has no innerText, so the figures come from the engine directly.
    jest.spyOn(textStatsEngine, 'analyzeText').mockReturnValue(stats(612, 3));
    ui = new TextStatsUI();
  });

  afterEach(() => {
    ui.destroy();
    unmountDock();
    delete window.assistFeatures;
    delete window.showToast;
  });

  async function showChip() {
    await ui.initialize({ enabled: true, badgeVisible: true, autoUpdate: false });
  }

  test('with the setting on, it is a chip in the dock that places nothing itself', async () => {
    await showChip();

    expect(chipEl().tagName).toBe('BUTTON');
    expect(document.querySelector(CHIPS).contains(chipEl())).toBe(true);
    expect(chipEl().style.position).toBe('');
  });

  test('with the setting off, nothing of it is on the page', async () => {
    await ui.initialize({ enabled: true, badgeVisible: false, autoUpdate: false });

    expect(chipEl()).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
  });

  test('the setting switches the chip on and off', async () => {
    await ui.initialize({ enabled: true, badgeVisible: false, autoUpdate: false });

    ui.showChip();
    expect(document.querySelector(CHIPS).contains(chipEl())).toBe(true);

    ui.hideChip();
    expect(chipEl()).toBeNull();
  });

  test('the chip reads the word count and reading time in words', async () => {
    await showChip();

    expect(chipEl().textContent).toContain('612 words · 3 min');
    // The visible words are inside the accessible name, which says what the figures are.
    expect(chipEl().textContent).toMatch(/^Text statistics/);
  });

  test('one word is a word', async () => {
    textStatsEngine.analyzeText.mockReturnValue(stats(1, 0.1));
    await showChip();

    expect(chipEl().textContent).toContain('1 word · 0.1 min');
  });

  test('the chip follows the figures as they update', async () => {
    await showChip();
    textStatsEngine.analyzeText.mockReturnValue(stats(1250, 5.6));

    ui.updateStats();

    expect(chipEl().textContent).toContain('1,250 words · 5.6 min');
  });

  test('pressing the chip opens the details panel, and pressing it again closes it', async () => {
    await showChip();
    expect(chipEl().getAttribute('aria-expanded')).toBe('false');
    expect(chipEl().getAttribute('aria-controls')).toBe('assist-textstats-panel');
    expect(panelEl().hidden).toBe(true);

    chipEl().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(panelEl().hidden).toBe(false);
    expect(chipEl().getAttribute('aria-expanded')).toBe('true');

    enter(chipEl());
    expect(panelEl().hidden).toBe(true);
    expect(chipEl().getAttribute('aria-expanded')).toBe('false');
  });

  test('the open panel shows the figures and the actions the badge had', async () => {
    await showChip();
    enter(chipEl());

    // The figures are announced as they change while the panel is open, as the badge's were.
    expect(panelEl().querySelector('#assist-textstats-content').getAttribute('role')).toBe('status');
    expect(panelEl().querySelector('#assist-textstats-words').textContent).toBe('612');
    expect(panelEl().querySelector('#assist-textstats-time').textContent).toBe('3 min');
    expect(panelEl().querySelector('#assist-textstats-speed-read-badge')).not.toBeNull();
    expect(panelEl().querySelector('#assist-textstats-details')).not.toBeNull();
  });

  test('each panel button is named with the words it shows (SC 2.5.3)', async () => {
    await showChip();
    enter(chipEl());
    for (const id of ['assist-textstats-speed-read-badge', 'assist-textstats-details']) {
      const button = panelEl().querySelector(`#${id}`);
      const visible = button.textContent.replace(/[^\p{L}\p{N} ]/gu, '').trim().toLowerCase();
      const name = (button.getAttribute('aria-label') || button.textContent).toLowerCase();
      expect(name).toContain(visible);
    }
  });

  test('Escape inside the panel closes it and puts the keyboard back on the chip', async () => {
    await showChip();
    enter(chipEl());
    const details = panelEl().querySelector('#assist-textstats-details');
    details.focus();

    const event = escape(details);

    expect(event.defaultPrevented).toBe(true);
    expect(panelEl().hidden).toBe(true);
    expect(document.activeElement).toBe(chipEl());
  });

  test('Escape on the chip closes an open panel', async () => {
    await showChip();
    enter(chipEl());

    escape(chipEl());

    expect(panelEl().hidden).toBe(true);
  });

  test('Escape with the panel closed is left to the page', async () => {
    await showChip();

    expect(escape(chipEl()).defaultPrevented).toBe(false);
  });

  test('the close control folds the panel back into the chip, which stays', async () => {
    await showChip();
    enter(chipEl());
    const close = panelEl().querySelector('#assist-textstats-close');
    expect(close.style.minWidth).toBe('32px');
    expect(close.style.minHeight).toBe('32px');

    enter(close);

    expect(panelEl().hidden).toBe(true);
    expect(document.activeElement).toBe(chipEl());
    expect(document.querySelector(CHIPS).contains(chipEl())).toBe(true);
    expect(ui.badgeVisible).toBe(true);
  });

  test('View Details opens the detailed statistics dialog', async () => {
    await showChip();
    enter(chipEl());

    enter(panelEl().querySelector('#assist-textstats-details'));

    expect(ui.modal.style.display).toBe('flex');
  });

  test('Speed Read starts the reader on the page text and folds the panel away', async () => {
    const start = jest.fn();
    window.assistFeatures = { rsvp: { start } };
    await showChip();
    enter(chipEl());

    enter(panelEl().querySelector('#assist-textstats-speed-read-badge'));

    expect(start).toHaveBeenCalledTimes(1);
    expect(panelEl().hidden).toBe(true);
  });

  test('Speed Read says so when the reader is not loaded', async () => {
    window.showToast = jest.fn();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await showChip();
    enter(chipEl());

    enter(panelEl().querySelector('#assist-textstats-speed-read-badge'));

    expect(window.showToast).toHaveBeenCalledWith(expect.stringMatching(/Speed Read/));
  });

  test('opening the panel takes the keyboard into it (SC 2.4.3)', async () => {
    await showChip();
    chipEl().focus();
    enter(chipEl());

    expect(panelEl().hidden).toBe(false);
    expect(document.activeElement).toBe(panelEl());
  });

  test('opening it folds another chip panel above the tray, and another folds it', async () => {
    const { chipPanelOpened } = await import('../../src/features/companion/chip-dock.js');
    await showChip();
    const foldOther = jest.fn();
    chipPanelOpened('other-tool', foldOther);

    enter(chipEl());
    expect(foldOther).toHaveBeenCalledTimes(1);

    const outside = document.createElement('button');
    document.body.appendChild(outside);
    chipPanelOpened('maths-tools', jest.fn());
    expect(panelEl().hidden).toBe(true);
    expect(chipEl().getAttribute('aria-expanded')).toBe('false');
  });

  test('the panel opens above the dock, on the edge the dock is on', async () => {
    await showChip();
    enter(chipEl());

    expect(panelEl().style.position).toBe('fixed');
    expect(panelEl().style.bottom).toBe(`${dockExtent()}px`);
    expect(panelEl().style.left).toBe('16px');
    expect(panelEl().style.right).toBe('');
  });

  test('the panel follows a dock that has moved to the other edge', async () => {
    await showChip();
    const dock = document.getElementById('assist-companion-dock');
    dock.style.left = '';
    dock.style.right = '16px';

    enter(chipEl());

    expect(panelEl().style.right).toBe('16px');
    expect(panelEl().style.left).toBe('');
  });

  test('putting AssisT away folds the panel with the chips', async () => {
    await showChip();
    enter(chipEl());

    enter(document.querySelector('.assist-companion-dock__away'));

    expect(panelEl().hidden).toBe(true);
    expect(chipEl().getAttribute('aria-expanded')).toBe('false');
  });

  test('switching the setting off closes the panel with the chip', async () => {
    await showChip();
    enter(chipEl());

    ui.hideChip();

    expect(panelEl().hidden).toBe(true);
    expect(chipEl()).toBeNull();
  });

  test('the modal Done button closes it from the keyboard', async () => {
    await showChip();
    ui.showModal();

    enter(ui.modal.querySelector('#assist-textstats-modal-done'));

    expect(ui.modal.style.display).toBe('none');
  });

  test('destroy leaves nothing of the chip, the panel or the dialog behind', async () => {
    await showChip();
    enter(chipEl());

    ui.destroy();

    expect(chipEl()).toBeNull();
    expect(panelEl()).toBeNull();
    expect(document.getElementById('assist-textstats-modal')).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
  });
});
