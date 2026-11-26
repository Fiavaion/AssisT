/**
 * Read-only Moodle AJAX client for the logged-in student.
 *
 * Runs in a content script on a Moodle page and POSTs to the page's own origin, so the student's
 * session cookie plus the page's sesskey authenticate the call. It calls exactly one function,
 * `core_calendar_get_action_events_by_timesort` (the timeline block's data source; AJAX-enabled in
 * Moodle's lib/db/services.php, see docs/planning/lms-1.1/research/01-canvas-moodle.md section 6).
 * That function only reads. Nothing is written to storage, and no URL leaves the page's origin.
 *
 * The isolated world cannot see `M.cfg.sesskey`, so the key is read from the page DOM: a hidden
 * `input[name=sesskey]`, or the `sesskey=` parameter of a link such as logout. No key means
 * 'signed-out'. A Moodle installed under a path (example.ac.uk/moodle/) is called under that path,
 * read from the same-origin logout link (readWwwrootPath).
 *
 * Every call resolves to `{ ok: true, data }` (an array of raw event objects) or
 * `{ ok: false, reason }` and does not throw. Reasons: 'not-moodle' | 'signed-out' | 'forbidden' |
 * 'offline' | 'rate-limited' | 'error' | 'aborted'.
 *
 * At most two requests are in flight per client, a 429 is backed off (Retry-After honoured for up
 * to a minute in total), and every call takes an AbortSignal that cancels its fetches, its place in
 * the queue and any back-off wait.
 *
 * @module adapters/moodle-api
 */

import { isMoodlePage as defaultIsMoodlePage } from './lms-detect.js';
import {
  abortableSleep,
  createSlotQueue,
  requestSignal,
  REQUEST_TIMEOUT_MS,
} from './request-slots.js';

const METHOD = 'core_calendar_get_action_events_by_timesort';
const MAX_IN_FLIGHT = 2;
const DEFAULT_MAX_PAGES = 5;
const PAGE_SIZE = 50;
const WINDOW_SECONDS = 14 * 24 * 60 * 60;
const MAX_429_RETRIES = 2;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60 * 1000;

const ABORTED = { reason: 'aborted' };

/** `exception.errorcode` values that mean the session is gone. */
const SIGNED_OUT_CODES = new Set(['servicerequireslogin', 'invalidsesskey', 'requireloginerror']);
/** Codes that mean the student is logged in but not allowed. */
const FORBIDDEN_CODES = new Set(['nopermissions', 'accessexception', 'servicenotavailable']);

/** The page's sesskey from the DOM, or ''. */
export function readSesskey(doc = document) {
  const input = doc.querySelector('input[name="sesskey"]');
  if (input && input.value) {
    return input.value;
  }
  for (const link of doc.querySelectorAll('a[href*="sesskey="]')) {
    const match = (link.getAttribute('href') || '').match(/[?&]sesskey=([A-Za-z0-9]+)/);
    if (match) {
      return match[1];
    }
  }
  return '';
}

/**
 * An install path is '' or plain path segments ('/moodle', '/lms/moodle'). Anything else, such as
 * '//evil.example/x' from a same-origin link a user wrote into a forum post, would turn the
 * request URL protocol-relative and send the sesskey to another host.
 */
const SAFE_ROOT_PATH = /^(?:\/[A-Za-z0-9._~%-]+)*$/;

/**
 * The path Moodle is installed under on this origin ('/moodle' for example.ac.uk/moodle/, '' at the
 * root), read from a same-origin link to `<wwwroot>/login/logout.php`, the link that also carries
 * the sesskey. No such link means the root.
 */
export function readWwwrootPath(doc = document) {
  for (const link of doc.querySelectorAll('a[href*="/login/logout.php"]')) {
    let url;
    try {
      url = new URL(link.getAttribute('href'), doc.baseURI);
    } catch {
      continue;
    }
    const match = url.pathname.match(/^(.*)\/login\/logout\.php$/);
    if (url.origin === window.location.origin && match && SAFE_ROOT_PATH.test(match[1])) {
      return match[1];
    }
  }
  return '';
}

/** Map Moodle's `{error: true, exception: {errorcode}}` to a client reason. */
function reasonForException(entry) {
  const code = String(entry.exception?.errorcode || '');
  if (SIGNED_OUT_CODES.has(code)) {
    return 'signed-out';
  }
  if (FORBIDDEN_CODES.has(code)) {
    return 'forbidden';
  }
  return 'error';
}

/**
 * @param {Object} [options]
 * @param {Function} [options.fetchImpl] fetch implementation (defaults to global fetch)
 * @param {Function} [options.isMoodlePage] page predicate
 * @param {() => string} [options.getSesskey] sesskey source (defaults to reading the page DOM)
 * @param {() => string} [options.getWwwrootPath] install path (defaults to readWwwrootPath)
 * @param {() => string} [options.getPageUrl] the page's address (defaults to location.href)
 * @param {() => number} [options.now] epoch ms clock
 * @param {(ms: number, signal?: AbortSignal) => Promise<void>} [options.sleep]
 * @param {number} [options.maxPages] page cap per call
 */
export function createMoodleClient(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const isMoodlePage = options.isMoodlePage || defaultIsMoodlePage;
  const getSesskey = options.getSesskey || (() => readSesskey());
  const getWwwrootPath = options.getWwwrootPath || (() => readWwwrootPath());
  const getPageUrl = options.getPageUrl || (() => window.location.href);
  const now = options.now || (() => Date.now());
  const sleep = options.sleep || abortableSleep;
  const requestTimeoutMs = options.requestTimeoutMs || REQUEST_TIMEOUT_MS;
  const maxPages = options.maxPages || DEFAULT_MAX_PAGES;

  const { acquire, release } = createSlotQueue(MAX_IN_FLIGHT);

  /** One throttled POST. Resolves to { response } or { reason }. */
  async function post(url, body, signal, budget) {
    if (!(await acquire(signal))) {
      return ABORTED;
    }
    try {
      for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
        if (signal?.aborted) {
          return ABORTED;
        }
        let response;
        try {
          response = await fetchImpl(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body,
            signal: requestSignal(signal, requestTimeoutMs),
          });
        } catch {
          return signal?.aborted ? ABORTED : { reason: 'offline' };
        }

        if (response.status === 429) {
          const retryAfter = parseFloat(response.headers.get('Retry-After'));
          const wait = Number.isFinite(retryAfter)
            ? Math.max(0, retryAfter * 1000)
            : BASE_BACKOFF_MS * 2 ** attempt;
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

  return {
    /**
     * Action events (assignments, quizzes and the like with something to do) in the 14 days
     * either side of now. `data` is the raw `events` array across pages.
     * @param {{signal?: AbortSignal}} [callOptions]
     */
    async getActionEvents({ signal } = {}) {
      if (!isMoodlePage()) {
        return { ok: false, reason: 'not-moodle' };
      }
      const sesskey = getSesskey();
      if (!sesskey) {
        return { ok: false, reason: 'signed-out' };
      }

      const root = getWwwrootPath();
      if (!SAFE_ROOT_PATH.test(root)) {
        return { ok: false, reason: 'error' };
      }
      const query = new URLSearchParams({ sesskey, info: METHOD });
      // Resolved against the page's own address, never its <base> element or its origin (a
      // sandboxed frame's origin is "null"), so the request stays on this Moodle.
      const url = new URL(`${root}/lib/ajax/service.php?${query}`, getPageUrl()).href;
      const nowSec = Math.floor(now() / 1000);
      const budget = { ms: MAX_BACKOFF_MS };
      const collected = [];
      let afterEventId = 0;

      for (let page = 0; page < maxPages; page += 1) {
        const args = {
          timesortfrom: nowSec - WINDOW_SECONDS,
          timesortto: nowSec + WINDOW_SECONDS,
          limitnum: PAGE_SIZE,
        };
        if (afterEventId) {
          args.aftereventid = afterEventId;
        }
        const body = JSON.stringify([{ index: 0, methodname: METHOD, args }]);

        const result = await post(url, body, signal, budget);
        if (result.reason) {
          return { ok: false, reason: result.reason };
        }

        let parsed;
        try {
          parsed = JSON.parse(await result.response.text());
        } catch {
          return signal?.aborted ? { ok: false, ...ABORTED } : { ok: false, reason: 'error' };
        }
        // Session failures can come back as a bare object rather than a one-element array.
        const entry = Array.isArray(parsed) ? parsed[0] : parsed;
        if (!entry || typeof entry !== 'object') {
          return { ok: false, reason: 'error' };
        }
        if (entry.error) {
          return { ok: false, reason: reasonForException(entry) };
        }

        const data = entry.data || {};
        const events = Array.isArray(data.events) ? data.events : [];
        collected.push(...events);

        const last = Number(data.lastid);
        if (
          events.length < PAGE_SIZE ||
          !Number.isFinite(last) ||
          last <= 0 ||
          last === afterEventId
        ) {
          break;
        }
        afterEventId = last;
        if (signal?.aborted) {
          return { ok: false, ...ABORTED };
        }
      }
      return { ok: true, data: collected };
    },
  };
}
