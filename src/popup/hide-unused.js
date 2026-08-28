/**
 * "Hide unused" popup filter.
 *
 * Collapses the popup down to the tools that are actually switched on, so a student who uses three
 * features is not scrolling past six sections of things they never touch.
 *
 * Two rules, applied together:
 *   - an accordion section whose every feature switch is off is hidden entirely;
 *   - inside a section that survives, each control block whose switches are all off is hidden.
 *
 * Three deliberate constraints:
 *   1. Hiding is expressed with ONE class, never inline styles, so it composes with the popup's
 *      existing `ui_visibility` hiding instead of fighting it — and unhiding is exact.
 *   2. A section with no feature switches at all (AI Assist, whose state is the `aiMode` key) is
 *      never hidden. We cannot read its state from the DOM, and guessing would hide a working tool.
 *   3. The filter is re-applied on open and on demand, NOT on every change. Switching something off
 *      while the filter is active must not make the control vanish under the student's finger.
 */

import { featureToggles } from './console/active-tools.js';

/** The single class that expresses "hidden because it is unused". */
export const HIDDEN_CLASS = 'assist-unused-hidden';

/** Wrapper element for one control block inside a section. */
const BLOCK_SELECTOR = '.control-section';

/**
 * Whether an element is hidden for a reason OTHER than this filter — i.e. by `ui_visibility`.
 * Those must be left exactly as they are.
 * @param {Element} el
 * @returns {boolean}
 */
function hiddenByOthers(el) {
  return (
    el.hidden ||
    el.style.display === 'none' ||
    (el.classList.contains('hidden') && !el.classList.contains(HIDDEN_CLASS))
  );
}

/**
 * Work out what the filter would hide, without touching the DOM.
 *
 * @param {ParentNode} root
 * @returns {{sections: Element[], blocks: Element[], activeSections: number, totalSections: number}}
 */
export function unusedTargets(root) {
  const result = { sections: [], blocks: [], activeSections: 0, totalSections: 0 };
  if (!root) {
    return result;
  }

  for (const section of root.querySelectorAll('.accordion-section')) {
    if (hiddenByOthers(section)) {
      continue; // already hidden by ui_visibility — not ours to touch
    }
    result.totalSections += 1;

    const toggles = featureToggles(section);

    // No switches of its own: state is unreadable from here, so never hide it.
    if (toggles.length === 0) {
      result.activeSections += 1;
      continue;
    }

    if (!toggles.some(cb => cb.checked)) {
      result.sections.push(section);
      continue;
    }

    result.activeSections += 1;

    // Section survives — thin out the blocks inside it that are entirely off.
    const blocks = new Set();
    for (const cb of toggles) {
      const block = cb.closest(BLOCK_SELECTOR);
      if (block && section.contains(block) && !hiddenByOthers(block)) {
        blocks.add(block);
      }
    }
    for (const block of blocks) {
      if (!featureToggles(block).some(cb => cb.checked)) {
        result.blocks.push(block);
      }
    }
  }

  return result;
}

/**
 * Apply or lift the filter.
 *
 * @param {ParentNode} root
 * @param {boolean} hide - true to hide unused tools, false to reveal everything
 * @returns {{hiddenSections: number, hiddenBlocks: number, activeSections: number, totalSections: number}}
 */
export function applyHideUnused(root, hide) {
  if (!root) {
    return { hiddenSections: 0, hiddenBlocks: 0, activeSections: 0, totalSections: 0 };
  }

  // Always lift the previous pass first, so this is idempotent and never leaves a stale hide
  // behind when a tool has since been switched on.
  for (const el of root.querySelectorAll(`.${HIDDEN_CLASS}`)) {
    el.classList.remove(HIDDEN_CLASS);
  }

  const targets = unusedTargets(root);

  if (hide) {
    targets.sections.forEach(el => el.classList.add(HIDDEN_CLASS));
    targets.blocks.forEach(el => el.classList.add(HIDDEN_CLASS));
  }

  return {
    hiddenSections: hide ? targets.sections.length : 0,
    hiddenBlocks: hide ? targets.blocks.length : 0,
    activeSections: targets.activeSections,
    totalSections: targets.totalSections,
  };
}

/**
 * The status line shown while the filter is on. It carries the count precisely because hiding
 * every "off" control removes the means of switching anything on — the student must be able to
 * see that things are hidden, and get them back.
 *
 * @param {{activeSections: number, totalSections: number}} counts
 * @returns {string}
 */
export function hideUnusedSummary({ activeSections, totalSections } = {}) {
  const active = Number(activeSections) || 0;
  const total = Number(totalSections) || 0;
  if (total === 0) {
    return 'No tools to show';
  }
  if (active === total) {
    return `Showing all ${total} tools`;
  }
  return `Showing ${active} of ${total} tools in use`;
}
