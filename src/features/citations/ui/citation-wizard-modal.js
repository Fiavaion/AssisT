/**
 * Citation wizard modal adapter.
 *
 * Wraps the EF step-rail wizard in the modal overlay and exposes a promise-based call that
 * replaces the retired showCitationEditModal: it resolves with the finished citation when the
 * student saves, or null when they cancel / dismiss. No confirm dialogs — dismissal is always
 * safe (the caller's save tray offers Undo).
 *
 * Public API:
 *   showCitationWizard(draft, { style }) -> Promise<Object|null>
 */

import { openOverlay } from './citation-overlay.js';
import { createStepRailWizard } from './wizard/step-rail-wizard.js';

/**
 * Open the capture/edit wizard and resolve with the result.
 * @param {Object} [draft] - prefilled citation (capture result or existing citation to edit)
 * @param {{style?: string, initialStep?: string, projects?: Array}} [options] - `projects` are the
 *        student's collections, offered on the NOTES step so a source can be filed as it is saved.
 * @returns {Promise<Object|null>} the saved citation, or null if cancelled
 */
export function showCitationWizard(draft = {}, options = {}) {
  return new Promise(resolve => {
    let settled = false;
    let overlay = null;

    const finish = result => {
      if (settled) {
        return;
      }
      settled = true;
      wizard.destroy();
      if (overlay) {
        overlay.close();
      }
      resolve(result);
    };

    const wizard = createStepRailWizard({
      draft,
      style: options.style,
      initialStep: options.initialStep,
      projects: options.projects,
      onComplete: citation => finish(citation),
      onCancel: () => finish(null),
    });

    overlay = openOverlay({
      content: wizard.el,
      label: draft && draft._isEdit ? 'Edit citation' : 'Add a citation',
      onClose: () => finish(null),
    });
  });
}

export default { showCitationWizard };
