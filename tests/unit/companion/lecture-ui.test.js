/**
 * @jest-environment jsdom
 *
 * Unit tests for lecture-ui.js — the mic-based live captions/notes companion card.
 *
 * On a learning site the card is a tab of the AssisT panel, opened from the AssisT menu; elsewhere
 * the popup's Start lecture captions opens it floating. There is no pill of its own on any page.
 *
 * EVENT DISPATCH NOTE:
 *   companionButton() and the AssisT home use attachAccessibleHandler(), which wires click
 *   (the up-event) and keydown. Trigger handlers by dispatching a click MouseEvent (bubbles +
 *   cancelable).
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

// Starting sends the lecture audio to Google (Chrome's speech recognition), so Start asks first.
jest.mock('../../../src/utils/dictation-consent.js', () => ({
  allowDictation: jest.fn(),
  onDictationWithdrawn: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isLmsHost: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { isLmsHost } = require('../../../src/features/companion/companion-ui.js');
const lectureUi = require('../../../src/features/companion/lecture-ui.js');
const { allowDictation, onDictationWithdrawn } = require('../../../src/utils/dictation-consent.js');
const { cleanupLmsHome } = require('../../../src/features/companion/lms-home.js');
const {
  homeAbsent,
  homeToggle,
  homeOffers,
  homePanel,
  homeReady,
  panelCard,
  panelTab,
  openFromHome,
} = require('./lms-home-helpers.js');

/** The pill the lecture companion used to put beside the AssisT button. */
const TOGGLE_ID = 'assist-companion-lecture-toggle';
const CARD_ID = 'assist-companion-lecture';
const MENU_LABEL = 'Lecture notes';

function fireClick(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

/** Start waits for the student's answer to the dictation question. */
async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

/** A minimal SpeechRecognition stub that records every constructed instance. */
class FakeSpeechRecognition {
  constructor() {
    this.continuous = false;
    this.interimResults = false;
    this.onresult = null;
    this.onstart = null;
    this.onerror = null;
    this.onend = null;
    this.start = jest.fn();
    this.stop = jest.fn();
    FakeSpeechRecognition.instances.push(this);
  }
}
FakeSpeechRecognition.instances = [];

function fakeFinalEvent(transcript) {
  const result = [{ transcript }];
  result.isFinal = true;
  return { resultIndex: 0, results: [result] };
}

function fakeInterimEvent(transcript) {
  const result = [{ transcript }];
  result.isFinal = false;
  return { resultIndex: 0, results: [result] };
}

async function startListening() {
  await openCardViaHome();
  const card = document.getElementById(CARD_ID);
  const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
    b.textContent.includes('Start listening')
  );
  fireClick(startBtn);
  await flush();
  return { card, instance: FakeSpeechRecognition.instances.at(-1) };
}

async function openCardViaHome() {
  await lectureUi.init();
  await openFromHome(MENU_LABEL);
}

beforeEach(() => {
  FakeSpeechRecognition.instances = [];
  window.SpeechRecognition = FakeSpeechRecognition;
  delete window.webkitSpeechRecognition;
  isCompanionEnabled.mockResolvedValue(true);
  isLmsHost.mockReturnValue(true);
  allowDictation.mockResolvedValue(true);
  onDictationWithdrawn.mockReturnValue(() => {});
  chrome.storage.local.get.mockResolvedValue({});
  chrome.storage.local.set.mockResolvedValue(undefined);
  document.body.innerHTML = '';
  URL.createObjectURL = jest.fn(() => 'blob:fake-url');
  URL.revokeObjectURL = jest.fn();
});

afterEach(() => {
  lectureUi.cleanup();
  cleanupLmsHome();
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
});

describe('init()', () => {
  test('on a learning site, it is an entry in the AssisT menu, with no pill and no card', async () => {
    await lectureUi.init();
    expect(await homeOffers(MENU_LABEL)).toBe(true);
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    expect(document.getElementById('assist-companion-dock')).toBeNull();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('disabled feature renders nothing', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await lectureUi.init();
    expect(await homeAbsent()).toBe(true);
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });

  test('is idempotent — a second call lists it once', async () => {
    await lectureUi.init();
    await lectureUi.init();
    await homeReady();
    homeToggle().click();
    const items = [...document.querySelectorAll('#assist-lms-home-menu button')].filter(
      btn => btn.textContent === MENU_LABEL
    );
    expect(items).toHaveLength(1);
  });

  test('elsewhere, init puts nothing on the page', async () => {
    isLmsHost.mockReturnValue(false);
    await lectureUi.init();
    expect(await homeAbsent()).toBe(true);
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });
});

describe('opening the card', () => {
  test('Lecture notes in the AssisT menu opens the card as a tab of the panel, with a Start button', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    expect(homePanel().contains(card)).toBe(true);
    expect(panelTab('lecture').textContent).toBe(MENU_LABEL);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    expect(startBtn).toBeTruthy();
  });

  test('no SpeechRecognition support shows an honest message instead of Start', async () => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    expect(card.textContent).toMatch(/not supported in this browser/i);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    expect(startBtn).toBeUndefined();
  });
});

describe('recording flow', () => {
  test('Start begins recognition', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();
    expect(FakeSpeechRecognition.instances.length).toBe(1);
    expect(FakeSpeechRecognition.instances[0].start).toHaveBeenCalled();
  });

  test('a final recognition result appends a timestamped transcript line', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();

    const instance = FakeSpeechRecognition.instances[0];
    instance.onresult(fakeFinalEvent('the mitochondria is the powerhouse of the cell'));

    const transcript = card.querySelector('.assist-companion-lecture__transcript');
    expect(transcript.textContent).toMatch(/the mitochondria is the powerhouse of the cell/);
    expect(transcript.textContent).toMatch(/\(\d{2}:\d{2}\)/);
  });

  test('Stop stops the active recognition instance', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];

    const stopBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Stop')
    );
    fireClick(stopBtn);
    expect(instance.stop).toHaveBeenCalled();
  });
});

describe('what the student is told while the microphone starts, fails and pauses', () => {
  const status = card => card.querySelector('[role="status"]').textContent;

  afterEach(() => {
    jest.useRealTimers();
  });

  test('Listening appears only once the recogniser has actually started', async () => {
    const { card, instance } = await startListening();
    expect(status(card)).not.toBe('Listening');
    instance.onstart();
    expect(status(card)).toBe('Listening');
  });

  test.each(['not-allowed', 'service-not-allowed'])(
    '%s stops, does not restart, and says to allow the microphone for this site',
    async code => {
      jest.useFakeTimers();
      const { card, instance } = await startListening();
      instance.onstart();
      instance.onerror({ error: code });
      instance.onend?.();
      jest.advanceTimersByTime(5000);
      expect(instance.start).toHaveBeenCalledTimes(1);
      expect(status(card)).toMatch(/allow the microphone.*address bar.*press Start/i);
    }
  );

  test('audio-capture and network each get their own plain message and no restart', async () => {
    jest.useFakeTimers();
    const first = await startListening();
    first.instance.onerror({ error: 'audio-capture' });
    first.instance.onend?.();
    jest.advanceTimersByTime(5000);
    expect(first.instance.start).toHaveBeenCalledTimes(1);
    expect(status(first.card)).toMatch(/no microphone was found/i);

    lectureUi.cleanup();
    document.body.innerHTML = '';
    const second = await startListening();
    second.instance.onerror({ error: 'network' });
    expect(status(second.card)).toMatch(/could not reach its service/i);
  });

  test('a terminal error releases the withdrawal listener', async () => {
    const release = jest.fn();
    onDictationWithdrawn.mockReturnValue(release);
    const { instance } = await startListening();
    instance.onerror({ error: 'not-allowed' });
    expect(release).toHaveBeenCalled();
  });

  test('no-speech restarts the recogniser while the student still wants recording', async () => {
    jest.useFakeTimers();
    const { instance } = await startListening();
    instance.onstart();
    instance.onerror({ error: 'no-speech' });
    instance.onend();
    jest.advanceTimersByTime(1000);
    expect(instance.start).toHaveBeenCalledTimes(2);
  });

  test('pressing Stop while a restart is waiting means it never restarts', async () => {
    jest.useFakeTimers();
    const { card, instance } = await startListening();
    instance.onstart();
    const onend = instance.onend;
    onend();
    const stopBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Stop')
    );
    fireClick(stopBtn);
    jest.advanceTimersByTime(5000);
    expect(instance.start).toHaveBeenCalledTimes(1);
  });

  test('a recogniser that keeps ending without starting is given up on, not looped', async () => {
    jest.useFakeTimers();
    const { card, instance } = await startListening();
    for (let i = 0; i < 10; i += 1) {
      instance.onend?.();
      jest.advanceTimersByTime(1000);
    }
    expect(instance.start.mock.calls.length).toBeLessThan(6);
    expect(status(card)).toMatch(/press Start/i);
  });

  test('interim words show in one partial line that the final line replaces', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeInterimEvent('the mito'));
    instance.onresult(fakeInterimEvent('the mitochondria'));
    const transcript = card.querySelector('.assist-companion-lecture__transcript');
    const partials = transcript.querySelectorAll('.assist-companion-lecture__partial');
    expect(partials).toHaveLength(1);
    expect(partials[0].textContent).toBe('the mitochondria');
    expect(partials[0].getAttribute('aria-hidden')).toBe('true');

    instance.onresult(fakeFinalEvent('the mitochondria is the powerhouse'));
    expect(transcript.querySelectorAll('.assist-companion-lecture__partial')).toHaveLength(0);
    expect(transcript.querySelectorAll('.assist-companion-lecture__line')).toHaveLength(1);
  });

  test('language comes from the page, falling back to the browser', async () => {
    document.documentElement.lang = 'fr-CA';
    const first = await startListening();
    expect(first.instance.lang).toBe('fr-CA');
    lectureUi.cleanup();
    document.body.innerHTML = '';
    document.documentElement.lang = '';
    const second = await startListening();
    expect(second.instance.lang).toBe(navigator.language);
  });
});

describe('asking before any audio is sent', () => {
  test('a no to the dictation question starts nothing and says nothing was sent', async () => {
    allowDictation.mockResolvedValue(false);
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();

    expect(allowDictation).toHaveBeenCalledTimes(1);
    // The room is heard, not the student alone: lecture capture has its own question.
    expect(allowDictation).toHaveBeenCalledWith({ destination: 'lectureCapture' });
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
    expect(card.textContent).toMatch(/Nothing was recorded or sent/);
  });

  test('a yes withdrawn in the popup stops listening', async () => {
    let stopOnWithdrawal;
    onDictationWithdrawn.mockImplementation(stop => {
      stopOnWithdrawal = stop;
      return () => {};
    });
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();

    expect(onDictationWithdrawn).toHaveBeenCalledWith(expect.any(Function), 'lectureCapture');
    stopOnWithdrawal();
    expect(FakeSpeechRecognition.instances[0].stop).toHaveBeenCalled();
  });
});

describe('save notes', () => {
  test('writes the session to chrome.storage.local, capped at 20 sessions', async () => {
    // A stateful fake so writes are actually visible to the next read (cap-logic proof).
    let stored = {
      companionLectureNotes: Array.from({ length: 20 }, (_, i) => ({
        title: `old-${i}`,
        startedAt: i,
        lines: ['x'],
      })),
    };
    chrome.storage.local.get.mockImplementation(async () => ({ ...stored }));
    chrome.storage.local.set.mockImplementation(async update => {
      stored = { ...stored, ...update };
    });

    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];
    instance.onresult(fakeFinalEvent('new session content'));

    const saveBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Save notes')
    );
    fireClick(saveBtn);
    await Promise.resolve();
    await Promise.resolve();

    expect(chrome.storage.local.set).toHaveBeenCalled();
    const sessions = stored.companionLectureNotes;
    expect(sessions.length).toBe(20);
    expect(sessions[sessions.length - 1].lines[0]).toMatch(/new session content/);
    // The oldest session (old-0) was dropped to keep the cap.
    expect(sessions.find(s => s.title === 'old-0')).toBeUndefined();
  });
});

describe('cleanup()', () => {
  test('removes its menu entry and the card, and stops recognition', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireClick(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];

    lectureUi.cleanup();

    expect(await homeAbsent()).toBe(true);
    expect(document.getElementById(CARD_ID)).toBeNull();
    expect(instance.stop).toHaveBeenCalled();
  });
});

/**
 * The popup's "Start lecture captions" button: the way in on a page that is not a learning site,
 * where the card floats, and a second way in on one, where it opens in the AssisT panel.
 */
describe('openLectureNotes() — the way in from the popup', () => {
  const startButton = () =>
    Array.from(document.getElementById(CARD_ID).querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );

  beforeEach(() => {
    isLmsHost.mockReturnValue(false);
  });

  test('opens the card on a page that is not an LMS, floating, with no AssisT home', async () => {
    await lectureUi.init();

    await expect(lectureUi.openLectureNotes()).resolves.toBe(true);

    expect(document.getElementById(CARD_ID)).not.toBeNull();
    expect(homePanel()).toBeNull();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });

  test('on a learning site, opens it as the panel tab and moves focus to the card', async () => {
    isLmsHost.mockReturnValue(true);
    await lectureUi.init();
    await homeReady();

    await expect(lectureUi.openLectureNotes()).resolves.toBe(true);

    const card = document.getElementById(CARD_ID);
    expect(homePanel().contains(card)).toBe(true);
    expect(document.activeElement).toBe(panelCard('lecture'));
  });

  test('on a learning site, a second press keeps what it has heard', async () => {
    isLmsHost.mockReturnValue(true);
    await lectureUi.init();
    await homeReady();
    await lectureUi.openLectureNotes();
    fireClick(startButton());
    await flush();
    FakeSpeechRecognition.instances[0].onresult(fakeFinalEvent('first point'));

    await lectureUi.openLectureNotes();

    expect(document.getElementById(CARD_ID).textContent).toContain('first point');
    expect(FakeSpeechRecognition.instances[0].stop).not.toHaveBeenCalled();
  });

  test('moves focus to Start listening', async () => {
    await lectureUi.openLectureNotes();
    expect(document.activeElement).toBe(startButton());
  });

  test('a second press keeps the card open, with what it has heard, and focuses it again', async () => {
    await lectureUi.openLectureNotes();
    fireClick(startButton());
    await flush();
    FakeSpeechRecognition.instances[0].onresult(fakeFinalEvent('first point'));
    document.activeElement.blur();

    await expect(lectureUi.openLectureNotes()).resolves.toBe(true);

    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('first point');
    expect(FakeSpeechRecognition.instances[0].stop).not.toHaveBeenCalled();
    expect(card.contains(document.activeElement)).toBe(true);
  });

  test('opens nothing while the lecture companion is switched off', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await expect(lectureUi.openLectureNotes()).resolves.toBe(false);
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('without speech recognition, focus still lands in the card', async () => {
    delete window.SpeechRecognition;
    await lectureUi.openLectureNotes();
    expect(document.getElementById(CARD_ID).contains(document.activeElement)).toBe(true);
  });

  test('Start asks the same consent question as the card opened from the AssisT menu', async () => {
    allowDictation.mockResolvedValue(false);
    await lectureUi.openLectureNotes();
    fireClick(startButton());
    await flush();
    expect(allowDictation).toHaveBeenCalledWith({ destination: 'lectureCapture' });
    expect(FakeSpeechRecognition.instances).toHaveLength(0);
  });
});

describe('in the AssisT panel', () => {
  test('opening it from the menu moves focus to the card, as the other cards do', async () => {
    await openCardViaHome();
    expect(document.activeElement).toBe(panelCard('lecture'));
  });

  test('closing the panel stops listening', async () => {
    const { instance } = await startListening();
    homePanel().querySelector('.assist-companion-card__close').click();
    expect(instance.stop).toHaveBeenCalled();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});

describe('marking moments while listening', () => {
  const btn = (card, text) =>
    Array.from(card.querySelectorAll('button')).find(b => b.textContent.includes(text));
  const status = card => card.querySelector('[role="status"]').textContent;

  test('both mark buttons exist and are disabled until captions run', async () => {
    await openCardViaHome();
    const card = document.getElementById(CARD_ID);
    expect(btn(card, 'Important').getAttribute('aria-disabled')).toBe('true');
    expect(btn(card, 'Lost me').getAttribute('aria-disabled')).toBe('true');
    fireClick(btn(card, 'Important'));
    expect(card.querySelector('.assist-companion-lecture__marker')).toBeNull();
  });

  test('pressing Important records time and the last 20 words, marks the transcript, announces', async () => {
    const { card, instance } = await startListening();
    const words = Array.from({ length: 30 }, (_, i) => `w${i + 1}`).join(' ');
    instance.onresult(fakeFinalEvent(words));
    expect(btn(card, 'Important').getAttribute('aria-disabled')).toBe('false');
    fireClick(btn(card, 'Important'));

    const marker = card.querySelector('.assist-companion-lecture__marker');
    expect(marker.textContent).toMatch(/Important/);
    const list = card.querySelector('.assist-companion-lecture__marks');
    expect(list.textContent).toMatch(/Your marks/);
    expect(list.textContent).toMatch(/00:0\d/);
    expect(list.textContent).toContain('w30');
    expect(list.textContent).toContain('w11');
    expect(list.textContent).not.toMatch(/\bw10\b/);
    expect(status(card)).toMatch(/Marked as important at \d{2}:\d{2}/);
  });

  test('Lost me is marked in its own words', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('and then the enzyme binds'));
    fireClick(btn(card, 'Lost me'));
    expect(status(card)).toMatch(/Marked as lost me at \d{2}:\d{2}/);
    expect(card.querySelector('.assist-companion-lecture__marks').textContent).toContain(
      'the enzyme binds'
    );
  });

  test('Alt+I and Alt+L inside the card mark; other keys and keys outside do not', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('some words here'));
    const key = (el, code, extra = {}) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', {
          code,
          altKey: true,
          bubbles: true,
          cancelable: true,
          ...extra,
        })
      );
    key(document.body, 'KeyI');
    expect(card.querySelectorAll('.assist-companion-lecture__marker')).toHaveLength(0);
    key(btn(card, 'Start'), 'KeyI');
    key(btn(card, 'Start'), 'KeyL');
    key(btn(card, 'Start'), 'KeyI', { ctrlKey: true });
    expect(card.querySelectorAll('.assist-companion-lecture__marker')).toHaveLength(2);
    expect(card.textContent).toMatch(/Alt\+I/);
    expect(card.textContent).toMatch(/Alt\+L/);
  });

  test('a mark in the list jumps back to its place in the transcript', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('first point'));
    fireClick(btn(card, 'Important'));
    const marker = card.querySelector('.assist-companion-lecture__marker');
    marker.scrollIntoView = jest.fn();
    const jump = card.querySelector('.assist-companion-lecture__marks button');
    fireClick(jump);
    expect(marker.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(marker);
  });

  test('a mark is announced once: the transcript marker is hidden from the log until jumped to', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('first point'));
    fireClick(btn(card, 'Important'));
    const marker = card.querySelector('.assist-companion-lecture__marker');
    expect(marker.getAttribute('aria-hidden')).toBe('true');
    expect(status(card)).toMatch(/Marked as important/);
    fireClick(card.querySelector('.assist-companion-lecture__marks button'));
    expect(marker.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(marker);
  });

  test('marking again from a mark button keeps focus: the list grows, it is not rebuilt', async () => {
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('first point'));
    fireClick(btn(card, 'Important'));
    const jump = card.querySelector('.assist-companion-lecture__marks button');
    jump.focus();
    jump.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'KeyI',
        altKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(card.querySelectorAll('.assist-companion-lecture__marks li')).toHaveLength(2);
    expect(card.querySelector('.assist-companion-lecture__marks button')).toBe(jump);
    expect(document.activeElement).toBe(jump);
  });

  test('marks are saved with the session; sessions without marks still save', async () => {
    let stored = {
      companionLectureNotes: [{ title: 'old', startedAt: 1, lines: ['x'] }],
    };
    chrome.storage.local.get.mockImplementation(async () => ({ ...stored }));
    chrome.storage.local.set.mockImplementation(async u => {
      stored = { ...stored, ...u };
    });
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('remember this part'));
    fireClick(btn(card, 'Important'));
    fireClick(btn(card, 'Save notes'));
    await flush();
    const saved = stored.companionLectureNotes.at(-1);
    expect(saved.markers).toEqual([
      { kind: 'important', at: expect.stringMatching(/^\d{2}:\d{2}$/), text: 'remember this part' },
    ]);
    expect(stored.companionLectureNotes[0].markers).toBeUndefined();
  });

  test('the downloaded notes list the marks', async () => {
    let blobText = '';
    global.Blob = class {
      constructor(parts) {
        blobText = parts.join('');
      }
    };
    const { card, instance } = await startListening();
    instance.onresult(fakeFinalEvent('exam format changes'));
    fireClick(btn(card, 'Lost me'));
    fireClick(btn(card, 'Download .md'));
    expect(blobText).toMatch(/## Your marks/);
    expect(blobText).toMatch(/Lost me/);
    expect(blobText).toContain('exam format changes');
  });

  test('the AI notes prompt includes the marked moments', async () => {
    jest.resetModules();
    const generateWithAI = jest.fn().mockResolvedValue({ text: '# out' });
    jest.doMock('../../../src/features/shared/ai-feature-client.js', () => ({
      getAIMode: jest.fn().mockResolvedValue({ isOff: false }),
      generateWithAI,
    }));
    jest.doMock('../../../src/features/companion/companion-settings.js', () => ({
      ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
      isCompanionEnabled: jest.fn().mockResolvedValue(true),
    }));
    jest.doMock('../../../src/utils/dictation-consent.js', () => ({
      allowDictation: jest.fn().mockResolvedValue(true),
      onDictationWithdrawn: jest.fn(() => () => {}),
    }));
    const ui = require('../../../src/features/companion/lecture-ui.js');
    await ui.openLectureNotes();
    const card = document.getElementById(CARD_ID);
    fireClick(btn(card, 'Start listening'));
    await flush();
    FakeSpeechRecognition.instances.at(-1).onresult(fakeFinalEvent('the key formula is here'));
    fireClick(btn(card, 'Important'));
    await flush();
    fireClick(btn(card, 'Structure notes'));
    await flush();
    expect(generateWithAI.mock.calls[0][0]).toMatch(/The student marked these moments:/);
    expect(generateWithAI.mock.calls[0][0]).toContain('the key formula is here');
    ui.cleanup();
    jest.dontMock('../../../src/features/shared/ai-feature-client.js');
  });
});
