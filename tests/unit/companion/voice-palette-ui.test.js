/**
 * Voice palette — binds the grammar to the STT controller hook and dispatches to features.
 */
jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import {
  init,
  cleanup,
  handleTranscript,
} from '../../../src/features/companion/voice-palette-ui.js';

beforeEach(() => {
  document.body.innerHTML = '';
  isCompanionEnabled.mockResolvedValue(true);
  window.assistFeatures = {
    stt: { controller: { onAssistCommand: () => false } },
    citation: { captureFromSelection: jest.fn(), openLibrary: jest.fn() },
  };
});

afterEach(() => {
  cleanup();
  delete window.assistFeatures;
});

test('init binds the palette onto the live STT controller', async () => {
  await init();
  expect(window.assistFeatures.stt.controller.onAssistCommand).toBe(handleTranscript);
});

test('init leaves the controller untouched when the toggle is off', async () => {
  isCompanionEnabled.mockResolvedValue(false);
  const before = window.assistFeatures.stt.controller.onAssistCommand;
  await init();
  expect(window.assistFeatures.stt.controller.onAssistCommand).toBe(before);
});

test('a spoken command is consumed and dispatched', () => {
  expect(handleTranscript('save citation')).toBe(true);
  expect(window.assistFeatures.citation.captureFromSelection).toHaveBeenCalled();
});

test('ordinary dictation is never consumed', () => {
  expect(handleTranscript('the library was closed today so I studied at home')).toBe(false);
  expect(window.assistFeatures.citation.openLibrary).not.toHaveBeenCalled();
});

test('help opens the things-you-can-say card', () => {
  expect(handleTranscript('what can I say')).toBe(true);
  const card = document.getElementById('assist-companion-voice-help');
  expect(card).not.toBeNull();
  expect(card.textContent).toContain('read');
});

test('cleanup unbinds the hook and removes the help card', async () => {
  await init();
  handleTranscript('what can I say');
  cleanup();
  expect(window.assistFeatures.stt.controller.onAssistCommand('read this page')).toBe(false);
  expect(document.getElementById('assist-companion-voice-help')).toBeNull();
});
