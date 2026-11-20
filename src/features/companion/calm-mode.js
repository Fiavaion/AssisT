/**
 * Calm mode: a quieter LMS page. One stylesheet per LMS hides named side clutter, badges and banners
 * around the work (never a whole sidebar that may hold a quiz timer or submission status), and stops the shell's animation and transitions. It never hides the main
 * content, the LMS's own navigation, or any of AssisT's UI (ids and classes starting `assist-`),
 * and it only ever hides or un-decorates: nothing gets a fixed height or width, so text spacing
 * (SC 1.4.12) and reflow (SC 1.4.10) behave as they do without it.
 *
 * The selectors are kept few and to ones each LMS has shipped for years; brightspace and
 * blackboard build their side panels from web components or rotating class names that a page
 * stylesheet cannot reach safely, so there calm mode only stops motion. Classroom's class names
 * rotate too, so it hides only its tips banner, found by role and name.
 *
 * On/off is one boolean in chrome.storage.local; off removes the key, so nothing is kept for a
 * student who never uses it.
 *
 * @module features/companion/calm-mode
 */

export const CALM_MODE_KEY = 'companionCalmMode';
export const CALM_STYLE_ID = 'assist-calm-mode-styles';

/** Any element that is not AssisT's own. */
const NOT_ASSIST = ':not([id^="assist-"]):not([class*="assist-"])';

/**
 * Per LMS: what to hide, what to un-decorate, and the shell whose motion stops.
 *  - hide: display:none.
 *  - plain: extra declarations, each `selector { ... }` as written.
 *  - motionRoot: the element the LMS's own UI lives in.
 */
const CALM_RULES = {
  canvas: {
    hide: [
      // Named clutter inside the right-hand sidebar. The sidebar itself stays: on assignment and
      // quiz pages it holds the submission status and the quiz timer and question list. Checked
      // against instructure/canvas-lms master (Oct 2026): the planner To Do in
      // app/views/users/dashboard_sidebar.html.erb, and the Coming Up and Recent Feedback
      // wrappers (`events_list coming_up` / `events_list recent_feedback`) in
      // app/views/shared/_event_list.html.erb, inside aside#right-side in the application layout.
      // The older To Do list, which teachers and accounts without the planner get, is the
      // `h2.todo-list-header` and `ul.right-side-list.to-do-list` of
      // app/views/courses/_to_do_list.html.erb (rendered from dashboard_sidebar.html.erb).
      '.Sidebar__TodoListContainer',
      '#right-side .todo-list-header',
      '#right-side .to-do-list',
      '.coming_up',
      '.recent_feedback',
      '#right-side .events_list',
      // Unread counts: the global navigation badge (app/views/shared/_new_nav_header.html.erb)
      // and the announcement and discussion list badge (ui/shared/unread-badge).
      '.menu-item__badge',
      '.ic-unread-badge',
    ],
    plain: [
      // Dashboard card pictures (ui/shared/dashboard-card), set as an inline style, hence
      // !important: the card keeps its colour, its name and its menu.
      '.ic-DashboardCard__header_image { background-image: none !important; }',
    ],
    motionRoot: '#application',
  },
  moodle: {
    hide: [
      // Checked against Moodle 4.5.4 Boost (dashboard and course page, as a student): the block
      // drawer, its toggler, `aside#block-region-side-pre` inside the drawer, and the two
      // `.count-container` badges in the top bar all match. The dashboard's Timeline and Calendar
      // sit in the main region (`#block-region-content`), so they stay. A course page has no block
      // drawer, only the course index drawer, which is navigation and stays.
      '#theme_boost-drawers-blocks',
      '.drawer-toggler.drawer-right-toggle',
      // Unconfirmed on 4.5, kept for older releases: Moodle 3.x Boost's blocks column and the
      // Classic theme's post-side region (the 4.5 dashboard has no `side-post`).
      '[data-region="blocks-column"]',
      '#block-region-side-pre',
      '#block-region-side-post',
      // Notification and message counts in the top bar.
      '.count-container',
    ],
    plain: [
      // The page leaves room for an open block drawer; give it back to the content. 4.5 sets
      // `drawers show-drawer-left` on `#page` for the course index; the right-hand twin is the same
      // mechanism but could not be seen in a capture, the block drawer being closed.
      '#page.drawers.show-drawer-right { margin-right: 0 !important; }',
    ],
    motionRoot: '#page-wrapper',
  },
  brightspace: { hide: [], plain: [], motionRoot: 'body' },
  classroom: {
    hide: [
      // The tips banner on a class stream, measured on Classroom's teacher view (Nov 2026): a
      // region with a "Dismiss banner" button. Its English name is the only stable hook (class
      // names are minified and rotate), so on a page in another language this matches nothing
      // and Calm mode hides nothing here. A student account's stream (2026-11-20) had the region
      // with nothing in it, so there Calm mode only stops motion. The Upcoming box, the stream,
      // the navigation and the assignment pages are never hidden.
      '[role="region"][aria-label="Education cards"]',
    ],
    plain: [],
    motionRoot: 'body',
  },
  blackboard: { hide: [], plain: [], motionRoot: 'body' },
};

/** Pages where the side panels carry the task itself: Calm mode only stops motion there. */
const LIMITED_ROUTES = {
  // Classic and New Quizzes (a New Quiz opens from its assignment), and submitting an assignment.
  canvas: [/^\/courses\/[^/]+\/quizzes\/[^/]+/, /^\/courses\/[^/]+\/assignments\/[^/]+/],
  moodle: [/\/mod\/quiz\//, /\/mod\/assign\//],
};

/**
 * Whether this page is one where Calm mode must not hide anything: taking a quiz or handing in
 * an assignment, where the sidebar or block drawer holds the timer, question list or status.
 * @param {string|null} lms - from detectLms()
 * @param {string} pathname - location.pathname
 * @returns {boolean}
 */
export function calmModeLimited(lms, pathname) {
  const routes = Object.hasOwn(LIMITED_ROUTES, lms ?? '') ? LIMITED_ROUTES[lms] : [];
  return routes.some(route => route.test(pathname || ''));
}

function motionRule(root) {
  const scope = ['', '::before', '::after'].map(pseudo => `${root} *${NOT_ASSIST}${pseudo}`);
  return (
    `${scope.join(',\n')} {\n` +
    '  animation: none !important;\n' +
    '  transition: none !important;\n' +
    '  scroll-behavior: auto !important;\n' +
    '}'
  );
}

/**
 * The calm stylesheet for an LMS.
 * @param {string|null} lms - from detectLms()
 * @param {string} [pathname] - the route; on a quiz or submission page only motion is stopped
 * @returns {string} CSS, or '' for a page no rule set covers
 */
export function calmModeCss(lms, pathname = '') {
  const rules = Object.hasOwn(CALM_RULES, lms ?? '') ? CALM_RULES[lms] : null;
  if (!rules) {
    return '';
  }
  if (calmModeLimited(lms, pathname)) {
    return motionRule(rules.motionRoot);
  }
  const parts = [];
  if (rules.hide.length > 0) {
    parts.push(`${rules.hide.join(',\n')} {\n  display: none !important;\n}`);
  }
  parts.push(...rules.plain, motionRule(rules.motionRoot));
  return parts.join('\n');
}

/**
 * Put the calm stylesheet on the page, replacing any earlier one. Idempotent.
 * @param {string|null} lms - from detectLms()
 * @param {string} [pathname] - the route; defaults to this page's
 * @returns {boolean} whether a stylesheet is on the page now
 */
export function applyCalmMode(lms, pathname = window.location.pathname) {
  const css = calmModeCss(lms, pathname);
  if (!css) {
    removeCalmMode();
    return false;
  }
  let style = document.getElementById(CALM_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = CALM_STYLE_ID;
    (document.head || document.documentElement).appendChild(style);
  }
  if (style.textContent !== css) {
    style.textContent = css;
  }
  return true;
}

/** Take the calm stylesheet off the page. Safe when it is not there. */
export function removeCalmMode() {
  document.getElementById(CALM_STYLE_ID)?.remove();
}

/** @returns {boolean} whether the calm stylesheet is on the page */
export function isCalmModeApplied() {
  return document.getElementById(CALM_STYLE_ID) !== null;
}

/**
 * Whether the student has turned calm mode on. Unreadable storage reads as off.
 * @returns {Promise<boolean>}
 */
export async function getCalmMode() {
  try {
    const stored = await chrome.storage.local.get(CALM_MODE_KEY);
    return stored?.[CALM_MODE_KEY] === true;
  } catch {
    return false;
  }
}

/**
 * Remember calm mode on or off. Off removes the key.
 * @param {boolean} on
 * @returns {Promise<void>}
 */
export async function setCalmMode(on) {
  if (on) {
    await chrome.storage.local.set({ [CALM_MODE_KEY]: true });
  } else {
    await chrome.storage.local.remove(CALM_MODE_KEY);
  }
}
