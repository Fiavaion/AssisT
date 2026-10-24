/**
 * Read-only Canvas REST client for the logged-in student.
 *
 * Runs in a content script on a Canvas page and calls the page's own origin with relative URLs, so
 * the student's session cookie authenticates the request. It never writes (GET only), never leaves
 * the page's origin (pagination links on another origin are ignored), and exposes only the reads
 * the companion cards need: the planner and missing submissions (My week), and one assignment with
 * the student's own submission of it and the course's name (This assignment). Nothing about other users, rosters or the
 * inbox is reachable from here by design.
 *
 * Every call resolves to `{ ok: true, data }` or `{ ok: false, reason }` and does not throw.
 * Reasons: 'not-canvas' | 'signed-out' | 'forbidden' | 'offline' | 'rate-limited' | 'error' |
 * 'aborted'.
 *
 * Instructure's API policy forbids undue load, so requests are limited to two in flight per client
 * (every companion card takes the content script's one client from getSharedCanvasClient), a 429
 * is backed off (honouring Retry-After for up to a minute in total, and giving up at once when
 * Canvas asks for longer), and a low X-Rate-Limit-Remaining slows the next request. Every call
 * takes an AbortSignal that cancels its fetches, its place in the queue and any back-off wait.
 *
 * A 401 makes the client answer 'signed-out' without asking again, until forgetSignedOut() is
 * called (the cards call it when the student opens a card or presses Refresh, so signing in from
 * another tab recovers without a reload). observeRequests() lets a caller see each request, such
 * as the My week test report, without a client of its own.
 *
 * @module adapters/canvas-api
 */

import { isCanvasPage as defaultIsCanvasPage } from './lms-detect.js';

const MAX_IN_FLIGHT = 2;
const DEFAULT_MAX_PAGES = 10;
const MAX_429_RETRIES = 2;
const BASE_BACKOFF_MS = 1000;
/** Most a single call will spend waiting out 429s, in total. */
const MAX_BACKOFF_MS = 60 * 1000;
const LOW_QUOTA_THRESHOLD = 50;
const LOW_QUOTA_PAUSE_MS = 1000;

const ABORTED = { reason: 'aborted' };

/** Wait `ms`, or less if `signal` aborts first. Always resolves. */
function defaultSleep(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** Canvas can prefix session-authenticated JSON with `while(1);`. */
function parseCanvasJson(text) {
  const body = text.replace(/^\s*while\s*\(\s*1\s*\)\s*;?/, '');
  return JSON.parse(body);
}

/** The `rel="next"` target of an RFC 8288 Link header, or null. */
function nextLink(linkHeader) {
  if (!linkHeader) {
    return null;
  }
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/);
    if (match) {
      return match[1];
    }
  }
  return null;
}

/**
 * @param {Object} [options]
 * @param {Function} [options.fetchImpl] fetch implementation (defaults to global fetch)
 * @param {string} [options.origin] the page origin (defaults to location.origin)
 * @param {Function} [options.isCanvasPage] page predicate
 * @param {(ms: number, signal?: AbortSignal) => Promise<void>} [options.sleep] delay used for
 *   back-off; must resolve early when the signal aborts
 * @param {number} [options.maxPages] page cap per paginated call
 */
export function createCanvasClient(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const origin = options.origin || window.location.origin;
  const isCanvasPage = options.isCanvasPage || defaultIsCanvasPage;
  const sleep = options.sleep || defaultSleep;
  const maxPages = options.maxPages || DEFAULT_MAX_PAGES;

  let signedOut = false;
  let inFlight = 0;
  const waiting = [];
  let pauseMs = 0;
  const observers = new Set();

  /** The fetch, with every observer told of it. An observer that throws changes nothing. */
  function observedFetch(url, init) {
    const answer = fetchImpl(url, init);
    for (const observer of observers) {
      try {
        observer(url, init, answer);
      } catch {
        // Observing is best effort; the request goes on regardless.
      }
    }
    return answer;
  }

  /**
   * Take one of the in-flight slots. The slot is handed over inside release(), so nothing can slip
   * in between. Resolves false, holding no slot, when the signal aborts first.
   */
  function acquire(signal) {
    if (signal?.aborted) {
      return Promise.resolve(false);
    }
    if (inFlight < MAX_IN_FLIGHT) {
      inFlight += 1;
      return Promise.resolve(true);
    }
    return new Promise(resolve => {
      const onAbort = () => {
        waiting.splice(waiting.indexOf(grant), 1);
        resolve(false);
      };
      const grant = () => {
        signal?.removeEventListener('abort', onAbort);
        inFlight += 1;
        resolve(true);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      waiting.push(grant);
    });
  }

  function release() {
    inFlight -= 1;
    waiting.shift()?.();
  }

  /** One throttled GET. Resolves to { response } or { reason }. */
  async function get(pathAndQuery, signal, budget) {
    if (!(await acquire(signal))) {
      return ABORTED;
    }
    try {
      for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
        if (pauseMs > 0) {
          const wait = pauseMs;
          pauseMs = 0;
          await sleep(wait, signal);
        }
        if (signal?.aborted) {
          return ABORTED;
        }

        let response;
        try {
          response = await observedFetch(pathAndQuery, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
            signal,
          });
        } catch {
          return signal?.aborted ? ABORTED : { reason: 'offline' };
        }

        const remaining = parseFloat(response.headers.get('X-Rate-Limit-Remaining'));
        if (Number.isFinite(remaining) && remaining < LOW_QUOTA_THRESHOLD) {
          pauseMs = LOW_QUOTA_PAUSE_MS;
        }

        if (response.status === 429) {
          const retryAfter = parseFloat(response.headers.get('Retry-After'));
          const wait = Number.isFinite(retryAfter)
            ? Math.max(0, retryAfter * 1000)
            : BASE_BACKOFF_MS * 2 ** attempt;
          // Canvas asking for a longer pause than is left of the budget is an answer in itself:
          // say so now rather than leave the student watching a loading message.
          if (attempt === MAX_429_RETRIES || wait > budget.ms) {
            return { reason: 'rate-limited' };
          }
          budget.ms -= wait;
          await sleep(wait, signal);
          if (signal?.aborted) {
            return ABORTED;
          }
          continue;
        }
        if (response.status === 401) {
          signedOut = true;
          return { reason: 'signed-out' };
        }
        if (response.status === 403) {
          return { reason: 'forbidden' };
        }
        if (!response.ok) {
          return { reason: 'error' };
        }
        return { response };
      }
      return { reason: 'rate-limited' };
    } finally {
      release();
    }
  }

  /** One GET of a single JSON object, for the reads that return one record rather than a list. */
  async function requestObject(pathAndQuery, signal) {
    if (!isCanvasPage()) {
      return { ok: false, reason: 'not-canvas' };
    }
    if (signedOut) {
      return { ok: false, reason: 'signed-out' };
    }
    const result = await get(pathAndQuery, signal, { ms: MAX_BACKOFF_MS });
    if (result.reason) {
      return { ok: false, reason: result.reason };
    }
    let data;
    try {
      data = parseCanvasJson(await result.response.text());
    } catch {
      return signal?.aborted ? { ok: false, ...ABORTED } : { ok: false, reason: 'error' };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, reason: 'error' };
    }
    return { ok: true, data };
  }

  /** A paginated GET of a JSON array, following same-origin `rel="next"` links. */
  async function request(pathAndQuery, signal) {
    if (!isCanvasPage()) {
      return { ok: false, reason: 'not-canvas' };
    }
    if (signedOut) {
      return { ok: false, reason: 'signed-out' };
    }

    const budget = { ms: MAX_BACKOFF_MS };
    const collected = [];
    let target = pathAndQuery;
    for (let page = 0; target && page < maxPages; page += 1) {
      const result = await get(target, signal, budget);
      if (result.reason) {
        return { ok: false, reason: result.reason };
      }

      let data;
      try {
        data = parseCanvasJson(await result.response.text());
      } catch {
        return signal?.aborted ? { ok: false, ...ABORTED } : { ok: false, reason: 'error' };
      }
      if (Array.isArray(data)) {
        collected.push(...data);
      }

      target = null;
      const next = nextLink(result.response.headers.get('Link'));
      if (next) {
        try {
          const url = new URL(next, origin);
          if (url.origin === origin) {
            target = url.pathname + url.search;
          }
        } catch {
          target = null;
        }
      }
      if (target && signal?.aborted) {
        return { ok: false, ...ABORTED };
      }
    }
    return { ok: true, data: collected };
  }

  return {
    /** Ask Canvas again on the next call, after a signed-out answer. */
    forgetSignedOut() {
      signedOut = false;
    },

    /**
     * Be told of every request this client makes from now on: `observer(url, init, answer)`, where
     * `answer` is the fetch's promise. Returns a function that stops it.
     * @param {(url: string, init: RequestInit, answer: Promise<Response>) => void} observer
     * @returns {() => void}
     */
    observeRequests(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },

    /** @param {{start: string, end: string, signal?: AbortSignal}} range */
    getPlannerItems({ start, end, signal }) {
      const query = new URLSearchParams({ start_date: start, end_date: end, per_page: '50' });
      return request(`/api/v1/planner/items?${query}`, signal);
    },

    /** @param {{signal?: AbortSignal}} [options] */
    getMissingSubmissions({ signal } = {}) {
      const query = new URLSearchParams({ per_page: '50' });
      query.append('include[]', 'course');
      query.append('filter[]', 'submittable');
      return request(`/api/v1/users/self/missing_submissions?${query}`, signal);
    },

    /**
     * One course, for its name (the assignment page does not carry it).
     * @param {{courseId: string|number, signal?: AbortSignal}} ids
     */
    getCourse({ courseId, signal }) {
      if (!isCanvasId(courseId)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      return requestObject(`/api/v1/courses/${courseId}`, signal);
    },

    /**
     * One assignment: its description, due date, points, rubric and submission types.
     * @param {{courseId: string|number, assignmentId: string|number, signal?: AbortSignal}} ids
     */
    getAssignment({ courseId, assignmentId, signal }) {
      if (!isCanvasId(courseId) || !isCanvasId(assignmentId)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      return requestObject(`/api/v1/courses/${courseId}/assignments/${assignmentId}`, signal);
    },

    /**
     * The student's own submission of one assignment, with its comments and rubric assessment.
     * Canvas leaves the grade and assessment out until the lecturer releases them.
     * @param {{courseId: string|number, assignmentId: string|number, signal?: AbortSignal}} ids
     */
    getOwnSubmission({ courseId, assignmentId, signal }) {
      if (!isCanvasId(courseId) || !isCanvasId(assignmentId)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      const query = new URLSearchParams();
      query.append('include[]', 'submission_comments');
      query.append('include[]', 'rubric_assessment');
      return requestObject(
        `/api/v1/courses/${courseId}/assignments/${assignmentId}/submissions/self?${query}`,
        signal
      );
    },

    /**
     * The student's active courses, each with its `enrollments` (type per course). No
     * enrollment_type filter: Canvas leaves Student View's test student out of it, so callers
     * pick the student enrollments themselves.
     */
    getCourses({ signal } = {}) {
      const query = new URLSearchParams({ enrollment_state: 'active', per_page: '50' });
      return request(`/api/v1/courses?${query}`, signal);
    },

    /**
     * The student's own submissions in one course, each with its comments, rubric assessment and
     * assignment. With no student_ids Canvas answers for the signed-in student only.
     * @param {{courseId: string|number, signal?: AbortSignal}} ids
     */
    getCourseSubmissions({ courseId, signal }) {
      if (!isCanvasId(courseId)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      const query = new URLSearchParams({ per_page: '50' });
      query.append('include[]', 'submission_comments');
      query.append('include[]', 'rubric_assessment');
      query.append('include[]', 'assignment');
      return request(`/api/v1/courses/${courseId}/students/submissions?${query}`, signal);
    },

    /**
     * A course's modules, each with its items, in the order the lecturer set.
     * @param {{courseId: string|number, signal?: AbortSignal}} ids
     */
    getCourseModules({ courseId, signal }) {
      if (!isCanvasId(courseId)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      const query = new URLSearchParams({ per_page: '50' });
      query.append('include[]', 'items');
      return request(`/api/v1/courses/${courseId}/modules?${query}`, signal);
    },

    /**
     * One course page, by the slug Canvas gives it (a module item's page_url).
     * @param {{courseId: string|number, pageUrl: string, signal?: AbortSignal}} ids
     */
    getCoursePage({ courseId, pageUrl, signal }) {
      if (!isCanvasId(courseId) || !isPageSlug(pageUrl)) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      return requestObject(`/api/v1/courses/${courseId}/pages/${pageUrl}`, signal);
    },
  };
}

/** A page slug as Canvas makes them: letters, digits, hyphens and underscores, nothing else. */
function isPageSlug(slug) {
  return /^[\w-]+$/.test(String(slug ?? ''));
}

/** A Canvas id as it appears in a path: digits only, so nothing else can be spliced into the URL. */
function isCanvasId(id) {
  return /^\d+$/.test(String(id ?? ''));
}

let sharedClient = null;

/**
 * The one Canvas client for this content script, created on first use. Every companion card that
 * reads Canvas (My week and This assignment) takes it from here, so the limit of two requests in
 * flight holds across all of them.
 * @returns {ReturnType<typeof createCanvasClient>}
 */
export function getSharedCanvasClient() {
  sharedClient ??= createCanvasClient();
  return sharedClient;
}
