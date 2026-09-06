/**
 * Citation capture buttons.
 *
 * The in-page entry points to the capture flow: a "Cite this source" button (snapshots the current
 * page / selection and opens the wizard) and a "Voice capture" toggle (arms the existing STT stack
 * so a spoken trigger phrase captures a source hands-free). Both are keyboard-operable and layered
 * with the shared z-index scale.
 *
 * This component is presentational + wiring only — it holds no capture logic itself; it calls the
 * callbacks it is given. The voice toggle reflects an external "armed" state via aria-pressed.
 *
 * Public API:
 *   createCaptureButtons({ onCiteSource, onToggleVoice, voiceActive })
 *     -> { el, setVoiceActive(bool), destroy() }
 */

import { injectCitationStyles } from '../ui/citation-styles.js';
import { attachAccessibleHandler } from '../../../utils/event-handlers.js';
import { Z } from '../../../utils/z-index.js';
import { placeInRail, releaseFromRail } from '../../../utils/corner-slots.js';

/**
 * @param {Object} [options]
 * @param {Function} [options.onCiteSource] - called when "Cite this source" is activated
 * @param {Function} [options.onToggleVoice] - called when the voice-capture toggle is activated
 * @param {boolean} [options.voiceActive=false] - initial armed state of the voice toggle
 * @returns {{ el: HTMLElement, setVoiceActive: Function, destroy: Function }}
 */
export function createCaptureButtons(options = {}) {
  const { onCiteSource, onToggleVoice } = options;
  let voiceActive = Boolean(options.voiceActive);

  injectCitationStyles();

  const el = document.createElement('div');
  el.className = 'assist-cite-root assist-cite-capture-bar';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Capture a citation');
  el.style.zIndex = String(Z.CONTROLS);
  // Placement comes from the shared corner rail, so the bar cannot cover - or be covered by -
  // another feature's floating control (see src/utils/corner-slots.js).
  placeInRail(el, 'citation-capture-bar');

  const citeBtn = document.createElement('button');
  citeBtn.type = 'button';
  citeBtn.className = 'assist-cite-btn assist-cite-btn--primary';
  citeBtn.textContent = 'Cite this source';

  const voiceBtn = document.createElement('button');
  voiceBtn.type = 'button';
  voiceBtn.className = 'assist-cite-btn';
  voiceBtn.textContent = 'Voice capture';

  function applyVoiceState() {
    voiceBtn.setAttribute('aria-pressed', voiceActive ? 'true' : 'false');
    voiceBtn.classList.toggle('assist-cite-btn--primary', voiceActive);
    voiceBtn.setAttribute(
      'aria-label',
      voiceActive
        ? 'Voice capture on — activate to turn off'
        : 'Voice capture off — activate to turn on'
    );
  }
  applyVoiceState();

  el.appendChild(citeBtn);
  el.appendChild(voiceBtn);

  const citeCleanup = attachAccessibleHandler(citeBtn, 'Cite this source', () => {
    if (typeof onCiteSource === 'function') {
      onCiteSource();
    }
  });
  const voiceCleanup = attachAccessibleHandler(voiceBtn, 'Voice capture', () => {
    if (typeof onToggleVoice === 'function') {
      onToggleVoice();
    }
  });

  /**
   * Reflect the externally-owned voice-armed state on the toggle.
   * @param {boolean} active
   */
  function setVoiceActive(active) {
    voiceActive = Boolean(active);
    applyVoiceState();
  }

  function destroy() {
    citeCleanup();
    voiceCleanup();
    releaseFromRail('citation-capture-bar');
    el.remove();
  }

  return { el, setVoiceActive, destroy };
}

export default { createCaptureButtons };
