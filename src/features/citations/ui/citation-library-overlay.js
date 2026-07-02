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
import { formatReference, formatInText } from '../citation-styles/index.js';
import { referenceBlockHtml, inlineHtml, escapeText, copyRich } from '../citation-clipboard.js';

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
      // Copies the correctly-formatted reference dual-flavour (rich text keeps the italics and
      // hanging indent; plain text serves bare textareas) — the modal sits over the page, so a
      // direct cursor-insert isn't available here.
      const style = store.getState().style;
      const { ok, rich } = await copyRich({
        html: referenceBlockHtml(formatReference(citation, style, { html: true })),
        text: formatReference(citation, style),
      });
      if (ok) {
        showSuccessToast(
          rich
            ? 'Reference copied — paste it into your work, formatting included'
            : 'Reference copied — paste it into your work',
          2500
        );
      } else {
        showErrorToast('Could not copy the citation', 3000);
      }
    },
    onCopyInText: async citation => {
      const style = store.getState().style;
      const locator = String(citation.quote || '').trim() ? citation.locator : '';
      const text = formatInText(citation, style, { locator });
      const { ok } = await copyRich({ html: inlineHtml(escapeText(text)), text });
      if (ok) {
        showSuccessToast(`${text} copied — paste it after your sentence`, 2500);
      } else {
        showErrorToast('Could not copy the in-text citation', 3000);
      }
    },
    onCopyQuote: async citation => {
      // Quote marks + citation + page arrive together, so quoted words never land unmarked.
      const style = store.getState().style;
      const quote = String(citation.quote || '').trim();
      const text = `“${quote}” ${formatInText(citation, style, { locator: citation.locator })}`;
      const { ok } = await copyRich({ html: inlineHtml(escapeText(text)), text });
      if (ok) {
        showSuccessToast('Quote + citation copied — quote marks included', 2500);
      } else {
        showErrorToast('Could not copy the quote', 3000);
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
