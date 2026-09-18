/**
 * The outline pane — the canonical mind map editor.
 *
 * ADR 0001: a node graph is the hardest thing in an interface to operate without a pointer or a
 * screen, and the usual answer — a canvas with an ARIA layer bolted on — drifts until the
 * non-visual path is a second, worse product. So the outline is the real editor and the canvas is a
 * rendering of the same history. Everything the pointer can do here, the keyboard can do.
 *
 * That makes three things non-negotiable:
 *
 *   1. Real WAI-ARIA `tree` semantics — level, position, set size, expanded state, one tab stop
 *      that roves with focus — rather than a list of divs that merely looks like a tree.
 *   2. Every structural change says what it did, including how to undo a deletion. A student who
 *      cannot see the canvas has no other way to know a branch moved.
 *   3. Colour, "done" and "has a source" are all carried as text as well as as a glyph, so nothing
 *      is signalled by colour alone (WCAG 2.2 SC 1.4.1).
 *
 * Re-rendering the whole tree on every change is deliberate for v1: the alternative is a diffing
 * layer that can drift from the model, which is exactly the failure the ADR is written against.
 * Focus and any half-typed edit are carried across the rebuild, which is what actually matters.
 */

import { attachInteractiveHandler } from '../../utils/event-handlers.js';
import { colourOf } from '../../features/mindMap/core/palette.js';
import { subtreeIds, visibleOrder } from '../../features/mindMap/core/map-ops.js';

/** @param {number} count @returns {string} "1 child" / "2 children" */
const childWord = count => (count === 1 ? '1 child' : `${count} children`);

/**
 * Mount the outline editor.
 *
 * @param {HTMLElement} host - element the pane fills.
 * @param {Object} options
 * @param {Object} options.history - a createHistory instance shared with the canvas.
 * @param {Object} options.selection - the shared selection store.
 * @param {(text: string) => void} options.announce - writes into the page's live region.
 * @param {() => string} [options.newId] - id source for new nodes; core never calls crypto.
 * @returns {{ destroy: () => void }}
 */
export function mountOutlinePane(host, { history, selection, announce, newId } = {}) {
  const doc = host.ownerDocument;
  const makeId = newId || (() => crypto.randomUUID());

  const pane = doc.createElement('div');
  pane.className = 'assist-mm-outline';

  const tree = doc.createElement('div');
  tree.className = 'assist-mm-tree';
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', 'Mind map outline');
  tree.setAttribute('aria-describedby', 'assist-mm-outline-hint');

  // Also the place focus goes when the student presses Escape. It sits AFTER the tree, so Tab from
  // here leaves the pane rather than falling straight back into the row that was just left — which
  // is what keeps Tab-to-indent from being a keyboard trap (SC 2.1.2).
  const hint = doc.createElement('p');
  hint.className = 'assist-mm-outline__hint';
  hint.id = 'assist-mm-outline-hint';
  hint.tabIndex = -1;
  hint.textContent =
    'Arrow keys move. Enter adds a node, F2 renames it, and Tab indents the node the arrows are ' +
    'on. Escape leaves the outline.';

  pane.append(tree, hint);
  host.appendChild(pane);

  /** The row that holds the tree's single tab stop. */
  let focusedId = history.current().rootId;

  /**
   * `{ id, original, caret, created, from }` while a node's text is being typed, otherwise null.
   * `created` marks a node this edit brought into being, and `from` is the row the student was on
   * when they asked for it — where they go back to if they change their mind.
   */
  let editing = null;

  /** True while render() is rebuilding, so a blur caused by the rebuild is not a commit. */
  let rendering = false;

  /** True while this pane is writing text, so its own history change does not restart the input. */
  let suppressRender = false;

  /** Row handlers, torn down and rebuilt with the rows they belong to. */
  let rowCleanups = [];

  // Scanned rather than selected: node ids come from imported files as well as from crypto, so
  // they cannot be pasted into a selector without escaping, and the tree is small.
  const rowFor = id => {
    for (const item of tree.querySelectorAll('[role="treeitem"]')) {
      if (item.dataset.id === id) {
        return item;
      }
    }
    return null;
  };

  const editorInput = () => tree.querySelector('.assist-mm-row__edit');

  /**
   * Build one treeitem and, below it, the group holding its children.
   * @param {Object} map
   * @param {string} id
   * @param {number} level - 1-based, for aria-level
   * @param {number} position - 1-based, for aria-posinset
   * @param {number} setSize - siblings including this one
   * @returns {HTMLElement}
   */
  function buildItem(map, id, level, position, setSize) {
    const node = map.nodes[id];
    const item = doc.createElement('div');
    item.className = 'assist-mm-item';
    item.dataset.id = id;
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(level));
    item.setAttribute('aria-posinset', String(position));
    item.setAttribute('aria-setsize', String(setSize));
    item.setAttribute('aria-selected', String(selection.get() === id));
    item.tabIndex = id === focusedId ? 0 : -1;
    if (node.children.length > 0) {
      item.setAttribute('aria-expanded', String(!node.collapsed));
    }

    const row = doc.createElement('span');
    row.className = 'assist-mm-row';
    row.style.setProperty('--assist-mm-level', String(level));

    const colour = colourOf(map, id);
    const swatch = doc.createElement('span');
    swatch.className = 'assist-mm-row__swatch';
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.background = colour.fill;
    row.appendChild(swatch);

    if (node.symbol) {
      const symbol = doc.createElement('span');
      symbol.className = 'assist-mm-row__symbol';
      symbol.textContent = node.symbol;
      row.appendChild(symbol);
    }

    if (editing && editing.id === id) {
      const input = doc.createElement('input');
      input.type = 'text';
      input.className = 'assist-mm-row__edit';
      input.dataset.testid = 'outline-row-edit';
      input.value = node.text;
      input.setAttribute('aria-label', 'Node text');
      row.appendChild(input);
    } else {
      const text = doc.createElement('span');
      text.className = 'assist-mm-row__text';
      text.dataset.testid = 'outline-row-text';
      text.textContent = node.text;
      row.appendChild(text);

      // A pointer click focuses the row; clicking the row that already has focus starts the edit,
      // the way an outliner renames. Bound per row rather than delegated from the tree, because a
      // delegated handler cancels the mousedown that places the caret inside the editor below.
      rowCleanups.push(
        attachInteractiveHandler(
          row,
          'Outline row',
          () => {
            if (editing) {
              leaveEdit();
            }
            if (id === focusedId && tree.contains(doc.activeElement)) {
              startEdit(id);
              return;
            }
            armStructure();
            focusNode(id);
          },
          { enableVisualFeedback: false, enableLogging: false }
        )
      );
    }

    const colourName = doc.createElement('span');
    colourName.className = 'assist-mm-row__colour-name assist-mm-visually-hidden';
    colourName.textContent = colour.name;
    row.appendChild(colourName);

    if (node.done) {
      const tick = doc.createElement('span');
      tick.className = 'assist-mm-row__done';
      tick.setAttribute('aria-hidden', 'true');
      tick.textContent = '✓';
      const done = doc.createElement('span');
      done.className = 'assist-mm-visually-hidden';
      done.textContent = 'done';
      row.append(tick, done);
    }

    if (node.source) {
      const link = doc.createElement('span');
      link.className = 'assist-mm-row__source';
      link.setAttribute('aria-hidden', 'true');
      link.textContent = '🔗';
      const label = doc.createElement('span');
      label.className = 'assist-mm-visually-hidden';
      label.textContent = 'has a source';
      row.append(link, label);
    }

    if (node.collapsed && node.children.length > 0) {
      const hidden = subtreeIds(map, id).length - 1;
      const count = doc.createElement('span');
      count.className = 'assist-mm-row__count';
      count.setAttribute('aria-hidden', 'true');
      count.textContent = String(hidden);
      const label = doc.createElement('span');
      label.className = 'assist-mm-visually-hidden';
      label.textContent = `${childWord(hidden)} hidden`;
      row.append(count, label);
    }

    item.appendChild(row);

    if (node.children.length > 0 && !node.collapsed) {
      const group = doc.createElement('div');
      group.setAttribute('role', 'group');
      group.className = 'assist-mm-group';
      node.children.forEach((childId, at) => {
        group.appendChild(buildItem(map, childId, level + 1, at + 1, node.children.length));
      });
      item.appendChild(group);
    }

    return item;
  }

  /** Rebuild the tree, carrying focus and any half-typed edit across. */
  function render() {
    const map = history.current();
    const hadFocus = tree.contains(doc.activeElement);
    const liveInput = editorInput();
    if (editing && liveInput) {
      editing.caret = liveInput.selectionStart;
    }
    // An edit survives a rebuild, but only while the row it belongs to is still on screen. The
    // node can go two ways: deleted, or hidden because an ancestor collapsed over it (from the
    // canvas, the inspector or an undo). Either way there is no row left to put the input in.
    if (editing && !visibleOrder(map).includes(editing.id)) {
      editing = null;
    }
    if (!map.nodes[focusedId] || !visibleOrder(map).includes(focusedId)) {
      focusedId = map.rootId;
    }

    rendering = true;
    for (const cleanup of rowCleanups) {
      cleanup();
    }
    rowCleanups = [];
    tree.textContent = '';
    tree.appendChild(buildItem(map, map.rootId, 1, 1, 1));

    if (editing) {
      const input = editorInput();
      input.addEventListener('input', onEditInput);
      input.addEventListener('keydown', onEditKeyDown);
      input.addEventListener('blur', onEditBlur);
      input.focus();
      const caret = editing.caret === null ? input.value.length : editing.caret;
      input.setSelectionRange(caret, caret);
    } else if (hadFocus) {
      rowFor(focusedId)?.focus();
    }
    rendering = false;
  }

  /** Update the tab stop and the selected flag without rebuilding the tree. */
  function refreshFlags() {
    for (const item of tree.querySelectorAll('[role="treeitem"]')) {
      item.tabIndex = item.dataset.id === focusedId ? 0 : -1;
      item.setAttribute('aria-selected', String(item.dataset.id === selection.get()));
    }
  }

  /**
   * Write a node's text without restarting the editor: the input the student is typing into is
   * already showing the new text, so the rebuild this change would otherwise cause is skipped.
   * @param {string} id @param {string} text
   */
  function applyText(id, text) {
    suppressRender = true;
    try {
      history.apply('setText', { id, text });
    } finally {
      suppressRender = false;
    }
  }

  /** @param {string} id @param {string} [seed] - a character typed to start the edit. */
  function startEdit(id, seed) {
    const node = history.current().nodes[id];
    if (!node) {
      return;
    }
    focusedId = id;
    editing = { id, original: node.text, caret: null };
    if (seed !== undefined) {
      editing.caret = seed.length;
      applyText(id, seed);
    }
    render();
  }

  /**
   * Finish the edit, keeping what was typed. The text is already in the history — it was applied
   * as the student typed — so this only takes the input away and puts the row back.
   */
  function commitEdit() {
    if (!editing) {
      return;
    }
    editing = null;
    render();
  }

  /** @returns {boolean} true when the edit is on a node it created that still has no name. */
  function isUnnamedNew() {
    if (!editing || !editing.created) {
      return false;
    }
    const node = history.current().nodes[editing.id];
    return Boolean(node) && node.text.trim() === '';
  }

  /**
   * Throw away a node this edit created, along with the step that created it.
   *
   * Stepping back through the history rather than applying `removeNode` is the point: a removal
   * would be an undo step of its own, and the first Ctrl+Z after it would put the empty node the
   * student had just discarded straight back on the map. Everything between the creation and now
   * is this node's own typing, so walking back to before it costs nothing else.
   */
  function discardNew() {
    const { id, from } = editing;
    editing = null;
    const map = history.current();
    focusedId = map.nodes[from] ? from : map.rootId;

    suppressRender = true;
    try {
      while (history.current().nodes[id] && history.canUndo()) {
        history.undo();
      }
    } finally {
      suppressRender = false;
    }

    render();
    selectFocused(focusedId);
    announce('New node discarded');
  }

  /**
   * Leave the edit for something else on the page: a press on another row, or the keyboard going
   * anywhere at all. What was typed is kept — except on a node this edit created and the student
   * never named, which has no reason to stay on the map.
   */
  function leaveEdit() {
    if (isUnnamedNew()) {
      discardNew();
      return;
    }
    commitEdit();
  }

  /** Finish the edit, putting the text back as it was. */
  function cancelEdit() {
    if (!editing) {
      return;
    }
    // A node this edit made has nothing to go back to: putting its text back as it was leaves the
    // empty node the student pressed Escape to be rid of.
    if (editing.created) {
      discardNew();
      return;
    }
    const { id, original } = editing;
    editing = null;
    focusedId = id;
    const node = history.current().nodes[id];
    if (node && node.text !== original) {
      applyText(id, original);
    }
    render();
  }

  /**
   * Tab means two different things depending on how focus got here.
   *
   * Inside the tree it indents the node — the outliner gesture the whole pane is built around.
   * Arriving at the tree, it means "move on", and claiming it there would be a keyboard trap and,
   * worse, a silent edit: Escape parks focus on the hint after the tree, and Shift+Tab from the
   * hint passes back through the roving row on its way out. Without this flag that second
   * Shift+Tab outdented whatever the student had last been reading.
   *
   * So the tree only treats Tab as indent once the student has demonstrably started working in
   * it — an arrow, Enter, F2, a typed character, or a press on a row. Leaving the tree clears it.
   */
  const armStructure = () => {
    tree.dataset.editingStructure = 'true';
  };

  const disarmStructure = () => {
    delete tree.dataset.editingStructure;
  };

  /** @param {string} id */
  function focusNode(id) {
    focusedId = id;
    rowFor(id)?.focus();
  }

  /**
   * Select a node after a change that moved focus, without a second rebuild.
   * @param {string} id
   */
  function selectFocused(id) {
    selection.set(id, { source: 'outline' });
    refreshFlags();
  }

  /** @param {number} delta @param {string} id */
  function step(delta, id) {
    const order = visibleOrder(history.current());
    const at = order.indexOf(id) + delta;
    if (at >= 0 && at < order.length) {
      focusNode(order[at]);
    }
  }

  /** @param {string} id */
  function newSibling(id) {
    const map = history.current();
    const id_ = makeId();
    focusedId = id_;
    editing = { id: id_, original: '', caret: 0, created: true, from: id };
    if (id === map.rootId) {
      history.apply('addChild', { parentId: id, node: { id: id_, text: '' } });
    } else {
      history.apply('addSibling', { siblingId: id, node: { id: id_, text: '' } });
    }
    selectFocused(id_);
    announce('New node. Type to name it.');
  }

  /** @param {string} id */
  function newChild(id) {
    const map = history.current();
    if (map.nodes[id].collapsed) {
      history.apply('toggleCollapsed', { id });
    }
    const id_ = makeId();
    focusedId = id_;
    editing = { id: id_, original: '', caret: 0, created: true, from: id };
    history.apply('addChild', { parentId: id, node: { id: id_, text: '' } });
    selectFocused(id_);
    announce(`New node inside '${map.nodes[id].text}'. Type to name it.`);
  }

  /** @param {string} id */
  function removeCurrent(id) {
    const map = history.current();
    if (id === map.rootId) {
      announce('The centre of the map cannot be deleted.');
      return;
    }
    const node = map.nodes[id];
    const buried = subtreeIds(map, id).length - 1;
    const order = visibleOrder(map);
    const at = order.indexOf(id);
    const next = at > 0 ? order[at - 1] : node.parentId;

    focusedId = next;
    history.apply('removeNode', { id });
    selectFocused(next);
    announce(
      buried > 0
        ? `Deleted '${node.text}' and ${childWord(buried)}. Press Ctrl+Z to undo`
        : `Deleted '${node.text}'. Press Ctrl+Z to undo`
    );
  }

  /** @param {string} id @param {boolean} outwards */
  function reparent(id, outwards) {
    const before = history.current();
    if (id === before.rootId) {
      announce('The centre of the map cannot be moved.');
      return;
    }
    const node = before.nodes[id];
    const after = history.apply(outwards ? 'outdent' : 'indent', { id });
    if (after === before) {
      announce(
        outwards
          ? `'${node.text}' is already at the top level.`
          : `'${node.text}' is the first node here, so there is nothing to move it under.`
      );
      return;
    }
    announce(`Moved '${node.text}' under '${after.nodes[after.nodes[id].parentId].text}'`);
  }

  /** @param {string} id @param {number} delta */
  function reorder(id, delta) {
    const before = history.current();
    if (id === before.rootId) {
      announce('The centre of the map cannot be moved.');
      return;
    }
    const node = before.nodes[id];
    const after = history.apply(delta < 0 ? 'moveUp' : 'moveDown', { id });
    if (after === before) {
      announce(`'${node.text}' is already ${delta < 0 ? 'first' : 'last'} here.`);
      return;
    }
    announce(`Moved '${node.text}' ${delta < 0 ? 'up' : 'down'}`);
  }

  /** @param {string} id */
  function toggleDone(id) {
    const node = history.current().nodes[id];
    history.apply('setDone', { id, done: !node.done });
    announce(`'${node.text}' ${node.done ? 'no longer marked done' : 'marked done'}`);
  }

  /** @param {string} id @param {boolean} collapse */
  function setCollapsed(id, collapse) {
    const map = history.current();
    const node = map.nodes[id];
    const hidden = subtreeIds(map, id).length - 1;
    history.apply('toggleCollapsed', { id });
    announce(
      collapse
        ? `Collapsed '${node.text}', ${childWord(hidden)} hidden`
        : `Expanded '${node.text}', ${childWord(hidden)} shown`
    );
  }

  function onEditInput(event) {
    if (!editing) {
      return;
    }
    editing.caret = event.target.selectionStart;
    applyText(editing.id, event.target.value);
  }

  function onEditKeyDown(event) {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      const id = editing.id;
      commitEdit();
      if (!event.ctrlKey && !event.metaKey) {
        newSibling(id);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const id = editing.id;
      commitEdit();
      reparent(id, event.shiftKey);
    }
  }

  function onEditBlur() {
    if (rendering || !editing) {
      return;
    }
    leaveEdit();
  }

  function onTreeKeyDown(event) {
    if (editing) {
      return;
    }
    const item = event.target.closest?.('[role="treeitem"]');
    if (!item) {
      return;
    }
    const id = item.dataset.id;
    const map = history.current();
    const node = map.nodes[id];
    if (!node) {
      return;
    }

    // Every key the tree owns except the two that are about leaving it.
    if (event.key !== 'Tab' && event.key !== 'Escape') {
      armStructure();
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (event.altKey) {
          reorder(id, 1);
        } else {
          step(1, id);
        }
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (event.altKey) {
          reorder(id, -1);
        } else {
          step(-1, id);
        }
        return;
      case 'ArrowLeft':
        event.preventDefault();
        if (node.children.length > 0 && !node.collapsed) {
          setCollapsed(id, true);
        } else if (node.parentId) {
          focusNode(node.parentId);
        }
        return;
      case 'ArrowRight':
        event.preventDefault();
        if (node.children.length === 0) {
          return;
        }
        if (node.collapsed) {
          setCollapsed(id, false);
        } else {
          focusNode(node.children[0]);
        }
        return;
      case 'Home': {
        event.preventDefault();
        focusNode(visibleOrder(map)[0]);
        return;
      }
      case 'End': {
        event.preventDefault();
        const order = visibleOrder(map);
        focusNode(order[order.length - 1]);
        return;
      }
      case 'Enter':
        event.preventDefault();
        if (event.shiftKey) {
          newChild(id);
        } else {
          newSibling(id);
        }
        return;
      case 'Tab':
        if (tree.dataset.editingStructure !== 'true') {
          // Focus is only passing through: let it carry on out of the pane.
          return;
        }
        event.preventDefault();
        reparent(id, event.shiftKey);
        return;
      case 'Delete':
        event.preventDefault();
        removeCurrent(id);
        return;
      case ' ':
        event.preventDefault();
        toggleDone(id);
        return;
      case 'F2':
        event.preventDefault();
        startEdit(id);
        return;
      case 'Escape':
        event.preventDefault();
        disarmStructure();
        hint.focus();
        return;
      default:
        break;
    }

    // Typing on a row starts the edit with the character that was typed, the way an outliner does.
    // '?' is the exception: it is the page's shortcut for the help dialog (SC 3.2.6), and help a
    // student can only reach by first leaving the editor is help they will not find.
    if (
      event.key.length === 1 &&
      event.key !== '?' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      startEdit(id, event.key);
    }
  }

  function onFocusIn(event) {
    const item = event.target;
    if (!item.matches || !item.matches('[role="treeitem"]')) {
      return;
    }
    focusedId = item.dataset.id;
    selection.set(focusedId, { source: 'outline' });
    refreshFlags();
  }

  /**
   * @param {FocusEvent} event
   */
  function onFocusOut(event) {
    // A rebuild takes the focused row out of the document and puts a new one back; that is not the
    // student leaving.
    if (rendering || tree.contains(event.relatedTarget)) {
      return;
    }
    disarmStructure();
  }

  tree.addEventListener('keydown', onTreeKeyDown);
  tree.addEventListener('focusin', onFocusIn);
  tree.addEventListener('focusout', onFocusOut);

  const unsubscribeHistory = history.subscribe(() => {
    if (!suppressRender) {
      render();
    }
  });

  const unsubscribeSelection = selection.subscribe((id, meta) => {
    if (meta.source === 'outline') {
      return;
    }
    const map = history.current();
    if (id && map.nodes[id] && visibleOrder(map).includes(id)) {
      const hadFocus = tree.contains(doc.activeElement);
      focusedId = id;
      refreshFlags();
      if (hadFocus) {
        rowFor(id)?.focus();
      }
      return;
    }
    refreshFlags();
  });

  render();

  return {
    /** Remove the pane and every listener it added. */
    destroy() {
      unsubscribeHistory();
      unsubscribeSelection();
      for (const cleanup of rowCleanups) {
        cleanup();
      }
      rowCleanups = [];
      tree.removeEventListener('keydown', onTreeKeyDown);
      tree.removeEventListener('focusin', onFocusIn);
      tree.removeEventListener('focusout', onFocusOut);
      pane.remove();
    },
  };
}
