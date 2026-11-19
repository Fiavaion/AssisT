/**
 * A node's picture: add it, change it, describe it, take it off (ADR 0015).
 *
 * A section of the Details panel, because that panel is where a node's own commands already are
 * ("Move to…", "Focus on this branch") and it is reachable from the keyboard alone. The outline is
 * the editor (ADR 0001) and a row has no room for buttons; the canvas is the pointer's view.
 *
 * Three ways in, one way through. The Add button opens the browser's own file picker; an image
 * pasted while a node is selected is taken; a picture file dropped on a node, on the canvas or on
 * an outline row, is taken. All three hand a file to `addPicture`, which re-encodes it
 * (`picture-encode.js`) and applies one `setImage` — so the picture is one undo step whichever way
 * it came, and what is stored is only ever what the canvas wrote, never the file.
 *
 * Drop is the mouse's convenience and never the only way. A picture dragged out of a web page
 * arrives as a link rather than a file; it is refused in words and nothing is fetched.
 *
 * After an add, the keyboard goes to the description field. Leaving it (Escape, or "Back to the
 * node") puts the keyboard back on the node. A refusal says why and moves nothing.
 *
 * @module pages/mind-map/picture-panel
 */

import { MAX_ALT_LENGTH } from '../../features/mindMap/core/image.js';
import { MindMapError, nodeAt } from '../../features/mindMap/core/map-model.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';

import { SELECT_A_NODE_FIRST, nameOf } from './node-edits.js';
import { PICTURE_TYPES, encodePicture } from './picture-encode.js';
import {
  pictureAddedSentence,
  pictureErrorSentence,
  pictureRemovedSentence,
  pictureSentence,
} from './picture-sentences.js';
import { isTextField } from './text-fields.js';

import './picture-panel.css';

/** Typing settles before the description is written; `setImageAlt` merges further in history. */
const WRITE_DEBOUNCE_MS = 300;

const STILL_ADDING = 'Still adding the last picture. Wait a moment, then try again.';

/** The class a node's element wears while a picture is dragged over it. */
const DROP_CLASS = 'mm-picture-drop';

/** Ids must be unique in the page. */
let panelSerial = 0;

/** A drag the student could mean as a picture: a file, or a link to one (which is refused). */
const carriesPicture = transfer =>
  Boolean(transfer) &&
  [...(transfer.types || [])].some(type => type === 'Files' || type === 'text/uri-list');

/**
 * Is this drag the picture panel's to answer? A link dragged into a text box is text for that box,
 * so it is left alone; a file is taken wherever it is, because the browser would open it.
 */
const takesDrag = event =>
  carriesPicture(event.dataTransfer) &&
  ([...event.dataTransfer.types].includes('Files') || !isTextField(event.target));

/**
 * Mount the picture section.
 *
 * @param {HTMLElement} host - emptied on mount.
 * @param {Object} options
 * @param {Object} options.history - the REAL history: a picture belongs to the node wherever the
 *   view is focused, as every edit from the Details panel does.
 * @param {Object} options.selection - the primary node is the one the panel acts on.
 * @param {(text: string) => void} [options.announce] - the page's polite live region.
 * @param {(text: string, kind?: string) => void} [options.notify] - the page's `showToast`, seen and
 *   said, for every refusal.
 * @param {() => string} [options.newId] - a fresh id for each new picture.
 * @param {(file: Blob) => Promise<{src: string, width: number, height: number}>} [options.encode]
 * @param {() => void} [options.showPanel] - bring the Details tab forward, so the description field
 *   the keyboard is about to be put in is on screen.
 * @param {(id: string) => void} [options.returnToNode] - put the keyboard on a node (its outline row).
 * @param {(target: EventTarget) => ({id: string, element: Element}|null)} [options.dropTargetAt] -
 *   the node a drag is over, and the element to mark while it is: a canvas node or an outline row.
 * @returns {{destroy: () => void}}
 */
export function mountPicturePanel(host, options = {}) {
  const {
    history,
    selection,
    announce = () => {},
    notify = () => {},
    newId = () => crypto.randomUUID(),
    encode = encodePicture,
    showPanel = () => {},
    returnToNode = () => {},
    dropTargetAt = () => null,
  } = options;
  const doc = host.ownerDocument;

  panelSerial += 1;
  const uid = `mm-picture-${panelSerial}`;
  const cleanups = [];

  const section = doc.createElement('section');
  section.className = 'mm-picture';
  section.setAttribute('aria-labelledby', `${uid}-title`);

  const title = doc.createElement('h3');
  title.className = 'mm-picture__title';
  title.id = `${uid}-title`;
  title.textContent = 'Picture';

  const forLine = doc.createElement('p');
  forLine.className = 'mm-picture__for';

  // Named by its description and never a tab stop: it does nothing when pressed.
  const preview = doc.createElement('img');
  preview.className = 'mm-picture__preview';
  preview.tabIndex = -1;
  preview.hidden = true;

  const actions = doc.createElement('div');
  actions.className = 'mm-picture__actions';
  const addButton = doc.createElement('button');
  addButton.type = 'button';
  addButton.dataset.command = 'add-picture';
  addButton.textContent = 'Add picture';
  const removeButton = doc.createElement('button');
  removeButton.type = 'button';
  removeButton.dataset.command = 'remove-picture';
  removeButton.textContent = 'Remove picture';
  removeButton.hidden = true;
  actions.append(addButton, removeButton);

  const describe = doc.createElement('div');
  describe.className = 'mm-picture__describe';
  describe.hidden = true;
  const label = doc.createElement('label');
  label.htmlFor = `${uid}-alt`;
  label.textContent = 'Picture description';
  const hint = doc.createElement('p');
  hint.className = 'mm-picture__hint';
  hint.id = `${uid}-alt-hint`;
  hint.textContent =
    'A few words about what the picture shows, so it can be read aloud and kept in files that' +
    ' cannot hold pictures. You can leave it empty.';
  const field = doc.createElement('textarea');
  field.id = `${uid}-alt`;
  field.rows = 2;
  field.maxLength = MAX_ALT_LENGTH;
  field.setAttribute('aria-describedby', hint.id);
  const back = doc.createElement('button');
  back.type = 'button';
  back.dataset.command = 'describe-done';
  back.textContent = 'Back to the node';
  describe.append(label, hint, field, back);

  const fileInput = doc.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = PICTURE_TYPES.join(',');
  fileInput.hidden = true;
  fileInput.setAttribute('aria-label', 'Choose a picture');

  section.append(title, forLine, preview, actions, describe, fileInput);
  host.replaceChildren(section);

  /** The node the description field is showing, and so the node it writes to. */
  let boundId = null;
  /** The node the panel last drew, to tell a new node from a redraw of the same one. */
  let shownFor = null;
  /** The picture the panel last drew, to tell a replaced picture from a redraw of the same one. */
  let shownPicture = null;
  let busy = false;

  // ---- the description -----------------------------------------------------

  let pending = null;
  let timer = 0;

  /** Write the description that is waiting, now. */
  function flush() {
    window.clearTimeout(timer);
    if (!pending) {
      return;
    }
    const { id, alt } = pending;
    pending = null;
    if (nodeAt(history.current(), id)?.image) {
      history.apply('setImageAlt', { id, alt });
    }
  }

  const onFieldInput = () => {
    if (!boundId) {
      return;
    }
    pending = { id: boundId, alt: field.value };
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, WRITE_DEBOUNCE_MS);
  };

  /** Leave the description: what was typed is kept, and the keyboard goes back to the node. */
  function leaveDescription() {
    flush();
    const id = boundId || selection.get();
    if (id) {
      returnToNode(id);
    }
  }

  const onFieldKeydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      // Escape here means "skip the description", not "leave the focused branch".
      event.stopPropagation();
      leaveDescription();
    }
  };

  field.addEventListener('input', onFieldInput);
  field.addEventListener('blur', flush);
  field.addEventListener('keydown', onFieldKeydown);
  cleanups.push(() => {
    field.removeEventListener('input', onFieldInput);
    field.removeEventListener('blur', flush);
    field.removeEventListener('keydown', onFieldKeydown);
  });

  // ---- drawing ---------------------------------------------------------------

  function render() {
    const id = selection.get();
    const node = id ? nodeAt(history.current(), id) : null;
    const image = node ? node.image : undefined;
    const nodeChanged = id !== shownFor;
    const pictureId = image ? image.id : null;
    // What is about to be hidden cannot keep the keyboard; the node it was about is where it goes.
    const focused = doc.activeElement;
    const stranded = !image && (describe.contains(focused) || focused === removeButton);

    forLine.textContent = node ? `On '${nameOf(node.text)}'` : SELECT_A_NODE_FIRST;
    addButton.textContent = image ? 'Change picture' : 'Add picture';
    removeButton.hidden = !image;

    preview.hidden = !image;
    if (image) {
      if (preview.getAttribute('src') !== image.src) {
        preview.setAttribute('src', image.src);
      }
      preview.alt = pictureSentence(image);
    } else {
      preview.removeAttribute('src');
      preview.alt = '';
    }

    if (stranded) {
      returnToNode(boundId || id);
    }
    describe.hidden = !image;
    // The field keeps what is being typed, unless it is now about another node or another picture.
    if (nodeChanged || pictureId !== shownPicture || doc.activeElement !== field) {
      field.value = image ? image.alt : '';
      boundId = image ? id : null;
    }
    shownFor = id;
    shownPicture = pictureId;
  }

  // ---- adding and removing ---------------------------------------------------

  /**
   * Re-encode a file and put it on a node: the one path for the picker, a paste and a drop.
   *
   * @param {string} id
   * @param {Blob} file
   * @returns {Promise<void>} never rejects; a refusal is said instead.
   */
  async function addPicture(id, file) {
    if (busy) {
      notify(STILL_ADDING, 'error');
      return;
    }
    busy = true;
    section.setAttribute('aria-busy', 'true');
    try {
      flush();
      const encoded = await encode(file);
      const node = nodeAt(history.current(), id);
      if (!node) {
        throw new MindMapError('UNKNOWN_NODE', 'The node went while its picture was prepared.');
      }
      const replaced = Boolean(node.image);
      // The node the picture went on is the node the description field must show.
      if (selection.get() !== id) {
        selection.set(id, { source: 'program', said: true });
      }
      history.apply('setImage', { id, image: { id: newId(), ...encoded, alt: '' } });
      announce(pictureAddedSentence(nameOf(node.text), replaced));
      showPanel();
      field.focus();
    } catch (error) {
      notify(pictureErrorSentence(error), 'error');
    } finally {
      busy = false;
      section.removeAttribute('aria-busy');
    }
  }

  const onFileChosen = () => {
    const file = fileInput.files && fileInput.files[0];
    // Cleared, so the same file can be chosen again.
    fileInput.value = '';
    const id = selection.get();
    if (file && id) {
      addPicture(id, file);
    }
  };
  fileInput.addEventListener('change', onFileChosen);
  cleanups.push(() => fileInput.removeEventListener('change', onFileChosen));

  cleanups.push(
    attachAccessibleHandler(addButton, 'Mind map add picture', () => {
      const id = selection.get();
      if (!id || !nodeAt(history.current(), id)) {
        announce(SELECT_A_NODE_FIRST);
        return;
      }
      if (busy) {
        notify(STILL_ADDING, 'error');
        return;
      }
      fileInput.click();
    }),
    attachAccessibleHandler(removeButton, 'Mind map remove picture', () => {
      const id = selection.get();
      const node = id ? nodeAt(history.current(), id) : null;
      if (!node || !node.image) {
        return;
      }
      flush();
      history.apply('setImage', { id, image: null });
      announce(pictureRemovedSentence(nameOf(node.text)));
      // The button the student pressed has gone with the picture.
      returnToNode(id);
    }),
    attachAccessibleHandler(back, 'Mind map picture description done', leaveDescription)
  );

  // ---- paste -----------------------------------------------------------------

  /**
   * A picture on the clipboard goes on the selected node.
   *
   * In a text box a paste keeps its ordinary meaning, unless the clipboard holds a file and
   * nothing else: there is no text to paste then, and the student copied a picture.
   */
  const onPaste = event => {
    const data = event.clipboardData;
    const files = data ? [...(data.files || [])] : [];
    if (files.length === 0 || doc.querySelector('dialog[open]')) {
      return;
    }
    const onlyFiles = [...(data.types || [])].every(type => type === 'Files');
    if (isTextField(event.target) && !onlyFiles) {
      return;
    }
    const id = selection.get();
    if (!id || !nodeAt(history.current(), id)) {
      return;
    }
    event.preventDefault();
    addPicture(id, files[0]);
  };
  doc.addEventListener('paste', onPaste);
  cleanups.push(() => doc.removeEventListener('paste', onPaste));

  // ---- drop ------------------------------------------------------------------

  let marked = null;
  const mark = element => {
    if (marked === element) {
      return;
    }
    marked?.classList.remove(DROP_CLASS);
    marked = element;
    marked?.classList.add(DROP_CLASS);
  };

  /**
   * Every file drag over the editor is taken, on a node or not: a file let fall anywhere else on
   * the page is one the browser opens in place of the student's map.
   */
  const onDragOver = event => {
    if (!takesDrag(event)) {
      return;
    }
    const transfer = event.dataTransfer;
    event.preventDefault();
    const target = dropTargetAt(event.target);
    transfer.dropEffect = target ? 'copy' : 'none';
    mark(target ? target.element : null);
  };

  const onDragEnd = () => mark(null);

  const onDrop = event => {
    if (!takesDrag(event)) {
      return;
    }
    const transfer = event.dataTransfer;
    event.preventDefault();
    mark(null);
    const target = dropTargetAt(event.target);
    if (!target || !nodeAt(history.current(), target.id)) {
      return;
    }
    const files = [...(transfer.files || [])];
    if (files.length === 0) {
      // A picture from a web page that came as its address. It is not opened, and not fetched.
      notify(pictureErrorSentence({ code: 'IMAGE_NOT_EMBEDDED' }), 'error');
      return;
    }
    selection.set(target.id, { source: 'program', said: true });
    addPicture(target.id, files[0]);
  };

  doc.addEventListener('dragover', onDragOver);
  doc.addEventListener('dragleave', onDragEnd);
  doc.addEventListener('dragend', onDragEnd);
  doc.addEventListener('drop', onDrop);
  cleanups.push(() => {
    doc.removeEventListener('dragover', onDragOver);
    doc.removeEventListener('dragleave', onDragEnd);
    doc.removeEventListener('dragend', onDragEnd);
    doc.removeEventListener('drop', onDrop);
  });

  // ---- subscriptions ---------------------------------------------------------

  cleanups.push(
    history.subscribe(() => render()),
    selection.subscribe(() => {
      // What was typed belongs to the node it was typed for, written before the field moves on.
      flush();
      render();
    })
  );

  render();

  return {
    destroy() {
      flush();
      mark(null);
      for (const cleanup of cleanups) {
        cleanup();
      }
      section.remove();
    },
  };
}
