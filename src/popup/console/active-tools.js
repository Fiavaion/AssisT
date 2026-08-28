/**
 * Active-tools reader.
 *
 * The Console home screen answers one question the accordion popup never could without opening
 * all nine panels: *what have I got switched on right now?*
 *
 * It derives that from the popup's OWN rendered DOM rather than from a second settings map. The
 * popup already loads every toggle's state from storage during init, so the checkboxes are the
 * live truth. A parallel `section -> settings key` table would be a duplicate source that silently
 * drifts every time a feature is added; reading the DOM self-heals instead.
 *
 * Two structural facts this relies on, both verified in popup.html:
 *   - every feature master switch has an id ending `-enabled`;
 *   - every SUB-option lives inside a `.options-container`, which is exactly what distinguishes
 *     "Magnifying lens" (a feature) from "Magnifying lens offset" (a knob belonging to it).
 *
 * AI Assist is the one section with no `-enabled` checkbox — its state is the top-level `aiMode`
 * storage key, not part of `assist_settings` — so it is passed in and handled explicitly.
 */

/** data-section value of the section whose state comes from `aiMode`, not a checkbox. */
export const AI_SECTION_ID = 'ai-assist';

/** Human labels for each AI mode, for the Console's one-line detail text. */
const AI_MODE_LABELS = {
  cloud: 'Cloud AI',
  local: 'Local AI (Ollama)',
  webllm: 'In-browser AI',
  'gemini-nano': 'Chrome built-in AI',
};

/**
 * Strip a leading emoji/pictograph from a toggle label so the Console can print
 * "Read Aloud (TTS)" rather than "🔊 Read Aloud (TTS)" beside its own icon.
 * @param {string} text
 * @returns {string}
 */
export function stripLeadingIcon(text) {
  return String(text || '')
    .replace(/^[^\p{L}\p{N}(]+/u, '')
    .trim();
}

/**
 * Whether an element is currently visible in the popup. Sections the student has hidden via
 * `ui_visibility` must not be counted or offered — the Console would otherwise report tools the
 * popup itself refuses to show.
 * @param {Element} el
 * @returns {boolean}
 */
function isVisible(el) {
  if (!el || el.hidden || el.classList.contains('hidden')) {
    return false;
  }
  return el.style.display !== 'none';
}

/**
 * The feature master switches inside a section — sub-options excluded.
 * @param {Element} sectionEl
 * @returns {HTMLInputElement[]}
 */
export function featureToggles(sectionEl) {
  if (!sectionEl) {
    return [];
  }
  const all = sectionEl.querySelectorAll('input[type="checkbox"][id$="-enabled"]');
  return Array.from(all).filter(cb => !cb.closest('.options-container'));
}

/**
 * The visible label for a toggle, taken from its own `<label>`.
 * @param {HTMLInputElement} cb
 * @returns {string}
 */
export function toggleLabel(cb) {
  if (!cb) {
    return '';
  }
  const own =
    (cb.closest('label') && cb.closest('label').querySelector('.label-text')) ||
    (cb.id &&
      cb.ownerDocument &&
      cb.ownerDocument.querySelector(`label[for="${CSS.escape(cb.id)}"] .label-text`));
  return stripLeadingIcon(own ? own.textContent : '');
}

/**
 * Read one accordion section into a Console entry.
 * @param {Element} sectionEl
 * @param {Object} [options]
 * @param {string} [options.aiMode] - top-level aiMode value, for the AI Assist section
 * @returns {{id:string, icon:string, name:string, on:boolean, detail:string, el:Element}|null}
 */
export function readSection(sectionEl, { aiMode } = {}) {
  if (!sectionEl || !isVisible(sectionEl)) {
    return null;
  }

  const id = sectionEl.dataset ? sectionEl.dataset.section : '';
  if (!id) {
    return null;
  }

  const titleEl = sectionEl.querySelector('.accordion-title');
  const iconEl = sectionEl.querySelector('.accordion-icon-left');
  const icon = iconEl ? iconEl.textContent.trim() : '';
  const name = titleEl ? stripLeadingIcon(titleEl.textContent) : id;

  if (id === AI_SECTION_ID) {
    const on = Boolean(aiMode) && aiMode !== 'off';
    return {
      id,
      icon,
      name,
      on,
      detail: on ? AI_MODE_LABELS[aiMode] || 'AI on' : '',
      // No checkbox to click — switching AI off means changing aiMode, which belongs to the
      // AI Assist panel. The Console offers a way in rather than a switch that does nothing.
      canToggleOff: false,
      el: sectionEl,
    };
  }

  const toggles = featureToggles(sectionEl);
  const active = toggles.filter(cb => cb.checked);
  return {
    id,
    icon,
    name,
    on: active.length > 0,
    detail: active.map(toggleLabel).filter(Boolean).join(' · '),
    // Derived, not special-cased: a section is switchable from the Console exactly when it owns
    // master switches the Console can click.
    canToggleOff: toggles.length > 0,
    el: sectionEl,
  };
}

/**
 * Read every visible accordion section in the popup.
 * @param {ParentNode} root
 * @param {Object} [options]
 * @param {string} [options.aiMode]
 * @returns {Array<{id:string, icon:string, name:string, on:boolean, detail:string, el:Element}>}
 */
export function readActiveTools(root, { aiMode } = {}) {
  if (!root) {
    return [];
  }
  return Array.from(root.querySelectorAll('.accordion-section'))
    .map(el => readSection(el, { aiMode }))
    .filter(Boolean);
}

/**
 * Split a tool list into what's running and what isn't, preserving popup order.
 * @param {Array} tools
 * @returns {{running: Array, idle: Array, onCount: number, total: number}}
 */
export function partitionTools(tools) {
  const list = Array.isArray(tools) ? tools : [];
  const running = list.filter(t => t.on);
  return {
    running,
    idle: list.filter(t => !t.on),
    onCount: running.length,
    total: list.length,
  };
}
