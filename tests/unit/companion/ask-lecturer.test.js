/**
 * @jest-environment jsdom
 *
 * Unit tests for ask-lecturer.js: the calm message drafts, the inbox link, and the card section.
 */

const {
  draftMessage,
  inboxUrl,
  renderAskSection,
} = require('../../../src/features/companion/ask-lecturer.js');

const detail = { title: 'Essay one', brief: [], criteria: [] };

describe('draftMessage', () => {
  test.each(['brief', 'extension', 'feedback', 'other'])(
    '%s draft is polite and editable',
    reason => {
      const { subject, body } = draftMessage({
        reason,
        detail,
        courseName: 'History 101',
        lms: 'canvas',
      });
      expect(subject.length).toBeGreaterThan(0);
      expect(subject.length).toBeLessThan(100);
      expect(body).toMatch(/^Hello \[lecturer's name\],/);
      expect(body).toMatch(/[Tt]hank you/);
      expect(body.trimEnd().endsWith('[your name]')).toBe(true);
      expect(body).toMatch(/\bI\b/);
    }
  );

  test('names the assignment and the course when known', () => {
    const { subject, body } = draftMessage({
      reason: 'brief',
      detail,
      courseName: 'History 101',
      lms: 'canvas',
    });
    expect(subject).toContain('Essay one');
    expect(body).toContain('Essay one');
    expect(body).toContain('History 101');
    expect(body).toContain("[the part you'd like explained]");
  });

  test('copes with no course name and no title', () => {
    const { subject, body } = draftMessage({
      reason: 'brief',
      detail: { title: '', brief: [], criteria: [] },
      courseName: null,
      lms: 'moodle',
    });
    expect(subject).toBeTruthy();
    expect(body).not.toMatch(/undefined|null/);
    expect(body).toContain('my assignment');
  });

  test('copes with a missing detail', () => {
    expect(draftMessage({ reason: 'other', detail: null, lms: 'canvas' }).body).toContain(
      '[what you would like to ask]'
    );
  });

  test('extension draft offers an optional reason and never states one', () => {
    const { body } = draftMessage({ reason: 'extension', detail, lms: 'canvas' });
    expect(body).toContain('[reason, if you want to share it]');
    expect(body).toMatch(/extension/i);
    expect(body).not.toMatch(/ill|sick|medical|doctor|unwell|funeral|diagnos/i);
  });

  test('feedback draft has a placeholder for the part to explain', () => {
    const { body } = draftMessage({ reason: 'feedback', detail, lms: 'canvas' });
    expect(body).toContain('[the part of the feedback you would like to understand]');
  });

  test('uses no shame or pressure words', () => {
    for (const reason of ['brief', 'extension', 'feedback', 'other']) {
      const { subject, body } = draftMessage({ reason, detail, lms: 'canvas' });
      expect(`${subject} ${body}`).not.toMatch(
        /sorry for|apolog|late|overdue|missed|failed|behind|excuse|please forgive/i
      );
    }
  });

  test('an unknown reason falls back to the other draft', () => {
    expect(draftMessage({ reason: 'zzz', detail, lms: 'canvas' }).body).toContain(
      '[what you would like to ask]'
    );
  });
});

describe('inboxUrl', () => {
  test.each([
    ['canvas', 'https://uni.instructure.com', 'https://uni.instructure.com/conversations'],
    ['moodle', 'https://moodle.uni.ie', 'https://moodle.uni.ie/message/index.php'],
    [
      'canvas',
      'https://uni.instructure.com/courses/1',
      'https://uni.instructure.com/conversations',
    ],
    ['brightspace', 'https://x.test', null],
    [null, 'https://x.test', null],
    ['canvas', 'not a url', null],
    ['canvas', 'javascript:alert(1)', null],
    ['canvas', undefined, null],
  ])('%s %s -> %s', (lms, origin, expected) => {
    expect(inboxUrl(lms, origin)).toBe(expected);
  });
});

describe('renderAskSection', () => {
  let container;
  let deps;
  let clipboard;

  const button = name =>
    [...container.querySelectorAll('button')].find(b => b.textContent.includes(name));
  const press = btn => btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const flush = () => new Promise(r => setTimeout(r, 0));
  const lastStatus = () => deps.setStatus.mock.calls[deps.setStatus.mock.calls.length - 1][0];
  const getDetail = () => detail;

  beforeEach(() => {
    document.body.innerHTML = '<div id="c"></div>';
    container = document.getElementById('c');
    clipboard = { writeText: jest.fn().mockResolvedValue() };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    deps = {
      setStatus: jest.fn(),
      lms: 'canvas',
      origin: 'https://uni.instructure.com',
      getCourseName: () => 'History 101',
      getAIMode: jest.fn().mockResolvedValue('off'),
      generateWithAI: jest.fn().mockResolvedValue({ text: 'A clearer version.' }),
      getAIBadgeInfo: jest.fn().mockResolvedValue({ mode: 'cloud', label: 'Cloud AI' }),
      getFailureMessage: jest.fn().mockReturnValue('AI trouble.'),
    };
  });

  test('has a labelled select, subject and message with a first draft', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    const select = container.querySelector('select');
    const subject = container.querySelector('input[type="text"]');
    const message = container.querySelector('textarea');
    for (const control of [select, subject, message]) {
      expect(container.querySelector(`label[for="${control.id}"]`)).not.toBeNull();
    }
    expect(select.options.length).toBe(4);
    expect(subject.value).toContain('Essay one');
    expect(message.value).toContain('History 101');
  });

  test('refresh names the assignment once it loads, but never over the student’s own words', async () => {
    let current = null;
    const undo = renderAskSection(container, () => current, deps);
    await flush();
    const subject = container.querySelector('input[type="text"]');
    const message = container.querySelector('textarea');
    expect(subject.value).not.toContain('Essay one');
    current = detail;
    undo.refresh();
    expect(subject.value).toContain('Essay one');

    message.value = 'My own words';
    message.dispatchEvent(new Event('input', { bubbles: true }));
    current = { ...detail, title: 'Essay two' };
    undo.refresh();
    expect(message.value).toBe('My own words');
    expect(subject.value).toContain('Essay one');
  });

  test('changing the reason (change event) writes a new draft and says so', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    const select = container.querySelector('select');
    select.value = 'extension';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(container.querySelector('textarea').value).toContain(
      '[reason, if you want to share it]'
    );
    expect(lastStatus()).toMatch(/new draft/i);
  });

  test('Copy message copies the subject and the edited message', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    const message = container.querySelector('textarea');
    message.value = 'My own words.';
    press(button('Copy message'));
    await flush();
    const copied = clipboard.writeText.mock.calls[0][0];
    expect(copied).toContain('My own words.');
    expect(copied).toContain(container.querySelector('input[type="text"]').value);
    expect(lastStatus()).toBe('Message copied.');
  });

  test('a refused copy says what to do instead', async () => {
    clipboard.writeText.mockRejectedValue(new Error('no'));
    renderAskSection(container, getDetail, deps);
    await flush();
    press(button('Copy message'));
    await flush();
    expect(lastStatus()).toMatch(/select the message/i);
  });

  test('inbox link is same-origin, opens safely, and says nothing is sent', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    const link = container.querySelector('a');
    expect(link.href).toBe('https://uni.instructure.com/conversations');
    expect(link.rel).toContain('noopener');
    expect(container.textContent).toMatch(/AssisT never sends/i);
  });

  test('no inbox link when the LMS has none', async () => {
    deps.lms = 'brightspace';
    renderAskSection(container, getDetail, deps);
    await flush();
    expect(container.querySelector('a')).toBeNull();
  });

  test('no Make it clearer button when AI is off', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    expect(button('clearer')).toBeUndefined();
  });

  test('Make it clearer rewrites the edited text, with a badge and a way back', async () => {
    deps.getAIMode.mockResolvedValue('cloud');
    renderAskSection(container, getDetail, deps);
    await flush();
    const message = container.querySelector('textarea');
    message.value = 'my edited text';
    press(button('clearer'));
    await flush();
    expect(deps.generateWithAI.mock.calls[0][0]).toContain('my edited text');
    expect(deps.generateWithAI.mock.calls[0][0]).toMatch(/do not add/i);
    expect(message.value).toBe('A clearer version.');
    expect(container.querySelector('.assist-ai-badge').textContent).toContain('Cloud AI');
    press(button('my version'));
    expect(message.value).toBe('my edited text');
  });

  test('a failed rewrite leaves the message and says so kindly', async () => {
    deps.getAIMode.mockResolvedValue('cloud');
    deps.generateWithAI.mockRejectedValue(new Error('x'));
    renderAskSection(container, getDetail, deps);
    await flush();
    const message = container.querySelector('textarea');
    const before = message.value;
    press(button('clearer'));
    await flush();
    expect(message.value).toBe(before);
    expect(lastStatus()).toBe('AI trouble.');
  });

  test('a late rewrite after cleanup is ignored', async () => {
    deps.getAIMode.mockResolvedValue('cloud');
    let resolve;
    deps.generateWithAI.mockReturnValue(new Promise(r => (resolve = r)));
    const cleanup = renderAskSection(container, getDetail, deps);
    await flush();
    press(button('clearer'));
    cleanup();
    deps.setStatus.mockClear();
    resolve({ text: 'late' });
    await flush();
    expect(deps.setStatus).not.toHaveBeenCalled();
    expect(container.querySelector('section')).toBeNull();
  });

  test('buttons work from the keyboard', async () => {
    renderAskSection(container, getDetail, deps);
    await flush();
    button('Copy message').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await flush();
    expect(clipboard.writeText).toHaveBeenCalled();
  });

  test('before the assignment loads it says so and drafts generically', async () => {
    renderAskSection(container, () => null, deps);
    await flush();
    expect(container.querySelector('textarea').value).toContain('my assignment');
  });
});
