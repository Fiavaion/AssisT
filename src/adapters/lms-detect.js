/**
 * Does this page belong to a supported LMS?
 *
 * These predicates live apart from the adapters they belong to for one reason: the answer is
 * needed *before* an adapter is loaded. Each LMS feature module used to import its adapter and then
 * ask the adapter whether the page was its own, so a Canvas assignment page loaded all three
 * adapters and a page belonging to no LMS loaded three and used none. Detection is a hostname and a
 * handful of selectors; it does not need the extraction and FAB code to come with it.
 *
 * Each adapter re-exports its own predicate, so `canvas-adapter.js` still answers `isCanvasPage()`
 * and there is exactly one definition of it.
 *
 * Every predicate takes the location and document to judge, defaulting to the current page's, so
 * a test can ask about any host without navigating.
 *
 * Which hosts are learning sites by name comes from the LMS registry (lms-registry.js); this module
 * adds what the page itself shows.
 *
 * @module adapters/lms-detect
 */

import { hostEntry } from './lms-registry.js';

/**
 * Check if current page is a Canvas LMS page
 * @returns {boolean} True if on Canvas domain
 */
export function isCanvasPage(loc = window.location, doc = document) {
  const hostname = loc.hostname;

  // Check for common Canvas domains
  const canvasPatterns = [/\.instructure\.com$/, /\.canvas\./, /canvas\./];

  // Check if body has Canvas-specific classes
  const hasCanvasClass =
    doc.body?.classList.contains('course-menu-expanded') ||
    doc.body?.classList.contains('primary-nav-expanded') ||
    doc.getElementById('application') !== null;

  return canvasPatterns.some(pattern => pattern.test(hostname)) || hasCanvasClass;
}

/**
 * Check if current page is a Moodle LMS page
 * @returns {boolean} True if on Moodle domain
 */
export function isMoodlePage(loc = window.location, doc = document) {
  const hostname = loc.hostname;

  // Check for common Moodle domains
  const moodlePatterns = [/moodle/i, /\.lms\./, /learning\./, /elearning\./];

  // Check if body has Moodle-specific classes.
  // NOTE: 'dir-ltr' is deliberately excluded — it's a generic directionality class set by
  // many non-Moodle frameworks, so it produced false positives on unrelated sites.
  const hasMoodleClass =
    doc.body?.classList.contains('pagelayout-standard') ||
    doc.body?.classList.contains('path-mod-') ||
    doc.querySelector('meta[name="Moodle"]') !== null ||
    doc.querySelector('.page-footer-content-container') !== null ||
    doc.getElementById('page-wrapper') !== null;

  return moodlePatterns.some(pattern => pattern.test(hostname)) || hasMoodleClass;
}

/**
 * Check if current page is Google Classroom
 * @returns {boolean} True if on Google Classroom
 */
export function isGoogleClassroomPage(loc = window.location, doc = document) {
  const isMockPage = doc.querySelector('[data-assist-mock="google-classroom"]') !== null;

  if (hostEntry(loc.hostname)?.platform !== 'classroom' && !isMockPage) {
    return false;
  }

  // Verify Google Classroom app is loaded. Rely on stable semantic attributes only —
  // a minified class name (e.g. .xSP5Vb) rotates with Google deploys and would silently
  // make detection fail on a real Classroom page.
  const hasClassroomApp =
    doc.querySelector('[data-focus-id="classroom-view"]') !== null ||
    doc.querySelector('[data-id="app"]') !== null ||
    doc.querySelector('[aria-label*="Classroom"]') !== null;

  return hasClassroomApp;
}

/**
 * Check if current page is D2L Brightspace: a brightspace.com tenant, any page under /d2l/ (every
 * Brightspace tool lives there, self-hosted or not), or D2L's own navigation element.
 * @returns {boolean}
 */
export function isBrightspacePage(loc = window.location, doc = document) {
  return (
    /(\.|^)brightspace\.com$/i.test(loc.hostname) ||
    loc.pathname.startsWith('/d2l/') ||
    doc.querySelector('d2l-navigation, d2l-navigation-main-header') !== null
  );
}

/**
 * Check if current page is Blackboard Learn Ultra: a page under /ultra/ that is on a
 * blackboard.com host or carries Blackboard's own markup. A path alone is not enough, since any
 * site can have an /ultra/ page. The markers are unverified against a live self-hosted tenant.
 * @returns {boolean}
 */
export function isBlackboardUltraPage(loc = window.location, doc = document) {
  if (!loc.pathname.startsWith('/ultra/')) {
    return false;
  }
  return (
    /(\.|^)blackboard\.com$/i.test(loc.hostname) ||
    doc.querySelector(
      'bb-base-layout, [ng-app^="bb"], meta[name="application-name"][content*="Blackboard"]'
    ) !== null
  );
}

/** The page markers a self-hosted Canvas or Moodle is known by; see lmsFromMarkers. */
export const MARKER_SELECTORS = Object.freeze({
  sesskeyInput: 'input[name="sesskey"]',
  sesskeyLink: 'a[href*="sesskey="]',
  canvasApp: '#application.ic-app',
  canvasHeader: '.ic-app-header',
});

/**
 * Read the markers from a page: which selectors are present, the body's classes and the keywords
 * meta. The popup sends this function into the active tab with `chrome.scripting.executeScript`,
 * which sends its source and not its closure, so it uses nothing but its arguments.
 * @param {Object<string, string>} selectors - MARKER_SELECTORS
 * @param {Document} [doc]
 * @returns {{found: Object<string, boolean>, bodyClasses: string[], keywords: string}}
 */
export function readMarkers(selectors, doc = document) {
  const found = {};
  Object.keys(selectors).forEach(function (name) {
    found[name] = doc.querySelector(selectors[name]) !== null;
  });
  const meta = doc.querySelector('meta[name="keywords"]');
  return {
    found: found,
    bodyClasses: doc.body ? Array.from(doc.body.classList) : [],
    keywords: (meta && meta.getAttribute('content')) || '',
  };
}

/**
 * Which LMS a page's markers prove. Never one marker alone: each is common enough elsewhere to be
 * a guess.
 *  - Canvas: its app shell (`#application.ic-app`) and its global navigation (`.ic-app-header`)
 *    together. Unverified against a live self-hosted tenant.
 *  - Moodle: a sesskey (hidden input or the logout link), a `path-` class on the body, and the
 *    `keywords` meta Moodle's page head starts with "moodle", all three.
 * @param {ReturnType<typeof readMarkers>|undefined} markers
 * @returns {'canvas'|'moodle'|null}
 */
export function lmsFromMarkers(markers) {
  const found = markers?.found || {};
  if (found.canvasApp && found.canvasHeader) {
    return 'canvas';
  }
  const hasSesskey = found.sesskeyInput || found.sesskeyLink;
  const hasPathClass = (markers?.bodyClasses || []).some(name => /^path-[a-z]/.test(name));
  const keywords = String(markers?.keywords || '').trim();
  if (hasSesskey && hasPathClass && /^moodle\b/i.test(keywords)) {
    return 'moodle';
  }
  return null;
}

/**
 * Which LMS this page belongs to, for features that make requests to it (My week). Stricter than
 * the is*Page predicates above, which also serve page-reading features: a host qualifies by an
 * anchored hostname match, or by a path and markers its LMS is known for, never by a substring of
 * the hostname or one DOM marker alone.
 *  - Classroom, Canvas and Moodle by name: a registry host whose name proves its platform
 *    (classroom.google.com, instructure.com, moodle.org, moodlecloud.com).
 *  - Brightspace and Blackboard Ultra: as isBrightspacePage and isBlackboardUltraPage.
 *  - Canvas or Moodle on any other host, such as a college's own: lmsFromMarkers.
 * @returns {'classroom'|'brightspace'|'blackboard'|'canvas'|'moodle'|null}
 */
export function detectLms(loc = window.location, doc = document) {
  const entry = hostEntry(loc.hostname);
  const named = entry?.provesPlatform ? entry.platform : null;
  if (named === 'classroom') {
    return 'classroom';
  }
  if (isBrightspacePage(loc, doc)) {
    return 'brightspace';
  }
  if (isBlackboardUltraPage(loc, doc)) {
    return 'blackboard';
  }
  return named || lmsFromMarkers(readMarkers(MARKER_SELECTORS, doc));
}
