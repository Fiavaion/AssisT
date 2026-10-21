/**
 * Read-only Canvas REST client for the logged-in student.
 *
 * Runs in a content script on a Canvas page and calls the page's own origin with relative URLs, so
 * the student's session cookie authenticates the request. It never writes (GET only), never leaves
 * the page's origin (pagination links on another origin are ignored), and exposes only the four
 * reads the "what's due" view needs. Nothing about other users, rosters or the inbox is reachable
 * from here by design.
 *
 * Every call resolves to `{ ok: true, data }` or `{ ok: false, reason }` and does not throw.
 * Reasons: 'not-canvas' | 'signed-out' | 'forbidden' | 'offline' | 'rate-limited' | 'error'.
 *
 * Instructure's API policy forbids undue load, so requests are limited to two in flight, a 429 is
 * backed off (honouring Retry-After), and a low X-Rate-Limit-Remaining slows the next request.
 *
 * @module adapters/canvas-api
 */

import { isCanvasPage as defaultIsCanvasPage } from './lms-detect.js';

const MAX_IN_FLIGHT = 2;
const DEFAULT_MAX_PAGES = 10;
const MAX_429_RETRIES = 2;
const BASE_BACKOFF_MS = 1000;
const LOW_QUOTA_THRESHOLD = 50;
const LOW_QUOTA_PAUSE_MS = 1000;

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
 * @param {Function} [options.sleep] delay used for back-off (ms)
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

  async function acquire() {
    if (inFlight >= MAX_IN_FLIGHT) {
      await new Promise(resolve => waiting.push(resolve));
    }
    inFlight += 1;
  }

  function release() {
    inFlight -= 1;
    const next = waiting.shift();
    if (next) {
      next();
    }
  }

  /** One throttled GET. Resolves to { response } or { reason }. */
  async function get(pathAndQuery) {
    await acquire();
    try {
      for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
        if (pauseMs > 0) {
          const wait = pauseMs;
          pauseMs = 0;
          await sleep(wait);
        }

        let response;
        try {
          response = await fetchImpl(pathAndQuery, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          });
        } catch {
          return { reason: 'offline' };
        }

        const remaining = parseFloat(response.headers.get('X-Rate-Limit-Remaining'));
        if (Number.isFinite(remaining) && remaining < LOW_QUOTA_THRESHOLD) {
          pauseMs = LOW_QUOTA_PAUSE_MS;
        }

        if (response.status === 429) {
          if (attempt === MAX_429_RETRIES) {
            return { reason: 'rate-limited' };
          }
          const retryAfter = parseFloat(response.headers.get('Retry-After'));
          await sleep(
            Number.isFinite(retryAfter) ? retryAfter * 1000 : BASE_BACKOFF_MS * 2 ** attempt
          );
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

  async function request(pathAndQuery, { paginate = false } = {}) {
    if (!isCanvasPage()) {
      return { ok: false, reason: 'not-canvas' };
    }
    if (signedOut) {
      return { ok: false, reason: 'signed-out' };
    }

    const collected = [];
    let target = pathAndQuery;
    for (let page = 0; target && page < (paginate ? maxPages : 1); page += 1) {
      const result = await get(target);
      if (result.reason) {
        return { ok: false, reason: result.reason };
      }

      let data;
      try {
        data = parseCanvasJson(await result.response.text());
      } catch {
        return { ok: false, reason: 'error' };
      }
      if (!paginate) {
        return { ok: true, data };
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
    }
    return { ok: true, data: collected };
  }

  const isId = value => /^\d+$/.test(String(value));

  return {
    getCurrentUser: () => request('/api/v1/users/self'),

    getPlannerItems({ start, end }) {
      const query = new URLSearchParams({ start_date: start, end_date: end, per_page: '50' });
      return request(`/api/v1/planner/items?${query}`, { paginate: true });
    },

    getMissingSubmissions() {
      const query = new URLSearchParams({ per_page: '50' });
      query.append('include[]', 'course');
      query.append('filter[]', 'submittable');
      return request(`/api/v1/users/self/missing_submissions?${query}`, { paginate: true });
    },

    async getAssignment(courseId, assignmentId) {
      if (!isId(courseId) || !isId(assignmentId)) {
        return { ok: false, reason: 'error' };
      }
      return request(`/api/v1/courses/${courseId}/assignments/${assignmentId}`);
    },
  };
}
