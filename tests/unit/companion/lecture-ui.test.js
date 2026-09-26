/**
 * @jest-environment jsdom
 *
 * Unit tests for lecture-ui.js — the mic-based live captions/notes companion card.
 *
 * EVENT DISPATCH NOTE:
 *   companionButton()/the toggle button use attachAccessibleHandler(), which wires mousedown
 *   (not click) and calls preventDefault()/stopPropagation(). Trigger handlers by dispatching a
 *   mousedown MouseEvent (bubbles + cancelable).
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

const TOGGLE_ID = 'assist-companion-lecture-toggle';
const CARD_ID = 'assist-companion-lecture';

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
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

async function openCardViaToggle() {
  await lectureUi.init();
  fireMousedown(document.getElementById(TOGGLE_ID));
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
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
});

describe('init()', () => {
  test('renders only the small floating toggle button — no card', async () => {
    await lectureUi.init();
    const btn = document.getElementById(TOGGLE_ID);
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe('🎙️ lecture');
    expect(btn.getAttribute('aria-label')).toBe(
      'Lecture companion — live captions from your microphone'
    );
    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('disabled feature renders nothing', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await lectureUi.init();
    expect(document.getElementById(TOGGLE_ID)).toBeNull();
  });

  test('is idempotent — a second call does not duplicate the button', async () => {
    await lectureUi.init();
    await lectureUi.init();
    expect(document.querySelectorAll(`#${TOGGLE_ID}`).length).toBe(1);
  });
});

describe('opening the card', () => {
  test('clicking the toggle opens the lecture-notes card with a Start button', async () => {
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    expect(startBtn).toBeTruthy();
  });

  test('no SpeechRecognition support shows an honest message instead of Start', async () => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    await openCardViaToggle();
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
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();
    expect(FakeSpeechRecognition.instances.length).toBe(1);
    expect(FakeSpeechRecognition.instances[0].start).toHaveBeenCalled();
  });

  test('a final recognition result appends a timestamped transcript line', async () => {
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();

    const instance = FakeSpeechRecognition.instances[0];
    instance.onresult(fakeFinalEvent('the mitochondria is the powerhouse of the cell'));

    const transcript = card.querySelector('.assist-companion-lecture__transcript');
    expect(transcript.textContent).toMatch(/the mitochondria is the powerhouse of the cell/);
    expect(transcript.textContent).toMatch(/\(\d{2}:\d{2}\)/);
  });

  test('Stop stops the active recognition instance', async () => {
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];

    const stopBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Stop')
    );
    fireMousedown(stopBtn);
    expect(instance.stop).toHaveBeenCalled();
  });
});

describe('asking before any audio is sent', () => {
  test('a no to the dictation question starts nothing and says nothing was sent', async () => {
    allowDictation.mockResolvedValue(false);
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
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
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();

    expect(onDictationWithdrawn).toHaveBeenCalledWith(expect.any(Function), 'lectureCapture');
    stopOnWithdrawal();
    expect(FakeSpeechRecognition.instances[0].stop).toHaveBeenCalled();
  });
});

describe('save notes', () => {
  test('writes the session to chrome.storage.local, capped at 20 sessions', async () => {
    // A stateful fake so writes are actually visible to the next read (cap-logic proof).
    let stored = { companionLectureNotes: Array.from({ length: 20 }, (_, i) => ({
      title: `old-${i}`,
      startedAt: i,
      lines: ['x'],
    })) };
    chrome.storage.local.get.mockImplementation(async () => ({ ...stored }));
    chrome.storage.local.set.mockImplementation(async update => {
      stored = { ...stored, ...update };
    });

    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];
    instance.onresult(fakeFinalEvent('new session content'));

    const saveBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Save notes')
    );
    fireMousedown(saveBtn);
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
  test('removes the toggle button and the card, and stops recognition', async () => {
    await openCardViaToggle();
    const card = document.getElementById(CARD_ID);
    const startBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Start listening')
    );
    fireMousedown(startBtn);
    await flush();
    const instance = FakeSpeechRecognition.instances[0];

    lectureUi.cleanup();

    expect(document.getElementById(TOGGLE_ID)).toBeNull();
    expect(document.getElementById(CARD_ID)).toBeNull();
    expect(instance.stop).toHaveBeenCalled();
  });
});
