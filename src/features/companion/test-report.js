/**
 * The "Copy test report" text for the My week card.
 *
 * Staff trying My week on their own LMS send this back so the developer can see what each LMS
 * answered. It is built from an allow-list: only the fields below are ever written, and nothing
 * the LMS returned (titles, course names, people, ids, links, tokens, page HTML) is read into it
 * except a count of items. Numbers in paths become `#`, query strings are dropped (Moodle puts its
 * session key there), and a path word that is not a known LMS route word becomes `*`.
 *
 * The per-request results come from watching each client's fetches: the card observes the shared
 * Canvas client while My week loads (observeRequests), and hands the Moodle and Brightspace clients
 * a recording fetch. No adapter has to know about the report.
 *
 * @module features/companion/test-report
 */

const MINUTE_MS = 60 * 1000;
const MAX_REQUESTS = 40;

const LMS_NAMES = {
  canvas: 'Canvas',
  moodle: 'Moodle',
  brightspace: 'Brightspace',
  classroom: 'Google Classroom',
  blackboard: 'Blackboard',
};

/** Domain suffixes worth naming. Any other host is reported as "self-hosted". */
const SITE_SUFFIXES = [
  'instructure.com',
  'moodlecloud.com',
  'moodle.org',
  'brightspace.com',
  'd2l.com',
  'blackboard.com',
  'google.com',
];

/** Route words the supported LMSs use. Anything else in a path is replaced by `*`. */
const ROUTE_WORDS = new Set([
  'courses',
  'course',
  'calendar',
  'dashboard',
  'planner',
  'my',
  'home',
  'mod',
  'assign',
  'assignment',
  'assignments',
  'view.php',
  'index.php',
  'a',
  'u',
  'c',
  'd2l',
  'lms',
  'ultra',
  'not-turned-in',
  'all',
  'api',
  'v1',
  'le',
  'lp',
  'dropbox',
  'folders',
  'users',
  'self',
  'items',
  'missing_submissions',
  'lib',
  'ajax',
  'service.php',
  'calendar.php',
]);

function routeSegment(segment) {
  const lower = segment.toLowerCase();
  if (ROUTE_WORDS.has(lower)) {
    return lower;
  }
  if (/^[\d.]+$/.test(lower)) {
    return '#';
  }
  return '*';
}

/** A path with numbers as `#` and unknown words as `*`, at most `maxSegments` deep. */
export function pathPattern(path, maxSegments = 4) {
  const segments = String(path || '')
    .split('?')[0]
    .split('/')
    .filter(Boolean)
    .slice(0, maxSegments)
    .map(routeSegment);
  return `/${segments.join('/')}`;
}

/**
 * The endpoint a request went to: its path as a pattern, plus Moodle's `info` method name when it
 * has one (a fixed word such as core_calendar_get_action_events_by_timesort, never a value).
 */
export function endpointPattern(url) {
  let parsed;
  try {
    parsed = new URL(String(url), 'https://placeholder.invalid');
  } catch {
    return '/*';
  }
  let pattern = pathPattern(parsed.pathname, 8);
  const info = parsed.searchParams.get('info');
  if (info && /^[a-z][a-z_]{0,80}$/.test(info)) {
    pattern += `?info=${info}`;
  }
  return pattern;
}

/** The registrable suffix of the host when it is a known LMS host, else "self-hosted". */
export function siteCategory(hostname) {
  const host = String(hostname || '').toLowerCase();
  const match = SITE_SUFFIXES.find(suffix => host === suffix || host.endsWith(`.${suffix}`));
  return match || 'self-hosted';
}

/** Chrome's major version from a user agent string, or "unknown". */
export function chromeMajor(userAgent) {
  return String(userAgent || '').match(/Chrome\/(\d+)/)?.[1] || 'unknown';
}

/** A time cut down to the minute, in UTC. */
export function minuteStamp(ms) {
  return `${new Date(Math.floor(ms / MINUTE_MS) * MINUTE_MS).toISOString().slice(0, 16)}Z`;
}

/** How many items a JSON answer holds, or null when its shape is not a list we recognise. */
function countItems(json) {
  if (Array.isArray(json)) {
    if (json.length === 1 && json[0] && typeof json[0] === 'object' && !Array.isArray(json[0])) {
      const inner = json[0].data;
      if (inner && typeof inner === 'object') {
        return countItems(inner);
      }
    }
    return json.length;
  }
  if (json && typeof json === 'object') {
    const list = Object.values(json).find(Array.isArray);
    return list ? list.length : null;
  }
  return null;
}

function reasonForStatus(status) {
  if (status >= 200 && status < 300) {
    return 'ok';
  }
  if (status === 401) {
    return 'signed-out';
  }
  if (status === 403) {
    return 'forbidden';
  }
  if (status === 429) {
    return 'rate-limited';
  }
  return 'error';
}

/** Read an answer's prefix flag and item count from a clone, never keeping the text. */
async function inspectBody(response, entry) {
  try {
    const text = await response.clone().text();
    entry.whilePrefix = /^\s*while\s*\(\s*1\s*\)/.test(text);
    if (response.status >= 200 && response.status < 300) {
      const body = text.replace(/^\s*while\s*\(\s*1\s*\)\s*;?/, '');
      entry.items = countItems(JSON.parse(body));
    }
  } catch {
    // An answer that cannot be read still has its status; the count stays unknown.
  }
}

/**
 * Records one entry per request. Either pass `recorder.fetch` to a client as its `fetchImpl`, or
 * hand `recorder.observe` the requests another client makes (its url, init and the fetch's
 * promise). Call `startLoad()` when a load begins so the report describes the last load only.
 */
export function createRequestRecorder() {
  let entries = [];
  let pending = [];
  let loadResult = null;
  let loadedAt = null;

  async function observe(url, init, answer) {
    const entry = {
      method: String((init && init.method) || 'GET').toUpperCase(),
      endpoint: endpointPattern(url),
      status: null,
      reason: null,
      items: null,
      ms: null,
      whilePrefix: false,
    };
    if (entries.length < MAX_REQUESTS) {
      entries.push(entry);
    }
    const started = Date.now();
    let response;
    try {
      response = await answer;
    } catch {
      entry.ms = Date.now() - started;
      // A request the clients' time limit stopped is aborted too, but it is a site that did not
      // answer, not a load the student cancelled.
      const signal = init && init.signal;
      const cancelled = signal && signal.aborted && signal.reason?.name !== 'TimeoutError';
      entry.reason = cancelled ? 'aborted' : 'offline';
      return;
    }
    entry.ms = Date.now() - started;
    entry.status = response.status;
    entry.reason = reasonForStatus(response.status);
    // Only answered requests are waited for, so a report can still be made while one hangs.
    if (typeof response.clone === 'function') {
      pending.push(inspectBody(response, entry));
    }
  }

  function recordedFetch(url, init) {
    const answer = fetch(url, init);
    observe(url, init, answer);
    return answer;
  }

  return {
    fetch: recordedFetch,
    observe,
    startLoad() {
      entries = [];
      pending = [];
      loadResult = null;
      loadedAt = Date.now();
    },
    finishLoad(result) {
      loadResult = result;
    },
    async snapshot() {
      await Promise.all(pending);
      return { requests: entries.map(e => ({ ...e })), loadResult, loadedAt };
    },
  };
}

/**
 * The report text.
 * @param {Object} input
 * @param {string} input.version manifest version
 * @param {string} [input.versionName] manifest version_name
 * @param {string} input.userAgent
 * @param {string|null} input.lms detected LMS key
 * @param {'host'|'markers'|null} input.signal which signal matched
 * @param {string} input.hostname
 * @param {string} input.pathname
 * @param {Array} input.requests entries from the recorder
 * @param {string|null} input.loadResult 'ok', 'partial' or a typed reason
 * @param {Array<{heading: string, count: number}>} input.buckets
 * @param {number|null} input.loadedAt ms
 * @param {number} input.now ms
 * @returns {string}
 */
export function buildReport(input) {
  const lines = [
    'AssisT My week test report',
    `Extension: ${input.version || 'unknown'}${input.versionName ? ` (${input.versionName})` : ''}`,
    `Chrome: ${chromeMajor(input.userAgent)}`,
    `LMS: ${LMS_NAMES[input.lms] || 'none detected'}${input.signal ? ` (matched by ${input.signal})` : ''}`,
    `Site: ${siteCategory(input.hostname)}`,
    `Page: ${pathPattern(input.pathname)}`,
    `Report made: ${minuteStamp(input.now)}`,
    `Last load: ${input.loadedAt ? minuteStamp(input.loadedAt) : 'not yet'}`,
    `Load result: ${input.loadResult || 'not finished'}`,
    'Requests:',
  ];
  if (input.requests.length === 0) {
    lines.push('  none');
  }
  input.requests.forEach((r, i) => {
    const parts = [
      `${r.method} ${r.endpoint}`,
      `status ${r.status ?? 'none'}`,
      r.reason || 'unknown',
      `items ${r.items ?? 'unknown'}`,
      `${r.ms ?? 'unknown'} ms`,
      `while(1) prefix ${r.whilePrefix ? 'yes' : 'no'}`,
    ];
    lines.push(`  ${i + 1}. ${parts.join(' | ')}`);
  });
  lines.push('Buckets:');
  if (input.buckets.length === 0) {
    lines.push('  none');
  }
  input.buckets.forEach(b => lines.push(`  ${b.heading}: ${b.count}`));
  return lines.join('\n');
}
