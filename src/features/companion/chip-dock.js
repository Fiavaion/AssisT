/**
 * Chip dock — the single cluster AssisT's small floating chips live in.
 *
 * Each chip used to take its own slot on the bottom-left rail: the citation capture bar, the
 * "✍️ history" indicator and the "🎙️ lecture" toggle stacked up the left edge and, between them,
 * claimed about 160px of the page's bottom-left corner. Overnight release testing found the
 * consequence on a real page: `elementFromPoint` over a page's own Submit button returned
 * `assist-companion-lecture-toggle`, and a real mouse click never reached the Submit handler.
 * At 320px wide the same stack covered the label and text of the fields beside it.
 *
 * Two things fix that, and both belong in one place rather than in each chip:
 *
 *   1. One cluster instead of a column — a single row that the student can collapse to one small
 *      control, with the choice remembered. One footprint to keep clear of, not three.
 *   2. The cluster steps aside. Before it settles it looks at what is underneath: if a focusable
 *      control of the page's own would be behind it, the cluster lifts above that control, and it
 *      re-checks whenever the page scrolls or the window resizes.
 *
 * Placement still comes from the shared rail (src/utils/corner-slots.js) so the dock cannot land
 * on the Maths tools FAB; the rail gives the base offset and this module only ever lifts from it.
 * The lift is registered with the rail (placeInRail's `adjust`) rather than listening for a layout,
 * so every layout of that corner - first paint, a chip arriving, a scroll, a resize, or another
 * control's own re-layout - ends with the dock back off the page's buttons.
 *
 * @module features/companion/chip-dock
 */

import { Z } from '../../utils/z-index.js';
import {
  CORNER,
  EDGE_INSET,
  MIN_SLOT_SIZE,
  SLOT_GAP,
  layoutRail,
  placeInRail,
  releaseFromRail,
} from '../../utils/corner-slots.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';

const DOCK_ID = 'assist-companion-dock';
const CHIPS_ID = 'assist-companion-dock-chips';
const STYLE_ID = 'assist-companion-dock-styles';
const COLLAPSED_KEY = 'companionDockCollapsed';

/**
 * Fixed chip order, so a chip never swaps places with another between page loads. A chip not
 * listed here is appended after the known ones.
 */
const CHIP_ORDER = ['citation-capture-bar', 'authorship-indicator', 'lecture-toggle'];

/** Page controls the dock must not sit on top of. */
const FOCUSABLE_PAGE_CONTROL =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, ' +
  '[role="button"], [role="link"], [role="checkbox"], [role="tab"], [tabindex]';

/** How far up the viewport the dock may lift itself before it gives up and shrinks instead. */
const MAX_LIFT_RATIO = 0.5;

/**
 * At or below this width the dock starts collapsed unless the student has said otherwise. On a
 * 320px screen an expanded row of chips wraps over the labels and text of the fields beside it,
 * so the default there is the one small control.
 */
const NARROW_VIEWPORT_PX = 480;

let dock = null;
let chipRow = null;
let toggleBtn = null;
let toggleCleanup = null;
/** The student's remembered choice. */
let collapsed = false;
/** Collapsed because there was no room to lift clear — not the student's choice, never stored. */
let forcedCollapse = false;
let frameRequest = null;
let viewportListening = false;

const chips = new Map();

function injectDockStyles() {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .assist-companion-dock {
      position: fixed;
      display: flex;
      align-items: flex-end;
      gap: 8px;
      box-sizing: border-box;
      max-width: calc(100vw - ${EDGE_INSET * 2}px);
      padding: 0;
      margin: 0;
      z-index: ${Z.CONTROLS};
    }
    .assist-companion-dock__chips {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 6px;
      max-width: calc(100vw - ${EDGE_INSET * 2 + 56}px);
    }
    /* An author-level display:flex beats the UA's [hidden] rule, so collapsing would leave the
       chips on screen without this. */
    .assist-companion-dock__chips[hidden] {
      display: none;
    }
    .assist-companion-dock__chips > * {
      min-height: 32px;
    }
    .assist-companion-dock__toggle {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 32px;
      min-height: 32px;
      padding: 4px 8px;
      border: 1px solid #4e6f78;
      border-radius: 999px;
      background: #ffffff;
      color: #33525b;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 13px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      box-shadow: 0 2px 10px rgba(31, 41, 51, 0.18);
    }
    .assist-companion-dock__toggle:focus-visible {
      outline: 3px solid #1f6feb;
      outline-offset: 2px;
    }
    @media (forced-colors: active) {
      .assist-companion-dock__toggle { border: 1px solid ButtonText; }
    }
  `;
  document.head.appendChild(style);
}

function isCollapsed() {
  return collapsed || forcedCollapse;
}

function applyCollapsedState() {
  if (!chipRow || !toggleBtn) {
    return;
  }
  const hidden = isCollapsed();
  chipRow.hidden = hidden;
  toggleBtn.setAttribute('aria-expanded', hidden ? 'false' : 'true');
  toggleBtn.setAttribute('aria-label', hidden ? 'Show AssisT controls' : 'Hide AssisT controls');
  toggleBtn.textContent = hidden ? 'AssisT ▸' : 'AssisT ▾';
}

/**
 * Where the dock should sit so it covers none of the page's own focusable controls.
 *
 * Pure so it can be tested with real rectangles: jsdom reports every box as 0x0, which is
 * exactly the case where a layout bug hides.
 *
 * @param {number} base - offset from the bottom edge the rail assigned, in px
 * @param {number} dockHeight - measured height of the dock, in px
 * @param {{left: number, right: number, top: number, bottom: number}} dockBox - horizontal
 *   extent of the dock (top/bottom are ignored; the offset decides those)
 * @param {Array<{left: number, right: number, top: number, bottom: number}>} obstructions
 * @param {number} viewportHeight
 * @returns {{offset: number, fits: boolean}} where to sit, and whether it cleared everything
 */
export function liftClearOf(base, dockHeight, dockBox, obstructions, viewportHeight) {
  const ceiling = viewportHeight * MAX_LIFT_RATIO;
  let offset = base;

  // Lifting past one control can bring the dock under another, so relax a few times rather
  // than assuming one pass settles it. Four is plenty for a corner of a page.
  for (let pass = 0; pass < 4; pass += 1) {
    const top = viewportHeight - offset - dockHeight;
    const bottom = viewportHeight - offset;
    let lifted = offset;

    for (const box of obstructions) {
      const clearsVertically = box.bottom <= top || box.top >= bottom;
      const clearsHorizontally = box.right <= dockBox.left || box.left >= dockBox.right;
      if (clearsVertically || clearsHorizontally) {
        continue;
      }
      lifted = Math.max(lifted, viewportHeight - box.top + SLOT_GAP);
    }

    if (lifted === offset) {
      return { offset, fits: true };
    }
    if (lifted > ceiling) {
      return { offset: base, fits: false };
    }
    offset = lifted;
  }

  return { offset, fits: false };
}

/** Rectangles of the page's own focusable controls that are on screen right now. */
function pageControlBoxes() {
  const boxes = [];
  const viewportHeight = window.innerHeight || 0;
  const viewportWidth = window.innerWidth || 0;

  for (const el of document.querySelectorAll(FOCUSABLE_PAGE_CONTROL)) {
    if (el.closest('[id^="assist-"], [class*="assist-"]')) {
      continue;
    }
    if (el.disabled === true || el.tabIndex < 0) {
      continue;
    }
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      continue;
    }
    if (box.bottom < 0 || box.top > viewportHeight || box.right < 0 || box.left > viewportWidth) {
      continue;
    }
    boxes.push(box);
  }
  return boxes;
}

/**
 * Settle the dock: take the offset the rail assigned, then lift clear of the page's controls,
 * shrinking to the collapsed toggle if lifting alone cannot clear them.
 */
function settlePlacement() {
  if (!dock) {
    return;
  }
  const base = parseFloat(dock.style.bottom) || EDGE_INSET;
  const obstructions = pageControlBoxes();
  const box = dock.getBoundingClientRect();
  const height = dock.offsetHeight || box.height || 0;
  const viewportHeight = window.innerHeight || 0;

  let result = liftClearOf(base, height, box, obstructions, viewportHeight);

  if (!result.fits && !isCollapsed()) {
    // Nowhere to lift to: the smallest footprint AssisT has is the collapsed toggle on its own.
    forcedCollapse = true;
    applyCollapsedState();
    const shrunk = dock.getBoundingClientRect();
    result = liftClearOf(
      base,
      dock.offsetHeight || shrunk.height || 0,
      shrunk,
      obstructions,
      viewportHeight
    );
  } else if (result.fits && forcedCollapse) {
    forcedCollapse = false;
    applyCollapsedState();
  }

  dock.style.bottom = `${result.offset}px`;
}

function scheduleSettle() {
  if (!dock) {
    return;
  }
  if (typeof requestAnimationFrame !== 'function') {
    layoutRail(CORNER.BOTTOM_LEFT);
    return;
  }
  if (frameRequest !== null) {
    return;
  }
  frameRequest = requestAnimationFrame(() => {
    frameRequest = null;
    // Re-run the rail so the base offset is current, then settle on top of it.
    layoutRail(CORNER.BOTTOM_LEFT);
  });
}

function startViewportWatch() {
  if (viewportListening) {
    return;
  }
  viewportListening = true;
  window.addEventListener('scroll', scheduleSettle, { passive: true, capture: true });
  window.addEventListener('resize', scheduleSettle, { passive: true });
}

function stopViewportWatch() {
  if (!viewportListening) {
    return;
  }
  viewportListening = false;
  window.removeEventListener('scroll', scheduleSettle, { capture: true });
  window.removeEventListener('resize', scheduleSettle);
  if (frameRequest !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(frameRequest);
  }
  frameRequest = null;
}

async function storeCollapsed(value) {
  try {
    await chrome.storage.local.set({ [COLLAPSED_KEY]: value });
  } catch {
    // The choice still applies for this page; remembering it is a convenience.
  }
}

async function loadCollapsed() {
  let remembered;
  try {
    const stored = await chrome.storage.local.get(COLLAPSED_KEY);
    remembered = stored ? stored[COLLAPSED_KEY] : undefined;
  } catch {
    // No remembered choice: fall through to the width-based default.
  }
  const start =
    typeof remembered === 'boolean'
      ? remembered
      : (window.innerWidth || 0) > 0 && window.innerWidth <= NARROW_VIEWPORT_PX;

  if (start !== collapsed) {
    collapsed = start;
    applyCollapsedState();
    layoutRail(CORNER.BOTTOM_LEFT);
  }
}

function mountDock() {
  if (dock) {
    return dock;
  }
  injectDockStyles();

  dock = document.createElement('div');
  dock.id = DOCK_ID;
  dock.className = 'assist-companion-dock';
  // A named landmark, not a plain group: everything AssisT puts in the corner of the page is
  // inside it, so a student navigating the host page by landmark can reach our controls and skip
  // past them, and none of it is content outside every landmark any more (the citation capture bar
  // was reported that way). The chips follow in the order they are read on screen, so the tab order
  // through the dock is its visual order (SC 2.4.3).
  dock.setAttribute('role', 'region');
  dock.setAttribute('aria-label', 'AssisT controls');

  toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'assist-companion-dock__toggle';
  toggleBtn.setAttribute('aria-controls', CHIPS_ID);

  chipRow = document.createElement('div');
  chipRow.id = CHIPS_ID;
  chipRow.className = 'assist-companion-dock__chips';

  dock.appendChild(toggleBtn);
  dock.appendChild(chipRow);
  applyCollapsedState();

  toggleCleanup = attachAccessibleHandler(toggleBtn, 'AssisT controls', () => {
    collapsed = !isCollapsed();
    forcedCollapse = false;
    applyCollapsedState();
    layoutRail(CORNER.BOTTOM_LEFT);
    storeCollapsed(collapsed);
  });

  document.body.appendChild(dock);
  placeInRail(dock, 'chip-dock', { adjust: settlePlacement });
  startViewportWatch();
  loadCollapsed();

  return dock;
}

/** Put the chips back in their fixed order after one has been added or removed. */
function reorderChips() {
  if (!chipRow) {
    return;
  }
  const ordered = [...chips.entries()].sort(
    (a, b) =>
      (CHIP_ORDER.indexOf(a[0]) + 1 || CHIP_ORDER.length + 1) -
      (CHIP_ORDER.indexOf(b[0]) + 1 || CHIP_ORDER.length + 1)
  );
  for (const [, el] of ordered) {
    chipRow.appendChild(el);
  }
}

/**
 * Put a chip in the dock, mounting the dock if this is the first one.
 *
 * The chip keeps its own markup, name and role — the dock only decides where it sits — so a
 * feature can be reverted by removing its call without touching anything else.
 *
 * @param {string} id - a CHIP_ORDER key; re-docking the same id replaces it
 * @param {HTMLElement} el
 * @returns {() => void} remove this chip from the dock (safe to call more than once)
 */
export function dockChip(id, el) {
  mountDock();
  chips.set(id, el);
  reorderChips();
  layoutRail(CORNER.BOTTOM_LEFT);
  return () => undockChip(id);
}

/**
 * Take a chip out of the dock, unmounting the dock once the last chip has gone so the corner is
 * left to the page.
 * @param {string} id
 */
export function undockChip(id) {
  const el = chips.get(id);
  if (!el) {
    return;
  }
  chips.delete(id);
  el.remove();
  if (chips.size === 0) {
    unmountDock();
    return;
  }
  layoutRail(CORNER.BOTTOM_LEFT);
}

/**
 * How far the dock reaches up from the bottom edge, in px — what a wide floating surface has to
 * clear to avoid covering the chips. 0 when no dock is on the page.
 * @returns {number}
 */
export function dockExtent() {
  if (!dock) {
    return 0;
  }
  const bottom = parseFloat(dock.style.bottom) || EDGE_INSET;
  // Same floor the rail uses when an element cannot be measured, so a card can never be placed
  // closer to the dock than one target height.
  const height = Math.max(dock.offsetHeight || 0, MIN_SLOT_SIZE);
  return bottom + height + SLOT_GAP;
}

/** Remove the dock and everything in it. Idempotent. */
export function unmountDock() {
  stopViewportWatch();
  toggleCleanup?.();
  toggleCleanup = null;
  releaseFromRail('chip-dock');
  chips.clear();
  dock?.remove();
  document.getElementById(STYLE_ID)?.remove();
  dock = null;
  chipRow = null;
  toggleBtn = null;
  forcedCollapse = false;
  // The next dock reads the remembered choice from storage for itself.
  collapsed = false;
}
