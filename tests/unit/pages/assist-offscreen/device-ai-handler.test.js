/**
 * @jest-environment jsdom
 *
 * The offscreen document answers the device-AI messages the service worker forwards to it: the
 * Gemini Nano check and generation (the worker has no LanguageModel), and the device probe, so the
 * AI setup page can show what this realm offers beside what the page itself offers.
 * Every request gets exactly one DEVICE_AI_OFFSCREEN_RESPONSE carrying its requestId.
 */

import { handleDeviceAiMessage } from '../../../../src/pages/assist-offscreen/device-ai-handler.js';

let send;

beforeEach(() => {
  send = jest.fn(() => Promise.resolve());
  delete globalThis.LanguageModel;
});

afterEach(() => {
  delete globalThis.LanguageModel;
});

test('GEMINI_LLM_CHECK answers with the availability of this realm', async () => {
  globalThis.LanguageModel = { availability: () => Promise.resolve('downloadable') };
  await handleDeviceAiMessage({ action: 'GEMINI_LLM_CHECK', requestId: 'r1' }, send);
  expect(send).toHaveBeenCalledWith({
    action: 'DEVICE_AI_OFFSCREEN_RESPONSE',
    requestId: 'r1',
    success: true,
    available: false,
    status: 'needs-download',
  });
});

test('GEMINI_LLM_REQUEST generates text when the model is on the device', async () => {
  const session = { prompt: jest.fn(() => Promise.resolve('an answer')), destroy: jest.fn() };
  globalThis.LanguageModel = {
    availability: () => Promise.resolve('available'),
    create: jest.fn(() => Promise.resolve(session)),
  };
  await handleDeviceAiMessage(
    { action: 'GEMINI_LLM_REQUEST', requestId: 'r2', prompt: 'Hi', options: {} },
    send
  );
  expect(send).toHaveBeenCalledWith({
    action: 'DEVICE_AI_OFFSCREEN_RESPONSE',
    requestId: 'r2',
    success: true,
    text: 'an answer',
  });
});

test('GEMINI_LLM_REQUEST fails with a reason, never by silence', async () => {
  await handleDeviceAiMessage(
    { action: 'GEMINI_LLM_REQUEST', requestId: 'r3', prompt: 'Hi' },
    send
  );
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ requestId: 'r3', success: false, error: expect.any(String) })
  );
});

test('DEVICE_PROBE answers with a probe labelled as the offscreen document', async () => {
  await handleDeviceAiMessage({ action: 'DEVICE_PROBE', requestId: 'r4' }, send);
  const reply = send.mock.calls[0][0];
  expect(reply).toMatchObject({ requestId: 'r4', success: true });
  expect(reply.probe.context).toBe('offscreen');
  expect(reply.probe.languageModel).toBe('no-api');
});

test('an unknown action still gets an answer, so the worker does not wait out its timeout', async () => {
  await handleDeviceAiMessage({ action: 'SOMETHING_ELSE', requestId: 'r5' }, send);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r5', success: false }));
});
