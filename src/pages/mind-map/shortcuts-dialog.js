/**
 * The keyboard map, written down.
 *
 * The outline is the canonical editor (ADR 0001), which means the keys are the interface rather
 * than a shortcut to it. A student who cannot find out what Tab does on a tree row is locked out of
 * half the product, so the list is one keystroke away from anywhere on the page.
 *
 * The Help button that opens it is the last control in the page header. No other AssisT page offers
 * a help control yet, so this page sets the placement rather than following one: any page that adds
 * help later puts it in the same slot, because SC 3.2.6 (Consistent Help) is about help being in the
 * same relative order everywhere it appears, not about it appearing everywhere.
 */

import { attachAccessibleHandler } from '../../utils/event-handlers.js';

/** Where a student says what is missing or broken — the same route as the popup's Report a bug. */
const REPORT_URL = 'https://github.com/Fiavaion/AssisT/issues/new?template=bug_report.md';

/**
 * Every key the page binds, grouped the way a student would look for them.
 * @type {ReadonlyArray<{name: string, keys: Array<{key: string, does: string}>}>}
 */
const SHORTCUT_GROUPS = Object.freeze([
  {
    name: 'The whole page',
    keys: [
      { key: 'Ctrl+Z', does: 'Undo the last change' },
      { key: 'Ctrl+Y or Ctrl+Shift+Z', does: 'Redo' },
      { key: 'Ctrl+S', does: 'Save now' },
      { key: 'Ctrl+Shift+S', does: 'Save a copy of this map under a new name' },
      { key: 'Ctrl+O', does: 'Open another map' },
      { key: 'Ctrl+F', does: 'Search this map' },
      {
        key: 'Alt+Shift+F',
        does:
          'Show just the branch you are on, so the rest of the map is out of the way. Press it ' +
          'again, or Escape, to see the whole map. Nothing about your map changes',
      },
      { key: 'Enter in the search box', does: 'Go to the next match' },
      { key: 'Shift+Enter in the search box', does: 'Go to the previous match' },
      { key: 'Alt+R', does: 'Read the map aloud, and pause or carry on' },
      { key: '? or Ctrl+/', does: 'Open this list' },
    ],
  },
  {
    name: 'The panels',
    keys: [
      {
        key: 'Escape',
        does: 'Leave the AI or Study panel: back to Details, and to the button that opened it',
      },
      { key: 'Left and Right', does: 'Move between Details, AI and Study, on the tabs themselves' },
      { key: 'Tab', does: 'Leave a panel for the map: nothing here holds the keyboard' },
    ],
  },
  {
    name: 'Moving around the outline',
    keys: [
      { key: 'Up and Down', does: 'Move between nodes' },
      { key: 'Left', does: 'Collapse the node, or go to its parent' },
      { key: 'Right', does: 'Expand the node, or go to its first child' },
      { key: 'Home and End', does: 'First and last node' },
      {
        key: 'Escape',
        does:
          'Leave the outline, so Tab moves on as usual. While you are looking at one branch it ' +
          'brings the whole map back first',
      },
    ],
  },
  {
    name: 'Choosing more than one node',
    keys: [
      {
        key: 'Shift+Up and Shift+Down',
        does: 'Take the selection out to the node above or below',
      },
      { key: 'Shift+Home and Shift+End', does: 'Take it out to the first or the last node' },
      {
        key: 'Ctrl+Up and Ctrl+Down',
        does: 'Move between nodes WITHOUT changing what is selected',
      },
      {
        key: 'Ctrl+Space, or Ctrl+click on a row',
        does:
          'Add the node you are on to the selection, or take it out. Use the click where ' +
          'Ctrl+Space belongs to your keyboard layout',
      },
      {
        key: 'Ctrl+A',
        does: 'Select this node and its siblings; press it again for the whole map',
      },
      { key: 'Escape', does: 'Back to one node. Press it again to leave the outline' },
      {
        key: 'Ctrl+click on the canvas',
        does:
          'Add a node to the selection, or take it out. Shift+click does the same, because ' +
          '"everything in between" only means something in the outline',
      },
      {
        key: 'Drag any selected node',
        does: 'Move all of them together. "Move to…" does the same without dragging',
      },
    ],
  },
  {
    name: 'Building the map',
    keys: [
      { key: 'Enter', does: 'New node below this one' },
      { key: 'Shift+Enter', does: 'New node inside this one' },
      { key: 'Tab', does: 'Indent: move under the node above' },
      { key: 'Shift+Tab', does: 'Outdent: move out one level' },
      { key: 'Alt+Up and Alt+Down', does: 'Move the node up or down among its siblings' },
      {
        key: 'Alt+M',
        does: 'Move the node somewhere else: pick a new parent and a place among its children',
      },
      {
        key: 'Shift+Tab at the top of a focused branch',
        does:
          'Moves the node out of the branch. That is a real change, and you are told where it ' +
          'went',
      },
      { key: 'Delete', does: 'Delete the node and everything under it' },
      { key: 'Space', does: 'Tick the node done, or untick it' },
      {
        key: 'Left and Right, with several selected',
        does: 'Fold or unfold every selected branch',
      },
      {
        key: 'Tab, Shift+Tab, Alt+Up, Alt+Down, Delete, Space, Left, Right and Alt+M',
        does:
          'With several nodes selected, these act on all of them at once, and one Ctrl+Z takes ' +
          'the lot back',
      },
      {
        key: 'Enter, Shift+Enter and F2',
        does:
          'Always the one node you are on. With several selected, the rest are dropped and you ' +
          'are told so',
      },
    ],
  },
  {
    name: 'Writing a node',
    keys: [
      { key: 'F2, or just start typing', does: 'Edit the text' },
      { key: 'Enter', does: 'Finish, and start a new node below' },
      { key: 'Shift+Enter', does: 'Finish, and start a new node inside this one' },
      { key: 'Ctrl+Enter', does: 'Finish and stay here' },
      { key: 'Tab and Shift+Tab', does: 'Indent or outdent the node, and carry on writing it' },
      {
        key: 'Escape',
        does: 'Cancel, and put the old text back. A new node goes if it has no name yet',
      },
    ],
  },
]);

/**
 * Build the shortcuts dialog inside a host element.
 *
 * @param {HTMLElement} host
 * @returns {{ open: () => void, close: () => void, isOpen: () => boolean, destroy: () => void }}
 */
export function mountShortcutsDialog(host) {
  const doc = host.ownerDocument;
  const dialog = doc.createElement('dialog');
  dialog.className = 'assist-mm-dialog assist-mm-shortcuts';
  dialog.setAttribute('aria-labelledby', 'assist-mm-shortcuts-title');

  const heading = doc.createElement('h2');
  heading.id = 'assist-mm-shortcuts-title';
  heading.className = 'assist-mm-dialog__title';
  heading.textContent = 'Keyboard shortcuts';
  dialog.appendChild(heading);

  // What the Beta mark in the header actually means. It is here, with the keys, because this is
  // the one place on the page a student comes to for an explanation, and a mark with no
  // explanation anywhere is just a word.
  const beta = doc.createElement('p');
  beta.className = 'assist-mm-shortcuts__beta';
  beta.append(
    'Mind maps are in beta. Everything here works and your maps are saved, but parts of it will ' +
      'still change, so if something is missing or goes wrong, '
  );
  const report = doc.createElement('a');
  report.className = 'assist-mm-link';
  report.href = REPORT_URL;
  report.target = '_blank';
  report.rel = 'noopener noreferrer';
  report.textContent = 'tell us about it (opens in a new tab)';
  beta.append(report, '.');
  dialog.appendChild(beta);

  for (const group of SHORTCUT_GROUPS) {
    const groupHeading = doc.createElement('h3');
    groupHeading.className = 'assist-mm-shortcuts__group';
    groupHeading.textContent = group.name;
    dialog.appendChild(groupHeading);

    const list = doc.createElement('dl');
    list.className = 'assist-mm-shortcuts__list';
    for (const entry of group.keys) {
      const term = doc.createElement('dt');
      const keyEl = doc.createElement('kbd');
      keyEl.textContent = entry.key;
      term.appendChild(keyEl);
      const description = doc.createElement('dd');
      description.textContent = entry.does;
      list.append(term, description);
    }
    dialog.appendChild(list);
  }

  const actions = doc.createElement('div');
  actions.className = 'assist-mm-dialog__actions';
  const closeButton = doc.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'assist-mm-button';
  closeButton.dataset.action = 'close';
  closeButton.textContent = 'Close';
  actions.appendChild(closeButton);
  dialog.appendChild(actions);

  host.appendChild(dialog);

  let opener = null;

  const cleanupClose = attachAccessibleHandler(closeButton, 'Shortcuts close', () =>
    dialog.close()
  );

  // Escape closes a modal dialog by itself; the page still has to put focus back where it was, or a
  // keyboard student lands at the top of the document with their place lost.
  const onClose = () => {
    if (opener && opener.isConnected) {
      opener.focus();
    }
    opener = null;
  };
  dialog.addEventListener('close', onClose);

  return {
    /** Show the list, remembering what to give focus back to. */
    open() {
      if (dialog.open) {
        return;
      }
      const active = doc.activeElement;
      opener = active && active !== doc.body ? active : null;
      dialog.showModal();
      closeButton.focus();
    },

    /** Close the list. */
    close() {
      if (dialog.open) {
        dialog.close();
      }
    },

    /** @returns {boolean} */
    isOpen() {
      return dialog.open;
    },

    /** Remove the dialog and its listeners. */
    destroy() {
      cleanupClose();
      dialog.removeEventListener('close', onClose);
      dialog.remove();
    },
  };
}
