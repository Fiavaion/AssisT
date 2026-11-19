/**
 * Listen to the course: a course's pages, in course order, as a playlist the This page card reads
 * aloud one after another.
 *
 *  - Canvas: the course's modules (one paginated read through the shared client), each module's
 *    items in order. Items of type Page are read aloud; each is fetched only when it is reached.
 *  - Moodle: the course page the student has open, read from the page itself (no request); each
 *    mod/page activity is fetched same origin, with the student's session, when it is reached.
 *
 * Everything else (files, links, quizzes, assignments, discussions) is listed as an entry the
 * student can open but that is not read aloud, which is the honest answer: a PDF or an external
 * site is not text this card can fetch. Other LMSs have no playlist.
 *
 * An entry is one of:
 *  - `{kind: 'section', title}`: a module or section name, or a Canvas text header.
 *  - `{kind: 'page', title, url, pageUrl?}`: read aloud. `pageUrl` is Canvas's page slug.
 *  - `{kind: 'other', title, url, typeLabel}`: not read aloud. `url` is null when it leaves the LMS.
 *
 * @module features/companion/course-playlist
 */

import { htmlToParagraphs } from '../../adapters/assignment-detail.js';

/** Most entries a playlist keeps, so a very large course cannot grow the card without bound. */
const MAX_ENTRIES = 500;

const CANVAS_TYPE_LABELS = {
  File: 'file',
  Discussion: 'discussion',
  Assignment: 'assignment',
  Quiz: 'quiz',
  ExternalUrl: 'link',
  ExternalTool: 'tool',
};

const MOODLE_TYPE_LABELS = {
  resource: 'file',
  folder: 'folder',
  url: 'link',
  assign: 'assignment',
  quiz: 'quiz',
  forum: 'forum',
  lti: 'tool',
};

const MOODLE_ACTIVITY_PATH = /\/mod\/([a-z0-9_]+)\/view\.php$/;

/**
 * Elements in a fetched Moodle page that are about the activity, not its text. `.modified` is the
 * "Last modified" line Moodle 4.5 puts at the foot of a page activity's main region.
 */
const MOODLE_NOT_CONTENT =
  '.activity-header, .activity-information, [data-region="activity-information"], ' +
  '.completion-info, .modified, form, script, style, noscript';

const isAssistUi = el => el.closest('[id^="assist-"], [class*="assist-"]') !== null;

const tidy = text =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** A same-origin absolute URL, or null. */
function sameOrigin(url, origin) {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Is this page one a playlist can be made from, and for which course?
 * @param {Location|URL} loc
 * @param {string|null} lms - from detectLms()
 * @returns {{lms: 'canvas'|'moodle', courseId: string}|null}
 */
export function playlistSource(loc, lms) {
  if (lms === 'canvas') {
    const match = loc.pathname.match(/^\/courses\/(\d+)(?:\/|$)/);
    return match ? { lms, courseId: match[1] } : null;
  }
  if (lms === 'moodle' && loc.pathname.endsWith('/course/view.php')) {
    const id = new URLSearchParams(loc.search).get('id');
    return id && /^\d+$/.test(id) ? { lms, courseId: id } : null;
  }
  return null;
}

/**
 * A Canvas course's modules and their items as playlist entries, in course order.
 * @param {{client: Object, courseId: string, signal?: AbortSignal, origin?: string}} options
 * @returns {Promise<{ok: true, entries: Object[]}|{ok: false, reason: string}>}
 */
export async function buildCanvasPlaylist({
  client,
  courseId,
  signal,
  origin = window.location.origin,
}) {
  const modules = await client.getCourseModules({ courseId, signal });
  if (!modules.ok) {
    return modules;
  }
  const entries = [];
  for (const module of modules.data) {
    entries.push({ kind: 'section', title: tidy(module?.name) || 'Module' });
    if (!Array.isArray(module?.items)) {
      // Canvas leaves a module's items out when it has too many; send the student to it.
      entries.push({
        kind: 'other',
        title: tidy(module?.name) || 'Module',
        typeLabel: 'module',
        url: sameOrigin(`/courses/${courseId}/modules#module_${module?.id}`, origin),
      });
      continue;
    }
    for (const item of module.items) {
      entries.push(canvasEntry(item, courseId, origin));
    }
  }
  return { ok: true, entries: entries.slice(0, MAX_ENTRIES) };
}

function canvasEntry(item, courseId, origin) {
  const title = tidy(item?.title) || 'Untitled';
  if (item?.type === 'SubHeader') {
    return { kind: 'section', title };
  }
  if (item?.type === 'Page' && /^[\w-]+$/.test(String(item.page_url ?? ''))) {
    return {
      kind: 'page',
      title,
      pageUrl: item.page_url,
      url:
        sameOrigin(item.html_url, origin) ||
        sameOrigin(`/courses/${courseId}/pages/${item.page_url}`, origin),
    };
  }
  return {
    kind: 'other',
    title,
    typeLabel: CANVAS_TYPE_LABELS[item?.type] || 'item',
    url: sameOrigin(item?.html_url, origin),
  };
}

/**
 * One Canvas course page as plain-text paragraphs.
 * @param {{client: Object, courseId: string, pageUrl: string, signal?: AbortSignal}} options
 * @returns {Promise<{ok: true, paragraphs: string[]}|{ok: false, reason: string}>}
 */
export async function loadCanvasPage({ client, courseId, pageUrl, signal }) {
  const page = await client.getCoursePage({ courseId, pageUrl, signal });
  if (!page.ok) {
    return page;
  }
  return { ok: true, paragraphs: htmlToParagraphs(page.data.body) };
}

function moodleTitle(link) {
  const named = link.closest('[data-activityname]')?.getAttribute('data-activityname');
  if (tidy(named)) {
    return tidy(named);
  }
  const instance = link.querySelector('.instancename');
  if (instance) {
    const copy = instance.cloneNode(true);
    copy.querySelectorAll('.accesshide').forEach(el => el.remove());
    return tidy(copy.textContent);
  }
  return tidy(link.textContent);
}

/**
 * A Moodle course page's sections and activities as playlist entries, read from the page itself.
 * Only the main region is read, so the course index in the side drawer is not listed twice.
 * @param {Document} doc
 * @param {string} [origin]
 * @returns {Object[]} entries
 */
export function buildMoodlePlaylist(doc, origin = window.location.origin) {
  const region = doc.querySelector('#region-main') || doc.querySelector('[role="main"]');
  if (!region) {
    return [];
  }
  const entries = [];
  const seen = new Set();
  for (const el of region.querySelectorAll('.sectionname, a[href]')) {
    if (isAssistUi(el)) {
      continue;
    }
    if (el.matches('.sectionname')) {
      const title = tidy(el.textContent);
      if (title) {
        entries.push({ kind: 'section', title });
      }
      continue;
    }
    const url = sameOrigin(el.getAttribute('href'), origin);
    if (!url) {
      continue;
    }
    const parsed = new URL(url);
    const type = parsed.pathname.match(MOODLE_ACTIVITY_PATH)?.[1];
    if (!type || !parsed.searchParams.get('id') || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const title = moodleTitle(el) || 'Untitled';
    entries.push(
      type === 'page'
        ? { kind: 'page', title, url }
        : { kind: 'other', title, url, typeLabel: MOODLE_TYPE_LABELS[type] || 'activity' }
    );
  }
  return entries.slice(0, MAX_ENTRIES);
}

/**
 * One Moodle page activity as plain-text paragraphs: one same-origin GET with the student's
 * session, parsed into an inert document, read from its main region.
 * @param {{url: string, fetchImpl?: typeof fetch, signal?: AbortSignal, origin?: string}} options
 * @returns {Promise<{ok: true, paragraphs: string[]}|{ok: false, reason: string}>}
 */
export async function loadMoodlePage({
  url,
  fetchImpl = (...args) => window.fetch(...args),
  signal,
  origin = window.location.origin,
}) {
  const target = sameOrigin(url, origin);
  if (!target) {
    return { ok: false, reason: 'error' };
  }
  let html;
  try {
    const response = await fetchImpl(target, { method: 'GET', credentials: 'same-origin', signal });
    const landed = sameOrigin(response.url || target, origin);
    if (!landed || (response.redirected && /\/login\//.test(new URL(landed).pathname))) {
      return { ok: false, reason: 'signed-out' };
    }
    if (!response.ok) {
      return { ok: false, reason: 'error' };
    }
    html = await response.text();
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') {
      return { ok: false, reason: 'aborted' };
    }
    return { ok: false, reason: 'offline' };
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const region =
    doc.querySelector('#region-main [role="main"]') ||
    doc.querySelector('#region-main') ||
    doc.querySelector('[role="main"]');
  if (!region) {
    return { ok: true, paragraphs: [] };
  }
  region.querySelectorAll(MOODLE_NOT_CONTENT).forEach(el => el.remove());
  return { ok: true, paragraphs: htmlToParagraphs(region.innerHTML) };
}
