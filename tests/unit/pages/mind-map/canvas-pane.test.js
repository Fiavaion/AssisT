/**
 * @jest-environment jsdom
 *
 * Canvas pane.
 *
 * jsdom has no SVG geometry — no `getScreenCTM`, no `getBBox` — so the pointer half of a drag
 * cannot be simulated honestly here. What is tested is everything the drag *decides*: which node a
 * point lands on, and whether that drop is allowed. The gesture itself is a dozen lines of d3-drag
 * wiring, verified by reading.
 *
 * Everything else — the picture, the selection round trip, the collapse toggles, the inline editor
 * and the announcements — is the pane's contract with the outline pane, and is asserted here.
 */

import { toggleCollapsed } from '../../../../src/features/mindMap/core/map-ops.js';
import {
  canDropOn,
  dropSteps,
  mountCanvasPane,
  nodeAtPoint,
} from '../../../../src/pages/mind-map/canvas-pane.js';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT_ID, activate, createSelectionStub, makeHistory, makeMap, mouse, press } from './pane-fixtures.js';

/**
 * One button of the zoom cluster, by its accessible name.
 *
 * The two zoom controls carry a glyph and an `aria-label`; Fit's whole label is the word. Looking
 * the buttons up by the name a screen reader would read is the honest way to find them either way.
 */
const zoomButton = (host, label) =>
  [...host.querySelectorAll('.mm-canvas__zoomButton')].find(
    element => (element.getAttribute('aria-label') || element.textContent) === label
  );

const nodeGroup = (host, id) => host.querySelector(`.mm-node[data-node-id="${id}"]`);
const nodeIds = host => [...host.querySelectorAll('.mm-node')].map(g => g.dataset.nodeId);

/** Where a node's box sits in the view, once the pan and the zoom have been applied. */
function centreOnScreen(host, pane, id) {
  const box = nodeGroup(host, id).querySelector('rect.mm-node__box');
  const x = Number(box.getAttribute('x')) + Number(box.getAttribute('width')) / 2;
  const y = Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2;
  const transform = pane
    .getSvgElement()
    .querySelector('.mm-canvas__viewport')
    .getAttribute('transform');
  const [, tx, ty, k] = transform.match(/translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+)\)/);
  return { x: Number(tx) + Number(k) * x, y: Number(ty) + Number(k) * y };
}

/** The pane is 900x600 in jsdom (the fallback the module uses when nothing has been laid out). */
const VIEW_CENTRE = { x: 450, y: 300 };

describe('canvas pane — the picture', () => {
  let host;
  let history;
  let selection;
  let announce;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    announce = jest.fn();
    pane = mountCanvasPane(host, { history, selection, announce });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  it('is one labelled image, because the outline is the accessible editor', () => {
    const svg = pane.getSvgElement();
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe(
      'Map canvas, 5 nodes; the outline pane is the keyboard editor'
    );
  });

  it('draws a rounded box and the text for every visible node', () => {
    expect(nodeIds(host).sort()).toEqual([ROOT_ID, 'arg', 'counter', 'ev', 'src'].sort());
    const group = nodeGroup(host, 'arg');
    expect(group.querySelector('rect.mm-node__box').getAttribute('rx')).toBe('8');
    expect(group.querySelector('text.mm-node__text').textContent).toBe('Argument');
  });

  it('wraps long text into one tspan per line, matching the measured box', () => {
    history.apply('setText', {
      id: 'arg',
      text: 'The counterargument deserves a paragraph of its own here'
    });
    const spans = [...nodeGroup(host, 'arg').querySelectorAll('tspan')];
    expect(spans.length).toBeGreaterThan(1);
    spans.forEach(span => expect(span.textContent.length).toBeLessThanOrEqual(28));
  });

  it('fills a node from the resolved branch colour', () => {
    history.apply('setColour', { id: 'arg', colour: 3 });
    const fill = nodeGroup(host, 'arg').querySelector('rect.mm-node__box').getAttribute('fill');
    // Green, and inherited by the child that sets no colour of its own.
    expect(fill).toBe('#087d0c');
    expect(nodeGroup(host, 'ev').querySelector('rect.mm-node__box').getAttribute('fill')).toBe('#087d0c');
  });

  it('prefixes the first line with the symbol when one is set', () => {
    history.apply('setSymbol', { id: 'src', symbol: '📚' });
    expect(nodeGroup(host, 'src').querySelector('tspan').textContent).toBe('📚 Sources');
  });

  it('marks a node that carries a source and a node that is done', () => {
    history.apply('setSource', { id: 'src', source: { url: 'https://example.org/a', quote: '', title: '' } });
    history.apply('setDone', { id: 'counter', done: true });
    expect(nodeGroup(host, 'src').textContent).toContain('\u{1F517}');
    expect(nodeGroup(host, 'counter').textContent).toContain('✓');
  });

  it('draws one edge per parent-child link', () => {
    expect(host.querySelectorAll('path.mm-canvas__edge')).toHaveLength(4);
  });

  it('draws a cross-link as a dashed arrowed path with its label', () => {
    history.apply('addLink', { from: 'ev', to: 'src', label: 'supports' });
    const link = host.querySelector('path.mm-link');
    expect(link).not.toBeNull();
    expect(link.getAttribute('marker-end')).toMatch(/^url\(#mm-link-arrow-\d+\)$/);
    expect(host.querySelector('text.mm-link__label').textContent).toBe('supports');
    expect(host.querySelector('marker path.mm-link__arrow')).not.toBeNull();
  });

  it('records the layout mode on the SVG so an export can match the screen', () => {
    expect(pane.getSvgElement().dataset.layoutMode).toBe('map');
  });
});

describe('canvas pane — selection', () => {
  let host;
  let history;
  let selection;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    pane = mountCanvasPane(host, { history, selection, announce: jest.fn() });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  it('selects the node the pointer pressed, naming the canvas as the source', () => {
    press(nodeGroup(host, 'ev'));
    expect(selection.get()).toBe('ev');
  });

  it('keeps the pressed node in the document, because the same press starts a drag', () => {
    // Re-rendering here would hand d3-drag an element that is no longer in the document, and the
    // node would refuse to move — the bug this assertion exists to catch.
    const before = nodeGroup(host, 'ev');
    press(before);
    expect(nodeGroup(host, 'ev')).toBe(before);
    expect(before.isConnected).toBe(true);
    expect(before.classList.contains('mm-node--selected')).toBe(true);
  });

  it('marks a selection made anywhere with a ring as well as a heavier stroke', () => {
    selection.set('counter', { source: 'outline' });
    const group = nodeGroup(host, 'counter');
    expect(group.classList.contains('mm-node--selected')).toBe(true);
    expect(group.querySelector('rect.mm-node__ring')).not.toBeNull();
    expect(nodeGroup(host, 'ev').querySelector('rect.mm-node__ring')).toBeNull();
  });
});

describe('canvas pane — collapsing', () => {
  let host;
  let history;
  let announce;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    announce = jest.fn();
    pane = mountCanvasPane(host, { history, selection: createSelectionStub(), announce });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  const toggleFor = id => host.querySelector(`button[data-toggle-for="${id}"]`);

  it('gives every parent a real button, not an SVG shape with a role painted on', () => {
    const toggle = toggleFor('arg');
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('aria-label')).toBe('Collapse Argument');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggleFor('ev')).toBeNull();
  });

  it('collapses a branch, hides its children and announces how many went', () => {
    press(toggleFor('arg'));
    expect(history.current().nodes.arg.collapsed).toBe(true);
    expect(nodeIds(host)).not.toContain('ev');
    expect(announce).toHaveBeenCalledWith('Collapsed Argument, 2 hidden nodes');
  });

  it('shows the hidden count in the badge and offers to expand again', () => {
    press(toggleFor('arg'));
    expect(nodeGroup(host, 'arg').querySelector('text.mm-node__badgeText').textContent).toBe('2');
    const toggle = toggleFor('arg');
    expect(toggle.getAttribute('aria-label')).toBe('Expand Argument, 2 hidden nodes');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    press(toggle);
    expect(history.current().nodes.arg.collapsed).toBe(false);
    expect(nodeIds(host)).toContain('ev');
  });

  it('collapses from the keyboard as well as the pointer (SC 2.1.1)', () => {
    activate(toggleFor('arg'));

    expect(history.current().nodes.arg.collapsed).toBe(true);
    expect(announce).toHaveBeenCalledWith('Collapsed Argument, 2 hidden nodes');
  });

  it('keeps a 24 px target however far the map is zoomed out (SC 2.5.8)', () => {
    const sizeOf = id => {
      const toggle = toggleFor(id);
      return [parseFloat(toggle.style.width), parseFloat(toggle.style.height)];
    };
    const zoomOut = () =>
      press(zoomButton(host, 'Zoom out'));

    expect(sizeOf('arg')).toEqual([24, 24]);

    zoomOut();
    zoomOut();
    zoomOut();

    // The badge shrinks with the picture; the thing a finger has to land on does not.
    expect(sizeOf('arg')).toEqual([24, 24]);
  });

  it('backs that size with a floor in the stylesheet, so CSS cannot undercut it', () => {
    const css = fs.readFileSync(
      path.join(__dirname, '../../../../src/pages/mind-map/canvas-pane.css'),
      'utf8'
    );
    const at = css.indexOf('.mm-canvas__toggle {');
    const rule = css.slice(at, css.indexOf('}', at));

    expect(rule).toContain('min-inline-size: 24px');
    expect(rule).toContain('min-block-size: 24px');
  });
});

describe('canvas pane — inline editor', () => {
  let host;
  let history;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    pane = mountCanvasPane(host, { history, selection: createSelectionStub(), announce: jest.fn() });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  const openOn = id => {
    nodeGroup(host, id).dispatchEvent(mouse('dblclick'));
    return host.querySelector('input.mm-canvas__editor');
  };

  it('opens a focusable input over the node, seeded with its text', () => {
    const input = openOn('src');
    expect(input).not.toBeNull();
    expect(input.value).toBe('Sources');
    expect(input.getAttribute('aria-label')).toBe('Node text');
    expect(document.activeElement).toBe(input);
  });

  it('commits on Enter', () => {
    const input = openOn('src');
    input.value = 'Reading list';
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(history.current().nodes.src.text).toBe('Reading list');
    expect(host.querySelector('input.mm-canvas__editor')).toBeNull();
  });

  it('commits on blur', () => {
    const input = openOn('src');
    input.value = 'Bibliography';
    input.dispatchEvent(new window.FocusEvent('blur'));
    expect(history.current().nodes.src.text).toBe('Bibliography');
  });

  it('abandons the edit on Escape, leaving no undo step behind', () => {
    const input = openOn('src');
    input.value = 'Discarded';
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(history.current().nodes.src.text).toBe('Sources');
    expect(history.canUndo()).toBe(false);
    expect(host.querySelector('input.mm-canvas__editor')).toBeNull();
  });

  it('keeps every keystroke to itself, so the page cannot undo the map under the caret', () => {
    const input = openOn('src');
    const seen = [];
    const listener = event => seen.push(event.key);
    document.addEventListener('keydown', listener);

    for (const key of ['z', 'y', 'f']) {
      input.dispatchEvent(
        new window.KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })
      );
    }
    document.removeEventListener('keydown', listener);

    // Ctrl+Z here has to put back the word the student just deleted, not a step off the map; the
    // page's own handler owns those keys everywhere the editor is not.
    expect(seen).toEqual([]);
  });
});

describe('canvas pane — view controls', () => {
  let host;
  let history;
  let announce;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    announce = jest.fn();
    pane = mountCanvasPane(host, { history, selection: createSelectionStub(), announce });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  const button = label => zoomButton(host, label);

  it('offers zoom and fit as named buttons in a labelled group', () => {
    expect(host.querySelector('.mm-canvas__zoom').getAttribute('aria-label')).toBe('Canvas view');
    expect(['Zoom in', 'Zoom out', 'Fit'].every(label => Boolean(button(label)))).toBe(true);
  });

  // The toolbar used to carry a second Fit control. This is the only one now, so it carries the
  // page's id: one target for the wiring, the shortcuts help and the end-to-end spec alike.
  it('is where Fit lives, under the page id', () => {
    expect(button('Fit').id).toBe('assist-mm-fit');
  });

  // The glyphs on the two zoom buttons are decoration; the name is on the button.
  it('names the zoom controls in words rather than by their glyph', () => {
    expect(button('Zoom in').textContent).toBe('+');
    expect(button('Zoom out').textContent).toBe('−');
    expect(button('Zoom in').querySelector('[aria-hidden="true"]')).not.toBe(null);
  });

  it('shows the scale as text between the two zoom controls', () => {
    const level = host.querySelector('.mm-canvas__zoomLevel');
    expect(level.textContent).toBe('100%');
    // Read by the eye only: every change is already spoken through the live region.
    expect(level.getAttribute('aria-hidden')).toBe('true');

    press(button('Zoom in'));

    expect(level.textContent).toBe('130%');
  });

  it('announces the new scale when the student zooms', () => {
    press(button('Zoom in'));
    expect(announce).toHaveBeenCalledWith('Zoom 130 per cent');
    press(button('Zoom out'));
    expect(announce).toHaveBeenLastCalledWith('Zoom 100 per cent');
  });

  it('keeps the zoom transform across a re-render', () => {
    press(button('Zoom in'));
    const viewport = pane.getSvgElement().querySelector('.mm-canvas__viewport');
    const before = viewport.getAttribute('transform');
    expect(before).toContain('scale(1.3)');

    history.apply('setText', { id: 'src', text: 'Reading list' });
    expect(viewport.getAttribute('transform')).toBe(before);
  });

  it('announces a fit', () => {
    press(button('Fit'));
    expect(announce).toHaveBeenCalledWith('Fitted the whole map into the view');
  });

  it('answers the keyboard on every view control (SC 2.1.1)', () => {
    activate(button('Zoom in'));
    expect(announce).toHaveBeenCalledWith('Zoom 130 per cent');

    activate(button('Fit'));
    expect(announce).toHaveBeenLastCalledWith('Fitted the whole map into the view');
  });
});

describe('canvas pane — following a selection made elsewhere', () => {
  let host;
  let history;
  let selection;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    pane = mountCanvasPane(host, { history, selection, announce: jest.fn() });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  const button = label => zoomButton(host, label);
  const centre = id => centreOnScreen(host, pane, id);

  it('pans an off-screen node into the middle when the outline selects it', () => {
    // Zoomed to 3x, a node on the far side of the root is well outside the view.
    for (let step = 0; step < 5; step += 1) {
      press(button('Zoom in'));
    }
    selection.set(ROOT_ID, { source: 'outline' });
    expect(centre('src').x).toBeLessThan(0 + 24);

    selection.set('src', { source: 'outline' });

    expect(centre('src').x).toBeCloseTo(VIEW_CENTRE.x, 3);
    expect(centre('src').y).toBeCloseTo(VIEW_CENTRE.y, 3);
  });

  it('makes the same move when the page asks for it by hand', () => {
    for (let step = 0; step < 5; step += 1) {
      press(button('Zoom in'));
    }
    selection.set(ROOT_ID, { source: 'outline' });

    pane.zoomTo('src');

    expect(centre('src').x).toBeCloseTo(VIEW_CENTRE.x, 3);
    expect(centre('src').y).toBeCloseTo(VIEW_CENTRE.y, 3);
  });

  it('leaves the view alone when the click was on the canvas itself', () => {
    for (let step = 0; step < 5; step += 1) {
      press(button('Zoom in'));
    }
    selection.set(ROOT_ID, { source: 'outline' });
    const before = pane.getSvgElement().querySelector('.mm-canvas__viewport').getAttribute('transform');

    selection.set('src', { source: 'canvas' });

    expect(pane.getSvgElement().querySelector('.mm-canvas__viewport').getAttribute('transform')).toBe(before);
  });
});

/**
 * Typing is not a rebuild.
 *
 * Every keystroke in the outline is a `setText` on the shared history, and the canvas used to
 * answer each one by throwing the whole picture away and drawing it again: a node group a drag is
 * holding, the inline editor a student is typing into, and the collapse toggles all go with it.
 * The layout is arithmetic on the text, so when the box the text is measured into has not changed,
 * nothing has moved and only the label needs rewriting.
 */
describe('canvas pane — a node renamed in the outline', () => {
  let host;
  let history;
  let pane;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    pane = mountCanvasPane(host, {
      history,
      selection: createSelectionStub(),
      announce: jest.fn(),
    });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
  });

  /** @returns {Map<string, Element>} the `<g>` drawn for every node, by node id. */
  const groups = () => new Map(nodeIds(host).map(id => [id, nodeGroup(host, id)]));

  it('leaves every other node group exactly where it was', () => {
    const before = groups();

    // 'Sources' and 'Notes' measure into the same box, so the layout cannot have moved.
    history.apply('setText', { id: 'src', text: 'Notes' });

    const after = groups();
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [id, group] of before) {
      expect(after.get(id)).toBe(group);
    }
  });

  it('rewrites the label of the node that changed', () => {
    history.apply('setText', { id: 'src', text: 'Notes' });

    expect(nodeGroup(host, 'src').querySelector('text.mm-node__text').textContent).toBe('Notes');
  });

  it('keeps the collapse button naming the branch it opens', () => {
    history.apply('setText', { id: 'arg', text: 'Claim' });

    const toggle = host.querySelector('.mm-canvas__toggle[data-toggle-for="arg"]');
    expect(toggle.getAttribute('aria-label')).toBe('Collapse Claim');
  });

  it('lays the picture out again once the new text needs a wider box', () => {
    const box = () => nodeGroup(host, 'src').querySelector('rect.mm-node__box');
    const was = box().getAttribute('width');

    history.apply('setText', { id: 'src', text: 'Everything worth reading this term' });

    expect(box().getAttribute('width')).not.toBe(was);
    expect(nodeGroup(host, 'src').textContent).toContain('Everything worth reading');
  });

  it('draws a node put back by undo, rather than patching a label onto nothing', () => {
    history.apply('removeNode', { id: 'src' });
    expect(nodeGroup(host, 'src')).toBeNull();

    history.undo();

    expect(nodeGroup(host, 'src')).not.toBeNull();
  });
});

/**
 * A dock or a sheet opening takes width off the canvas, and nothing was watching for it: the node
 * the student had selected could end up behind the panel that had just opened, with the map still
 * fitted to a view it no longer has.
 */
describe('canvas pane — when its host changes size', () => {
  let host;
  let history;
  let selection;
  let pane;
  let observers;

  const transform = () =>
    pane.getSvgElement().querySelector('.mm-canvas__viewport').getAttribute('transform');

  /** Report a size change the way the browser does. */
  function resize() {
    for (const observer of observers) {
      observer.callback([], observer);
    }
  }

  beforeEach(() => {
    observers = [];
    global.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.targets = [];
        this.disconnected = false;
        observers.push(this);
      }
      observe(target) {
        this.targets.push(target);
      }
      disconnect() {
        this.disconnected = true;
      }
    };
    jest.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    pane = mountCanvasPane(host, { history, selection, announce: jest.fn() });
  });

  afterEach(() => {
    pane.destroy();
    host.remove();
    jest.useRealTimers();
    delete global.ResizeObserver;
  });

  it('watches the host, and lets go of it on destroy', () => {
    expect(observers).toHaveLength(1);
    expect(observers[0].targets).toEqual([host]);

    pane.destroy();

    expect(observers[0].disconnected).toBe(true);
  });

  it('waits for the resizing to stop before it moves anything', () => {
    history.apply('addChild', {
      parentId: 'src',
      node: { id: 'wide', text: 'A branch that pushes the map wider than it was' },
    });
    const before = transform();

    resize();
    expect(transform()).toBe(before);

    jest.advanceTimersByTime(500);
    expect(transform()).not.toBe(before);
  });

  it('brings the selected node back into view', () => {
    for (let step = 0; step < 5; step += 1) {
      press(zoomButton(host, 'Zoom in'));
    }
    // Chosen on the canvas, so the pane did not pan to it: this is a node the student is working
    // on that a dock has just covered.
    selection.set('src', { source: 'canvas' });
    expect(centreOnScreen(host, pane, 'src').x).toBeLessThan(24);

    resize();
    jest.advanceTimersByTime(500);

    expect(centreOnScreen(host, pane, 'src').x).toBeCloseTo(VIEW_CENTRE.x, 3);
    expect(centreOnScreen(host, pane, 'src').y).toBeCloseTo(VIEW_CENTRE.y, 3);
  });

  it('fits the whole map when nothing is selected', () => {
    for (let step = 0; step < 5; step += 1) {
      press(zoomButton(host, 'Zoom in'));
    }

    resize();
    jest.advanceTimersByTime(500);

    expect(transform()).toContain('scale(1)');
  });
});

describe('canvas pane — drop decisions', () => {
  const layoutNodes = [
    { id: 'a', x: 0, y: 0, w: 100, h: 40 },
    { id: 'b', x: 150, y: 0, w: 100, h: 40 }
  ];

  it('finds the node under a point and ignores the one being dragged', () => {
    expect(nodeAtPoint(layoutNodes, 50, 20)).toBe('a');
    expect(nodeAtPoint(layoutNodes, 200, 20)).toBe('b');
    expect(nodeAtPoint(layoutNodes, 50, 20, 'a')).toBeNull();
    expect(nodeAtPoint(layoutNodes, 120, 20)).toBeNull();
  });

  it('refuses a drop into the dragged node’s own subtree', () => {
    const map = makeMap();
    expect(canDropOn(map, 'arg', 'src')).toBe(true);
    expect(canDropOn(map, 'arg', 'ev')).toBe(false);
    expect(canDropOn(map, 'arg', 'arg')).toBe(false);
    expect(canDropOn(map, 'arg', null)).toBe(false);
  });

  it('allows a drop onto a collapsed node, which the drop then expands', () => {
    const map = toggleCollapsed(makeMap(), { id: 'src' });
    expect(canDropOn(map, 'arg', 'src')).toBe(true);
  });

  it('moves a node onto an open target in one step', () => {
    expect(dropSteps(makeMap(), 'ev', 'src')).toEqual([
      { op: 'moveNode', args: { id: 'ev', newParentId: 'src', index: 0 } },
    ]);
  });

  it('moves and expands together, so one Ctrl+Z puts the whole drag back', () => {
    const map = toggleCollapsed(makeMap(), { id: 'src' });

    const steps = dropSteps(map, 'ev', 'src');

    expect(steps).toEqual([
      { op: 'moveNode', args: { id: 'ev', newParentId: 'src', index: 0 } },
      { op: 'toggleCollapsed', args: { id: 'src' } },
    ]);

    // The pair is one undo entry, which is the point of running them as a batch.
    const history = makeHistory(map);
    history.applyBatch(steps, { name: 'moveNode' });
    expect(history.current().nodes.ev.parentId).toBe('src');
    expect(history.current().nodes.src.collapsed).toBe(false);

    history.undo();
    expect(history.current().nodes.ev.parentId).toBe('arg');
    expect(history.current().nodes.src.collapsed).toBe(true);
    expect(history.canUndo()).toBe(false);
  });
});

describe('canvas pane — lifecycle', () => {
  it('stops rendering and leaves the host empty after destroy', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const history = makeHistory();
    const pane = mountCanvasPane(host, {
      history,
      selection: createSelectionStub(),
      announce: jest.fn()
    });

    pane.destroy();
    expect(host.querySelector('.mm-canvas')).toBeNull();

    history.apply('setText', { id: 'src', text: 'Still quiet' });
    expect(host.querySelector('.mm-node')).toBeNull();
    host.remove();
  });
});
