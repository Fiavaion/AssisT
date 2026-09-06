/**
 * @fileoverview Corner slots - the one place that decides where AssisT's persistent
 * floating controls sit on a host page.
 *
 * Every feature used to pick its own `position: fixed` corner and inset, so controls from
 * unrelated features landed on the same few pixels: the Maths tools FAB, the citation
 * capture bar, the lecture companion toggle and the Authorship Shield indicator all claimed
 * the bottom-left corner at 16-20px. Whichever mounted last swallowed the others' pointer
 * events, so a student could see a control and never be able to press it - WCAG 2.2
 * SC 2.5.8 Target Size in practice, and invisible to unit tests because each control is
 * perfectly correct on its own.
 *
 * The convention: each corner is a rail. A control declares a slot (corner + index) in
 * SLOTS below, then calls placeInRail() once it is in the DOM. The rail stacks its members
 * in index order, measuring each one, so the control nearest the corner always sits at the
 * corner however many of its neighbours are switched on. Index order is fixed, so a control
 * never swaps places with another between page loads.
 *
 * Wide, variable-height surfaces get a lane instead of a slot: they own their corner and
 * stack themselves inside it (the companion cards, see restackFloatingCards). A lane still
 * takes a slot entry so nothing else can be assigned that corner by accident.
 *
 * Z-order stays with src/utils/z-index.js; this module decides position only.
 */

/** The four corners a rail can run from. */
export const CORNER = Object.freeze({
  TOP_LEFT: 'top-left',
  TOP_RIGHT: 'top-right',
  BOTTOM_LEFT: 'bottom-left',
  BOTTOM_RIGHT: 'bottom-right',
});

/**
 * Distance from the viewport edges to the first slot, in px. Wide enough to clear a host
 * page's own scrollbars (~15px in Chrome), so a rail never sits on top of one.
 */
export const EDGE_INSET = 16;

/** Clear space between two neighbouring slots, in px. */
export const SLOT_GAP = 12;

/**
 * Height a slot is assumed to take when the element cannot be measured (jsdom, or an
 * element laid out after placement). 44px is the target size the extension guarantees, so
 * the fallback can never stack two controls closer than a full target.
 */
export const MIN_SLOT_SIZE = 44;

/**
 * Every persistent floating control AssisT injects into a host page.
 *
 * `defaultOn` means "on screen without the student turning anything on": always-on, or on
 * by default on an LMS page. Those are the ones that must never share a place.
 *
 * @type {Readonly<Record<string, {corner: string, index: number, defaultOn: boolean,
 *   lane?: boolean, label: string}>>}
 */
export const SLOTS = Object.freeze({
  'maths-fab': {
    corner: CORNER.BOTTOM_LEFT,
    index: 0,
    defaultOn: false,
    label: 'Maths tools button',
  },
  'citation-capture-bar': {
    corner: CORNER.BOTTOM_LEFT,
    index: 1,
    defaultOn: true,
    label: 'Citation capture bar',
  },
  'lecture-toggle': {
    corner: CORNER.BOTTOM_LEFT,
    index: 2,
    defaultOn: true,
    label: 'Lecture companion toggle',
  },
  'authorship-indicator': {
    corner: CORNER.BOTTOM_LEFT,
    index: 3,
    defaultOn: true,
    label: 'Authorship Shield indicator',
  },
  'companion-card-lane': {
    corner: CORNER.BOTTOM_RIGHT,
    index: 0,
    defaultOn: true,
    lane: true,
    label: 'Companion cards',
  },
  'text-stats-badge': {
    corner: CORNER.TOP_LEFT,
    index: 0,
    defaultOn: true,
    label: 'Text statistics badge',
  },
});

/** Which viewport edges a corner is measured from. */
function edgesOf(corner) {
  return {
    block: corner === CORNER.TOP_LEFT || corner === CORNER.TOP_RIGHT ? 'top' : 'bottom',
    inline: corner === CORNER.TOP_LEFT || corner === CORNER.BOTTOM_LEFT ? 'left' : 'right',
  };
}

/**
 * @param {string} slotId
 * @returns {{corner: string, index: number, defaultOn: boolean, lane?: boolean, label: string}}
 */
export function slotFor(slotId) {
  const slot = SLOTS[slotId];
  if (!slot) {
    throw new Error(`corner-slots: unknown slot "${slotId}" - add it to SLOTS first`);
  }
  return slot;
}

/** Slot ids on one corner, nearest the corner first. */
export function slotIdsFor(corner) {
  return Object.keys(SLOTS)
    .filter(id => SLOTS[id].corner === corner)
    .sort((a, b) => SLOTS[a].index - SLOTS[b].index);
}

/** Live rail members: slot id -> element. */
const members = new Map();

function measure(el) {
  return Math.max(el.offsetHeight || 0, MIN_SLOT_SIZE);
}

/**
 * Position every member of one rail, nearest the corner first.
 *
 * A member holds its place until it is released, even if its element has left the page: a
 * feature that forgets to release leaves a gap, never an overlap, and the map is keyed by
 * slot id so it cannot grow past the registry. Heights are re-measured on every layout, so
 * a control placed before it was in the document is corrected as soon as its rail moves.
 *
 * @param {string} corner - a CORNER value
 * @returns {number} the offset, in px, where the next slot on this rail would start
 */
export function layoutRail(corner) {
  const { block, inline } = edgesOf(corner);
  let offset = EDGE_INSET;

  for (const id of slotIdsFor(corner)) {
    const el = members.get(id);
    if (!el) {
      continue;
    }
    el.style.position = 'fixed';
    el.style[inline] = `${EDGE_INSET}px`;
    el.style[block] = `${offset}px`;
    offset += measure(el) + SLOT_GAP;
  }

  return offset;
}

/**
 * Give an element its declared slot and lay its rail out again.
 *
 * @param {HTMLElement} el - the control
 * @param {string} slotId - a key of SLOTS
 * @returns {() => void} a release function, safe to call more than once
 */
export function placeInRail(el, slotId) {
  const slot = slotFor(slotId);
  members.set(slotId, el);
  layoutRail(slot.corner);
  return () => releaseFromRail(slotId);
}

/**
 * Drop a control out of its rail and close the gap it leaves.
 * @param {string} slotId - a key of SLOTS
 */
export function releaseFromRail(slotId) {
  const slot = slotFor(slotId);
  if (members.delete(slotId)) {
    layoutRail(slot.corner);
  }
}

/**
 * How far a rail currently reaches from its corner, in px - i.e. the offset a panel must
 * clear to sit above every control on that rail. Lays the rail out on the way, so the
 * answer reflects the controls' measured heights right now.
 *
 * @param {string} corner - a CORNER value
 * @returns {number}
 */
export function railExtent(corner) {
  return layoutRail(corner);
}

/** Test seam: forget every placed control. */
export function resetRails() {
  members.clear();
}
