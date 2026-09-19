/**
 * Inspector: the node fields an outline row has no room for.
 *
 * The outline owns text and structure; this pane owns everything else — notes, branch colour,
 * symbol, where the node came from, whether it is done, and the cross-links that live beside the
 * tree. Every write goes through `history.apply`, so undo covers this pane exactly as it covers the
 * other two, and the canvas redraws from the same subscription.
 *
 * The hard part is not the writing but the re-rendering: the pane redraws on every history change,
 * and a student is often typing in it when one arrives (the change is usually their own keystroke,
 * coming back round). So a value is only written into a control that is not focused, unless the
 * selected node itself changed — at which point the fields must show the new node whatever has
 * focus.
 *
 * @module pages/mind-map/inspector
 */

import { CitationStorageRPC } from '../../features/citations/citation-rpc.js';
import { formatInText } from '../../features/citations/citation-styles/index.js';
import { nodeAt } from '../../features/mindMap/core/map-model.js';
import { pathTo, subtreeIds, walk } from '../../features/mindMap/core/map-ops.js';
import { BRANCH_COLOURS } from '../../features/mindMap/core/palette.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';

import { keptNameSentence, movedSentence, siblingIndex } from './node-edits.js';

import './inspector.css';

/** Typing settles before an undo step is cut; `setText` coalesces further inside history. */
const WRITE_DEBOUNCE_MS = 200;

/**
 * Quick symbols, chosen for essay and revision work rather than for decoration. Each is at most two
 * UTF-16 units, so it fits the input's maxlength.
 */
const QUICK_SYMBOLS = ['⭐', '❗', '❓', '💡', '📌', '✅', '⚠️', '🔑', '📖', '✍️', '🔗', '🎯'];

/** Ids must be unique in the page, and the editor may hold more than one inspector. */
let inspectorSerial = 0;

/** A node with no text yet still has to be nameable in a list and a select. */
const labelFor = node => (node && node.text.trim() !== '' ? node.text : '(untitled)');

/** How much of a citation title fits in a picker before it stops helping. */
const CITATION_TITLE = 60;

/**
 * A citation as a student would recognise it in a list: who, when, and enough of the title to tell
 * two papers by the same author apart.
 *
 * @param {Object} citation
 * @returns {string}
 */
function citationLabel(citation) {
  const author = (citation.authors && citation.authors[0]) || citation.siteName || 'Unknown author';
  const year = String(citation.publicationDate || '').slice(0, 4) || 'no date';
  const title = String(citation.title || 'Untitled').slice(0, CITATION_TITLE);
  return `${author}, ${year}, ${title}`;
}

/**
 * Wait for the typing to stop, then write once. The arguments are captured per call, so a write
 * that is still pending when the selection moves lands on the node it was typed into.
 */
function debounce(ms, run) {
  let timer = 0;
  const wrapped = (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => run(...args), ms);
  };
  wrapped.cancel = () => window.clearTimeout(timer);
  return wrapped;
}

/** Build a labelled control and return both halves. */
function field(id, labelText, control) {
  const wrapper = document.createElement('div');
  wrapper.className = 'mm-inspector__field';
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = labelText;
  control.id = id;
  wrapper.append(label, control);
  return wrapper;
}

const textArea = rows => {
  const element = document.createElement('textarea');
  element.rows = rows;
  return element;
};

const textInput = type => {
  const element = document.createElement('input');
  element.type = type;
  return element;
};

/**
 * Mount the node inspector.
 *
 * @param {HTMLElement} host - emptied on mount.
 * @param {Object} options
 * @param {Object} options.history - a `createHistory` instance.
 * @param {Object} options.selection - the shared selection store.
 * @param {(text: string) => void} [options.announce]
 * @param {(id: string) => void} [options.reveal] - bring a node into view on the canvas; a node
 *   moved from here is usually moved somewhere the student cannot currently see.
 * @returns {{destroy: () => void, focusMoveTo: () => void}}
 */
export function mountInspector(host, options = {}) {
  const { history, selection, announce = () => {}, reveal = () => {} } = options;

  inspectorSerial += 1;
  const uid = `mm-i${inspectorSerial}`;
  const cleanups = [];
  const linkCleanups = [];

  const form = document.createElement('form');
  form.className = 'mm-inspector';
  form.noValidate = true;
  form.setAttribute('aria-labelledby', `${uid}-title`);

  const title = document.createElement('h2');
  title.className = 'mm-inspector__title';
  title.id = `${uid}-title`;
  title.textContent = 'Node details';

  const empty = document.createElement('p');
  empty.className = 'mm-inspector__empty';
  empty.textContent = 'Select a node';

  const fields = document.createElement('fieldset');
  fields.className = 'mm-inspector__fields';

  // ---- text and notes ----------------------------------------------------
  const text = textArea(2);
  const notes = textArea(4);
  fields.append(field(`${uid}-text`, 'Text', text), field(`${uid}-notes`, 'Notes', notes));

  // ---- move to -----------------------------------------------------------
  // The single-pointer and keyboard way to do what a drag on the canvas does (SC 2.5.7): choose a
  // parent from a searchable list, then where the node sits among that parent's children. Four
  // native controls rather than a custom picker — a filter, two selects and a button — because a
  // listbox written by hand is a second keyboard model to get right, and this one has to be the
  // reliable path rather than the clever one.
  const moveGroup = document.createElement('fieldset');
  moveGroup.className = 'mm-inspector__group mm-inspector__move';
  const moveLegend = document.createElement('legend');
  moveLegend.textContent = 'Move to';
  const moveWhy = document.createElement('p');
  moveWhy.className = 'mm-inspector__why';
  moveWhy.id = `${uid}-move-why`;
  const moveFilter = textInput('search');
  const moveParent = document.createElement('select');
  const movePlace = document.createElement('select');
  const moveButton = document.createElement('button');
  moveButton.type = 'button';
  moveButton.className = 'mm-inspector__moveButton';
  moveButton.textContent = 'Move';
  // `aria-disabled` and a sentence rather than `disabled`: a control that has something to explain
  // has to stay reachable to explain it, which is the rule the toolbar keeps.
  moveButton.setAttribute('aria-describedby', moveWhy.id);
  moveGroup.append(
    moveLegend,
    moveWhy,
    field(`${uid}-move-find`, 'Find a parent', moveFilter),
    field(`${uid}-move-parent`, 'New parent', moveParent),
    field(`${uid}-move-place`, 'Place it', movePlace),
    moveButton
  );
  fields.appendChild(moveGroup);

  // ---- colour ------------------------------------------------------------
  const colourGroup = document.createElement('fieldset');
  colourGroup.className = 'mm-inspector__group mm-inspector__colours-group';
  const colourLegend = document.createElement('legend');
  colourLegend.textContent = 'Branch colour';
  const colourList = document.createElement('div');
  colourList.className = 'mm-inspector__colours';
  colourGroup.append(colourLegend, colourList);

  /** "" means inherit from the nearest ancestor, which is what a fresh node does. */
  const colourOptions = [
    { value: '', name: 'Inherit', fill: null },
    ...BRANCH_COLOURS.map((c, at) => ({
      value: String(at),
      name: c.name,
      fill: c.fill,
    })),
  ];
  const colourRadios = colourOptions.map(option => {
    const label = document.createElement('label');
    label.className = 'mm-inspector__colour';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = `${uid}-colour`;
    radio.value = option.value;
    const swatch = document.createElement('span');
    swatch.className = 'mm-inspector__swatch';
    // Decorative: the name beside it is what carries the meaning (SC 1.4.1).
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.background = option.fill || 'transparent';
    const name = document.createElement('span');
    name.textContent = option.name;
    label.append(radio, swatch, name);
    colourList.appendChild(label);
    return radio;
  });
  fields.appendChild(colourGroup);

  // ---- symbol ------------------------------------------------------------
  const symbol = textInput('text');
  symbol.maxLength = 2;
  const symbolField = field(`${uid}-symbol`, 'Symbol', symbol);
  const symbolRow = document.createElement('div');
  symbolRow.className = 'mm-inspector__symbolRow';
  const quickPick = document.createElement('div');
  quickPick.className = 'mm-inspector__quickPick';
  quickPick.setAttribute('role', 'group');
  quickPick.setAttribute('aria-label', 'Quick symbols');
  const clearSymbol = document.createElement('button');
  clearSymbol.type = 'button';
  clearSymbol.textContent = 'Clear';
  symbolRow.append(quickPick, clearSymbol);
  fields.append(symbolField, symbolRow);

  // ---- source ------------------------------------------------------------
  const sourceUrl = textInput('url');
  const sourceQuote = textArea(3);
  const sourceLink = document.createElement('a');
  sourceLink.className = 'mm-inspector__sourceLink';
  sourceLink.target = '_blank';
  sourceLink.rel = 'noopener';
  sourceLink.textContent = 'Open source';
  fields.append(
    field(`${uid}-source-url`, 'Source URL', sourceUrl),
    field(`${uid}-source-quote`, 'Quote', sourceQuote),
    sourceLink
  );

  // ---- done --------------------------------------------------------------
  const doneRow = document.createElement('div');
  doneRow.className = 'mm-inspector__check';
  const done = document.createElement('input');
  done.type = 'checkbox';
  done.id = `${uid}-done`;
  const doneLabel = document.createElement('label');
  doneLabel.htmlFor = done.id;
  doneLabel.textContent = 'Done';
  doneRow.append(done, doneLabel);
  fields.appendChild(doneRow);

  // ---- linked citation ---------------------------------------------------
  // A node that came from a source usually has a citation already saved beside it. Linking the two
  // is what lets a plan become an essay with its references intact, which is the reason the
  // citation was captured at reading time in the first place.
  const citationSelect = document.createElement('select');
  const citationField = field(`${uid}-citation`, 'Linked citation', citationSelect);
  const citationRow = document.createElement('div');
  citationRow.className = 'mm-inspector__citationRow';
  const clearCitation = document.createElement('button');
  clearCitation.type = 'button';
  clearCitation.className = 'mm-inspector__citationClear';
  clearCitation.textContent = 'Clear';
  const citationRef = document.createElement('p');
  citationRef.className = 'mm-inspector__citationRef';
  citationRow.append(clearCitation, citationRef);
  fields.append(citationField, citationRow);

  // ---- cross-links -------------------------------------------------------
  const linksTitle = document.createElement('h3');
  linksTitle.className = 'mm-inspector__linksTitle';
  linksTitle.id = `${uid}-links-title`;
  linksTitle.textContent = 'Cross-links';
  const linkList = document.createElement('ul');
  linkList.className = 'mm-inspector__links';
  linkList.setAttribute('aria-labelledby', linksTitle.id);

  const linkTarget = document.createElement('select');
  const linkLabel = textInput('text');
  const addLink = document.createElement('button');
  addLink.type = 'button';
  addLink.textContent = 'Add';
  const linkForm = document.createElement('div');
  linkForm.className = 'mm-inspector__linkForm';
  linkForm.append(
    field(`${uid}-link-target`, 'Add link to', linkTarget),
    field(`${uid}-link-label`, 'Link label', linkLabel),
    addLink
  );
  fields.append(linksTitle, linkList, linkForm);

  form.append(title, empty, fields);
  host.replaceChildren(form);

  // ---- writing -----------------------------------------------------------

  const selected = () => selection.get();

  /**
   * The selected node, or null.
   *
   * `nodeAt` rather than a truthiness test, here and everywhere else this pane reaches into
   * `nodes`: a selection can be restored from storage or arrive from another module with an id that
   * came out of an imported file, and `nodes.constructor` would answer any of them with a function.
   *
   * @param {string|null} id
   * @returns {Object|null}
   */
  const nodeOf = id => nodeAt(history.current(), id);

  // A node with no name is a blank box on the canvas, a blank row in the outline and an empty line
  // in every export, so an emptied field writes nothing at all — the rule the outline's editor and
  // the canvas's inline editor both keep. The name comes back on the way out of the field, below.
  const writeText = debounce(WRITE_DEBOUNCE_MS, (id, value) => {
    if (value.trim() !== '' && nodeOf(id)) {
      history.apply('setText', { id, text: value });
    }
  });
  const writeNotes = debounce(WRITE_DEBOUNCE_MS, (id, value) => {
    if (nodeOf(id)) {
      history.apply('setNotes', { id, notes: value });
    }
  });
  const writeSymbol = debounce(WRITE_DEBOUNCE_MS, (id, value) => {
    if (nodeOf(id)) {
      history.apply('setSymbol', { id, symbol: value === '' ? null : value });
    }
  });
  const writeSource = debounce(WRITE_DEBOUNCE_MS, (id, url, quote) => {
    const node = nodeOf(id);
    if (!node) {
      return;
    }
    // The title is captured when a highlight creates the node; editing the URL must not lose it.
    const existingTitle = node.source && node.source.title ? node.source.title : '';
    const source = url === '' && quote === '' ? null : { url, quote, title: existingTitle };
    history.apply('setSource', { id, source });
  });

  const onInput = (element, write) => {
    const handler = () => {
      const id = selected();
      if (id) {
        write(id, element.value);
      }
    };
    element.addEventListener('input', handler);
    cleanups.push(() => element.removeEventListener('input', handler));
  };

  onInput(text, writeText);
  onInput(notes, writeNotes);
  onInput(symbol, writeSymbol);

  /**
   * Put the node's name back when the student leaves the Text field empty.
   *
   * Nothing was written while it was empty, so the map is untouched; what has to be repaired is the
   * field, which otherwise sits there blank and disagreeing with the canvas beside it. Said in the
   * same words the canvas's inline editor uses, because it is the same rule.
   */
  const keepName = () => {
    const id = selected();
    const node = id ? nodeOf(id) : null;
    if (!node || text.value.trim() !== '') {
      return;
    }
    writeText.cancel();
    text.value = node.text;
    // A node the outline has just made and not yet named has no name to keep.
    if (node.text.trim() !== '') {
      announce(keptNameSentence(node.text));
    }
  };

  const onTextKeydown = event => {
    if (event.key === 'Enter' && text.value.trim() === '') {
      // A newline is not a name, and this is the one keystroke that means "I am done here".
      event.preventDefault();
      keepName();
    }
  };
  text.addEventListener('blur', keepName);
  text.addEventListener('keydown', onTextKeydown);
  cleanups.push(() => {
    text.removeEventListener('blur', keepName);
    text.removeEventListener('keydown', onTextKeydown);
  });

  const onSourceInput = () => {
    const id = selected();
    if (id) {
      writeSource(id, sourceUrl.value.trim(), sourceQuote.value);
    }
  };
  sourceUrl.addEventListener('input', onSourceInput);
  sourceQuote.addEventListener('input', onSourceInput);
  cleanups.push(() => {
    sourceUrl.removeEventListener('input', onSourceInput);
    sourceQuote.removeEventListener('input', onSourceInput);
  });

  // Radios, checkboxes and selects bind `change` directly: the shared helper's preventDefault on
  // mousedown would cancel the flip and the native picker.
  const onColourChange = event => {
    const id = selected();
    if (!id) {
      return;
    }
    const raw = event.target.value;
    const colour = raw === '' ? null : Number(raw);
    history.apply('setColour', { id, colour });
    announce(
      colour === null ? 'Branch colour inherited' : `Branch colour ${BRANCH_COLOURS[colour].name}`
    );
  };
  for (const radio of colourRadios) {
    radio.addEventListener('change', onColourChange);
    cleanups.push(() => radio.removeEventListener('change', onColourChange));
  }

  const onDoneChange = () => {
    const id = selected();
    if (!id) {
      return;
    }
    history.apply('setDone', { id, done: done.checked });
    announce(
      done.checked
        ? `Marked ${labelFor(nodeOf(id))} done`
        : `Marked ${labelFor(nodeOf(id))} not done`
    );
  };
  done.addEventListener('change', onDoneChange);
  cleanups.push(() => done.removeEventListener('change', onDoneChange));

  for (const glyph of QUICK_SYMBOLS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = glyph;
    button.setAttribute('aria-label', `Use symbol ${glyph}`);
    quickPick.appendChild(button);
    cleanups.push(
      attachAccessibleHandler(button, `Mind map symbol ${glyph}`, () => {
        const id = selected();
        if (!id) {
          return;
        }
        writeSymbol.cancel();
        symbol.value = glyph;
        history.apply('setSymbol', { id, symbol: glyph });
        announce(`Symbol ${glyph}`);
      })
    );
  }

  cleanups.push(
    attachAccessibleHandler(clearSymbol, 'Mind map clear symbol', () => {
      const id = selected();
      if (!id) {
        return;
      }
      writeSymbol.cancel();
      symbol.value = '';
      history.apply('setSymbol', { id, symbol: null });
      announce('Symbol cleared');
    })
  );

  cleanups.push(
    attachAccessibleHandler(addLink, 'Mind map add cross-link', () => {
      const from = selected();
      const to = linkTarget.value;
      if (!from || !to) {
        return;
      }
      try {
        history.apply('addLink', { from, to, label: linkLabel.value.trim() });
        announce(`Linked ${labelFor(nodeOf(from))} to ${labelFor(nodeOf(to))}`);
        linkLabel.value = '';
      } catch (error) {
        // A second link between the same pair is a DUPLICATE_ID, not a crash.
        announce(error.message);
      }
    })
  );

  // ---- moving the node ---------------------------------------------------

  /**
   * Why the selected node cannot be moved, or '' when it can.
   *
   * @param {Object} map
   * @param {string|null} id
   * @returns {string}
   */
  function moveReason(map, id) {
    if (!nodeAt(map, id)) {
      return 'Select a node first.';
    }
    if (id === map.rootId) {
      return 'The centre of the map cannot be moved. Move one of its branches instead.';
    }
    return '';
  }

  /**
   * A node named by where it is, so two branches carrying the same word can be told apart. The
   * ancestors are listed nearest first, the way a student would say it: "Evidence, under Argument".
   *
   * @param {Object} map
   * @param {string} id
   * @returns {string}
   */
  function pathLabel(map, id) {
    const ancestors = pathTo(map, id)
      .slice(0, -1)
      .reverse()
      .map(ancestorId => labelFor(nodeAt(map, ancestorId)));
    const self = labelFor(nodeAt(map, id));
    return ancestors.length === 0 ? self : `${self} (under ${ancestors.join(', ')})`;
  }

  /**
   * Every node the selected one could hang from: the whole map in outline order, less the node
   * itself and everything under it — which is the same refusal `moveNode` makes with CYCLE, said
   * before the student can ask for it rather than after.
   *
   * @param {Object} map
   * @param {string} id
   * @returns {Array<{id: string, label: string}>}
   */
  function moveCandidates(map, id) {
    const banned = new Set(subtreeIds(map, id));
    const out = [];
    walk(map, node => {
      if (!banned.has(node.id)) {
        out.push({ id: node.id, label: pathLabel(map, node.id) });
      }
    });
    return out;
  }

  /** Say how many places are left after the filter, once the typing has settled. */
  const sayMoveMatches = debounce(WRITE_DEBOUNCE_MS, () => {
    const term = moveFilter.value.trim();
    const total = moveParent.options.length;
    const places = total === 1 ? 'place' : 'places';
    if (term === '') {
      announce(`${total} ${places} to move it to.`);
      return;
    }
    announce(
      total === 0
        ? `No place matches "${term}".`
        : `${total} ${places} ${total === 1 ? 'matches' : 'match'} "${term}".`
    );
  });

  /**
   * Fill the parent picker, narrowed by whatever is in the filter box.
   *
   * The node's own parent is what the list starts on, so the control is also how a student reorders
   * a node among the siblings it already has — the other thing a drag does.
   */
  function renderMoveParents(map, id, force) {
    const candidates = moveCandidates(map, id);
    const term = moveFilter.value.trim().toLowerCase();
    const shown =
      term === '' ? candidates : candidates.filter(one => one.label.toLowerCase().includes(term));
    const signature = JSON.stringify(shown);
    if (!force && signature === moveParent.dataset.signature) {
      return;
    }
    moveParent.dataset.signature = signature;

    const previous = moveParent.value;
    moveParent.replaceChildren();
    for (const candidate of shown) {
      const option = document.createElement('option');
      option.value = candidate.id;
      option.textContent = candidate.label;
      moveParent.appendChild(option);
    }
    const own = nodeAt(map, id).parentId;
    if (shown.some(one => one.id === previous)) {
      moveParent.value = previous;
    } else if (shown.some(one => one.id === own)) {
      moveParent.value = own;
    }
  }

  /**
   * Fill the place picker from the chosen parent's children.
   *
   * First and Last, then every child by name under Before and under After. The two groups are
   * `optgroup`s so that "Counterpoint" appearing twice reads as the two sides of one sibling rather
   * than as a list with a duplicate in it.
   */
  function renderMovePlaces(map, id, force) {
    const parent = nodeAt(map, moveParent.value);
    const children = parent ? parent.children.filter(childId => childId !== id) : [];
    const signature = JSON.stringify([moveParent.value, children]);
    if (!force && signature === movePlace.dataset.signature) {
      return;
    }
    movePlace.dataset.signature = signature;

    const previous = movePlace.value;
    movePlace.replaceChildren();
    for (const [value, label] of [
      ['first', 'First'],
      ['last', 'Last'],
    ]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      movePlace.appendChild(option);
    }
    for (const side of ['before', 'after']) {
      if (children.length === 0) {
        continue;
      }
      const group = document.createElement('optgroup');
      group.label = side === 'before' ? 'Before' : 'After';
      for (const childId of children) {
        const option = document.createElement('option');
        option.value = `${side}:${childId}`;
        option.textContent = labelFor(nodeAt(map, childId));
        group.appendChild(option);
      }
      movePlace.appendChild(group);
    }
    const values = [...movePlace.options].map(option => option.value);
    movePlace.value = values.includes(previous) ? previous : 'last';
  }

  /** Move the selected node where the two pickers say, as one undo step. */
  function applyMove() {
    const id = selected();
    const map = history.current();
    const reason = moveReason(map, id);
    if (reason !== '') {
      announce(reason);
      return;
    }
    const parent = nodeAt(map, moveParent.value);
    if (!parent) {
      announce('Choose a new parent first.');
      return;
    }
    const parentId = parent.id;
    const [side, siblingId] = movePlace.value.split(':');
    const index =
      side === 'first'
        ? 0
        : side === 'last'
          ? parent.children.length
          : siblingIndex(map, { id, parentId, siblingId, after: side === 'after' });

    // Moving into a shut branch and opening it is one thing the student did, so it costs one Ctrl+Z.
    const steps = [{ op: 'moveNode', args: { id, newParentId: parentId, index } }];
    if (parent.collapsed) {
      steps.push({ op: 'toggleCollapsed', args: { id: parentId } });
    }
    const after = history.applyBatch(steps, { name: 'moveNode' });
    if (after === map) {
      announce(`'${labelFor(nodeAt(map, id))}' is already there.`);
      return;
    }

    const where = side === 'before' || side === 'after' ? side : 'into';
    announce(
      movedSentence({
        text: labelFor(nodeAt(map, id)),
        where,
        targetText: labelFor(nodeAt(map, where === 'into' ? parentId : siblingId)),
        expanded: parent.collapsed ? labelFor(parent) : null,
      })
    );
    // The node stays selected; it is usually somewhere the student cannot see from here.
    reveal(id);
    // The pointer press never focused the button (the shared helper prevents it), so both routes in
    // leave the student in the same place: on the control they just used.
    moveButton.focus();
  }

  const onMoveFilter = () => {
    const id = selected();
    const map = history.current();
    if (!nodeAt(map, id)) {
      return;
    }
    renderMoveParents(map, id, true);
    renderMovePlaces(map, id, true);
    sayMoveMatches();
  };
  moveFilter.addEventListener('input', onMoveFilter);
  cleanups.push(() => moveFilter.removeEventListener('input', onMoveFilter));

  // A select binds `change` directly: the shared helper's preventDefault on mousedown would cancel
  // the native picker.
  const onMoveParentChange = () => {
    const id = selected();
    const map = history.current();
    if (nodeAt(map, id)) {
      renderMovePlaces(map, id, true);
    }
  };
  moveParent.addEventListener('change', onMoveParentChange);
  cleanups.push(() => moveParent.removeEventListener('change', onMoveParentChange));

  cleanups.push(attachAccessibleHandler(moveButton, 'Mind map move node', applyMove));

  // ---- the citation library ----------------------------------------------

  /** Citations as the library holds them, by id, once they have been read. */
  let citations = new Map();

  /** The style the student picked in the citation library; the in-text form follows it. */
  let citationStyle = 'harvard';

  /** Set when the library could not be read, so the row can say so instead of looking empty. */
  let citationsUnavailable = false;

  const citationNone = document.createElement('option');
  citationNone.value = '';
  citationNone.textContent = 'No citation';
  citationSelect.appendChild(citationNone);

  /**
   * Read the library once. The store lives in an offscreen document that may not be up yet, and a
   * node's citation link is a nicety — a failure here must cost the student nothing but this row.
   */
  async function loadCitations() {
    try {
      const stored = await chrome.storage.local.get('citationStyle');
      if (stored && typeof stored.citationStyle === 'string') {
        citationStyle = stored.citationStyle;
      }
    } catch {
      // The default style still formats.
    }
    try {
      const all = await CitationStorageRPC.getAll();
      citations = new Map((Array.isArray(all) ? all : []).map(entry => [entry.id, entry]));
    } catch {
      citationsUnavailable = true;
      render();
      return;
    }
    for (const citation of citations.values()) {
      const option = document.createElement('option');
      option.value = citation.id;
      option.textContent = citationLabel(citation);
      citationSelect.appendChild(option);
    }
    render();
  }

  const onCitationChange = () => {
    const id = selected();
    if (!id) {
      return;
    }
    const citationId = citationSelect.value === '' ? null : citationSelect.value;
    history.apply('setCitation', { id, citationId });
    announce(
      citationId === null
        ? 'Citation link cleared'
        : `Linked to ${citationLabel(citations.get(citationId) || {})}`
    );
  };
  citationSelect.addEventListener('change', onCitationChange);
  cleanups.push(() => citationSelect.removeEventListener('change', onCitationChange));

  cleanups.push(
    attachAccessibleHandler(clearCitation, 'Mind map clear citation', () => {
      const id = selected();
      if (!id) {
        return;
      }
      history.apply('setCitation', { id, citationId: null });
      announce('Citation link cleared');
    })
  );

  // Nothing here is submitted anywhere; writes are live. Enter in a field must not reload the page.
  const onSubmit = event => event.preventDefault();
  form.addEventListener('submit', onSubmit);
  cleanups.push(() => form.removeEventListener('submit', onSubmit));

  // ---- rendering ---------------------------------------------------------

  /** Only write into a control the student is not in the middle of using. */
  const setValue = (element, value, force) => {
    if ((force || document.activeElement !== element) && element.value !== value) {
      element.value = value;
    }
  };

  function renderLinks(map, id) {
    for (const cleanup of linkCleanups.splice(0)) {
      cleanup();
    }
    linkList.replaceChildren();

    const outgoing = map.links.filter(link => link.from === id);
    if (outgoing.length === 0) {
      const item = document.createElement('li');
      item.textContent = 'No cross-links from this node';
      linkList.appendChild(item);
      return;
    }

    for (const link of outgoing) {
      const item = document.createElement('li');
      item.className = 'mm-inspector__link';
      const description = document.createElement('span');
      // A cross-link's other end is written in the file an import came from.
      const target = labelFor(nodeAt(map, link.to));
      description.textContent = link.label ? `${target} — ${link.label}` : target;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove cross-link to ${target}`);
      item.append(description, remove);
      linkList.appendChild(item);
      linkCleanups.push(
        attachAccessibleHandler(remove, `Mind map remove link ${link.id}`, () => {
          history.apply('removeLink', { id: link.id });
          announce(`Removed the cross-link to ${target}`);
        })
      );
    }
  }

  function renderTargets(map, id) {
    // Outline order, collapsed nodes included: a link may point anywhere in the map, and a list in
    // the order the student reads the outline is the one they can find a node in.
    const candidates = [];
    walk(map, (node, _depth, parent) => {
      if (node.id !== id) {
        // Two branches often carry the same word; the parent is what tells them apart.
        candidates.push({
          id: node.id,
          label: parent ? `${labelFor(node)} (under ${labelFor(parent)})` : labelFor(node),
        });
      }
    });

    const signature = JSON.stringify(candidates);
    if (signature === linkTarget.dataset.signature) {
      return;
    }
    linkTarget.dataset.signature = signature;

    const previous = linkTarget.value;
    linkTarget.replaceChildren();
    for (const candidate of candidates) {
      const option = document.createElement('option');
      option.value = candidate.id;
      option.textContent = candidate.label;
      linkTarget.appendChild(option);
    }
    if (candidates.some(candidate => candidate.id === previous)) {
      linkTarget.value = previous;
    }
  }

  /** The picker and the short reference for one node's citation link. */
  function renderCitation(node) {
    citationSelect.disabled = citationsUnavailable;
    if (document.activeElement !== citationSelect) {
      citationSelect.value =
        node.citationId && citations.has(node.citationId) ? node.citationId : '';
    }

    if (citationsUnavailable) {
      citationRef.textContent = 'Citation library unavailable';
      return;
    }
    if (!node.citationId) {
      citationRef.textContent = '';
      return;
    }
    const citation = citations.get(node.citationId);
    if (!citation) {
      // The citation was deleted after the node was linked to it. Saying so beats a blank row.
      citationRef.textContent = 'Citation no longer in your library';
      return;
    }
    try {
      citationRef.textContent = formatInText(citation, citationStyle);
    } catch {
      citationRef.textContent = citationLabel(citation);
    }
  }

  let renderedId = null;

  function render() {
    const map = history.current();
    const id = selected();
    const node = nodeOf(id);
    // A new node means the fields must show it whatever happens to have focus.
    const force = id !== renderedId;
    renderedId = id;

    fields.disabled = !node;
    empty.hidden = Boolean(node);

    // Said whether or not there is a node, because "Select a node first" is one of the reasons.
    const reason = moveReason(map, id);
    moveWhy.textContent = reason;
    moveButton.setAttribute('aria-disabled', String(reason !== ''));

    if (!node) {
      moveParent.replaceChildren();
      movePlace.replaceChildren();
      delete moveParent.dataset.signature;
      delete movePlace.dataset.signature;
      setValue(text, '', true);
      setValue(notes, '', true);
      setValue(symbol, '', true);
      setValue(sourceUrl, '', true);
      setValue(sourceQuote, '', true);
      done.checked = false;
      sourceLink.hidden = true;
      citationSelect.value = '';
      citationRef.textContent = '';
      linkList.replaceChildren();
      return;
    }

    setValue(text, node.text, force);
    setValue(notes, node.notes, force);
    setValue(symbol, node.symbol || '', force);
    setValue(sourceUrl, (node.source && node.source.url) || '', force);
    setValue(sourceQuote, (node.source && node.source.quote) || '', force);

    if (document.activeElement !== done) {
      done.checked = node.done;
    }

    const wanted = node.colour === null || node.colour === undefined ? '' : String(node.colour);
    if (force || !colourRadios.includes(document.activeElement)) {
      for (const radio of colourRadios) {
        radio.checked = radio.value === wanted;
      }
    }

    renderCitation(node);

    const url = (node.source && node.source.url) || '';
    sourceLink.hidden = url === '';
    if (url !== '') {
      sourceLink.href = url;
    }

    // Rebuilding the list would take focus off a Remove button mid-press.
    if (force || !linkList.contains(document.activeElement)) {
      renderLinks(map, id);
    }
    if (document.activeElement !== linkTarget) {
      renderTargets(map, id);
    }

    // Rebuilding a picker under the student's hand would throw away a half-chosen place, and the
    // filter box is theirs to hold; a new node means the lists must show it whatever has focus.
    if (force || (document.activeElement !== moveFilter && document.activeElement !== moveParent)) {
      renderMoveParents(map, id, force);
    }
    if (force || document.activeElement !== movePlace) {
      renderMovePlaces(map, id, force);
    }
  }

  const unsubscribeHistory = history.subscribe(() => render());
  const unsubscribeSelection = selection.subscribe(() => render());
  render();
  loadCitations();

  return {
    /**
     * Put the keyboard on "Move to…", for the page's Alt+M. A node that cannot be moved says why on
     * the way, so a student who pressed the key hears the reason rather than meeting a dead list.
     */
    focusMoveTo() {
      const reason = moveReason(history.current(), selected());
      if (reason !== '') {
        announce(reason);
      }
      moveFilter.focus();
      moveFilter.select();
    },

    destroy() {
      unsubscribeHistory();
      unsubscribeSelection();
      writeText.cancel();
      writeNotes.cancel();
      writeSymbol.cancel();
      writeSource.cancel();
      sayMoveMatches.cancel();
      for (const cleanup of [...cleanups, ...linkCleanups]) {
        cleanup();
      }
      form.remove();
    },
  };
}
