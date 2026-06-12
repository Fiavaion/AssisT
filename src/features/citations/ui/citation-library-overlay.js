/**
 * Citation library overlay.
 *
 * Opens the LibraryView inside the modal overlay and wires its actions to the store and the
 * capture/edit wizard. This is the single replacement for the retired bibliography-manager and
 * project-manager overlays — projects are a filter inside the one library, not a separate screen.
 *
 * Public API:
 *   openCitationLibrary({ store, sentinel, analyser }) -> { close() }
 */

import { openOverlay } from './citation-overlay.js';
import { createLibraryView } from './library-view.js';
import { showCitationWizard } from './citation-wizard-modal.js';
import { showSuccessToast, showErrorToast } from '../citation-toast.js';
import { formatReference } from '../citation-styles/index.js';

/**
 * Open the citation library overlay.
 * @param {Object} options
 * @param {Object} options.store - a citation store (already init'd) backing the view
 * @param {Object} [options.sentinel] - AI Claim Sentinel orchestrator; omit when AI is off
 * @param {Object} [options.analyser] - AI source analyser; omit when AI is unavailable
 * @returns {{ close: () => void }}
 */
export function openCitationLibrary(options = {}) {
  const { store, sentinel, analyser } = options;

  const library = createLibraryView({
    store,
    sentinel,
    analyser,
    onNewCitation: async () => {
      const created = await showCitationWizard({});
      if (created) {
        await store.add(created);
      }
    },
    onEditCitation: async citation => {
      const edited = await showCitationWizard({ ...citation, _isEdit: true });
      if (edited) {
        await store.update(citation.id, edited);
      }
    },
    onInsertCitation: async citation => {
      // "Insert" copies the correctly-formatted reference (current style) to the clipboard so the
      // student can paste it into their document — the modal sits over the page, so a direct
      // cursor-insert isn't available here.
      const style = store.getState().style;
      try {
        await navigator.clipboard.writeText(formatReference(citation, style));
        showSuccessToast('Citation copied — paste it into your work', 2500);
      } catch {
        showErrorToast('Could not copy the citation', 3000);
      }
    },
  });

  const overlay = openOverlay({
    content: library.el,
    label: 'Your citations',
    onClose: () => library.destroy(),
  });

  return { close: overlay.close };
}

export default { openCitationLibrary };
