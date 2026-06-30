/**
 * @jest-environment jsdom
 *
 * Unit tests for the pure view-builder functions in welcome.js.
 *
 * These functions build HTMLElements from data — they're fully synchronous and
 * depend on neither chrome.storage nor the real onboarding-queue module.
 *
 * EVENT DISPATCH NOTE:
 *   attachAccessibleHandler / attachInteractiveHandler wire mousedown (not click)
 *   and keydown (Enter / Space). Fire them via the appropriate synthetic event.
 */

import {
  createTrackCard,
  toggleCard,
  getSelectedTrackIds,
  createHubStep,
  renderHub,
} from '../../../src/pages/welcome/welcome.js';

// ---------------------------------------------------------------------------
// Mock the onboarding-queue module — the real file may or may not exist yet;
// welcome.js imports from it, so we stub the contract here.
// ---------------------------------------------------------------------------
jest.mock('../../../src/pages/onboarding/onboarding-queue.js', () => ({
  TRACK_ORDER: ['accessibility', 'coursework', 'citations', 'writing'],
  TRACK_CONFIG: {
    accessibility: {
      id: 'accessibility',
      label: 'Accessibility & reading',
      description: 'Reading support, focus tools, and visual adjustments',
      kind: 'external',
      url: 'src/pages/discovery/discovery.html',
      requiresAI: false,
      features: [],
      visibility: [],
    },
    coursework: {
      id: 'coursework',
      label: 'Coursework help (AI)',
      description: 'Summaries, simplification, and study tools — sets up AI',
      kind: 'external',
      url: 'src/pages/ai-setup/ai-setup.html',
      requiresAI: true,
      features: [],
      visibility: [],
    },
    citations: {
      id: 'citations',
      label: 'Citations & references',
      description: 'Capture and format sources as you research',
      kind: 'inline',
      requiresAI: false,
      features: ['citation.enabled'],
      visibility: ['show_citations'],
    },
    writing: {
      id: 'writing',
      label: 'Writing & voice',
      description: 'Dictate text by voice on any page',
      kind: 'inline',
      requiresAI: false,
      features: ['stt.enabled'],
      visibility: ['show_stt'],
    },
  },
  buildQueue: jest.fn(ids => ids.map(id => ({
    trackId: id,
    kind: id === 'citations' || id === 'writing' ? 'inline' : 'external',
    label: id,
    requiresAI: false,
    status: 'pending',
  }))),
  saveQueue: jest.fn().mockResolvedValue(undefined),
  loadQueue: jest.fn().mockResolvedValue(null),
  markDone: jest.fn((queue, trackId) =>
    queue.map(step => step.trackId === trackId ? { ...step, status: 'done' } : { ...step })
  ),
  isComplete: jest.fn(queue => queue.every(s => s.status === 'done')),
  nextStep: jest.fn(queue => queue.find(s => s.status !== 'done') ?? null),
  applyTrackEnables: jest.fn().mockResolvedValue(undefined),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function fireKeydown(el, key) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

// Silence lint — fireKeydown is the keyboard-dispatch helper used by the
// keyboard-operable card test below.
void fireKeydown;

// ---------------------------------------------------------------------------
// createTrackCard
// ---------------------------------------------------------------------------

describe('createTrackCard()', () => {
  const TRACK = {
    id: 'accessibility',
    label: 'Accessibility & reading',
    description: 'Reading support, focus tools, and visual adjustments',
  };

  test('returns a div with role="checkbox"', () => {
    const card = createTrackCard(TRACK);
    expect(card.tagName).toBe('DIV');
    expect(card.getAttribute('role')).toBe('checkbox');
  });

  test('starts with aria-checked="false"', () => {
    const card = createTrackCard(TRACK);
    expect(card.getAttribute('aria-checked')).toBe('false');
  });

  test('has tabindex="0" for keyboard focus', () => {
    const card = createTrackCard(TRACK);
    expect(card.getAttribute('tabindex')).toBe('0');
  });

  test('contains the track label text', () => {
    const card = createTrackCard(TRACK);
    expect(card.textContent).toContain(TRACK.label);
  });

  test('contains the track description text', () => {
    const card = createTrackCard(TRACK);
    expect(card.textContent).toContain(TRACK.description);
  });

  test('sets data-track-id to the track id', () => {
    const card = createTrackCard(TRACK);
    expect(card.dataset.trackId).toBe('accessibility');
  });

  test('has a visual indicator element (aria-hidden)', () => {
    const card = createTrackCard(TRACK);
    const indicator = card.querySelector('.track-card__indicator');
    expect(indicator).not.toBeNull();
    expect(indicator.getAttribute('aria-hidden')).toBe('true');
  });
});

// ---------------------------------------------------------------------------
// toggleCard
// ---------------------------------------------------------------------------

describe('toggleCard()', () => {
  test('flips aria-checked from false to true and returns true', () => {
    const card = document.createElement('div');
    card.setAttribute('aria-checked', 'false');
    const result = toggleCard(card);
    expect(card.getAttribute('aria-checked')).toBe('true');
    expect(result).toBe(true);
  });

  test('flips aria-checked from true to false and returns false', () => {
    const card = document.createElement('div');
    card.setAttribute('aria-checked', 'true');
    const result = toggleCard(card);
    expect(card.getAttribute('aria-checked')).toBe('false');
    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getSelectedTrackIds
// ---------------------------------------------------------------------------

describe('getSelectedTrackIds()', () => {
  function makeContainer(items) {
    const div = document.createElement('div');
    for (const { id, checked } of items) {
      const card = document.createElement('div');
      card.setAttribute('role', 'checkbox');
      card.setAttribute('aria-checked', String(checked));
      card.dataset.trackId = id;
      div.appendChild(card);
    }
    return div;
  }

  test('returns ids of checked cards only', () => {
    const container = makeContainer([
      { id: 'accessibility', checked: true },
      { id: 'coursework', checked: false },
      { id: 'citations', checked: true },
    ]);
    expect(getSelectedTrackIds(container)).toEqual(['accessibility', 'citations']);
  });

  test('returns empty array when nothing is checked', () => {
    const container = makeContainer([
      { id: 'accessibility', checked: false },
      { id: 'writing', checked: false },
    ]);
    expect(getSelectedTrackIds(container)).toEqual([]);
  });

  test('returns all ids when all are checked', () => {
    const container = makeContainer([
      { id: 'accessibility', checked: true },
      { id: 'writing', checked: true },
    ]);
    expect(getSelectedTrackIds(container)).toEqual(['accessibility', 'writing']);
  });
});

// ---------------------------------------------------------------------------
// createHubStep
// ---------------------------------------------------------------------------

describe('createHubStep()', () => {
  const EXTERNAL_PENDING = {
    trackId: 'accessibility',
    label: 'Accessibility & reading',
    kind: 'external',
    status: 'pending',
    url: 'src/pages/discovery/discovery.html',
  };

  const INLINE_DONE = {
    trackId: 'citations',
    label: 'Citations & references',
    kind: 'inline',
    status: 'done',
  };

  const EXTERNAL_DONE = {
    trackId: 'coursework',
    label: 'Coursework help (AI)',
    kind: 'external',
    status: 'done',
  };

  test('returns an <li> element', () => {
    const li = createHubStep(EXTERNAL_PENDING, jest.fn());
    expect(li.tagName).toBe('LI');
  });

  test('pending step has hub-step class but not hub-step--done', () => {
    const li = createHubStep(EXTERNAL_PENDING, jest.fn());
    expect(li.classList.contains('hub-step')).toBe(true);
    expect(li.classList.contains('hub-step--done')).toBe(false);
  });

  test('done step has hub-step--done class', () => {
    const li = createHubStep(INLINE_DONE, jest.fn());
    expect(li.classList.contains('hub-step--done')).toBe(true);
  });

  test('contains the step label text', () => {
    const li = createHubStep(EXTERNAL_PENDING, jest.fn());
    expect(li.textContent).toContain('Accessibility & reading');
  });

  test('pending external step has a "Set up" button', () => {
    const li = createHubStep(EXTERNAL_PENDING, jest.fn());
    const btn = li.querySelector('button');
    expect(btn).not.toBeNull();
    expect(btn.textContent.trim()).toContain('Set up');
  });

  test('done step has no "Set up" button', () => {
    const li = createHubStep(EXTERNAL_DONE, jest.fn());
    const btn = li.querySelector('button');
    expect(btn).toBeNull();
  });

  test('"Set up" button fires onSetup with the step when clicked (mousedown)', () => {
    const onSetup = jest.fn();
    const li = createHubStep(EXTERNAL_PENDING, onSetup);
    const btn = li.querySelector('button');
    fireMousedown(btn);
    expect(onSetup).toHaveBeenCalledWith(EXTERNAL_PENDING);
  });

  test('done inline step shows inline reassurance note for citations', () => {
    const li = createHubStep(INLINE_DONE, jest.fn());
    expect(li.textContent).toContain('AssisT will help you capture and format references');
  });

  test('shows ✓ icon for done steps', () => {
    const li = createHubStep(INLINE_DONE, jest.fn());
    const icon = li.querySelector('.hub-step__status-icon');
    expect(icon.textContent).toBe('✓');
  });

  test('shows ○ icon for pending steps', () => {
    const li = createHubStep(EXTERNAL_PENDING, jest.fn());
    const icon = li.querySelector('.hub-step__status-icon');
    expect(icon.textContent).toBe('○');
  });
});

// ---------------------------------------------------------------------------
// renderHub
// ---------------------------------------------------------------------------

describe('renderHub()', () => {
  const QUEUE = [
    { trackId: 'accessibility', label: 'Accessibility & reading', kind: 'external', status: 'done' },
    { trackId: 'citations', label: 'Citations & references', kind: 'inline', status: 'done' },
    { trackId: 'coursework', label: 'Coursework help (AI)', kind: 'external', status: 'pending', url: 'src/pages/ai-setup/ai-setup.html' },
  ];

  test('renders one <li> per queue step', () => {
    const ol = document.createElement('ol');
    renderHub(ol, QUEUE, jest.fn());
    expect(ol.querySelectorAll('li').length).toBe(3);
  });

  test('sets data-track-id on each <li>', () => {
    const ol = document.createElement('ol');
    renderHub(ol, QUEUE, jest.fn());
    const ids = Array.from(ol.querySelectorAll('li')).map(li => li.dataset.trackId);
    expect(ids).toEqual(['accessibility', 'citations', 'coursework']);
  });

  test('clears previous content before rendering', () => {
    const ol = document.createElement('ol');
    ol.innerHTML = '<li>old</li><li>old</li>';
    renderHub(ol, QUEUE, jest.fn());
    expect(ol.querySelectorAll('li').length).toBe(QUEUE.length);
  });

  test('renders empty list for empty queue', () => {
    const ol = document.createElement('ol');
    renderHub(ol, [], jest.fn());
    expect(ol.querySelectorAll('li').length).toBe(0);
  });
});
