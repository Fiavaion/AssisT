/**
 * @jest-environment jsdom
 *
 * Corner slots — the shared placement convention for the extension's persistent floating
 * controls. The rules under test are the ones a covered control breaks in practice:
 * no two controls that can be on screen together may resolve to the same place, and a
 * control nearest its corner must sit at the corner whatever else is switched on.
 */

import {
  CORNER,
  EDGE_INSET,
  MIN_SLOT_SIZE,
  SLOT_GAP,
  SLOTS,
  layoutRail,
  placeInRail,
  railExtent,
  releaseFromRail,
  resetRails,
  slotFor,
  slotIdsFor,
} from '../../../src/utils/corner-slots.js';

/** Mount a stand-in control of a known height and give it its slot. */
function mount(slotId, height = 0) {
  const el = document.createElement('button');
  el.textContent = slotId;
  Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
  document.body.appendChild(el);
  placeInRail(el, slotId);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '';
  resetRails();
});

describe('the registry', () => {
  test('no two controls are assigned the same corner and index', () => {
    const seen = new Map();
    for (const [id, slot] of Object.entries(SLOTS)) {
      const key = `${slot.corner}#${slot.index}`;
      expect(seen.has(key)).toBe(false);
      seen.set(key, id);
    }
  });

  test('every default-on control resolves to a place of its own', () => {
    const defaultOn = Object.entries(SLOTS).filter(([, slot]) => slot.defaultOn);
    expect(defaultOn.length).toBeGreaterThan(1);

    const places = defaultOn.map(([, slot]) => `${slot.corner}#${slot.index}`);
    expect(new Set(places).size).toBe(places.length);
  });

  test('slotFor rejects an id that is not in the registry', () => {
    expect(() => slotFor('not-a-control')).toThrow(/unknown slot/);
  });

  test('slotIdsFor lists a corner nearest-first', () => {
    const ids = slotIdsFor(CORNER.BOTTOM_LEFT);
    const indexes = ids.map(id => SLOTS[id].index);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(ids[0]).toBe('maths-fab');
  });
});

describe('rail layout', () => {
  test('the first control sits at the corner inset', () => {
    const fab = mount('maths-fab');
    expect(fab.style.position).toBe('fixed');
    expect(fab.style.left).toBe(`${EDGE_INSET}px`);
    expect(fab.style.bottom).toBe(`${EDGE_INSET}px`);
  });

  test('every default-on control on one rail gets a distinct offset', () => {
    const bottomLeft = slotIdsFor(CORNER.BOTTOM_LEFT);
    const els = bottomLeft.map(id => mount(id));
    const offsets = els.map(el => parseFloat(el.style.bottom));

    expect(new Set(offsets).size).toBe(offsets.length);
    for (let i = 1; i < offsets.length; i++) {
      expect(offsets[i] - offsets[i - 1]).toBeGreaterThanOrEqual(MIN_SLOT_SIZE);
    }
  });

  test('a measured control pushes its neighbour clear of its full height', () => {
    mount('maths-fab', 80);
    const next = mount('citation-capture-bar', 40);
    expect(next.style.bottom).toBe(`${EDGE_INSET + 80 + SLOT_GAP}px`);
  });

  test('the control nearest the corner keeps the corner when a neighbour mounts first', () => {
    const later = mount('authorship-indicator');
    const fab = mount('maths-fab');
    expect(fab.style.bottom).toBe(`${EDGE_INSET}px`);
    expect(parseFloat(later.style.bottom)).toBeGreaterThan(EDGE_INSET);
  });

  test('releasing a slot closes the gap it leaves', () => {
    mount('maths-fab');
    const lecture = mount('lecture-toggle');
    expect(parseFloat(lecture.style.bottom)).toBeGreaterThan(EDGE_INSET);

    releaseFromRail('maths-fab');
    expect(lecture.style.bottom).toBe(`${EDGE_INSET}px`);
  });

  test('the release function returned by placeInRail does the same', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const release = placeInRail(el, 'maths-fab');
    const lecture = mount('lecture-toggle');

    release();
    release(); // idempotent
    expect(lecture.style.bottom).toBe(`${EDGE_INSET}px`);
  });

  test('a control placed before it reaches the page is corrected once its rail moves', () => {
    const bar = document.createElement('div');
    Object.defineProperty(bar, 'offsetHeight', { value: 90, configurable: true });
    placeInRail(bar, 'maths-fab');
    expect(bar.style.bottom).toBe(`${EDGE_INSET}px`);

    document.body.appendChild(bar);
    const lecture = mount('lecture-toggle');
    expect(lecture.style.bottom).toBe(`${EDGE_INSET + 90 + SLOT_GAP}px`);
  });

  test('a member holds its place until it is released, so a gap is never an overlap', () => {
    const fab = mount('maths-fab');
    const lecture = mount('lecture-toggle');
    const held = lecture.style.bottom;
    fab.remove();

    layoutRail(CORNER.BOTTOM_LEFT);
    expect(lecture.style.bottom).toBe(held);

    releaseFromRail('maths-fab');
    expect(lecture.style.bottom).toBe(`${EDGE_INSET}px`);
  });

  test('a right-hand corner is measured from its own edges', () => {
    const badge = mount('text-stats-badge');
    expect(badge.style.right).toBe(`${EDGE_INSET}px`);
    expect(badge.style.bottom).toBe(`${EDGE_INSET}px`);
    expect(badge.style.left).toBe('');
  });

  test('the companion-card lane starts above the badge, and at the corner without it', () => {
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);

    mount('text-stats-badge', 70);
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET + 70 + SLOT_GAP);
  });

  test('a control the student cannot see takes no space on its rail', () => {
    const badge = mount('text-stats-badge', 70);
    badge.style.display = 'none';
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET);

    badge.style.display = 'block';
    expect(railExtent(CORNER.BOTTOM_RIGHT)).toBe(EDGE_INSET + 70 + SLOT_GAP);
  });

  test('a hidden control does not push its neighbours up the rail', () => {
    const fab = mount('maths-fab', 48);
    const lecture = mount('lecture-toggle', 34);
    expect(lecture.style.bottom).toBe(`${EDGE_INSET + 48 + SLOT_GAP}px`);

    fab.hidden = true;
    layoutRail(CORNER.BOTTOM_LEFT);
    expect(lecture.style.bottom).toBe(`${EDGE_INSET}px`);
  });

  test('railExtent reports where a panel must start to clear the rail', () => {
    expect(railExtent(CORNER.BOTTOM_LEFT)).toBe(EDGE_INSET);
    mount('maths-fab', 48);
    expect(railExtent(CORNER.BOTTOM_LEFT)).toBe(EDGE_INSET + 48 + SLOT_GAP);
  });

  test('resetRails forgets every placed control', () => {
    mount('maths-fab', 48);
    resetRails();
    expect(railExtent(CORNER.BOTTOM_LEFT)).toBe(EDGE_INSET);
  });
});
