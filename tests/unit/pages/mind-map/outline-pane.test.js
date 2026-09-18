/**
 * @jest-environment jsdom
 *
 * The outline is the editor (ADR 0001), so these tests are the accessibility contract rather than a
 * convenience: the tree carries real WAI-ARIA semantics, every structural key works without a
 * pointer, and every structural change says out loud what it did.
 */

import { createMap, createNode } from '../../../../src/features/mindMap/core/map-model.js';
import { addChild } from '../../../../src/features/mindMap/core/map-ops.js';
import { createHistory } from '../../../../src/features/mindMap/core/history.js';
import { createSelection } from '../../../../src/pages/mind-map/selection.js';
import { mountOutlinePane } from '../../../../src/pages/mind-map/outline-pane.js';

/**
 * Root "Essay"
 *   Introduction
 *   Argument one
 *     Point
 *     Evidence
 *   Conclusion
 * @returns {Object} the map under test
 */
function sampleMap() {
  let map = createMap({ id: 'm1', title: 'Essay', rootId: 'root', rootText: 'Essay' });
  map = addChild(map, { parentId: 'root', node: createNode({ id: 'intro', text: 'Introduction' }) });
  map = addChild(map, { parentId: 'root', node: createNode({ id: 'arg', text: 'Argument one' }) });
  map = addChild(map, { parentId: 'arg', node: createNode({ id: 'point', text: 'Point' }) });
  map = addChild(map, { parentId: 'arg', node: createNode({ id: 'evidence', text: 'Evidence' }) });
  map = addChild(map, { parentId: 'root', node: createNode({ id: 'conc', text: 'Conclusion' }) });
  return map;
}

let host;
let history;
let selection;
let announce;
let pane;
let made;

function mount(map = sampleMap()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  history = createHistory(map);
  selection = createSelection();
  announce = jest.fn();
  made = 0;
  pane = mountOutlinePane(host, {
    history,
    selection,
    announce,
    newId: () => `new-${++made}`
  });
  return pane;
}

/** @param {string} id @returns {HTMLElement} the treeitem for a node id */
const item = id => host.querySelector(`[role="treeitem"][data-id="${id}"]`);

/** @returns {string[]} node ids of the rows on screen, in outline order */
const rows = () => [...host.querySelectorAll('[role="treeitem"]')].map(el => el.dataset.id);

/** @param {string} id @returns {string} the visible label of a row */
const labelOf = id => item(id).querySelector('.assist-mm-row__text').textContent;

function press(key, init = {}) {
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  );
}

const editor = () => host.querySelector('.assist-mm-row__edit');

/**
 * Reach a row the way a student does with a pointer.
 *
 * A bare `.focus()` is how focus arrives from a Tab, and Tab-to-indent is deliberately not armed
 * by that — see "Tab out of the tree" below. Pressing the row is the pointer route in, and leaves
 * the tree in the state the arrow keys would.
 *
 * @param {string} id
 */
function focusRow(id) {
  item(id)
    .querySelector('.assist-mm-row')
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

/**
 * @param {string} key
 * @param {Object} [init]
 * @returns {KeyboardEvent} the event, so a test can read whether the pane claimed it.
 */
function pressAndRead(key, init = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.activeElement.dispatchEvent(event);
  return event;
}

afterEach(() => {
  if (pane) {
    pane.destroy();
  }
  if (host) {
    host.remove();
  }
  document.body.innerHTML = '';
});

describe('tree semantics', () => {
  it('builds a tree of treeitems with level, position and set size', () => {
    mount();

    expect(host.querySelector('[role="tree"]')).not.toBeNull();
    expect(rows()).toEqual(['root', 'intro', 'arg', 'point', 'evidence', 'conc']);

    expect(item('root').getAttribute('aria-level')).toBe('1');
    expect(item('arg').getAttribute('aria-level')).toBe('2');
    expect(item('point').getAttribute('aria-level')).toBe('3');
    expect(item('arg').getAttribute('aria-posinset')).toBe('2');
    expect(item('arg').getAttribute('aria-setsize')).toBe('3');
    expect(item('point').closest('[role="group"]')).not.toBeNull();
  });

  it('marks a node with children expanded, and a leaf not at all', () => {
    mount();

    expect(item('arg').getAttribute('aria-expanded')).toBe('true');
    expect(item('point').hasAttribute('aria-expanded')).toBe(false);
  });

  it('gives exactly one row the tab stop and moves it with focus', () => {
    mount();

    const tabbable = () => rows().filter(id => item(id).tabIndex === 0);
    expect(tabbable()).toEqual(['root']);

    item('arg').focus();
    expect(tabbable()).toEqual(['arg']);
  });

  it('names the branch colour in text, never by the swatch alone', () => {
    mount();

    expect(item('root').querySelector('.assist-mm-row__colour-name').textContent).toBe('Blue');
    expect(item('root').querySelector('.assist-mm-row__swatch').getAttribute('aria-hidden')).toBe('true');
  });

  it('shows a hidden-child count on a collapsed node', () => {
    mount();
    item('arg').focus();

    press('ArrowLeft');

    expect(item('arg').getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toEqual(['root', 'intro', 'arg', 'conc']);
    expect(item('arg').querySelector('.assist-mm-row__count').textContent).toContain('2');
  });
});

describe('moving about', () => {
  it('walks the visible rows with the arrow keys', () => {
    mount();
    item('root').focus();

    press('ArrowDown');
    expect(document.activeElement).toBe(item('intro'));
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(item('point'));
    press('ArrowUp');
    expect(document.activeElement).toBe(item('arg'));
  });

  it('goes to the first and last visible row with Home and End', () => {
    mount();
    item('arg').focus();

    press('End');
    expect(document.activeElement).toBe(item('conc'));
    press('Home');
    expect(document.activeElement).toBe(item('root'));
  });

  it('collapses on Left, then moves to the parent on the next Left', () => {
    mount();
    item('arg').focus();

    press('ArrowLeft');
    expect(item('arg').getAttribute('aria-expanded')).toBe('false');

    press('ArrowLeft');
    expect(document.activeElement).toBe(item('root'));
  });

  it('expands on Right, then moves to the first child on the next Right', () => {
    mount();
    item('arg').focus();
    press('ArrowLeft');
    press('ArrowRight');
    expect(item('arg').getAttribute('aria-expanded')).toBe('true');

    press('ArrowRight');
    expect(document.activeElement).toBe(item('point'));
  });

  it('leaves the tree on Escape so Tab is never a trap', () => {
    mount();
    item('arg').focus();

    press('Escape');

    expect(host.contains(document.activeElement)).toBe(true);
    expect(document.activeElement.getAttribute('role')).not.toBe('treeitem');
  });
});

/**
 * Tab means "indent this node" inside the tree and "leave" everywhere else, and the tree has to
 * tell the two apart. Escape parks focus on the hint after the tree; Shift+Tab from there passes
 * back through the roving row on its way out, and a second Shift+Tab must carry on out rather than
 * quietly outdent the branch the student was reading (SC 2.1.2, and no change nobody asked for).
 */
describe('Tab out of the tree', () => {
  it('carries focus out instead of outdenting after Escape and back', () => {
    mount();
    item('evidence').focus();
    press('Escape');
    expect(document.activeElement).toBe(host.querySelector('.assist-mm-outline__hint'));

    // Shift+Tab from the hint puts focus back on the roving row — the browser's own move.
    item('evidence').focus();
    const before = history.current();
    const event = pressAndRead('Tab', { shiftKey: true });

    expect(history.current()).toBe(before);
    expect(rows()).toEqual(['root', 'intro', 'arg', 'point', 'evidence', 'conc']);
    // Not claimed, so focus goes where it would have gone.
    expect(event.defaultPrevented).toBe(false);
  });

  it('indents again as soon as the student moves inside the tree', () => {
    mount();
    item('evidence').focus();
    press('Escape');
    item('evidence').focus();
    pressAndRead('Tab', { shiftKey: true });

    press('ArrowUp');
    const event = pressAndRead('Tab', { shiftKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(item('point').getAttribute('aria-level')).toBe('2');
  });
});

describe('structural editing', () => {
  it('adds a sibling below on Enter and starts editing it', () => {
    mount();
    item('intro').focus();

    press('Enter');

    expect(rows()).toEqual(['root', 'intro', 'new-1', 'arg', 'point', 'evidence', 'conc']);
    expect(editor()).not.toBeNull();
    expect(document.activeElement).toBe(editor());
  });

  it('adds a child on Shift+Enter', () => {
    mount();
    item('intro').focus();

    press('Enter', { shiftKey: true });

    expect(item('new-1').getAttribute('aria-level')).toBe('3');
    expect(item('intro').getAttribute('aria-expanded')).toBe('true');
  });

  it('adds a child rather than a sibling when Enter is pressed on the root', () => {
    mount();
    item('root').focus();

    press('Enter');

    expect(item('new-1').getAttribute('aria-level')).toBe('2');
  });

  it('indents on Tab and says where the node went', () => {
    mount();
    focusRow('arg');

    press('Tab');

    expect(item('arg').getAttribute('aria-level')).toBe('3');
    expect(announce).toHaveBeenCalledWith("Moved 'Argument one' under 'Introduction'");
  });

  it('outdents on Shift+Tab', () => {
    mount();
    focusRow('point');

    press('Tab', { shiftKey: true });

    expect(item('point').getAttribute('aria-level')).toBe('2');
  });

  it('reorders with Alt and the arrow keys', () => {
    mount();
    item('arg').focus();

    press('ArrowUp', { altKey: true });

    expect(rows()).toEqual(['root', 'arg', 'point', 'evidence', 'intro', 'conc']);
    expect(document.activeElement).toBe(item('arg'));
  });

  it('deletes a node with its children, counts them, and offers the undo', () => {
    mount();
    item('arg').focus();

    press('Delete');

    expect(rows()).toEqual(['root', 'intro', 'conc']);
    expect(announce).toHaveBeenCalledWith(
      "Deleted 'Argument one' and 2 children. Press Ctrl+Z to undo"
    );
    expect(document.activeElement).toBe(item('intro'));
  });

  it('refuses to delete the root and says why', () => {
    mount();
    item('root').focus();

    press('Delete');

    expect(rows()).toContain('root');
    expect(announce).toHaveBeenCalledWith('The centre of the map cannot be deleted.');
  });

  it('ticks a node done with Space', () => {
    mount();
    item('intro').focus();

    press(' ');

    expect(history.current().nodes.intro.done).toBe(true);
    expect(item('intro').querySelector('.assist-mm-row__done')).not.toBeNull();
    expect(announce).toHaveBeenCalledWith("'Introduction' marked done");
  });
});

describe('inline text editing', () => {
  it('opens an editor on F2 with the current text', () => {
    mount();
    item('intro').focus();

    press('F2');

    expect(editor().value).toBe('Introduction');
    expect(document.activeElement).toBe(editor());
  });

  it('starts editing from a printable character, keeping that character', () => {
    mount();
    item('intro').focus();

    press('R');

    expect(editor().value).toBe('R');
  });

  it('updates the node as the student types', () => {
    mount();
    item('intro').focus();
    press('F2');

    editor().value = 'Opening';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    expect(history.current().nodes.intro.text).toBe('Opening');
  });

  it('commits and opens a new sibling on Enter', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = 'Opening';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    press('Enter');

    expect(labelOf('intro')).toBe('Opening');
    expect(rows()).toContain('new-1');
  });

  it('commits without a new sibling on Ctrl+Enter', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = 'Opening';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    press('Enter', { ctrlKey: true });

    expect(editor()).toBeNull();
    expect(labelOf('intro')).toBe('Opening');
    expect(rows()).not.toContain('new-1');
    expect(document.activeElement).toBe(item('intro'));
  });

  it('puts the old text back on Escape', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = 'Something else';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    press('Escape');

    expect(editor()).toBeNull();
    expect(history.current().nodes.intro.text).toBe('Introduction');
    expect(document.activeElement).toBe(item('intro'));
  });

  it('keeps the editor and the caret through a re-render caused by another pane', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = 'Open';
    editor().dispatchEvent(new Event('input', { bubbles: true }));
    editor().setSelectionRange(2, 2);

    history.apply('setText', { id: 'conc', text: 'Closing' });

    expect(editor()).not.toBeNull();
    expect(editor().value).toBe('Open');
    expect(editor().selectionStart).toBe(2);
    expect(document.activeElement).toBe(editor());
  });
});

/**
 * A node the student started and never named.
 *
 * Enter creates the node before the first character is typed — that is what puts the editor on
 * screen — so a student who changes their mind is holding an empty node the map will keep, the
 * canvas will draw as a blank box, and every export will carry. Escape means "I did not want
 * this", and the node has to go with the step that made it: a `removeNode` on top would leave
 * Ctrl+Z pointing straight back at the empty node they had just thrown away.
 */
describe('a node the student never named', () => {
  it('goes away on Escape, saying so and putting the student back where they were', () => {
    mount();
    item('intro').focus();
    press('Enter');
    expect(rows()).toContain('new-1');

    press('Escape');

    expect(rows()).not.toContain('new-1');
    expect(history.current().nodes['new-1']).toBeUndefined();
    expect(announce).toHaveBeenCalledWith('New node discarded');
    expect(document.activeElement).toBe(item('intro'));
  });

  it('takes its own creation with it, so undo cannot bring the empty node back', () => {
    mount();
    item('intro').focus();
    press('Enter');

    press('Escape');
    history.undo();

    expect(history.current().nodes['new-1']).toBeUndefined();
  });

  it('goes away on Escape after the student typed and cleared it again', () => {
    mount();
    item('intro').focus();
    press('Enter');
    editor().value = 'Ope';
    editor().dispatchEvent(new Event('input', { bubbles: true }));
    editor().value = '';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    press('Escape');

    expect(history.current().nodes['new-1']).toBeUndefined();
    expect(announce).toHaveBeenCalledWith('New node discarded');
  });

  it('goes away when the student leaves it empty and the editor loses focus', () => {
    mount();
    item('intro').focus();
    press('Enter');

    editor().dispatchEvent(new FocusEvent('blur'));

    expect(rows()).not.toContain('new-1');
    expect(announce).toHaveBeenCalledWith('New node discarded');
  });

  it('is kept, with what was typed, when the editor loses focus after a name', () => {
    mount();
    item('intro').focus();
    press('Enter');
    editor().value = 'Opening';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    editor().dispatchEvent(new FocusEvent('blur'));

    expect(rows()).toContain('new-1');
    expect(labelOf('new-1')).toBe('Opening');
  });

  it('goes away with the child it was, back to the node it was made inside', () => {
    mount();
    item('arg').focus();
    press('Enter', { shiftKey: true });

    press('Escape');

    expect(history.current().nodes['new-1']).toBeUndefined();
    expect(history.current().nodes.arg.children).toEqual(['point', 'evidence']);
    expect(document.activeElement).toBe(item('arg'));
  });

  it('leaves an existing node its own text when it is emptied and escaped', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = '';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    press('Escape');

    expect(rows()).toContain('intro');
    expect(history.current().nodes.intro.text).toBe('Introduction');
    expect(announce).not.toHaveBeenCalledWith('New node discarded');
  });
});

describe('an edit that goes out of view', () => {
  it('is dropped when an ancestor collapses over it', () => {
    mount();
    item('point').focus();
    press('F2');
    expect(editor()).not.toBeNull();

    // Collapsing 'arg' from the canvas or the inspector hides the row being typed into.
    history.apply('toggleCollapsed', { id: 'arg' });

    expect(editor()).toBeNull();
    expect(rows()).toEqual(['root', 'intro', 'arg', 'conc']);
  });
});

describe('the question mark', () => {
  it('is left to the page, so ? opens Help rather than renaming the node', () => {
    mount();
    item('arg').focus();

    const event = pressAndRead('?');

    expect(editor()).toBeNull();
    expect(history.current().nodes.arg.text).toBe('Argument one');
    // Not claimed and not stopped, so the page's own ? handler still sees it.
    expect(event.defaultPrevented).toBe(false);
  });

  it('still starts an edit from any other printable character', () => {
    mount();
    item('arg').focus();

    press('x');

    expect(editor().value).toBe('x');
  });
});

describe('the pointer', () => {
  const clickOn = element => {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event;
  };

  it('focuses the row that was clicked', () => {
    mount();

    clickOn(item('evidence').querySelector('.assist-mm-row'));

    expect(document.activeElement).toBe(item('evidence'));
    expect(selection.get()).toBe('evidence');
  });

  it('starts editing when the row already had focus', () => {
    mount();
    const row = () => item('intro').querySelector('.assist-mm-row');

    clickOn(row());
    clickOn(row());

    expect(editor()).not.toBeNull();
    expect(editor().value).toBe('Introduction');
  });

  it('lets the caret land inside the editor rather than cancelling the click', () => {
    mount();
    item('intro').focus();
    press('F2');

    const event = clickOn(editor());

    expect(event.defaultPrevented).toBe(false);
    expect(editor()).not.toBeNull();
  });

  it('commits the edit when another row is clicked', () => {
    mount();
    item('intro').focus();
    press('F2');
    editor().value = 'Opening';
    editor().dispatchEvent(new Event('input', { bubbles: true }));

    clickOn(item('conc').querySelector('.assist-mm-row'));

    expect(editor()).toBeNull();
    expect(labelOf('intro')).toBe('Opening');
    expect(document.activeElement).toBe(item('conc'));
  });
});

describe('selection', () => {
  it('selects the node the student focuses, and says the outline did it', () => {
    mount();
    const heard = [];
    selection.subscribe((id, meta) => heard.push([id, meta.source]));

    item('arg').focus();

    expect(selection.get()).toBe('arg');
    expect(heard).toEqual([['arg', 'outline']]);
  });

  it('highlights a selection made on the canvas without stealing focus', () => {
    mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();

    selection.set('evidence', { source: 'canvas' });

    expect(item('evidence').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(outside);
  });

  it('follows a selection made elsewhere when the outline already had focus', () => {
    mount();
    item('root').focus();

    selection.set('evidence', { source: 'inspector' });

    expect(document.activeElement).toBe(item('evidence'));
  });
});

describe('destroy', () => {
  it('empties the host and stops listening to the history', () => {
    mount();

    pane.destroy();
    pane = null;

    expect(host.querySelector('[role="tree"]')).toBeNull();
    expect(() => history.apply('setText', { id: 'intro', text: 'Changed' })).not.toThrow();
  });
});
