/**
 * @jest-environment jsdom
 *
 * The chip dock — one collapsible cluster for AssisT's small floating chips.
 *
 * What is under test is what real Chrome caught and jsdom could not: the chips covered the page's
 * own Submit button, so a real click never reached it. The placement maths is therefore exercised
 * as a pure function with real rectangles (jsdom reports every box as 0x0), and the dock's own
 * behaviour — one cluster, fixed order, a keyboard-operable collapse that is remembered — is
 * exercised against the DOM.
 *
 * EVENT DISPATCH NOTE: the collapse control uses attachAccessibleHandler(), which wires mousedown
 * plus Enter/Space. Trigger it with a mousedown or a keydown, never a click.
 */

import {
  dockChip,
  undockChip,
  dockExtent,
  liftClearOf,
  unmountDock,
} from '../../../src/features/companion/chip-dock.js';
import { EDGE_INSET, SLOT_GAP, resetRails } from '../../../src/utils/corner-slots.js';

const DOCK_ID = 'assist-companion-dock';
const TOGGLE = '.assist-companion-dock__toggle';
const CHIPS = '#assist-companion-dock-chips';

function chip(id, text) {
  const el = document.createElement('button');
  el.type = 'button';
  el.id = `test-${id}`;
  el.textContent = text;
  return el;
}

function box(left, top, right, bottom) {
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  resetRails();
  chrome.storage.local.get.mockResolvedValue({});
  chrome.storage.local.set.mockResolvedValue(undefined);
});

afterEach(() => unmountDock());

describe('the cluster', () => {
  test('the first chip mounts the dock, and every chip lands inside it', () => {
    const cite = chip('cite', 'Cite this source');
    dockChip('citation-capture-bar', cite);

    const dock = document.getElementById(DOCK_ID);
    expect(dock).not.toBeNull();
    expect(dock.getAttribute('role')).toBe('region');
    expect(dock.getAttribute('aria-label')).toBe('AssisT controls');
    expect(dock.querySelector(CHIPS).contains(cite)).toBe(true);
    expect(document.querySelectorAll(`#${DOCK_ID}`)).toHaveLength(1);
  });

  test('chips keep a fixed order however they arrive', () => {
    const lecture = chip('lecture', '🎙️ lecture');
    const cite = chip('cite', 'Cite this source');
    dockChip('lecture-toggle', lecture);
    dockChip('citation-capture-bar', cite);

    const order = [...document.querySelectorAll(`${CHIPS} > *`)];
    expect(order).toEqual([cite, lecture]);
  });

  test('the tab order through the dock is the order the dock is read in', () => {
    // On screen the dock is one row: the collapse control, then the chips. Tab follows the document,
    // so the document order has to be that order - the chips used to be three separate elements
    // mounted in whatever order their features happened to start in, and Tab visited them in that
    // order rather than the one on screen (SC 2.4.3).
    const lecture = chip('lecture', '🎙️ lecture');
    const history = chip('history', '✍️ history');
    const cite = chip('cite', 'Cite this source');
    dockChip('lecture-toggle', lecture);
    dockChip('authorship-indicator', history);
    dockChip('citation-capture-bar', cite);

    const focusable = [...document.getElementById(DOCK_ID).querySelectorAll('button')];
    expect(focusable).toEqual([document.querySelector(TOGGLE), cite, history, lecture]);
  });

  test('the dock goes away with the last chip, leaving the corner to the page', () => {
    dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
    dockChip('citation-capture-bar', chip('cite', 'Cite'));

    undockChip('lecture-toggle');
    expect(document.getElementById(DOCK_ID)).not.toBeNull();

    undockChip('citation-capture-bar');
    expect(document.getElementById(DOCK_ID)).toBeNull();
  });
});

describe('collapsing', () => {
  test('the collapse control is a named, keyboard-operable button with a 24px target', () => {
    dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
    const toggle = document.querySelector(TOGGLE);

    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Hide AssisT controls');
    expect(toggle.getAttribute('aria-controls')).toBe('assist-companion-dock-chips');
    // The 24px floor (SC 2.5.8) is set in the dock's own stylesheet, not inline.
    const styles = document.getElementById('assist-companion-dock-styles').textContent;
    expect(styles).toContain('min-height: 32px');
    // The row's own display:flex would otherwise beat the UA's [hidden] rule and collapsing
    // would leave the chips on screen.
    expect(styles).toContain('.assist-companion-dock__chips[hidden]');
  });

  test('Enter on the collapse control hides the chips and remembers the choice', () => {
    dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
    const toggle = document.querySelector(TOGGLE);

    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(document.querySelector(CHIPS).hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Show AssisT controls');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ companionDockCollapsed: true });
  });

  test('a second press expands it again', () => {
    dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
    const toggle = document.querySelector(TOGGLE);

    toggle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    toggle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

    expect(document.querySelector(CHIPS).hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({ companionDockCollapsed: false });
  });

  test('a 320px screen starts collapsed, so nothing covers the fields beside it', async () => {
    const width = window.innerWidth;
    window.innerWidth = 320;
    try {
      dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
      for (let i = 0; i < 4; i++) {
        await Promise.resolve();
      }
      expect(document.querySelector(CHIPS).hidden).toBe(true);
    } finally {
      window.innerWidth = width;
    }
  });

  test('a student who expanded it on a narrow screen keeps it expanded', async () => {
    const width = window.innerWidth;
    window.innerWidth = 320;
    chrome.storage.local.get.mockResolvedValue({ companionDockCollapsed: false });
    try {
      dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
      for (let i = 0; i < 4; i++) {
        await Promise.resolve();
      }
      expect(document.querySelector(CHIPS).hidden).toBe(false);
    } finally {
      window.innerWidth = width;
    }
  });

  test('a remembered collapsed state is restored on the next page', async () => {
    chrome.storage.local.get.mockResolvedValue({ companionDockCollapsed: true });
    dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));

    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
    }

    expect(document.querySelector(CHIPS).hidden).toBe(true);
    expect(document.querySelector(TOGGLE).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('staying off the page own controls', () => {
  const VIEWPORT = 700;
  const dockBox = box(16, 640, 320, 690);

  test('it stays at the rail offset when nothing is underneath', () => {
    const away = box(600, 100, 700, 140);
    expect(liftClearOf(EDGE_INSET, 50, dockBox, [away], VIEWPORT)).toEqual({
      offset: EDGE_INSET,
      fits: true,
    });
  });

  test('it lifts above a page control it would otherwise cover', () => {
    // A Submit button at the bottom left — the exact shape the overnight run found.
    const submit = box(20, 650, 120, 682);
    const result = liftClearOf(EDGE_INSET, 50, dockBox, [submit], VIEWPORT);

    expect(result.fits).toBe(true);
    expect(result.offset).toBe(VIEWPORT - submit.top + SLOT_GAP);
    // The dock's new bottom edge is above the control's top edge, so clicks reach it.
    expect(VIEWPORT - result.offset).toBeLessThanOrEqual(submit.top);
  });

  test('a control beside the dock, not under it, never moves it', () => {
    const beside = box(400, 650, 500, 682);
    expect(liftClearOf(EDGE_INSET, 50, dockBox, [beside], VIEWPORT).offset).toBe(EDGE_INSET);
  });

  test('it clears a second control that the first lift brought it under', () => {
    const lower = box(20, 650, 120, 682);
    const higher = box(20, 570, 120, 602);
    const result = liftClearOf(EDGE_INSET, 50, dockBox, [lower, higher], VIEWPORT);

    expect(result.fits).toBe(true);
    expect(result.offset).toBe(VIEWPORT - higher.top + SLOT_GAP);
  });

  test('it reports that it does not fit rather than climbing up the page', () => {
    // A control filling the lower half of the viewport: lifting clear would put the dock
    // halfway up the page, which is worse than shrinking.
    const tall = box(0, 200, 400, 690);
    const result = liftClearOf(EDGE_INSET, 50, dockBox, [tall], VIEWPORT);

    expect(result.fits).toBe(false);
    expect(result.offset).toBe(EDGE_INSET);
  });
});

test('dockExtent reports 0 with no dock, and a clearance once one is mounted', () => {
  expect(dockExtent()).toBe(0);
  dockChip('lecture-toggle', chip('lecture', '🎙️ lecture'));
  expect(dockExtent()).toBeGreaterThan(EDGE_INSET);
});
