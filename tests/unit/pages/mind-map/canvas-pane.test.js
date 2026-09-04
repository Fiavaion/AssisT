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
import { canDropOn, mountCanvasPane, nodeAtPoint } from '../../../../src/pages/mind-map/canvas-pane.js';
import { ROOT_ID, createSelectionStub, makeHistory, makeMap, mouse, press } from './pane-fixtures.js';

const nodeGroup = (host, id) => host.querySelector(`.mm-node[data-node-id="${id}"]`);
const nodeIds = host => [...host.querySelectorAll('.mm-node')].map(g => g.dataset.nodeId);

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

  const button = label => [...host.querySelectorAll('.mm-canvas__toolbarButton')].find(b => b.textContent === label);

  it('offers zoom and fit as named buttons in a labelled group', () => {
    expect(host.querySelector('.mm-canvas__toolbar').getAttribute('aria-label')).toBe('Canvas view');
    expect(['Zoom in', 'Zoom out', 'Fit'].every(label => Boolean(button(label)))).toBe(true);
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
