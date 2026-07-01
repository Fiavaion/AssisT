/**
 * @jest-environment jsdom
 *
 * Unit tests for src/adapters/dom-adapter.js — DOMAdapter class.
 *
 * Regression-locks:
 *  - createHighlight / removeAllHighlights round-trip
 *  - removeAllHighlights does NOT throw when a highlight span is detached
 *    (parentNode === null) — guarded in the recent fix
 *  - Pure helpers: detectContentType, extractCourseId, simplifyDateTime
 */

import { DOMAdapter } from '../../../src/adapters/dom-adapter.js';

// ── Shared setup ────────────────────────────────────────────────────────────────

let adapter;

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  adapter = new DOMAdapter();
});

// ── createHighlight ─────────────────────────────────────────────────────────────

describe('createHighlight()', () => {
  test('returns a <span> with class and data attribute', () => {
    const span = adapter.createHighlight('hello');
    expect(span.tagName).toBe('SPAN');
    expect(span.className).toBe('assist-tts-highlight');
    expect(span.getAttribute('data-assist-highlight')).toBe('true');
    expect(span.textContent).toBe('hello');
  });

  test('uses the default yellow background colour', () => {
    const span = adapter.createHighlight('test');
    expect(span.style.backgroundColor).toBe('rgb(255, 235, 59)');
  });

  test('accepts a custom background colour', () => {
    const span = adapter.createHighlight('test', '#FF0000');
    expect(span.style.backgroundColor).toBe('rgb(255, 0, 0)');
  });

  test('sets a CSS transition on the span', () => {
    const span = adapter.createHighlight('hi');
    expect(span.style.transition).toContain('background-color');
  });
});

// ── removeAllHighlights — normal round-trip ─────────────────────────────────────

describe('removeAllHighlights() — normal round-trip', () => {
  test('replaces a single attached highlight span with its text content', () => {
    const p = document.createElement('p');
    p.textContent = 'before ';
    document.body.appendChild(p);

    const span = adapter.createHighlight('world');
    p.appendChild(span);

    adapter.removeAllHighlights();

    expect(document.querySelectorAll('[data-assist-highlight="true"]').length).toBe(0);
    expect(p.textContent).toBe('before world');
  });

  test('removes every highlight when multiple spans are present', () => {
    for (let i = 0; i < 3; i++) {
      const p = document.createElement('p');
      const span = adapter.createHighlight(`word${i}`);
      p.appendChild(span);
      document.body.appendChild(p);
    }

    adapter.removeAllHighlights();

    expect(document.querySelectorAll('[data-assist-highlight="true"]').length).toBe(0);
    expect(document.body.textContent).toBe('word0word1word2');
  });

  test('is a no-op when there are no highlights', () => {
    document.body.innerHTML = '<p>plain text</p>';
    expect(() => adapter.removeAllHighlights()).not.toThrow();
    expect(document.body.textContent).toBe('plain text');
  });
});

// ── removeAllHighlights — detached-span regression ─────────────────────────────

describe('removeAllHighlights() — detached highlight regression', () => {
  /**
   * Simulate an SPA navigation that replaced the parent subtree between the time
   * querySelectorAll ran and the time forEach gets to a particular span. We:
   *   1. Create a highlight and mount it in the DOM.
   *   2. Clone the span so the [data-assist-highlight] attribute survives in the
   *      live document — this represents a span the selector will find.
   *   3. Detach the original span's parent so that span.parentNode === null.
   *   4. Call removeAllHighlights() — must NOT throw.
   */
  test('does NOT throw when a highlight span has been detached (parentNode is null)', () => {
    // --- set up a live (attached) span so the query finds at least one match ---
    const attached = document.createElement('p');
    const attachedSpan = adapter.createHighlight('alive');
    attached.appendChild(attachedSpan);
    document.body.appendChild(attached);

    // --- set up a detached span: parent removed from DOM ---
    const detachedParent = document.createElement('p');
    const detachedSpan = adapter.createHighlight('ghost');
    detachedParent.appendChild(detachedSpan);
    document.body.appendChild(detachedParent);
    // detach the parent — now detachedSpan.parentNode is null within the subtree
    detachedParent.remove();

    // detachedSpan is no longer in the document but it WAS a real DOM node; calling
    // querySelectorAll on document won't find it any more. To exercise the guard we
    // must make document.querySelectorAll return it anyway — override it temporarily.
    const originalQSA = document.querySelectorAll.bind(document);
    jest.spyOn(document, 'querySelectorAll').mockImplementation(selector => {
      if (selector === '[data-assist-highlight="true"]') {
        // Return a fake NodeList-like array containing both the live and detached spans.
        const results = [attachedSpan, detachedSpan];
        results.forEach = Array.prototype.forEach.bind(results);
        return results;
      }
      return originalQSA(selector);
    });

    expect(() => adapter.removeAllHighlights()).not.toThrow();

    // The attached span must still have been cleaned up.
    expect(attached.querySelector('[data-assist-highlight="true"]')).toBeNull();

    document.querySelectorAll.mockRestore();
  });

  test('valid highlights are still replaced even when a detached span is present', () => {
    const p1 = document.createElement('p');
    const span1 = adapter.createHighlight('valid');
    p1.appendChild(span1);
    document.body.appendChild(p1);

    const orphanParent = document.createElement('p');
    const orphanSpan = adapter.createHighlight('orphan');
    orphanParent.appendChild(orphanSpan);
    // detach orphanSpan by removing only the span itself from orphanParent
    orphanSpan.remove(); // parentNode is now null

    const originalQSA = document.querySelectorAll.bind(document);
    jest.spyOn(document, 'querySelectorAll').mockImplementation(selector => {
      if (selector === '[data-assist-highlight="true"]') {
        const results = [span1, orphanSpan];
        results.forEach = Array.prototype.forEach.bind(results);
        return results;
      }
      return originalQSA(selector);
    });

    expect(() => adapter.removeAllHighlights()).not.toThrow();
    // The valid span's text node replacement must have happened.
    expect(p1.textContent).toBe('valid');
    expect(p1.querySelector('[data-assist-highlight="true"]')).toBeNull();

    document.querySelectorAll.mockRestore();
  });
});

// ── detectContentType ───────────────────────────────────────────────────────────

describe('detectContentType()', () => {
  function setPath(path) {
    Object.defineProperty(window, 'location', {
      value: { pathname: path },
      configurable: true,
      writable: true,
    });
  }

  test('returns ASSIGNMENT for /assignments/ path', () => {
    setPath('/courses/123/assignments/456');
    expect(adapter.detectContentType()).toBe('assignment');
  });

  test('returns DISCUSSION for /discussion_topics/ path', () => {
    setPath('/courses/123/discussion_topics/789');
    expect(adapter.detectContentType()).toBe('discussion');
  });

  test('returns PAGE for /pages/ path', () => {
    setPath('/courses/123/pages/my-page');
    expect(adapter.detectContentType()).toBe('page');
  });

  test('returns QUIZ for /quizzes/ path', () => {
    setPath('/courses/123/quizzes/1');
    expect(adapter.detectContentType()).toBe('quiz');
  });

  test('returns ANNOUNCEMENT for /announcements/ path', () => {
    setPath('/courses/123/announcements/5');
    expect(adapter.detectContentType()).toBe('announcement');
  });

  test('returns MODULE for /modules/ path', () => {
    setPath('/courses/123/modules/');
    expect(adapter.detectContentType()).toBe('module');
  });

  test('returns UNKNOWN for an unrecognised path', () => {
    setPath('/dashboard');
    expect(adapter.detectContentType()).toBe('unknown');
  });
});

// ── extractCourseId ─────────────────────────────────────────────────────────────

describe('extractCourseId()', () => {
  function setPath(path) {
    Object.defineProperty(window, 'location', {
      value: { pathname: path },
      configurable: true,
      writable: true,
    });
  }

  test('extracts the numeric course id from a Canvas URL', () => {
    setPath('/courses/42/assignments/7');
    expect(adapter.extractCourseId()).toBe('42');
  });

  test('returns null when there is no /courses/<id> segment', () => {
    setPath('/dashboard');
    expect(adapter.extractCourseId()).toBeNull();
  });
});

// ── simplifyDateTime ────────────────────────────────────────────────────────────

describe('simplifyDateTime()', () => {
  // The implementation computes diffDays = Math.floor((date - now) / ms_per_day).
  // To get deterministic results we need "date" to be exactly N whole days ahead of
  // "now" in milliseconds — using ISO strings with arbitrary clock times can produce
  // off-by-one errors at timezone boundaries. We pin "now" and derive test inputs
  // arithmetically.

  const MS_PER_DAY = 1000 * 60 * 60 * 24;
  // Anchor "now" at a whole-day boundary (midnight UTC) so adding N * MS_PER_DAY
  // always yields exactly N when floored.
  const NOW_MS = Date.UTC(2024, 5, 15); // 2024-06-15T00:00:00Z

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW_MS);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // diffDays = floor((NOW_MS - NOW_MS) / DAY) = 0
  test('returns "Due today" when the date equals now exactly', () => {
    expect(adapter.simplifyDateTime(new Date(NOW_MS).toISOString())).toBe('Due today');
  });

  // diffDays = floor(DAY / DAY) = 1
  test('returns "Due tomorrow" when the date is exactly one day ahead', () => {
    const tomorrow = new Date(NOW_MS + 1 * MS_PER_DAY).toISOString();
    expect(adapter.simplifyDateTime(tomorrow)).toBe('Due tomorrow');
  });

  // diffDays = floor(-DAY / DAY) = -1
  test('returns "Was due yesterday" when the date is exactly one day ago', () => {
    const yesterday = new Date(NOW_MS - 1 * MS_PER_DAY).toISOString();
    expect(adapter.simplifyDateTime(yesterday)).toBe('Was due yesterday');
  });

  // diffDays = floor(3 * DAY / DAY) = 3  →  1 < 3 < 7
  test('returns "Due in N days" for dates 2–6 days ahead', () => {
    const threeDaysAhead = new Date(NOW_MS + 3 * MS_PER_DAY).toISOString();
    expect(adapter.simplifyDateTime(threeDaysAhead)).toMatch(/^Due in \d+ days$/);
  });

  // diffDays = floor(-5 * DAY / DAY) = -5  →  diffDays < 0 (and not -1)
  test('returns "Was due N days ago" for past dates beyond yesterday', () => {
    const fiveDaysAgo = new Date(NOW_MS - 5 * MS_PER_DAY).toISOString();
    expect(adapter.simplifyDateTime(fiveDaysAgo)).toMatch(/^Was due \d+ days ago$/);
  });

  // An unparseable date returns the original input unchanged (an isNaN guard handles
  // the Invalid Date that new Date('garbage') produces without throwing).
  test('returns the original string for an unparseable date', () => {
    expect(adapter.simplifyDateTime('not-a-date')).toBe('not-a-date');
  });
});

// ── getMainContentArea ──────────────────────────────────────────────────────────

describe('getMainContentArea()', () => {
  test('returns #content when present', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    expect(adapter.getMainContentArea()).toBe(div);
  });

  test('falls back to document.body when no known selector matches', () => {
    // body is empty (reset in beforeEach)
    expect(adapter.getMainContentArea()).toBe(document.body);
  });

  test('prefers [role="main"] when #content is absent', () => {
    const main = document.createElement('div');
    main.setAttribute('role', 'main');
    document.body.appendChild(main);
    expect(adapter.getMainContentArea()).toBe(main);
  });
});

// ── hasTextContent ──────────────────────────────────────────────────────────────

describe('hasTextContent()', () => {
  test('returns false when main content area has fewer than 51 characters', () => {
    const div = document.createElement('div');
    div.id = 'content';
    div.textContent = 'Short.';
    document.body.appendChild(div);
    expect(adapter.hasTextContent()).toBe(false);
  });

  test('returns true when main content area has more than 50 characters', () => {
    const div = document.createElement('div');
    div.id = 'content';
    div.textContent = 'A'.repeat(51);
    document.body.appendChild(div);
    expect(adapter.hasTextContent()).toBe(true);
  });
});

// ── getInputElements ────────────────────────────────────────────────────────────

describe('getInputElements()', () => {
  test('returns textarea elements', () => {
    const ta = document.createElement('textarea');
    document.body.appendChild(ta);
    expect(adapter.getInputElements()).toContain(ta);
  });

  test('returns input[type="text"] elements', () => {
    const inp = document.createElement('input');
    inp.type = 'text';
    document.body.appendChild(inp);
    expect(adapter.getInputElements()).toContain(inp);
  });

  test('returns contenteditable elements', () => {
    const div = document.createElement('div');
    div.setAttribute('contenteditable', 'true');
    document.body.appendChild(div);
    expect(adapter.getInputElements()).toContain(div);
  });

  test('returns an empty array when no inputs exist', () => {
    expect(adapter.getInputElements()).toEqual([]);
  });
});

// ── extractReadableText ─────────────────────────────────────────────────────────

describe('extractReadableText()', () => {
  test('strips <script> and <nav> children and returns remaining text', () => {
    const div = document.createElement('div');
    div.id = 'content';
    div.innerHTML = '<p>Main content</p><script>bad()</script><nav>Nav text</nav>';
    document.body.appendChild(div);
    const text = adapter.extractReadableText();
    expect(text).toContain('Main content');
    expect(text).not.toContain('bad()');
    expect(text).not.toContain('Nav text');
  });

  test('does not mutate the original DOM', () => {
    const div = document.createElement('div');
    div.id = 'content';
    div.innerHTML = '<p>Keep me</p><nav>Nav</nav>';
    document.body.appendChild(div);
    adapter.extractReadableText();
    // nav should still be in the original DOM
    expect(div.querySelector('nav')).not.toBeNull();
  });
});
