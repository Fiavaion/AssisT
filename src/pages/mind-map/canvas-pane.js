/**
 * Canvas pane: the pointer user's view of the tree the outline edits.
 *
 * ADR 0001 makes this a *rendering* of the model, not a second state. Every gesture here ends in a
 * `history.apply(...)` that the outline pane sees on the same subscription, and the picture is
 * rebuilt from `layoutMap` after a change — there are no node positions to keep in step, because
 * the layout is a pure function of the tree. The one exception is a rename that leaves the node's
 * measured box the same size: nothing can have moved, so only that label is rewritten, and the
 * group a drag is holding survives the keystroke (see `patchLabel`).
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
import { nodeCount, subtreeIds } from '../../features/mindMap/core/map-ops.js';
import { colourOf } from '../../features/mindMap/core/palette.js';
import { attachAccessibleHandler, attachInteractiveHandler } from '../../utils/event-handlers.js';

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
 * Exported because it is the whole of the drop decision that can be graded without a browser:
 * jsdom has no SVG geometry, so the pointer half of a drag is verified by reading, and this half
 * is verified by tests.
 *
 * @param {Array<{id: string, x: number, y: number, w: number, h: number}>} nodes - laid-out boxes.
 * @param {number} x
 * @param {number} y
 * @param {string} [excludeId] - the node being dragged, which can never be its own drop target.
 * @returns {string|null} the node id under the point, or null.
 */
export function nodeAtPoint(nodes, x, y, excludeId) {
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
 * Ctrl+Z. `applyBatch` records the pair as a single entry; this function is the pair itself, kept
 * separate because jsdom has no SVG geometry and so the drag can only be graded by its decisions.
 *
 * @param {Object} map
 * @param {string} id - the node being dragged.
 * @param {string} targetId - the node it was dropped on; `canDropOn` has already allowed it.
 * @returns {Array<{op: string, args: Object}>} steps for `history.applyBatch`.
 */
export function dropSteps(map, id, targetId) {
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
export function canDropOn(map, id, targetId) {
  if (!targetId || targetId === id || !map.nodes[id] || !map.nodes[targetId]) {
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

  /** Cleanups for handlers on elements this render created; cleared before the next render. */
  let nodeCleanups = [];
  /** Overlay children and the layout box each one tracks, so a zoom can reposition them. */
  let overlayItems = [];
  /** The `<g>` for each laid-out node, so drag and selection can restyle without a re-render. */
  let nodeElements = new Map();
  let layout = null;
  /** The map the picture on screen was drawn from, so a rename can be told from everything else. */
  let drawn = null;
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

  function addOverlay(element, x, y, w, h) {
    const item = { element, x, y, w, h };
    overlayItems.push(item);
    overlay.appendChild(element);
    placeOverlay(item);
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
    applyTransform(
      zoomIdentity
        .translate(
          viewWidth() / 2 - k * (box.x + box.w / 2),
          viewHeight() / 2 - k * (box.y + box.h / 2)
        )
        .scale(k),
      animate
    );
  }

  /** Pan only when the node is not already comfortably on screen — an arrow key should not lurch. */
  function ensureVisible(id, animate) {
    const box = boxOf(id);
    if (!box) {
      return;
    }
    const left = transform.applyX(box.x);
    const top = transform.applyY(box.y);
    const right = transform.applyX(box.x + box.w);
    const bottom = transform.applyY(box.y + box.h);
    const onScreen =
      left >= EDGE_MARGIN &&
      top >= EDGE_MARGIN &&
      right <= viewWidth() - EDGE_MARGIN &&
      bottom <= viewHeight() - EDGE_MARGIN;
    if (!onScreen) {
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
    const { bounds } = layout;
    const width = bounds.maxX - bounds.minX + FIT_PADDING * 2;
    const height = bounds.maxY - bounds.minY + FIT_PADDING * 2;
    // Never magnify past life size: a two-node map blown up to 3x is disorienting, not helpful.
    const k = clamp(Math.min(viewWidth() / width, viewHeight() / height, 1), MIN_SCALE, MAX_SCALE);
    applyTransform(
      zoomIdentity
        .translate(
          viewWidth() / 2 - (k * (bounds.minX + bounds.maxX)) / 2,
          viewHeight() / 2 - (k * (bounds.minY + bounds.maxY)) / 2
        )
        .scale(k),
      animate
    );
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
      if (commit) {
        history.apply('setText', { id, text });
      }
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

    addOverlay(input, box.x, box.y, box.w, box.h);
    editor = {
      id,
      input,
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
    for (const [nodeId, element] of nodeElements) {
      element.classList.toggle('mm-node--dropTarget', valid && nodeId === id);
      element.classList.toggle('mm-node--invalidTarget', !valid && nodeId === id);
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
      // Rebuilding the picture for it would only throw away the element that was just pressed.
      if (!drop || !drop.moved) {
        return;
      }
      if (drop.targetId && drop.valid) {
        // The map changed, so the history subscription redraws.
        applyDrop(drop.id, drop.targetId);
        return;
      }
      if (drop.targetId) {
        announce(`Cannot move ${textOf(drop.id)} into its own branch`);
      }
      // A drop that landed nowhere snaps back, because positions are the layout's to decide.
      render();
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
   * Restyle for a new selection without rebuilding the picture.
   *
   * This must not re-render: a click both selects a node and starts a d3-drag gesture on it, and a
   * rebuild between those two would hand the drag an element that is no longer in the document —
   * the node would then refuse to move.
   */
  function applySelection() {
    const selectedId = selection.get();
    for (const [id, group] of nodeElements) {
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
   * One writer for both paths: a full render and a rename that only touches the label have to
   * produce the same lines in the same places, or the picture would depend on how it got there.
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
   * Rewrite the label of the one node a rename touched, leaving the rest of the picture alone.
   *
   * Typing in the outline is a `setText` per keystroke. Answering each one with a full rebuild
   * throws away the group a drag is holding and the inline editor a student may be typing into,
   * for a picture that is identical apart from a few characters. The layout is a pure function of
   * the text, so if the box this node is measured into has not changed, nothing else has moved.
   *
   * @param {Object} map - the map as it now stands.
   * @returns {boolean} false when the caller must render the whole picture instead.
   */
  function patchLabel(map) {
    if (!layout || !drawn) {
      return false;
    }
    const changed = layout.nodes.filter(
      box => map.nodes[box.id]?.text !== drawn.nodes[box.id]?.text
    );
    if (changed.length !== 1) {
      return false;
    }
    const [was] = changed;
    const node = map.nodes[was.id];
    const group = nodeElements.get(was.id);
    if (!node || !group) {
      return false;
    }

    const next = layoutMap(map, { mode: getLayoutMode() === 'tree' ? 'tree' : 'map' });
    const box = next.nodes.find(candidate => candidate.id === was.id);
    // A wider or taller box moves every node around it, and only a re-render can show that.
    if (!box || box.w !== was.w || box.h !== was.h) {
      return false;
    }

    drawLabel(group.querySelector('text.mm-node__text'), node, box);
    // Scanned rather than selected: node ids arrive from imported files as well as from crypto,
    // so they cannot be pasted into a selector, and there is one toggle per parent node.
    for (const toggle of overlay.querySelectorAll('.mm-canvas__toggle')) {
      if (toggle.dataset.toggleFor === was.id) {
        toggle.setAttribute('aria-label', toggleName(node, subtreeIds(map, was.id).length - 1));
      }
    }
    layout = next;
    drawn = map;
    return true;
  }

  /** Draw one node: box, wrapped text, symbol prefix, source and done glyphs, collapse badge. */
  function renderNode(map, box, selectedId) {
    const node = map.nodes[box.id];
    const colour = colourOf(map, box.id);
    const group = svgEl('g', { class: 'mm-node' });
    group.dataset.nodeId = box.id;

    if (box.id === map.rootId) {
      group.classList.add('mm-node--root');
    }

    if (box.id === selectedId) {
      group.classList.add('mm-node--selected');
      group.appendChild(selectionRing(box));
    }

    group.appendChild(
      svgEl('rect', {
        class: 'mm-node__box',
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        rx: CORNER_RADIUS,
        fill: colour.fill,
      })
    );

    const text = svgEl('text', {
      class: 'mm-node__text',
      fill: colour.ink,
      'text-anchor': 'middle',
    });
    drawLabel(text, node, box);
    group.appendChild(text);

    if (node.source && node.source.url) {
      const glyph = svgEl('text', {
        class: 'mm-node__glyph',
        x: box.x + box.w - 6,
        y: box.y + 14,
        fill: colour.ink,
        'text-anchor': 'end',
      });
      glyph.textContent = '\u{1F517}';
      group.appendChild(glyph);
    }

    if (node.done) {
      const tick = svgEl('text', {
        class: 'mm-node__glyph',
        x: box.x + 6,
        y: box.y + box.h - 6,
        fill: colour.ink,
      });
      tick.textContent = '✓';
      group.appendChild(tick);
    }

    if (node.children.length > 0) {
      const hidden = subtreeIds(map, box.id).length - 1;
      const badgeX = box.x + box.w;
      const badgeY = box.y + box.h / 2;
      group.appendChild(
        svgEl('circle', { class: 'mm-node__badge', cx: badgeX, cy: badgeY, r: 11 })
      );
      const badgeText = svgEl('text', {
        class: 'mm-node__badgeText',
        x: badgeX,
        y: badgeY + 4,
        'text-anchor': 'middle',
      });
      badgeText.textContent = node.collapsed ? String(hidden) : '−';
      group.appendChild(badgeText);

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'mm-canvas__toggle';
      toggle.dataset.toggleFor = box.id;
      toggle.textContent = node.collapsed ? '+' : '−';
      toggle.setAttribute('aria-label', toggleName(node, hidden));
      toggle.setAttribute('aria-expanded', node.collapsed ? 'false' : 'true');
      nodeCleanups.push(
        attachAccessibleHandler(
          toggle,
          `Mind map collapse ${box.id}`,
          () => toggleCollapse(box.id),
          {
            enableVisualFeedback: false,
          }
        )
      );
      addOverlay(toggle, badgeX - 11, badgeY - 11, 22, 22);
    }

    // Selection is bound before the drag behaviour on purpose: d3-drag stops immediate propagation
    // once it takes a mousedown, so a handler registered after it would never run. This is the
    // pointer half only: an SVG `<g>` cannot take focus, so the keyboard reaches these nodes
    // through the outline tree, which is the canonical editor (ADR 0001).
    nodeCleanups.push(
      attachInteractiveHandler(
        group,
        `Mind map node ${box.id}`,
        () => selection.set(box.id, { source: 'canvas' }),
        { enableVisualFeedback: false }
      )
    );

    // dblclick has no equivalent in the shared helper, and the race the helper guards against —
    // a document mousedown listener hiding the element first — cannot apply to a node the student
    // has already single-clicked. stopPropagation keeps the gesture off the zoom behaviour.
    const onDoubleClick = event => {
      event.preventDefault();
      event.stopPropagation();
      openEditor(box.id);
    };
    group.addEventListener('dblclick', onDoubleClick);
    nodeCleanups.push(() => group.removeEventListener('dblclick', onDoubleClick));

    select(group).call(dragBehaviour);

    nodesGroup.appendChild(group);
    nodeElements.set(box.id, group);
  }

  function renderLinks(map, placed) {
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
      linksGroup.appendChild(
        svgEl('path', {
          class: 'mm-link',
          d: `M ${fromX} ${fromY} Q ${midX} ${midY} ${toX} ${toY}`,
          'marker-end': `url(#${arrowId})`,
        })
      );
      if (link.label) {
        const label = svgEl('text', {
          class: 'mm-link__label',
          x: midX,
          y: midY + 10,
          'text-anchor': 'middle',
        });
        label.textContent = link.label;
        linksGroup.appendChild(label);
      }
    }
  }

  function render() {
    if (destroyed) {
      return;
    }
    const map = history.current();
    const mode = getLayoutMode() === 'tree' ? 'tree' : 'map';
    layout = layoutMap(map, { mode });
    drawn = map;

    closeEditor();
    for (const cleanup of nodeCleanups) {
      cleanup();
    }
    nodeCleanups = [];
    nodeElements = new Map();
    overlayItems = [];
    edgesGroup.replaceChildren();
    linksGroup.replaceChildren();
    nodesGroup.replaceChildren();
    overlay.replaceChildren();

    // The export menu reads these to render a picture of the layout the student is looking at.
    svg.dataset.layoutMode = mode;
    svg.setAttribute(
      'aria-label',
      `Map canvas, ${nodeCount(map)} nodes; the outline pane is the keyboard editor`
    );

    for (const edge of layout.edges) {
      edgesGroup.appendChild(
        svgEl('path', {
          class: 'mm-canvas__edge',
          d: edge.path,
          stroke: colourOf(map, edge.to).fill,
        })
      );
    }

    const placed = new Map(layout.nodes.map(node => [node.id, node]));
    renderLinks(map, placed);

    const selectedId = selection.get();
    for (const box of layout.nodes) {
      renderNode(map, box, selectedId);
    }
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

  const unsubscribeHistory = history.subscribe((map, opName) => {
    if (opName === 'setText' && patchLabel(map)) {
      return;
    }
    render();
  });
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
      if (destroyed) {
        return;
      }
      const id = selection.get();
      if (id && boxOf(id)) {
        // Not an easing: a size change is not a move the student asked for.
        ensureVisible(id, false);
        return;
      }
      fitToView(false);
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
      for (const cleanup of [...nodeCleanups, ...zoomCleanups]) {
        cleanup();
      }
      nodeCleanups = [];
      select(svg).on('.zoom', null);
      root.remove();
    },
    fitToView,
    zoomTo,
    getSvgElement() {
      return svg;
    },
  };
}
