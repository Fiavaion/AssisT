/**
 * Canvas pane: the pointer user's view of the tree the outline edits.
 *
 * ADR 0001 makes this a *rendering* of the model, not a second state. Every gesture here ends in a
 * `history.apply(...)` that the outline pane sees on the same subscription, and the picture is
 * brought up to date from `layoutMap` after a change — there are no node positions to keep in step,
 * because the layout is a pure function of the tree.
 *
 * Up to date, not rebuilt. What is on screen for a node — its group, its connector, its collapse
 * button — is kept for as long as the node is on screen, and moved to wherever the new layout puts
 * it (see `render`). Typing a name in the outline is a change per keystroke, and most keystrokes
 * change the size of a box and so the position of everything round it; answering each with a new
 * picture meant re-creating every element and re-binding every handler several times a second.
 * There is one path, so there is no second picture for it to disagree with.
 *
 * Two decisions are worth stating, because both look like extra work until you try the alternative:
 *
 *  - The SVG is one `role="img"` with a name. A screen reader crawling a box-and-line drawing gets
 *    a worse outline than the outline pane already gives it, so the picture announces itself and
 *    then stays out of the way.
 *  - The two controls that must work without a pointer — the collapse toggles and the inline text
 *    editor — are real HTML elements in an overlay div above the SVG. An SVG `<g role="button">`
 *    is inconsistently focusable across assistive technology, and `<foreignObject>` loses focus in
 *    ways that are hard to reproduce; a positioned `<button>` and `<input>` simply work.
 *
 * @module pages/mind-map/canvas-pane
 */

import { drag } from 'd3-drag';
import { select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';

import { layoutMap, wrapText } from '../../features/mindMap/core/layout.js';
import { hasNode, nodeAt } from '../../features/mindMap/core/map-model.js';
import { nodeCount, subtreeIds } from '../../features/mindMap/core/map-ops.js';
import { colourResolver } from '../../features/mindMap/core/palette.js';
import { attachAccessibleHandler, attachInteractiveHandler } from '../../utils/event-handlers.js';

import { centreOn, fitInto, isClearOf, uncoveredRegion } from './view-geometry.js';

import './canvas-pane.css';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Characters per line — the same number `layoutMap` measured the boxes with. */
const WRAP_AT = 28;

/** Box geometry, matching core/serialisers/svg.js so the export looks like the screen. */
const CORNER_RADIUS = 8;
const LINE_HEIGHT = 18;

/** Breathing room around the map when it is fitted to the view. */
const FIT_PADDING = 32;

/** How close a node may sit to the edge before "follow the selection" pans to it. */
const EDGE_MARGIN = 24;

/** The narrowest strip beside a sheet worth moving a node into: room for a box and its margins. */
const MIN_FREE = 120;

/** WCAG 2.2 SC 2.5.8: a pointer target is never smaller than 24 by 24 CSS pixels. The collapse
 *  toggles sit on top of a picture that scales, so their size has a floor the zoom cannot cross. */
const MIN_TARGET = 24;

const MIN_SCALE = 0.2;
const MAX_SCALE = 3;
const ZOOM_STEP = 1.3;

/** Matches the transition in canvas-pane.css; the class comes off again just after it ends. */
const MOTION_MS = 150;

/** Quiet time after the last size change before the view moves; a drag of a divider is a burst. */
const RESIZE_SETTLE_MS = 120;

/** jsdom and a pane that has not been laid out yet both report a zero-sized host. */
const FALLBACK_WIDTH = 900;
const FALLBACK_HEIGHT = 600;

/** Marker ids must be unique per document, and a page may hold more than one canvas. */
let paneSerial = 0;

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

/** Create an SVG element with attributes, since `innerHTML` may never carry map data. */
function svgEl(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
}

/**
 * The topmost laid-out node whose box contains a point, in layout coordinates.
 *
 * @param {Array<{id: string, x: number, y: number, w: number, h: number}>} nodes - laid-out boxes.
 * @param {number} x
 * @param {number} y
 * @param {string} [excludeId] - the node being dragged, which can never be its own drop target.
 * @returns {string|null} the node id under the point, or null.
 */
function nodeAtPoint(nodes, x, y, excludeId) {
  // Later boxes are painted over earlier ones, so the last match is the one the student sees.
  for (let at = nodes.length - 1; at >= 0; at -= 1) {
    const node = nodes[at];
    if (
      node.id !== excludeId &&
      x >= node.x &&
      x <= node.x + node.w &&
      y >= node.y &&
      y <= node.y + node.h
    ) {
      return node.id;
    }
  }
  return null;
}

/**
 * What a drop does, as history steps.
 *
 * A drop onto a shut branch is two operations — move it, then open the branch so the student can
 * see where it went — but it is ONE thing the student did with one gesture, so it has to cost one
 * Ctrl+Z. `applyBatch` records the pair as a single entry; this function is the pair itself.
 *
 * @param {Object} map
 * @param {string} id - the node being dragged.
 * @param {string} targetId - the node it was dropped on; `canDropOn` has already allowed it.
 * @returns {Array<{op: string, args: Object}>} steps for `history.applyBatch`.
 */
function dropSteps(map, id, targetId) {
  const target = map.nodes[targetId];
  const steps = [
    { op: 'moveNode', args: { id, newParentId: targetId, index: target.children.length } },
  ];
  if (target.collapsed) {
    // Dropping into a shut branch would otherwise look like the node had vanished, so the branch
    // opens to show where it went.
    steps.push({ op: 'toggleCollapsed', args: { id: targetId } });
  }
  return steps;
}

/**
 * Whether a node may be dropped onto a target.
 *
 * A node cannot become its own descendant's child: `moveNode` throws CYCLE for that, and a drag
 * has to know before the drop so it can show the refusal rather than raise an error.
 *
 * @param {Object} map
 * @param {string} id - the node being dragged.
 * @param {string|null} targetId
 * @returns {boolean}
 */
function canDropOn(map, id, targetId) {
  if (!targetId || targetId === id || !hasNode(map, id) || !hasNode(map, targetId)) {
    return false;
  }
  return !subtreeIds(map, id).includes(targetId);
}

/** "1 hidden node" reads better than "1 hidden nodes", and a student hears this often. */
const hiddenPhrase = count => (count === 1 ? '1 hidden node' : `${count} hidden nodes`);

/**
 * Render a map onto an SVG canvas inside `host`.
 *
 * @param {HTMLElement} host - the element the pane fills; emptied on mount.
 * @param {Object} options
 * @param {Object} options.history - a `createHistory` instance; every edit goes through `apply`.
 * @param {Object} options.selection - the shared selection store from selection.js.
 * @param {(text: string) => void} [options.announce] - writes to the page's live region.
 * @param {() => ('map'|'tree')} [options.getLayoutMode]
 * @param {boolean} [options.reducedMotion] - defaults to the operating system preference.
 * @returns {{destroy: () => void, fitToView: () => void, zoomTo: (id: string) => void,
 *   redraw: () => void,
 *   setCovered: (rect: {left: number, top: number, width: number, height: number}|null) => void,
 *   getSvgElement: () => SVGSVGElement}}
 */
export function mountCanvasPane(host, options = {}) {
  const {
    history,
    selection,
    announce = () => {},
    getLayoutMode = () => 'map',
    reducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ),
  } = options;

  paneSerial += 1;
  const arrowId = `mm-link-arrow-${paneSerial}`;

  const root = document.createElement('div');
  root.className = 'mm-canvas';

  const zoomCluster = document.createElement('div');
  zoomCluster.className = 'mm-canvas__zoom';
  zoomCluster.setAttribute('role', 'group');
  zoomCluster.setAttribute('aria-label', 'Canvas view');

  // The level is written for the eye only: every change to it is already spoken through the live
  // region by `zoomByStep` and by Fit, and a second announcement per wheel notch would be noise.
  const zoomLevel = document.createElement('span');
  zoomLevel.className = 'mm-canvas__zoomLevel';
  zoomLevel.setAttribute('aria-hidden', 'true');

  const svg = svgEl('svg', {
    class: 'mm-canvas__svg',
    role: 'img',
    focusable: 'false',
    'data-testid': 'canvas-svg',
  });

  const defs = svgEl('defs');
  const marker = svgEl('marker', {
    id: arrowId,
    viewBox: '0 0 10 10',
    refX: 9,
    refY: 5,
    markerWidth: 6,
    markerHeight: 6,
    orient: 'auto-start-reverse',
  });
  marker.appendChild(svgEl('path', { class: 'mm-link__arrow', d: 'M 0 0 L 10 5 L 0 10 z' }));
  defs.appendChild(marker);
  svg.appendChild(defs);

  const viewport = svgEl('g', { class: 'mm-canvas__viewport' });
  const edgesGroup = svgEl('g', { class: 'mm-canvas__edges' });
  const linksGroup = svgEl('g', { class: 'mm-canvas__links' });
  const nodesGroup = svgEl('g', { class: 'mm-canvas__nodes' });
  viewport.append(edgesGroup, linksGroup, nodesGroup);
  svg.appendChild(viewport);

  const overlay = document.createElement('div');
  overlay.className = 'mm-canvas__overlay';

  root.append(svg, overlay, zoomCluster);
  host.replaceChildren(root);

  /** Overlay children and the layout box each one tracks, so a zoom can reposition them. */
  let overlayItems = [];
  /**
   * What is on screen for each laid-out node, by node id: `{ group, cleanups, drawnFrom, toggle }`.
   * An entry lives exactly as long as its node is in the layout; `render` moves it, never remakes
   * it. `toggle` is `{ item, cleanup }` while the node has children to collapse, otherwise null.
   */
  const nodeEntries = new Map();
  /** The connector into each node, by that node's id, and the parts of each cross-link by its id. */
  let edgeElements = new Map();
  let linkElements = new Map();
  let layout = null;
  /** The sheet lying over part of the view, in this pane's own coordinates; null when none is. */
  let covered = null;
  let transform = zoomIdentity;
  let motionTimer = 0;
  let resizeTimer = 0;
  let editor = null;
  let destroyed = false;

  const viewWidth = () => root.clientWidth || FALLBACK_WIDTH;
  const viewHeight = () => root.clientHeight || FALLBACK_HEIGHT;

  const zoomBehaviour = zoom()
    .scaleExtent([MIN_SCALE, MAX_SCALE])
    // The default extent measures the SVG through geometry jsdom does not implement, and a pane
    // that has not been laid out yet measures zero either way; the host's box is the honest answer.
    .extent(() => [
      [0, 0],
      [viewWidth(), viewHeight()],
    ])
    .on('zoom', event => {
      transform = event.transform;
      viewport.setAttribute('transform', transform.toString());
      positionOverlay();
      showZoomLevel();
    });

  /** Keep the number in the zoom cluster honest, whatever moved the view — button, wheel or pinch. */
  function showZoomLevel() {
    zoomLevel.textContent = `${Math.round(transform.k * 100)}%`;
  }

  // Double-click means "edit this node" here, so d3's double-click-to-zoom would fight the editor.
  select(svg).call(zoomBehaviour).on('dblclick.zoom', null);

  /**
   * Put an overlay control over the layout box it tracks.
   *
   * The control follows the zoom, but only upwards: a map zoomed out to a fifth would otherwise
   * leave the collapse toggles at four pixels across, which is unusable with a finger and a
   * failure of SC 2.5.8. Below the floor the control is grown about its own centre, so it stays
   * on the badge it belongs to.
   */
  function placeOverlay(item) {
    const drawnWidth = item.w * transform.k;
    const drawnHeight = item.h * transform.k;
    const width = Math.max(drawnWidth, MIN_TARGET);
    const height = Math.max(drawnHeight, MIN_TARGET);
    item.element.style.left = `${transform.applyX(item.x) - (width - drawnWidth) / 2}px`;
    item.element.style.top = `${transform.applyY(item.y) - (height - drawnHeight) / 2}px`;
    item.element.style.width = `${width}px`;
    item.element.style.height = `${height}px`;
  }

  function positionOverlay() {
    for (const item of overlayItems) {
      placeOverlay(item);
    }
  }

  /** @returns {{element: HTMLElement, x: number, y: number, w: number, h: number}} the item, so a
   *   control that outlives a re-render can be moved to the box its node ended up in. */
  function addOverlay(element, x, y, w, h) {
    const item = { element, x, y, w, h };
    overlayItems.push(item);
    overlay.appendChild(element);
    placeOverlay(item);
    return item;
  }

  /**
   * Put a parent's children into the given order, moving only the ones that are out of place and
   * dropping whatever is not on the list.
   *
   * Only the ones out of place, because moving an element takes it out of the document for an
   * instant, and a button that leaves the document loses the keyboard focus it was holding.
   */
  function arrange(parent, elements) {
    elements.forEach((element, at) => {
      if (parent.children[at] !== element) {
        parent.insertBefore(element, parent.children[at] || null);
      }
    });
    while (parent.children.length > elements.length) {
      parent.lastElementChild.remove();
    }
  }

  /**
   * Move the view. Programmatic moves ease over 150 ms unless the student asked for less motion;
   * an interactive pan never gets the class, so it tracks the pointer exactly.
   */
  function applyTransform(next, animate) {
    if (animate && !reducedMotion) {
      viewport.classList.add('mm-canvas__viewport--moving');
      overlay.classList.add('mm-canvas__overlay--moving');
      window.clearTimeout(motionTimer);
      motionTimer = window.setTimeout(() => {
        viewport.classList.remove('mm-canvas__viewport--moving');
        overlay.classList.remove('mm-canvas__overlay--moving');
      }, MOTION_MS + 20);
    }
    zoomBehaviour.transform(select(svg), next);
  }

  const boxOf = id => (layout ? layout.nodes.find(node => node.id === id) : undefined);

  /** The part of the view a student can actually see: all of it, unless a sheet lies over some. */
  const freeRegion = () => uncoveredRegion({ w: viewWidth(), h: viewHeight() }, covered, MIN_FREE);

  /**
   * Put a node in the middle of the view at the current scale.
   *
   * The page's handle for "show me this node", and the move the pane makes for itself when a
   * selection arrives from the outline, the inspector or a programmatic jump.
   *
   * @param {string} id
   * @param {boolean} [animate=true]
   */
  function zoomTo(id, animate = true) {
    const box = boxOf(id);
    if (!box) {
      return;
    }
    const k = transform.k;
    const move = centreOn(freeRegion(), { x: box.x + box.w / 2, y: box.y + box.h / 2 }, k);
    applyTransform(zoomIdentity.translate(move.x, move.y).scale(k), animate);
  }

  /** Pan only when the node is not already comfortably on screen — an arrow key should not lurch. */
  function ensureVisible(id, animate) {
    const box = boxOf(id);
    if (!box) {
      return;
    }
    const onScreen = {
      left: transform.applyX(box.x),
      top: transform.applyY(box.y),
      right: transform.applyX(box.x + box.w),
      bottom: transform.applyY(box.y + box.h),
    };
    if (!isClearOf(onScreen, freeRegion(), EDGE_MARGIN)) {
      zoomTo(id, animate);
    }
  }

  /**
   * @param {boolean} [animate=true] - the first fit at mount arrives with the page, so it does not
   *   ease; every later fit is a move the student asked for and reads better with the transition.
   */
  function fitToView(animate = true) {
    if (!layout || layout.nodes.length === 0) {
      return;
    }
    const fit = fitInto(freeRegion(), layout.bounds, {
      padding: FIT_PADDING,
      minScale: MIN_SCALE,
      maxScale: MAX_SCALE,
    });
    applyTransform(zoomIdentity.translate(fit.x, fit.y).scale(fit.k), animate);
  }

  /** Keep the selection in view, or the whole map when nothing is selected. */
  function keepInView(animate) {
    const id = selection.get();
    if (id && boxOf(id)) {
      ensureVisible(id, animate);
      return;
    }
    fitToView(animate);
  }

  /**
   * Hear that a sheet has opened over part of the view, or closed again.
   *
   * Below 900px the docks are laid over the canvas rather than beside it, so the host never changes
   * size and the resize watcher below never fires: the node the student was working on is simply
   * under the sheet. Opening one moves it clear; closing one moves nothing, because everything
   * that was in view still is.
   *
   * @param {{left: number, top: number, width: number, height: number}|null} rect - the sheet's
   *   `getBoundingClientRect()`, or null when no sheet is open.
   */
  function setCovered(rect) {
    if (!rect) {
      covered = null;
      return;
    }
    const own = root.getBoundingClientRect();
    covered = { x: rect.left - own.left, y: rect.top - own.top, w: rect.width, h: rect.height };
    // Eased, and `applyTransform` drops the easing for a student who asked for less motion.
    keepInView(true);
  }

  function zoomByStep(factor) {
    const k = clamp(transform.k * factor, MIN_SCALE, MAX_SCALE);
    // Zoom about the middle of the view, so the thing the student was looking at stays put.
    const cx = viewWidth() / 2;
    const cy = viewHeight() / 2;
    const x = cx - (cx - transform.x) * (k / transform.k);
    const y = cy - (cy - transform.y) * (k / transform.k);
    applyTransform(zoomIdentity.translate(x, y).scale(k), true);
    announce(`Zoom ${Math.round(k * 100)} per cent`);
  }

  /**
   * Take the inline editor down. `settle` is called first so that the blur a removal can raise
   * cannot commit a second time with a value the student has already left behind.
   */
  function closeEditor() {
    if (editor) {
      const { input, settle } = editor;
      editor = null;
      settle();
      overlayItems = overlayItems.filter(item => item.element !== input);
      input.remove();
    }
  }

  /**
   * Edit a node's text in place. The input is an HTML `<input>` in the overlay rather than an SVG
   * `<foreignObject>`, because focus into a foreignObject is unreliable across browsers and this
   * has to work the first time, every time.
   */
  function openEditor(id) {
    closeEditor();
    const box = boxOf(id);
    const node = history.current().nodes[id];
    if (!box || !node) {
      return;
    }

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'mm-canvas__editor';
    input.value = node.text;
    input.setAttribute('aria-label', 'Node text');

    let settled = false;
    const finish = commit => {
      if (settled) {
        return;
      }
      const text = input.value;
      closeEditor();
      if (!commit) {
        return;
      }
      // Read again rather than closed over: the editor outlives a re-render, so the node may have
      // been renamed elsewhere while this field was open — or taken off the map, and then there is
      // nothing left to write to and `render` has already said so.
      const current = nodeAt(history.current(), id);
      if (!current) {
        return;
      }
      // A node with no name is a blank box here and an empty line in every export, so an emptied
      // field commits nothing: the same rule the outline's editor keeps on every way out of it.
      if (text.trim() === '' && current.text.trim() !== '') {
        announce(`A node needs a name. Kept '${current.text}'.`);
        return;
      }
      history.apply('setText', { id, text });
    };

    // An input binds its own events: the shared helper's preventDefault on mousedown would stop the
    // student placing a caret in the text they are editing.
    input.addEventListener('keydown', event => {
      // Nothing typed in here belongs to the page. Ctrl+Z has to put back the word just deleted
      // rather than take a step off the map, and Ctrl+F must not throw the student out of the node
      // they are part way through renaming — the same rule the outline's own editor follows.
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));

    editor = {
      id,
      input,
      item: addOverlay(input, box.x, box.y, box.w, box.h),
      settle: () => {
        settled = true;
      },
    };
    input.focus();
    input.select();
  }

  function toggleCollapse(id) {
    const node = history.current().nodes[id];
    if (!node) {
      return;
    }
    const hidden = subtreeIds(history.current(), id).length - 1;
    history.apply('toggleCollapsed', { id });
    announce(
      node.collapsed ? `Expanded ${node.text}` : `Collapsed ${node.text}, ${hiddenPhrase(hidden)}`
    );
  }

  const textOf = id => {
    const node = history.current().nodes[id];
    return node ? node.text : id;
  };

  function applyDrop(id, targetId) {
    const target = history.current().nodes[targetId];
    const opened = target.collapsed;
    const text = textOf(id);
    history.applyBatch(dropSteps(history.current(), id, targetId), { name: 'moveNode' });
    announce(
      opened
        ? `Moved ${text} into ${target.text} and expanded it`
        : `Moved ${text} into ${target.text}`
    );
  }

  /** Everything a drag needs to remember between its start and its end. */
  let dragging = null;

  function markTarget(id, valid) {
    for (const [nodeId, { group }] of nodeEntries) {
      group.classList.toggle('mm-node--dropTarget', valid && nodeId === id);
      group.classList.toggle('mm-node--invalidTarget', !valid && nodeId === id);
    }
  }

  const dragBehaviour = drag()
    // Dragging in layout coordinates means the drop test is the same arithmetic as the layout,
    // whatever the zoom happens to be.
    .container(() => viewport)
    .on('start', function onDragStart(event) {
      closeEditor();
      const id = this.dataset.nodeId;
      dragging = {
        id,
        startX: event.x,
        startY: event.y,
        moved: false,
        targetId: null,
        valid: false,
      };
      this.classList.add('mm-node--dragging');
    })
    .on('drag', function onDrag(event) {
      if (!dragging) {
        return;
      }
      this.setAttribute(
        'transform',
        `translate(${event.x - dragging.startX} ${event.y - dragging.startY})`
      );
      const targetId = nodeAtPoint(layout.nodes, event.x, event.y, dragging.id);
      const valid = canDropOn(history.current(), dragging.id, targetId);
      dragging.moved = true;
      dragging.targetId = targetId;
      dragging.valid = valid;
      markTarget(targetId, valid);
    })
    .on('end', function onDragEnd() {
      const drop = dragging;
      dragging = null;
      this.classList.remove('mm-node--dragging');
      // A press that never moved is a click, and the selection handler has already dealt with it.
      if (!drop || !drop.moved) {
        return;
      }
      // The group outlives the drag, so what the drag did to it is undone here. Positions are the
      // layout's to decide: without the offset the node is back where the layout put it.
      this.removeAttribute('transform');
      markTarget(null, false);
      if (drop.targetId && drop.valid) {
        // The map changed, so the history subscription redraws.
        applyDrop(drop.id, drop.targetId);
        return;
      }
      if (drop.targetId) {
        announce(`Cannot move ${textOf(drop.id)} into its own branch`);
      }
    });

  /** The dashed ring that marks a selection with a shape as well as a heavier stroke. */
  const selectionRing = box =>
    svgEl('rect', {
      class: 'mm-node__ring',
      x: box.x - 5,
      y: box.y - 5,
      width: box.w + 10,
      height: box.h + 10,
      rx: CORNER_RADIUS + 4,
    });

  /**
   * Show the selection: a class for the heavier stroke and a ring for the shape.
   *
   * The only owner of the ring. A selection change calls this and nothing else, and `render`
   * finishes with it, because redrawing the inside of a group takes the ring out with the rest.
   */
  function applySelection() {
    const selectedId = selection.get();
    for (const [id, { group }] of nodeEntries) {
      const isSelected = id === selectedId;
      group.classList.toggle('mm-node--selected', isSelected);
      const ring = group.querySelector('rect.mm-node__ring');
      if (isSelected && !ring) {
        group.insertBefore(selectionRing(boxOf(id)), group.firstChild);
      } else if (!isSelected && ring) {
        ring.remove();
      }
    }
  }

  /**
   * Write a node's text into its `<text>` element, wrapped to the box the layout measured.
   *
   * @param {SVGTextElement} element
   * @param {Object} node
   * @param {{x: number, y: number, w: number, h: number}} box
   */
  function drawLabel(element, node, box) {
    const lines = wrapText(node.text, WRAP_AT);
    const centreX = box.x + box.w / 2;
    element.setAttribute('x', String(centreX));
    element.setAttribute(
      'y',
      String(box.y + box.h / 2 - ((lines.length - 1) * LINE_HEIGHT) / 2 + 5)
    );
    element.replaceChildren();
    lines.forEach((line, at) => {
      const tspan = svgEl('tspan', { x: centreX, dy: at === 0 ? 0 : LINE_HEIGHT });
      // The symbol is a prefix on the first line, so it reads as part of the label rather than as
      // a second thing floating beside it.
      tspan.textContent = at === 0 && node.symbol ? `${node.symbol} ${line}` : line;
      element.appendChild(tspan);
    });
  }

  /** The collapse button's name, which carries the node's text. */
  const toggleName = (node, hidden) =>
    node.collapsed ? `Expand ${node.text}, ${hiddenPhrase(hidden)}` : `Collapse ${node.text}`;

  /**
   * Draw the inside of a node's group: box, wrapped text, source and done glyphs, collapse badge.
   *
   * The group itself is not touched — it carries the handlers and may be the thing a drag is
   * holding — and neither is the selection ring, which `applySelection` owns.
   */
  function drawGroup(group, node, box, colour, hidden) {
    const parts = [
      svgEl('rect', {
        class: 'mm-node__box',
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: CORNER_RADIUS,
        fill: colour.fill,
      }),
    ];

    const text = svgEl('text', {
      class: 'mm-node__text',
      fill: colour.ink,
      'text-anchor': 'middle',
    });
    drawLabel(text, node, box);
    parts.push(text);

    if (node.source && node.source.url) {
      const glyph = svgEl('text', {
        class: 'mm-node__glyph',
        x: box.x + box.w - 6,
        y: box.y + 14,
        fill: colour.ink,
        'text-anchor': 'end',
      });
      glyph.textContent = '\u{1F517}';
      parts.push(glyph);
    }

    if (node.done) {
      const tick = svgEl('text', {
        class: 'mm-node__glyph',
        x: box.x + 6,
        y: box.y + box.h - 6,
        fill: colour.ink,
      });
      tick.textContent = '✓';
      parts.push(tick);
    }

    if (node.children.length > 0) {
      const badgeX = box.x + box.w;
      const badgeY = box.y + box.h / 2;
      parts.push(svgEl('circle', { class: 'mm-node__badge', cx: badgeX, cy: badgeY, r: 11 }));
      const badgeText = svgEl('text', {
        class: 'mm-node__badgeText',
        x: badgeX,
        y: badgeY + 4,
        'text-anchor': 'middle',
      });
      badgeText.textContent = node.collapsed ? String(hidden) : '−';
      parts.push(badgeText);
    }

    group.replaceChildren(...parts);
  }

  /**
   * Keep a parent's collapse button in step with its node, making it when the node gains its first
   * child and taking it away with the last.
   *
   * A real `<button>` in the overlay, and the same one for as long as the node has children: a
   * keyboard student who presses it is still on it after the branch has shut.
   */
  function syncToggle(entry, node, box, hidden) {
    if (node.children.length === 0) {
      if (entry.toggle) {
        entry.toggle.cleanup();
        entry.toggle.item.element.remove();
        entry.toggle = null;
      }
      return;
    }

    if (!entry.toggle) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mm-canvas__toggle';
      button.dataset.toggleFor = box.id;
      entry.toggle = {
        item: { element: button, x: 0, y: 0, w: 22, h: 22 },
        cleanup: attachAccessibleHandler(
          button,
          `Mind map collapse ${box.id}`,
          () => toggleCollapse(box.id),
          { enableVisualFeedback: false }
        ),
      };
    }

    const { item } = entry.toggle;
    item.element.textContent = node.collapsed ? '+' : '−';
    item.element.setAttribute('aria-label', toggleName(node, hidden));
    item.element.setAttribute('aria-expanded', node.collapsed ? 'false' : 'true');
    item.x = box.x + box.w - 11;
    item.y = box.y + box.h / 2 - 11;
  }

  /** Make what a node needs for as long as it is on screen: its group and the handlers on it. */
  function createEntry(id) {
    const group = svgEl('g', { class: 'mm-node' });
    group.dataset.nodeId = id;

    // dblclick has no equivalent in the shared helper, and the race the helper guards against —
    // a document mousedown listener hiding the element first — cannot apply to a node the student
    // has already single-clicked. stopPropagation keeps the gesture off the zoom behaviour.
    const onDoubleClick = event => {
      event.preventDefault();
      event.stopPropagation();
      openEditor(id);
    };

    const cleanups = [
      // Selection is bound before the drag behaviour on purpose: d3-drag stops immediate
      // propagation once it takes a mousedown, so a handler registered after it would never run.
      // This is the pointer half only: an SVG `<g>` cannot take focus, so the keyboard reaches
      // these nodes through the outline tree, which is the canonical editor (ADR 0001).
      attachInteractiveHandler(
        group,
        `Mind map node ${id}`,
        () => selection.set(id, { source: 'canvas' }),
        { enableVisualFeedback: false }
      ),
      () => group.removeEventListener('dblclick', onDoubleClick),
      () => select(group).on('.drag', null),
    ];
    group.addEventListener('dblclick', onDoubleClick);
    select(group).call(dragBehaviour);

    const entry = { group, cleanups, drawnFrom: null, toggle: null };
    nodeEntries.set(id, entry);
    return entry;
  }

  function removeEntry(id) {
    const entry = nodeEntries.get(id);
    for (const cleanup of entry.cleanups) {
      cleanup();
    }
    if (entry.toggle) {
      entry.toggle.cleanup();
    }
    nodeEntries.delete(id);
  }

  /**
   * Bring the nodes on screen up to date with the layout: drop the ones that have gone, make the
   * ones that are new, and redraw only those whose node, box, colour or hidden count has changed.
   * Ops share structure, so a node nobody touched is the same object it was last time.
   */
  function syncNodes(map, colourFor) {
    const laidOut = new Set(layout.nodes.map(box => box.id));
    for (const id of [...nodeEntries.keys()]) {
      if (!laidOut.has(id)) {
        removeEntry(id);
      }
    }

    overlayItems = [];
    for (const box of layout.nodes) {
      const node = map.nodes[box.id];
      const entry = nodeEntries.get(box.id) || createEntry(box.id);
      const colour = colourFor(box.id);
      // Counted for parents only: it is what their badge and their button say.
      const hidden = node.children.length > 0 ? subtreeIds(map, box.id).length - 1 : 0;
      const drawnFrom = { node, x: box.x, y: box.y, w: box.w, h: box.h, colour, hidden };
      const stale =
        !entry.drawnFrom ||
        Object.keys(drawnFrom).some(key => entry.drawnFrom[key] !== drawnFrom[key]);

      if (stale) {
        entry.group.classList.toggle('mm-node--root', box.id === map.rootId);
        drawGroup(entry.group, node, box, colour, hidden);
        syncToggle(entry, node, box, hidden);
        entry.drawnFrom = drawnFrom;
      }
      if (entry.toggle) {
        overlayItems.push(entry.toggle.item);
      }
    }

    // Layout order is paint order, which is what decides the node a drop lands on; the overlay's
    // order is the order Tab meets the collapse buttons in.
    arrange(
      nodesGroup,
      layout.nodes.map(box => nodeEntries.get(box.id).group)
    );

    // The inline editor stays open across a re-render, over the box its node has moved to. It goes
    // last, where `addOverlay` put it, so the collapse buttons keep the order Tab meets them in and
    // the input is the child least often out of place. `render` has already closed it if its node
    // no longer has a box, so there is one here.
    if (editor) {
      const box = boxOf(editor.id);
      Object.assign(editor.item, { x: box.x, y: box.y, w: box.w, h: box.h });
      overlayItems.push(editor.item);
    }

    // A collapse button appearing or going takes the input out of order, and an element moved
    // inside its parent leaves the document for an instant and drops the keyboard with the caret.
    // The student is mid-word: put both back exactly where they were.
    const typing =
      editor && document.activeElement === editor.input
        ? {
            start: editor.input.selectionStart,
            end: editor.input.selectionEnd,
            direction: editor.input.selectionDirection,
          }
        : null;
    arrange(
      overlay,
      overlayItems.map(item => item.element)
    );
    if (typing && editor && document.activeElement !== editor.input) {
      editor.input.focus();
      editor.input.setSelectionRange(typing.start, typing.end, typing.direction);
    }

    positionOverlay();
    applySelection();
  }

  function syncEdges(colourFor) {
    const next = new Map();
    for (const edge of layout.edges) {
      const path = edgeElements.get(edge.to) || svgEl('path', { class: 'mm-canvas__edge' });
      path.setAttribute('d', edge.path);
      path.setAttribute('stroke', colourFor(edge.to).fill);
      next.set(edge.to, path);
    }
    edgeElements = next;
    arrange(edgesGroup, [...next.values()]);
  }

  function syncLinks(map) {
    const placed = new Map(layout.nodes.map(node => [node.id, node]));
    const next = new Map();
    const order = [];
    for (const link of map.links) {
      const from = placed.get(link.from);
      const to = placed.get(link.to);
      // A cross-link into a collapsed subtree has nowhere to land; the inspector still lists it.
      if (!from || !to) {
        continue;
      }
      const fromX = from.x + from.w / 2;
      const fromY = from.y + from.h / 2;
      const toX = to.x + to.w / 2;
      const toY = to.y + to.h / 2;
      const midX = (fromX + toX) / 2;
      // Bowing the path clear of the straight line keeps it readable when it crosses the tree.
      const midY = (fromY + toY) / 2 - 40;

      const parts = linkElements.get(link.id) || {
        path: svgEl('path', { class: 'mm-link', 'marker-end': `url(#${arrowId})` }),
        label: svgEl('text', { class: 'mm-link__label', 'text-anchor': 'middle' }),
      };
      parts.path.setAttribute('d', `M ${fromX} ${fromY} Q ${midX} ${midY} ${toX} ${toY}`);
      order.push(parts.path);
      if (link.label) {
        parts.label.setAttribute('x', String(midX));
        parts.label.setAttribute('y', String(midY + 10));
        parts.label.textContent = link.label;
        order.push(parts.label);
      }
      next.set(link.id, parts);
    }
    linkElements = next;
    arrange(linksGroup, order);
  }

  /**
   * Bring the picture up to date with the map.
   *
   * Every element is keyed by the node (or link) it draws, kept while that node is laid out, and
   * moved rather than remade. A pane that has just been mounted has nothing to keep, so the first
   * render and every later one are the same code: there is no second picture to fall out of step.
   */
  function render() {
    if (destroyed) {
      return;
    }
    const map = history.current();
    const mode = getLayoutMode() === 'tree' ? 'tree' : 'map';
    layout = layoutMap(map, { mode });

    // The inline editor sits over a box that is about to move, and it stays open across the move:
    // the same input element, the typed name, the caret and the keyboard all kept, and `syncNodes`
    // puts it over the node's new box. A re-render is somebody else's change arriving — an AI
    // generation, another tab, an autosave, an undo — and taking the field away took the half-typed
    // name with it without a word. Composition is safe for the same reason: the element is never
    // rebuilt. The two things that cannot be kept are a node that has gone and a node that has just
    // gone behind a collapse, because neither has a box to sit on.
    if (editor && !hasNode(map, editor.id)) {
      closeEditor();
      announce('The node you were naming was removed.');
    } else if (editor && !boxOf(editor.id)) {
      // A fold over the node is not a reason to lose the name: the field has nowhere left to sit,
      // but the words are the student's, so they are written as one undo step before it goes. An
      // emptied field still commits nothing, which is the rule every editor on this page keeps.
      const { id, input } = editor;
      const typed = input.value;
      closeEditor();
      if (typed.trim() === '') {
        announce('The node you were naming is hidden now.');
      } else {
        const kept = history.apply('setText', { id, text: typed });
        announce(`Kept '${typed}'. It is inside a folded branch now.`);
        if (kept !== map) {
          // That step drew the picture from the map it produced; this pass holds the older one.
          return;
        }
      }
    }

    // The export menu reads these to render a picture of the layout the student is looking at.
    svg.dataset.layoutMode = mode;
    svg.setAttribute(
      'aria-label',
      `Map canvas, ${nodeCount(map)} nodes; the outline pane is the keyboard editor`
    );

    // One resolver for the whole picture: `colourOf` builds a cache and climbs the branch on every
    // call, so asking it per node and per edge walked the map once per element.
    const colourFor = colourResolver(map);
    syncEdges(colourFor);
    syncLinks(map);
    syncNodes(map, colourFor);
  }

  /**
   * The zoom cluster, in the order it reads: out, the level, in, fit.
   *
   * The glyphs are decoration — `aria-hidden`, with the real name on the button — except for Fit,
   * whose whole label is a word. Fit carries the page's `assist-mm-fit` id because this is now the
   * only Fit control: the toolbar's copy of it is gone, so the page wiring and the tests have one
   * target rather than two that could drift apart.
   */
  const zoomButtons = [
    { name: 'Zoom out', glyph: '−', run: () => zoomByStep(1 / ZOOM_STEP) },
    { name: 'Zoom in', glyph: '+', run: () => zoomByStep(ZOOM_STEP) },
    {
      name: 'Fit',
      id: 'assist-mm-fit',
      run: () => {
        fitToView();
        announce('Fitted the whole map into the view');
      },
    },
  ];
  const zoomCleanups = zoomButtons.map(({ name, glyph, id, run }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mm-canvas__zoomButton';
    if (id) {
      button.id = id;
    }
    if (glyph) {
      const mark = document.createElement('span');
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = glyph;
      button.appendChild(mark);
      button.setAttribute('aria-label', name);
    } else {
      button.textContent = name;
    }
    zoomCluster.appendChild(button);
    // "Zoom out −  100%  + Fit": the level goes between the two zoom controls it belongs to.
    if (name === 'Zoom out') {
      zoomCluster.appendChild(zoomLevel);
    }
    return attachAccessibleHandler(button, `Mind map ${name}`, run);
  });

  const unsubscribeHistory = history.subscribe(render);
  const unsubscribeSelection = selection.subscribe((id, meta) => {
    applySelection();
    // A click on the canvas is already in view; only a selection made elsewhere needs a pan.
    if (id && (!meta || meta.source !== 'canvas')) {
      ensureVisible(id, true);
    }
  });

  /**
   * Keep the view honest when the canvas changes size.
   *
   * Opening a dock takes a column off this pane, and nothing was watching for it: the map stayed
   * fitted to a view it no longer had, and the node the student was working on could end up
   * behind the panel that had just opened. A drag of the outline divider is a burst of these, so
   * the move waits for the resizing to stop.
   */
  const onHostResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!destroyed) {
        // Not an easing: a size change is not a move the student asked for.
        keepInView(false);
      }
    }, RESIZE_SETTLE_MS);
  };

  // jsdom has no ResizeObserver, and neither has a very old browser; the pane simply does not
  // re-fit there, exactly as it did not before.
  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(onHostResize) : null;
  if (resizeObserver) {
    resizeObserver.observe(host);
  }

  render();
  fitToView(false);
  showZoomLevel();

  return {
    destroy() {
      destroyed = true;
      window.clearTimeout(motionTimer);
      window.clearTimeout(resizeTimer);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      unsubscribeHistory();
      unsubscribeSelection();
      for (const id of [...nodeEntries.keys()]) {
        removeEntry(id);
      }
      for (const cleanup of zoomCleanups) {
        cleanup();
      }
      select(svg).on('.zoom', null);
      root.remove();
    },
    fitToView,
    zoomTo,
    /**
     * Bring the picture up to date with something the history does not carry. The layout mode is
     * a preference, not part of the map, so changing it is a change no subscription reports.
     */
    redraw: render,
    setCovered,
    getSvgElement() {
      return svg;
    },
  };
}
