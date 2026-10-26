/**
 * @jest-environment jsdom
 *
 * Unit tests for feedback-library-ui.js: the "My feedback library" card.
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));
jest.mock('../../../src/adapters/lms-detect.js', () => ({
  ...jest.requireActual('../../../src/adapters/lms-detect.js'),
  detectLms: jest.fn(),
}));
jest.mock('../../../src/adapters/canvas-api.js', () => ({ getSharedCanvasClient: jest.fn() }));
jest.mock('../../../src/utils/speech-voice.js', () => ({ createSavedUtterance: jest.fn() }));
jest.mock('../../../src/features/companion/lms-data-store.js', () => ({
  readLmsData: jest.fn(),
  writeLmsData: jest.fn(),
  clearLmsData: jest.fn(),
  getDeviceAnswer: jest.fn(),
  renderDeviceQuestion: jest.fn(),
}));
jest.mock('../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  generateWithAI: jest.fn(),
  getFailureMessage: jest.fn(() => 'AI failed'),
}));
jest.mock('../../../src/utils/ai-badge.js', () => ({
  getAIBadgeInfo: jest.fn(),
  injectAIBadgeStyles: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { detectLms } = require('../../../src/adapters/lms-detect.js');
const { getSharedCanvasClient } = require('../../../src/adapters/canvas-api.js');
const { createSavedUtterance } = require('../../../src/utils/speech-voice.js');
const store = require('../../../src/features/companion/lms-data-store.js');
const { getAIMode, generateWithAI } = require('../../../src/features/shared/ai-feature-client.js');
const { getAIBadgeInfo } = require('../../../src/utils/ai-badge.js');
const { clearFeedback } = require('../../../src/features/companion/feedback-library-store.js');
const ui = require('../../../src/features/companion/feedback-library-ui.js');

const TOGGLE_ID = 'assist-companion-feedback-library-toggle';
const CARD_ID = 'assist-companion-feedback-library';
const SHAME = /overdue|\blate\b|missed|failed|\bfail\b|urgent|alarm|poor|weak/i;
const client = {};
let device;
let answer;

const mousedown = el =>
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}
const card = () => document.getElementById(CARD_ID);
const button = text =>
  Array.from(card().querySelectorAll('button')).find(b => b.textContent.includes(text));

function submission(id, comments, extra = {}) {
  return {
    user_id: 5,
    assignment_id: id,
    graded_at: '2026-10-01T10:00:00Z',
    grade: '70',
    score: 70,
    submission_comments: comments,
    rubric_assessment: { c1: { points: 3, comments: 'Use more sources.' } },
    assignment: {
      id,
      name: `Essay ${id}`,
      html_url: `${window.location.origin}/courses/7/assignments/${id}`,
      rubric: [{ id: 'c1', description: 'Sources' }],
    },
    ...extra,
  };
}
const comment = (authorId, text) => ({
  author_id: authorId,
  author_name: authorId === 5 ? 'Me' : 'Dr Lee',
  comment: text,
  created_at: '2026-10-01T09:00:00Z',
});

async function openCard() {
  await ui.init();
  mousedown(document.getElementById(TOGGLE_ID));
  await settle();
}

beforeEach(async () => {
  await clearFeedback();
  device = null;
  answer = 'own';
  store.readLmsData.mockImplementation(async () => device);
  store.writeLmsData.mockImplementation(async (name, value) => {
    if (answer !== 'own') {
      return false;
    }
    device = value;
    return true;
  });
  store.clearLmsData.mockImplementation(async () => {
    device = null;
  });
  store.getDeviceAnswer.mockImplementation(async () => answer);
  store.renderDeviceQuestion.mockReturnValue(jest.fn());
  client.forgetSignedOut = jest.fn();
  client.getCourses = jest.fn().mockResolvedValue({ ok: true, data: [{ id: 7, name: 'Art' }] });
  client.getCourseSubmissions = jest.fn().mockResolvedValue({
    ok: true,
    data: [
      submission(1, [comment(5, 'my note'), comment(9, '<p>Check your <b>referencing</b>.</p>')]),
      submission(2, [comment(9, 'Referencing again, please.')]),
      submission(3, [comment(5, 'only mine')], { rubric_assessment: {} }),
    ],
  });
  getSharedCanvasClient.mockReturnValue(client);
  isCompanionEnabled.mockResolvedValue(true);
  detectLms.mockReturnValue('canvas');
  getAIMode.mockResolvedValue({ isOff: true });
  getAIBadgeInfo.mockResolvedValue({ mode: 'local', label: 'Local' });
  createSavedUtterance.mockResolvedValue({});
  window.speechSynthesis = { cancel: jest.fn(), speak: jest.fn() };
  document.body.innerHTML = '';
});

afterEach(async () => {
  ui.cleanup();
  await settle();
});

describe('chip', () => {
  it('appears on a detected LMS when enabled, once', async () => {
    await ui.init();
    await ui.init();
    expect(document.querySelectorAll(`#${TOGGLE_ID}`)).toHaveLength(1);
    expect(isCompanionEnabled).toHaveBeenCalledWith('feedbackLibrary');
  });

  it('does not appear when off or on an unknown site', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await ui.init();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    isCompanionEnabled.mockResolvedValue(true);
    detectLms.mockReturnValue(null);
    await ui.init();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });

  it('cleanup removes chip and card and is idempotent', async () => {
    await openCard();
    ui.cleanup();
    ui.cleanup();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    expect(card()).toBeNull();
  });
});

describe('Gather my feedback', () => {
  it('reads courses then each course and shows the lecturers words, not the students', async () => {
    await openCard();
    expect(client.getCourses).not.toHaveBeenCalled();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(client.getCourses).toHaveBeenCalledTimes(1);
    expect(client.getCourseSubmissions).toHaveBeenCalledTimes(1);
    const text = card().textContent;
    expect(text).toContain('Check your referencing.');
    expect(text).toContain('Sources: Use more sources.');
    expect(text).not.toContain('my note');
    expect(text).not.toContain('only mine');
    expect(text).not.toMatch(/\b70\b/);
    expect(Array.from(card().querySelectorAll('h3')).map(h => h.textContent)).toContain(
      'Your lecturers often mention'
    );
    expect(text).toContain('referencing, in 2 pieces of work');
    expect(device).toHaveLength(2);
    expect(device[0]).not.toHaveProperty('grade');
  });

  it('reads only the courses the student takes as a student, not ones they teach', async () => {
    client.getCourses.mockResolvedValue({
      ok: true,
      data: [
        { id: 7, name: 'Art', enrollments: [{ type: 'student' }] },
        { id: 8, name: 'Taught', enrollments: [{ type: 'teacher' }] },
        { id: 9, name: 'Test student view', enrollments: [{ type: 'student_view' }] },
      ],
    });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(client.getCourseSubmissions.mock.calls.map(([args]) => args.courseId)).toEqual([7, 9]);
  });

  it('links to the assignment on the same origin only', async () => {
    client.getCourseSubmissions.mockResolvedValue({
      ok: true,
      data: [
        submission(1, [comment(9, 'Fine.')], {
          assignment: { id: 1, name: 'Elsewhere', html_url: 'https://evil.test/x' },
        }),
      ],
    });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(card().querySelector('a')).toBeNull();
    expect(card().textContent).toContain('Elsewhere');
  });

  it('asks about the device before the first save, and saves when the answer is mine', async () => {
    answer = null;
    let onAnswer;
    store.renderDeviceQuestion.mockImplementation((container, opts) => {
      onAnswer = opts.onAnswer;
      container.appendChild(document.createElement('div'));
      return jest.fn();
    });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(store.renderDeviceQuestion).toHaveBeenCalledTimes(1);
    expect(device).toBeNull();
    expect(card().textContent).toContain('Check your referencing.');
    answer = 'own';
    await onAnswer('own');
    expect(device).toHaveLength(2);
  });

  it('hands focus to a real control in the card when the question goes', async () => {
    answer = null;
    store.renderDeviceQuestion.mockImplementation(container => {
      container.appendChild(document.createElement('div'));
      return jest.fn();
    });
    await openCard();
    const { focusAfter } = store.renderDeviceQuestion.mock.calls[0][1];
    const target = focusAfter();
    expect(card().contains(target)).toBe(true);
    expect(target.matches('button')).toBe(true);
  });

  it.each([
    ['rate-limited', /short pause/i],
    ['offline', /offline/i],
    ['signed-out', /signed out/i],
  ])(
    'stops asking for more courses on %s, keeps what it had and says so',
    async (reason, words) => {
      client.getCourses.mockResolvedValue({
        ok: true,
        data: [
          { id: 7, name: 'Art' },
          { id: 8, name: 'Maths' },
          { id: 9, name: 'Music' },
        ],
      });
      client.getCourseSubmissions
        .mockResolvedValueOnce({
          ok: true,
          data: [submission(1, [comment(9, 'Check your referencing.')])],
        })
        .mockResolvedValueOnce({ ok: false, reason });
      await openCard();
      mousedown(button('Gather my feedback'));
      await settle();
      expect(client.getCourseSubmissions).toHaveBeenCalledTimes(2);
      expect(card().textContent).toContain('Check your referencing.');
      const text = card().querySelector('[role="status"]').textContent;
      expect(text).toMatch(words);
      expect(text).toMatch(/so far/i);
      expect(text).not.toMatch(SHAME);
    }
  );

  it('with nothing gathered before a rate limit, gives the plain rate-limit message', async () => {
    client.getCourseSubmissions.mockResolvedValue({ ok: false, reason: 'rate-limited' });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(client.getCourseSubmissions).toHaveBeenCalledTimes(1);
    expect(card().querySelector('[role="status"]').textContent).toMatch(/short pause/i);
  });

  it('says in one line that a shared device keeps it for this page only', async () => {
    answer = 'shared';
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    expect(device).toBeNull();
    expect(card().textContent).toContain('kept for this page only');
    expect(card().textContent).toContain('Check your referencing.');
  });

  it('cancels the request when the card closes', async () => {
    let signal;
    client.getCourses.mockImplementation(({ signal: s }) => {
      signal = s;
      return new Promise(() => {});
    });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(card().querySelector('.assist-companion-card__close'));
    expect(signal.aborted).toBe(true);
  });

  it('reports a signed-out answer calmly', async () => {
    client.getCourses.mockResolvedValue({ ok: false, reason: 'signed-out' });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    const status = card().querySelector('[role="status"]').textContent;
    expect(status).toMatch(/signed out/i);
    expect(status).not.toMatch(SHAME);
  });
});

describe('other LMSs', () => {
  it('has no Gather button and explains where the library fills from', async () => {
    detectLms.mockReturnValue('moodle');
    await openCard();
    expect(button('Gather my feedback')).toBeUndefined();
    expect(card().textContent).toContain('This assignment');
  });

  it('asks the device question when the card opens, on every LMS, with focus handed back', async () => {
    detectLms.mockReturnValue('moodle');
    answer = null;
    store.renderDeviceQuestion.mockImplementation(container => {
      container.appendChild(document.createElement('div'));
      return jest.fn();
    });
    await openCard();
    expect(store.renderDeviceQuestion).toHaveBeenCalledTimes(1);
    const { focusAfter } = store.renderDeviceQuestion.mock.calls[0][1];
    expect(card().contains(focusAfter())).toBe(true);
  });

  it('does not ask when the student has already answered', async () => {
    detectLms.mockReturnValue('moodle');
    answer = 'own';
    await openCard();
    expect(store.renderDeviceQuestion).not.toHaveBeenCalled();
  });

  it('is honest about a shared device in the empty state', async () => {
    detectLms.mockReturnValue('moodle');
    answer = 'shared';
    await openCard();
    expect(card().textContent).toContain(
      'On a shared device the library keeps nothing between visits.'
    );
    expect(card().textContent).not.toContain('fills from the assignment pages');
  });

  it('shows entries saved from This assignment pages', async () => {
    detectLms.mockReturnValue('moodle');
    device = [
      {
        key: `${window.location.origin}|moodle|4`,
        source: 'moodle',
        title: 'Report',
        courseName: 'Design',
        url: '',
        gradedAt: 1,
        comments: [{ author: 'Tutor', text: 'Clear layout.' }],
        rubric: [],
      },
    ];
    await openCard();
    expect(card().textContent).toContain('Clear layout.');
    expect(card().textContent).toContain('Design');
  });
});

describe('read aloud, clear, summarise', () => {
  it('reads the library with the saved voice', async () => {
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(button('Read aloud'));
    await settle();
    expect(createSavedUtterance.mock.calls[0][0]).toContain('referencing');
    expect(window.speechSynthesis.speak).toHaveBeenCalled();
  });

  it('asks inside the card before clearing', async () => {
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(button('Clear library'));
    expect(device).toHaveLength(2);
    mousedown(button('Keep it'));
    expect(device).toHaveLength(2);
    mousedown(button('Clear library'));
    mousedown(button('Yes, clear it'));
    await settle();
    expect(device).toBeNull();
    expect(card().textContent).not.toContain('Check your referencing.');
  });

  it('offers Summarise only when an AI mode is on, and uses generateWithAI', async () => {
    await openCard();
    expect(button('Summarise')).toBeUndefined();
    ui.cleanup();
    getAIMode.mockResolvedValue({ isOff: false, displayLabel: 'Local' });
    generateWithAI.mockResolvedValue({ text: 'Referencing comes up.' });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(button('Summarise the themes'));
    await settle();
    expect(generateWithAI).toHaveBeenCalledTimes(1);
    const [prompt] = generateWithAI.mock.calls[0];
    expect(prompt).toMatch(/"you"/);
    expect(prompt).toMatch(/never "the student"/);
    expect(prompt).toMatch(/UK English/);
    expect(card().textContent).toContain('Referencing comes up.');
    expect(card().querySelector('.assist-ai-badge')).not.toBeNull();
  });

  it('clearing the library takes the themes summary off the card too', async () => {
    getAIMode.mockResolvedValue({ isOff: false, displayLabel: 'Local' });
    generateWithAI.mockResolvedValue({ text: 'Referencing comes up.' });
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(button('Summarise the themes'));
    await settle();
    expect(card().textContent).toContain('The themes in plain words');
    mousedown(button('Clear library'));
    mousedown(button('Yes, clear it'));
    await settle();
    expect(card().textContent).not.toContain('The themes in plain words');
    expect(card().textContent).not.toContain('Referencing comes up.');
  });

  it('a summary still being written when the library is cleared never appears', async () => {
    getAIMode.mockResolvedValue({ isOff: false, displayLabel: 'Local' });
    let answer;
    generateWithAI.mockReturnValue(new Promise(resolve => (answer = resolve)));
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    mousedown(button('Summarise the themes'));
    mousedown(button('Clear library'));
    mousedown(button('Yes, clear it'));
    await settle();
    answer({ text: 'Referencing comes up.' });
    await settle();
    expect(card().textContent).not.toContain('Referencing comes up.');
  });

  it('Stop takes the place of Read aloud, so Clear library does not move under the pointer', async () => {
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    const read = button('Read aloud');
    const row = read.parentElement;
    const clearAt = [...row.children].indexOf(button('Clear library'));
    Object.defineProperty(read, 'offsetWidth', { configurable: true, value: 96 });
    mousedown(read);
    await settle();
    expect(button('Read aloud')).toBeUndefined();
    expect(button('Stop').style.minWidth).toBe('96px');
    expect([...row.children].indexOf(button('Clear library'))).toBe(clearAt);
    mousedown(button('Stop'));
    expect([...row.children].indexOf(button('Clear library'))).toBe(clearAt);
    expect(button('Read aloud')).toBeDefined();
  });

  it('the status says Stopped after Stop, and Finished reading when the speech ends', async () => {
    const utterance = {};
    createSavedUtterance.mockResolvedValue(utterance);
    await openCard();
    mousedown(button('Gather my feedback'));
    await settle();
    const status = () => card().querySelector('[role="status"]').textContent;
    mousedown(button('Read aloud'));
    await settle();
    mousedown(button('Stop'));
    expect(status()).toBe('Stopped.');
    mousedown(button('Read aloud'));
    await settle();
    utterance.onend();
    expect(status()).toBe('Finished reading.');
  });
});
