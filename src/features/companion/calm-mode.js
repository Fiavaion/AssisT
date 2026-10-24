/**
 * Calm mode: a quieter LMS page. One stylesheet per LMS hides the side panels, badges and banners
 * around the work, and stops the shell's animation and transitions. It never hides the main
 * content, the LMS's own navigation, or any of AssisT's UI (ids and classes starting `assist-`),
 * and it only ever hides or un-decorates: nothing gets a fixed height or width, so text spacing
 * (SC 1.4.12) and reflow (SC 1.4.10) behave as they do without it.
 *
 * The selectors are kept few and to ones each LMS has shipped for years; brightspace, classroom and
 * blackboard build their side panels from web components or rotating class names that a page
 * stylesheet cannot reach safely, so there calm mode only stops motion.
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
      // The right-hand sidebar: To Do, Coming up, Recent feedback.
      '#right-side-wrapper',
      // Unread counts in the global navigation and on dashboard cards.
      '.menu-item__badge',
      '.ic-unread-badge',
    ],
    plain: [
      // Dashboard card pictures: the card keeps its colour, its name and its menu.
      '.ic-DashboardCard__header_image { background-image: none !important; }',
    ],
    motionRoot: '#application',
  },
  moodle: {
    hide: [
      // Moodle 4 block drawer and the button that opens it.
      '#theme_boost-drawers-blocks',
      '.drawer-toggler.drawer-right-toggle',
      // Moodle 3.x Boost blocks column, and the classic side block regions.
      '[data-region="blocks-column"]',
      '#block-region-side-pre',
      '#block-region-side-post',
      // Notification and message counts in the top bar.
      '.count-container',
    ],
    plain: [
      // The page leaves room for an open block drawer; give it back to the content.
      '#page.drawers.show-drawer-right { margin-right: 0 !important; }',
    ],
    motionRoot: '#page-wrapper',
  },
  brightspace: { hide: [], plain: [], motionRoot: 'body' },
  classroom: { hide: [], plain: [], motionRoot: 'body' },
  blackboard: { hide: [], plain: [], motionRoot: 'body' },
};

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
 * @returns {string} CSS, or '' for a page no rule set covers
 */
export function calmModeCss(lms) {
  const rules = Object.hasOwn(CALM_RULES, lms ?? '') ? CALM_RULES[lms] : null;
  if (!rules) {
    return '';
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
 * @returns {boolean} whether a stylesheet is on the page now
 */
export function applyCalmMode(lms) {
  const css = calmModeCss(lms);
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
