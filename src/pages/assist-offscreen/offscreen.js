/**
 * AssisT shared offscreen document — single host.
 *
 * Chrome permits only ONE offscreen document per extension at a time. This host owns it and routes
 * messages by their `target`:
 *   - `offscreen-citations` → the citation DB handler (eager; lightweight Dexie).
 *   - `offscreen-webllm`    → the WebLLM handler (LAZY-imported on first use so a citation-only
 *                             session never pulls in the heavy @mlc-ai/web-llm bundle).
 *
 * Replacing the former standalone webllm-offscreen document. The citation store lives here because an
 * offscreen page is a stable extension-origin DOM context — fixing the per-website siloing bug.
 */

import { handleCitationMessage } from './citation-handler.js';
import { OFFSCREEN_TARGET_CITATIONS } from '../../config/citation-messages.js';

/** Cache the lazy WebLLM module import so it loads at most once. */
let _webllmModulePromise = null;
function loadWebLLM() {
  if (!_webllmModulePromise) {
    _webllmModulePromise = import('./webllm-handler.js');
  }
  return _webllmModulePromise;
}

chrome.runtime.onMessage.addListener(message => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  if (message.target === OFFSCREEN_TARGET_CITATIONS) {
    // Async; handler replies over chrome.runtime by requestId. Don't keep the channel open.
    handleCitationMessage(message);
    return false;
  }

  if (message.target === 'offscreen-webllm') {
    loadWebLLM()
      .then(mod => mod.handleWebLLMMessage(message))
      .catch(err => {
        console.error('[assist-offscreen] WebLLM handler failed to load:', err);
        // Reply so the service worker's pending request fails fast instead of timing out (~3 min).
        chrome.runtime
          .sendMessage({
            action: 'WEBLLM_OFFSCREEN_RESPONSE',
            source: 'webllm-offscreen',
            requestId: message.requestId,
            success: false,
            error: `WebLLM handler failed to load: ${err?.message || err}`,
          })
          .catch(() => {});
      });
    return false;
  }

  return false;
});
