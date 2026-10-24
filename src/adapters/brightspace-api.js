/**
 * Read-only D2L Brightspace (Valence API) client for the logged-in student.
 * UNVERIFIED on a live tenant: shapes come from D2L's Valence docs and community posts, not from a run.
 *
 * Runs in a content script on a Brightspace page and calls the page's own origin with relative
 * URLs, so the student's session cookie authenticates the request. GET only, never leaves the
 * page's origin, no storage writes. Reads: enrollments/myenrollments, and per course
 * dropbox/folders. API versions are discovered from /d2l/api/versions/ at runtime (D2L prunes old
 * ones), never hard-coded.
 *
 * Docs: https://docs.valence.desire2learn.com/res/enroll.html (myenrollments, PagingInfo),
 * https://docs.valence.desire2learn.com/about/versions.html (versions), and
 * https://docs.valence.desire2learn.com/res/dropbox.html (folders). The XSRF header is documented
 * for writes only (https://community.d2l.com/brightspace/discussion/2629); it is sent on these GETs
 * only when localStorage['XSRF.Token'] exists, since whether GETs need it is unconfirmed.
 *
 * Every call resolves to `{ ok: true, data }` or `{ ok: false, reason }` and does not throw.
 * Reasons: 'not-brightspace' | 'signed-out' | 'forbidden' | 'offline' | 'rate-limited' | 'error' |
 * 'aborted'. At most two requests are in flight per client; a 429 is backed off (Retry-After
 * honoured up to a minute in total per public call). Every call takes an AbortSignal. A signed-out
 * answer holds for later calls until forgetSignedOut() (the card calls it on open and Refresh).
 *
 * @module adapters/brightspace-api
 */

import { isBrightspacePage as defaultIsBrightspacePage } from './lms-detect.js';

const MAX_IN_FLIGHT = 2;
const DEFAULT_MAX_PAGES = 5;
const DEFAULT_MAX_COURSES = 30;
const MAX_429_RETRIES = 2;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60 * 1000;
/** Valence orgUnitType id for a course offering (unconfirmed id; the Code is also checked). */
const COURSE_OFFERING_TYPE_ID = 3;
const VERSION_PATTERN = /^\d{1,3}\.\d{1,4}$/;

const ABORTED = { reason: 'aborted' };
const FATAL_REASONS = ['signed-out', 'rate-limited', 'offline', 'aborted'];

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

function defaultXsrfToken() {
  try {
    return window.localStorage.getItem('XSRF.Token') || null;
  } catch {
    return null;
  }
}

/** An enrollment's course offering as { id, name }, or null for anything else. */
function toCourse(enrollment) {
  const unit = enrollment && enrollment.OrgUnit;
  if (!unit || typeof unit !== 'object' || unit.Id === undefined || unit.Id === null) {
    return null;
  }
  const type = unit.Type || {};
  if (type.Id !== COURSE_OFFERING_TYPE_ID && type.Code !== 'Course Offering') {
    return null;
  }
  if (enrollment.Access && enrollment.Access.IsActive === false) {
    return null;
  }
  return { id: String(unit.Id), name: typeof unit.Name === 'string' ? unit.Name : '' };
}

/**
 * @param {Object} [options]
 * @param {Function} [options.fetchImpl] fetch implementation (defaults to global fetch)
 * @param {Function} [options.isBrightspacePage] page predicate
 * @param {Function} [options.getXsrfToken] returns the XSRF token or null
 * @param {(ms: number, signal?: AbortSignal) => Promise<void>} [options.sleep] back-off delay;
 *   must resolve early when the signal aborts
 * @param {number} [options.maxPages] page cap for the enrollments list
 * @param {number} [options.maxCourses] course cap for getAssignmentFolders
 */
export function createBrightspaceClient(options = {}) {
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const isBrightspacePage = options.isBrightspacePage || defaultIsBrightspacePage;
  const getXsrfToken = options.getXsrfToken || defaultXsrfToken;
  const sleep = options.sleep || defaultSleep;
  const maxPages = options.maxPages || DEFAULT_MAX_PAGES;
  const maxCourses = options.maxCourses || DEFAULT_MAX_COURSES;

  let signedOut = false;
  let inFlight = 0;
  const waiting = [];
  let versions = null;

  /** Take one in-flight slot; resolves false, holding no slot, when the signal aborts first. */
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

  /**
   * One throttled GET of a JSON document. Resolves to { data } or { reason }.
   * `budget` is shared by every request of one public call: `ms` is the 429 back-off it has left,
   * and `stop`, when set, is told of a reason that ends the call before this request's slot goes
   * to the next one in the queue.
   */
  async function get(path, signal, budget) {
    if (!(await acquire(signal))) {
      return ABORTED;
    }
    try {
      const result = await fetchJson(path, signal, budget);
      if (FATAL_REASONS.includes(result.reason)) {
        budget.stop?.(result.reason);
      }
      return result;
    } finally {
      release();
    }
  }

  async function fetchJson(path, signal, budget) {
    for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
      if (signal?.aborted) {
        return ABORTED;
      }
      const headers = { Accept: 'application/json' };
      const token = getXsrfToken();
      if (token) {
        headers['X-Csrf-Token'] = token;
      }

      let response;
      try {
        response = await fetchImpl(path, {
          method: 'GET',
          credentials: 'same-origin',
          headers,
          signal,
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
      // A lapsed session can answer with the login page rather than a 401.
      if (response.redirected) {
        signedOut = true;
        return { reason: 'signed-out' };
      }
      try {
        return { data: JSON.parse(await response.text()) };
      } catch {
        return signal?.aborted ? ABORTED : { reason: 'error' };
      }
    }
    return { reason: 'rate-limited' };
  }

  function guard() {
    if (!isBrightspacePage()) {
      return { ok: false, reason: 'not-brightspace' };
    }
    if (signedOut) {
      return { ok: false, reason: 'signed-out' };
    }
    return null;
  }

  /** `budget` is the back-off left to the whole public call, shared by all its requests. */
  async function request(path, signal, budget) {
    const blocked = guard();
    if (blocked) {
      return blocked;
    }
    const result = await get(path, signal, budget);
    return result.reason ? { ok: false, reason: result.reason } : { ok: true, data: result.data };
  }

  /** { lp, le } latest versions from /d2l/api/versions/, cached after the first success. */
  async function discoverVersions(signal, budget) {
    if (versions) {
      return { ok: true, data: versions };
    }
    const result = await request('/d2l/api/versions/', signal, budget);
    if (!result.ok) {
      return result;
    }
    const find = code => {
      const entry = Array.isArray(result.data)
        ? result.data.find(item => item && item.ProductCode === code)
        : null;
      return entry && VERSION_PATTERN.test(String(entry.LatestVersion))
        ? String(entry.LatestVersion)
        : null;
    };
    const lp = find('lp');
    const le = find('le');
    if (!lp || !le) {
      return { ok: false, reason: 'error' };
    }
    versions = { lp, le };
    return { ok: true, data: versions };
  }

  const newBudget = () => ({ ms: MAX_BACKOFF_MS });

  async function getMyCourses({ signal } = {}, budget = newBudget()) {
    const v = await discoverVersions(signal, budget);
    if (!v.ok) {
      return v;
    }
    const courses = [];
    let bookmark = '';
    for (let page = 0; page < maxPages; page += 1) {
      const query = new URLSearchParams({ orgUnitTypeId: String(COURSE_OFFERING_TYPE_ID) });
      if (bookmark) {
        query.set('bookmark', bookmark);
      }
      const result = await request(
        `/d2l/api/lp/${v.data.lp}/enrollments/myenrollments/?${query}`,
        signal,
        budget
      );
      if (!result.ok) {
        return result;
      }
      const body = result.data || {};
      for (const item of Array.isArray(body.Items) ? body.Items : []) {
        const course = toCourse(item);
        if (course) {
          courses.push(course);
        }
      }
      const paging = body.PagingInfo || {};
      if (!paging.HasMoreItems || !paging.Bookmark || String(paging.Bookmark) === bookmark) {
        break;
      }
      bookmark = String(paging.Bookmark);
    }
    return { ok: true, data: courses };
  }

  async function getDropboxFolders(orgUnitId, { signal } = {}, budget = newBudget()) {
    if (!/^\d+$/.test(String(orgUnitId))) {
      return { ok: false, reason: 'error' };
    }
    const v = await discoverVersions(signal, budget);
    if (!v.ok) {
      return v;
    }
    const result = await request(
      `/d2l/api/le/${v.data.le}/${orgUnitId}/dropbox/folders/`,
      signal,
      budget
    );
    if (!result.ok) {
      return result;
    }
    return { ok: true, data: Array.isArray(result.data) ? result.data : [] };
  }

  return {
    /** Ask Brightspace again on the next call, after a signed-out answer. */
    forgetSignedOut() {
      signedOut = false;
    },

    /** Active course offerings as [{ id, name }], capped at `maxPages` enrollment pages. */
    getMyCourses,

    /** Raw dropbox folders of one course (an array). */
    getDropboxFolders,

    /**
     * Dropbox folders across the student's courses (at most `maxCourses`, two requests at a time).
     * A course whose folders cannot be read (forbidden, tool off, error) is counted in `skipped`;
     * signed-out, rate-limited, offline and abort end the whole call. The whole call shares one
     * minute of 429 back-off, and the first answer that ends it cancels every course request still
     * queued, waiting or in flight, so a server that says stop is not asked again.
     * @returns {Promise<{ok: true, data: Array<{course: {id: string, name: string}, folder: Object}>,
     *   skipped: number, truncated: boolean} | {ok: false, reason: string}>}
     */
    async getAssignmentFolders({ signal } = {}) {
      const budget = newBudget();
      const courses = await getMyCourses({ signal }, budget);
      if (!courses.ok) {
        return courses;
      }
      const chosen = courses.data.slice(0, maxCourses);

      const fanOut = new AbortController();
      let fatal = null;
      const stop = reason => {
        fatal ??= { ok: false, reason };
        fanOut.abort();
      };
      const follow = () => stop('aborted');
      signal?.addEventListener('abort', follow, { once: true });
      if (signal?.aborted) {
        follow();
      }
      budget.stop = stop;
      let results;
      try {
        results = await Promise.all(
          chosen.map(course => getDropboxFolders(course.id, { signal: fanOut.signal }, budget))
        );
      } finally {
        signal?.removeEventListener('abort', follow);
      }
      if (fatal) {
        return fatal;
      }

      const data = [];
      let skipped = 0;
      for (let i = 0; i < chosen.length; i += 1) {
        const result = results[i];
        if (!result.ok) {
          skipped += 1;
          continue;
        }
        for (const folder of result.data) {
          data.push({ course: chosen[i], folder });
        }
      }
      return { ok: true, data, skipped, truncated: courses.data.length > chosen.length };
    },
  };
}
