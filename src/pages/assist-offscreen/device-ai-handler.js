/**
 * Device AI in the shared offscreen document: Gemini Nano and the device probe.
 *
 * Chrome's built-in AI (the global LanguageModel and its siblings) does not exist in a service
 * worker, so the worker forwards these to the offscreen document, a window context:
 *
 *   SW → here:  { target: 'offscreen-device-ai', action, requestId, ...payload }
 *   here → SW:  { action: 'DEVICE_AI_OFFSCREEN_RESPONSE', requestId, success, ... }
 *
 * GEMINI_LLM_CHECK and GEMINI_LLM_REQUEST never download the model; that happens only on the AI
 * setup page, from the student's click. DEVICE_PROBE reports what this realm offers, so the setup
 * page can show it beside what the page itself sees.
 */

import { checkNanoAvailability, generateText } from '../../ai/nano-client.js';
import { probeDevice } from '../../ai/device-probe.js';

async function answer(message) {
  switch (message.action) {
    case 'GEMINI_LLM_CHECK':
      return { success: true, ...(await checkNanoAvailability()) };
    case 'GEMINI_LLM_REQUEST':
      try {
        return { success: true, text: await generateText(message.prompt, message.options || {}) };
      } catch (error) {
        // Chrome's own API message, passed through as given. sanitizeError would mislabel a quota
        // error as something else, and these carry no page or account data.
        return { success: false, error: error?.message || String(error) };
      }
    case 'DEVICE_PROBE':
      return { success: true, probe: await probeDevice({ context: 'offscreen' }) };
    default:
      return { success: false, error: `Unknown device AI action: ${message.action}` };
  }
}

/**
 * Answer one forwarded message. Every request gets exactly one reply carrying its requestId.
 *
 * @param {{action: string, requestId: string}} message
 * @param {(reply: Object) => Promise<void>} [send]
 */
export async function handleDeviceAiMessage(
  message,
  send = reply => chrome.runtime.sendMessage(reply)
) {
  const result = await answer(message);
  await send({
    action: 'DEVICE_AI_OFFSCREEN_RESPONSE',
    requestId: message.requestId,
    ...result,
  }).catch(() => {});
}
