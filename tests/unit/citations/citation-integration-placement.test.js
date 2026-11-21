/**
 * @jest-environment jsdom
 *
 * Where the citation capture bar goes. On a learning site it is a tool of the AssisT home (one
 * cluster for everything AssisT shows there), elsewhere a chip in the tray; and while the Learning
 * sites switch is off the home is not on the page, so the bar goes back to the tray.
 *
 * resetMocks:true wipes factory implementations, so every mock is armed in beforeEach.
 */

jest.mock('../../../src/features/citations/citation-rpc.js', () => ({
  CitationStorageRPC: { getAll: jest.fn() },
  ProjectStorageRPC: {},
  CitationMigrationRPC: { getStatus: jest.fn() },
}));
jest.mock('../../../src/utils/action-tray.js', () => ({
  showSaveTray: jest.fn(),
  showInfoTray: jest.fn(),
}));
jest.mock('../../../src/features/citations/citation-toast.js', () => ({
  showSuccessToast: jest.fn(),
  showErrorToast: jest.fn(),
}));
jest.mock('../../../src/features/citations/ui/citation-wizard-modal.js', () => ({
  showCitationWizard: jest.fn(),
}));
jest.mock('../../../src/features/citations/ui/migration-prompt.js', () => ({
  showMigrationPrompt: jest.fn(),
}));
jest.mock('../../../src/features/citations/citation-store.js', () => ({
  createCitationStore: jest.fn(),
  STYLE_KEY: 'citationStyle',
}));
jest.mock('../../../src/features/citations/capture/citation-voice-trigger.js', () => ({
  createCitationVoiceTrigger: jest.fn(),
}));
jest.mock('../../../src/features/citations/capture/citation-capture-buttons.js', () => ({
  createCaptureButtons: jest.fn(),
}));
jest.mock('../../../src/features/citations/capture/voice-capture-session.js', () => ({
  createVoiceCaptureSession: jest.fn(),
}));
jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isLmsHost: jest.fn(),
}));

import { initCitation } from '../../../src/features/citations/citation-integration.js';
import { createCaptureButtons } from '../../../src/features/citations/capture/citation-capture-buttons.js';
import { createVoiceCaptureSession } from '../../../src/features/citations/capture/voice-capture-session.js';
import { createCitationVoiceTrigger } from '../../../src/features/citations/capture/citation-voice-trigger.js';
import { isLmsHost } from '../../../src/features/companion/companion-ui.js';

const SETTINGS_KEY = 'assist_settings';
const COMPANION_KEY = 'companionFeatures';

let listeners;
let storedCompanion;
let bars;
let session;

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function tell(changes) {
  listeners.forEach(fn => fn(changes, 'local'));
}

const switchLearningSites = on => tell({ [COMPANION_KEY]: { newValue: { learningSites: on } } });

const lastPlacement = () => createCaptureButtons.mock.calls.at(-1)[0].inHome;

beforeEach(() => {
  listeners = [];
  storedCompanion = {};
  bars = [];
  createCaptureButtons.mockImplementation(() => {
    const bar = {
      el: document.createElement('div'),
      setVoiceActive: jest.fn(),
      setVoiceStatus: jest.fn(),
      destroy: jest.fn(),
    };
    bars.push(bar);
    return bar;
  });
  session = { toggle: jest.fn(), stop: jest.fn() };
  createVoiceCaptureSession.mockReturnValue(session);
  createCitationVoiceTrigger.mockReturnValue({ onCitationTrigger: jest.fn(() => true) });
  isLmsHost.mockReturnValue(true);
  global.chrome = {
    runtime: { sendMessage: jest.fn() },
    storage: {
      local: {
        get: jest.fn((key, cb) => {
          if (typeof cb === 'function') {
            cb({});
            return undefined;
          }
          return Promise.resolve(key === COMPANION_KEY ? { [COMPANION_KEY]: storedCompanion } : {});
        }),
      },
      onChanged: {
        addListener: jest.fn(fn => listeners.push(fn)),
        removeListener: jest.fn(fn => listeners.splice(listeners.indexOf(fn), 1)),
      },
    },
  };
});

// The bar is mounted once per page; take it down so each test mounts its own.
afterEach(() => {
  tell({ [SETTINGS_KEY]: { newValue: { citation: { enabled: false } } } });
});

test('on a learning site the bar goes in the AssisT home', async () => {
  initCitation();
  await flush();
  expect(createCaptureButtons).toHaveBeenCalledTimes(1);
  expect(lastPlacement()).toBe(true);
});

test('elsewhere it goes in the tray', async () => {
  isLmsHost.mockReturnValue(false);
  initCitation();
  await flush();
  expect(createCaptureButtons).toHaveBeenCalledTimes(1);
  expect(lastPlacement()).toBe(false);
});

test('with Learning sites stored off, it ends up in the tray', async () => {
  storedCompanion = { learningSites: false };
  initCitation();
  await flush();
  expect(lastPlacement()).toBe(false);
  expect(bars.slice(0, -1).every(bar => bar.destroy.mock.calls.length === 1)).toBe(true);
});

test('Learning sites switched off moves it to the tray, and on again moves it back', async () => {
  initCitation();
  await flush();
  const first = bars.at(-1);

  switchLearningSites(false);
  expect(first.destroy).toHaveBeenCalledTimes(1);
  expect(session.stop).toHaveBeenCalled();
  expect(lastPlacement()).toBe(false);

  switchLearningSites(true);
  expect(lastPlacement()).toBe(true);
  expect(bars.at(-2).destroy).toHaveBeenCalledTimes(1);
});

test('a switch change that does not move it leaves the bar alone', async () => {
  isLmsHost.mockReturnValue(false);
  initCitation();
  await flush();
  switchLearningSites(false);
  expect(createCaptureButtons).toHaveBeenCalledTimes(1);
  expect(bars[0].destroy).not.toHaveBeenCalled();
});

test('when the AssisT panel closes over the bar, voice capture stops', async () => {
  initCitation();
  await flush();
  // The module keeps the last switch state between tests, so count from here.
  const before = session.stop.mock.calls.length;
  createCaptureButtons.mock.calls.at(-1)[0].onHide();
  expect(session.stop).toHaveBeenCalledTimes(before + 1);
});
