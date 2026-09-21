/**
 * Unit tests for the STT feature module's page wiring.
 *
 * Covers the keyboard route to dictation (Alt+Shift+V), and the "Show Microphone Button"
 * setting taking effect on an open page without an error in the console.
 *
 * @file stt-feature.test.js
 */

class MockSpeechRecognition {
  constructor() {
    this.continuous = false;
    this.interimResults = false;
    this.lang = 'en-US';
    this.maxAlternatives = 1;
    MockSpeechRecognition.instances.push(this);
  }

  start() {
    if (this.onstart) {
      this.onstart();
    }
  }

  stop() {
    if (this.onend) {
      this.onend();
    }
  }

  abort() {
    if (this.onend) {
      this.onend();
    }
  }
}
MockSpeechRecognition.instances = [];

/**
 * Load the self-initializing STT module with a given stt settings object in storage.
 * @param {Object} sttSettings
 */
async function loadStt(sttSettings) {
  jest.resetModules();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  delete window.assistFeatures;
  MockSpeechRecognition.instances = [];

  global.webkitSpeechRecognition = MockSpeechRecognition;
  window.webkitSpeechRecognition = MockSpeechRecognition;
  navigator.mediaDevices = { getUserMedia: () => Promise.reject(new Error('no mic in jsdom')) };

  const changeListeners = [];
  global.chrome.storage.local.get = jest.fn((key, callback) => {
    const result = { assist_settings: { stt: sttSettings } };
    if (typeof callback === 'function') {
      callback(result);
      return undefined;
    }
    return Promise.resolve(result);
  });
  global.chrome.storage.local.set = jest.fn((value, callback) => {
    if (typeof callback === 'function') {
      callback();
    }
    return Promise.resolve();
  });
  global.chrome.storage.onChanged = {
    addListener: listener => changeListeners.push(listener),
    removeListener: jest.fn(),
  };

  await import('../../../src/features/stt/stt.js');
  await Promise.resolve();
  await Promise.resolve();

  return {
    fireSettingsChange: next => {
      changeListeners.forEach(listener =>
        listener({ assist_settings: { newValue: { stt: next } } })
      );
    },
  };
}

function dictationShortcut() {
  return new KeyboardEvent('keydown', {
    key: 'V',
    code: 'KeyV',
    altKey: true,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
}

function addTextarea() {
  const field = document.createElement('textarea');
  document.body.appendChild(field);
  field.getBoundingClientRect = () => ({
    left: 20,
    top: 40,
    width: 400,
    height: 120,
    right: 420,
    bottom: 160,
    x: 20,
    y: 40,
    toJSON: () => {},
  });
  return field;
}

const micElement = () => document.querySelector('.assist-stt-mic-button');

describe('STT feature wiring', () => {
  afterEach(() => {
    if (window.assistFeatures && window.assistFeatures.stt) {
      window.assistFeatures.stt.cleanup();
    }
    delete global.webkitSpeechRecognition;
  });

  it('starts dictation from the keyboard with Alt+Shift+V', async () => {
    await loadStt({ enabled: true, floatingButton: true });
    const field = addTextarea();
    field.focus();

    const controller = window.assistFeatures.stt.controller;
    const startSpy = jest.spyOn(controller, 'startListening');

    const event = dictationShortcut();
    document.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(startSpy).toHaveBeenCalledWith(field);
  });

  it('stops dictation when the shortcut is pressed again', async () => {
    await loadStt({ enabled: true, floatingButton: true });
    const field = addTextarea();
    field.focus();

    const controller = window.assistFeatures.stt.controller;
    document.dispatchEvent(dictationShortcut());
    const stopSpy = jest.spyOn(controller, 'stopListening');
    document.dispatchEvent(dictationShortcut());

    expect(stopSpy).toHaveBeenCalled();
  });

  it('hides an existing button live when Show Microphone Button is turned off', async () => {
    const { fireSettingsChange } = await loadStt({ enabled: true, floatingButton: true });
    const field = addTextarea();
    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(micElement()).not.toBeNull();

    fireSettingsChange({ enabled: true, floatingButton: false });

    expect(micElement()).toBeNull();
    expect(window.assistFeatures.stt.micButton).toBeNull();
  });

  it('logs no error and keeps dictation reachable when the button is off', async () => {
    await loadStt({ enabled: true, floatingButton: false });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const field = addTextarea();
    field.focus();
    field.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(micElement()).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();

    const controller = window.assistFeatures.stt.controller;
    const startSpy = jest.spyOn(controller, 'startListening');
    document.dispatchEvent(dictationShortcut());

    expect(startSpy).toHaveBeenCalledWith(field);
    errorSpy.mockRestore();
  });
});
