/**
 * @jest-environment jsdom
 *
 * Unit tests for ui/citation-library-overlay.js — LibraryView mounted in the overlay, wired to a
 * store + the wizard.
 */

import { openCitationLibrary } from '../../../../src/features/citations/ui/citation-library-overlay.js';

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

/** A minimal store implementing the contract the view + overlay use. */
function fakeStore(citations = []) {
  let subscriber = null;
  const state = { citations, projects: [], filter: '', activeProjectId: null, style: 'harvard', loading: false };
  return {
    _emit() { if (subscriber) subscriber({ ...state }); },
    subscribe(fn) { subscriber = fn; return () => { subscriber = null; }; },
    getState() { return { ...state }; },
    getVisibleCitations() { return [...state.citations]; },
    setFilter: jest.fn(),
    setStyle: jest.fn(),
    add: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };
}

const CITATION = {
  id: 'c1',
  title: 'A Library Source',
  authors: ['Doe, Jane'],
  publicationDate: '2019',
  url: 'https://example.com/lib',
  type: 'website',
  // DOI-bearing so the DOI-gated sentinel badge mounts in the forwarding test.
  doi: '10.1000/lib',
};

afterEach(() => {
  document.querySelectorAll('.assist-cite-overlay-backdrop').forEach(el => el.remove());
  jest.restoreAllMocks();
});

describe('openCitationLibrary()', () => {
  test('mounts the library view inside an overlay labelled "Your citations"', () => {
    openCitationLibrary({ store: fakeStore([CITATION]) });
    const dialog = document.querySelector('.assist-cite-overlay-backdrop [role="dialog"]');
    expect(dialog.getAttribute('aria-label')).toBe('Your citations');
    expect(dialog.querySelector('.assist-cite-library')).toBeTruthy();
    expect(dialog.querySelector('.assist-cite-card__title').textContent).toBe('A Library Source');
  });

  test('Copy reference copies the formatted reference to the clipboard and toasts', async () => {
    // jsdom has no ClipboardItem, so copyRich takes its plain-text fallback path — which is
    // exactly the degradation contract we want covered here.
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    openCitationLibrary({ store: fakeStore([CITATION]) });
    const insertBtn = [...document.querySelectorAll('.assist-cite-card__actions button')].find(
      b => b.textContent === 'Copy reference'
    );
    fireMousedown(insertBtn);
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('Library Source'.split(' ')[1]);
    expect(document.querySelector('.citation-toast-success')).toBeTruthy();
  });

  test('Copy in-text copies the parenthetical citation', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    openCitationLibrary({ store: fakeStore([CITATION]) });
    const btn = [...document.querySelectorAll('.assist-cite-card__actions button')].find(
      b => b.textContent === 'Copy in-text'
    );
    expect(btn).toBeTruthy();
    fireMousedown(btn);
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/^\(.*\)$/);
  });

  test('New citation opens the wizard overlay on top', () => {
    openCitationLibrary({ store: fakeStore([]) });
    const newBtn = [...document.querySelectorAll('.assist-cite-toolbar button')].find(
      b => b.textContent === 'New citation'
    );
    fireMousedown(newBtn);
    // A second overlay (the wizard) is now present.
    expect(document.querySelectorAll('.assist-cite-overlay-backdrop')).toHaveLength(2);
    expect(document.querySelector('.assist-cite-wizard')).toBeTruthy();
  });

  test('forwards a provided sentinel to the view so cards render a sentinel badge', () => {
    const sentinel = {
      verify: jest.fn(() => Promise.resolve({ status: 'verified', details: {} })),
      getStatus: jest.fn(() => null),
      invalidate: jest.fn(),
    };
    openCitationLibrary({ store: fakeStore([CITATION]), sentinel });

    expect(document.querySelector('.assist-cite-card .assist-cite-sentinel')).toBeTruthy();
    expect(sentinel.verify).toHaveBeenCalledTimes(1);
  });

  test('renders no sentinel badge when no sentinel is provided (AI off)', () => {
    openCitationLibrary({ store: fakeStore([CITATION]) });
    expect(document.querySelector('.assist-cite-card .assist-cite-sentinel')).toBeNull();
  });

  test('forwards a provided analyser so cards get an "Analyse with AI" button', () => {
    const analyser = { analyse: jest.fn(() => Promise.resolve({ available: true })) };
    openCitationLibrary({ store: fakeStore([CITATION]), analyser });

    const analyseBtn = [...document.querySelectorAll('.assist-cite-card__actions button')].find(b =>
      b.textContent.includes('Analyse with AI')
    );
    expect(analyseBtn).toBeTruthy();
  });

  test('renders no "Analyse with AI" button when no analyser is provided (AI off)', () => {
    openCitationLibrary({ store: fakeStore([CITATION]) });
    const analyseBtn = [...document.querySelectorAll('.assist-cite-card__actions button')].find(b =>
      b.textContent.includes('Analyse')
    );
    expect(analyseBtn).toBeUndefined();
  });

  test('close() removes the overlay and destroys the view', () => {
    const { close } = openCitationLibrary({ store: fakeStore([CITATION]) });
    close();
    expect(document.querySelector('.assist-cite-overlay-backdrop')).toBeNull();
  });
});
