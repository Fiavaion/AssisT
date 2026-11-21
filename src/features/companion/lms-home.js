/**
 * The AssisT home on a learning site: one button in the bottom-right corner, the page's main action
 * beside it, a disclosure menu, and one panel that holds the learning-site cards as tabs.
 *
 * Without it a learning-site page would carry up to ten separate AssisT controls (a reader button,
 * a chip per card, the cards), a second toolbar to learn before reading a word. One cluster holds
 * them all:
 *
 *   - Quiet (the default): the main action and "AssisT". The main action is the page's reader when
 *     the page has one, else My week, else the first card that registered.
 *   - Full: one button per other card as well.
 *   - Away: a single 44px handle that opens the menu. Remembered per site, like the chip dock's
 *     put-away choice.
 *
 * The menu is a disclosure (a button with aria-expanded and a region it controls), not an ARIA
 * menu: its items are ordinary buttons in labelled groups, so Tab and a screen reader's own
 * navigation work as they do everywhere else on the page.
 *
 * The panel is ONE floating companion card, so the existing lane (restackFloatingCards) stacks it
 * above the home and hides the first-run hints while it is open. Each card the student opens is
 * adopted into it as a tab rather than floating on its own.
 *
 * Below 480 CSS px wide the menu and the panel each take the whole viewport as a modal dialog with
 * focus held inside (utils/focus-trap.js): there is no room beside them for the page anyway.
 *
 * The Learning sites switch (companion-settings.js) holds all of it: while it is off the home is
 * not on the page, so neither are the readers and cards that reach the page only through it. The
 * registrations are kept, so switching it back on brings back what the page had.
 *
 * Nothing here reads the page's text into markup; every string is set through textContent.
 *
 * @module features/companion/lms-home
 */

import { Z } from '../../utils/z-index.js';
import {
  CORNER,
  EDGE_INSET,
  layoutRail,
  placeInRail,
  releaseFromRail,
} from '../../utils/corner-slots.js';
import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { trapFocus } from '../../utils/focus-trap.js';
import {
  DEFAULT_SHORTCUTS,
  loadShortcuts,
  matchesShortcut,
} from '../../utils/keyboard-shortcuts.js';
import { createCompanionCard, restackFloatingCards } from './companion-ui.js';
import { liftClearOf, pageControlBoxes } from './chip-dock.js';
import { LEARNING_SITE_FEATURES, watchLearningSites } from './companion-settings.js';

const HOME_ID = 'assist-lms-home';
const MENU_ID = 'assist-lms-home-menu';
const PANEL_ID = 'assist-lms-home-panel';
const STYLE_ID = 'assist-lms-home-styles';
const SLOT_ID = 'lms-home';
const LEVEL_KEY = 'lmsHomeLevelSites';
const SHORTCUT_FEATURE = 'lms_home_menu';

/** Narrower than this, the menu and the panel become full-viewport modal dialogs. */
const NARROW_PX = 480;

const LEVELS = ['full', 'quiet', 'away'];
const LEVEL_LABELS = { full: 'Full', quiet: 'Quiet', away: 'Away' };
const DEFAULT_LEVEL = 'quiet';

/**
 * Everything that can be a card of the home: the learning-site features, and citation capture,
 * which works on every page but on a learning site lives here rather than in the tray.
 */
const HOME_CARDS = [...LEARNING_SITE_FEATURES, 'citations'];

/** Menu groups: which card keys each one lists, in order. The page's reader leads the first. */
const ON_THIS_PAGE = ['thisPage', 'citations'];
const YOUR_COURSE = ['myWeek', 'thisAssignment', 'feedbackLibrary', 'lecture'];

/** key -> { key, label, short, open }, in registration order. */
const cards = new Map();
/** { label, short, run } | null. One at a time; the latest wins. */
let pageAction = null;
let level = DEFAULT_LEVEL;
/** Set once the student picks a level, so a slow storage read cannot undo their choice. */
let levelChosen = false;

let home = null;
let actionsEl = null;
let toggleBtn = null;
let handleBtn = null;
let menuEl = null;
let menuOpen = false;
let menuTrapRelease = null;
let wasNarrow = false;

let homeCleanups = [];
let actionCleanups = [];
let menuCleanups = [];

/** The open panel, or null. See ensurePanel for its shape. */
let panel = null;
/** Whether closing the panel hands focus to the AssisT button. */
let panelCloseFocuses = true;
/** A press inside the panel is being handled right now (see trackPress). */
let pressedInPanel = false;
let pressTimer = null;
/** True while the home is being taken down, so nothing reacts to its own teardown. */
let tearingDown = false;

let shortcut = DEFAULT_SHORTCUTS[SHORTCUT_FEATURE];
let storageListener = null;
let frameRequest = null;
/** Bumped on every teardown, so a storage read that answers after it is ignored. */
let mountToken = 0;

/**
 * Whether the Learning sites switch lets the home on the page: null until its stored value is read,
 * so a student who switched it off never sees the home appear and vanish while that read is pending.
 */
let allowed = null;
/** Stops watching that switch; set from the first registration until cleanupLmsHome. */
let stopWatchingSwitch = null;

function injectStyles() {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .assist-lms-home {
      position: fixed;
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: flex-end;
      gap: 8px;
      box-sizing: border-box;
      max-width: calc(100% - ${EDGE_INSET * 2}px);
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      z-index: ${Z.CONTROLS};
    }
    /* The menu opens upward, where the panel and the first-visit hint sit: while it is open the
       home stacks above them, or a press on the AssisT button would show nothing. */
    .assist-lms-home--menu-open,
    .assist-lms-home--modal { z-index: ${Z.MODAL}; }
    .assist-lms-home__actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
    }
    .assist-lms-home__btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      box-sizing: border-box;
      min-width: 44px;
      min-height: 44px;
      padding: 8px 14px;
      border: 2px solid #33525b;
      border-radius: 999px;
      background: #ffffff;
      color: #1f2933;
      font: inherit;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.3;
      text-align: start;
      cursor: pointer;
      box-shadow: 0 2px 10px rgba(31, 41, 51, 0.18);
    }
    .assist-lms-home__main { background: #33525b; color: #ffffff; }
    .assist-lms-home__handle { padding: 4px; }
    /* Author display rules outrank the browser's own [hidden] rule without these. */
    .assist-lms-home__actions[hidden],
    .assist-lms-home__btn[hidden],
    .assist-lms-home__menu[hidden],
    .assist-lms-home__menu-header[hidden],
    .assist-lms-home__tabpanel[hidden],
    .assist-lms-home-panel .assist-lms-home__tablist[hidden],
    .assist-lms-home-panel > .assist-companion-card__header[hidden] { display: none; }
    .assist-lms-home__btn:focus-visible {
      outline: 3px solid #1f6feb;
      outline-offset: 2px;
    }
    .assist-lms-home__menu {
      position: absolute;
      right: 0;
      bottom: calc(100% + 8px);
      box-sizing: border-box;
      /* Below the narrow line (480 px) the menu takes the whole viewport, so as a box it always
         has room for 320 px beside the edge inset. 100vw is not used: it includes the scrollbar. */
      width: 320px;
      max-height: min(70vh, 560px);
      overflow: auto;
      padding: 12px;
      border: 1px solid #c9d4d2;
      border-radius: 10px;
      background: #ffffff;
      color: #1f2933;
      font-size: 14px;
      line-height: 1.5;
      box-shadow: 0 8px 28px rgba(31, 41, 51, 0.25);
    }
    .assist-lms-home--modal .assist-lms-home__menu {
      position: fixed;
      inset: 0;
      width: auto;
      max-height: none;
      border: 0;
      border-radius: 0;
    }
    .assist-lms-home__menu-header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    .assist-lms-home__menu-title { flex: 1; margin: 0; font-size: 15px; font-weight: 600; }
    .assist-lms-home__group { margin: 0 0 12px; }
    .assist-lms-home__group:last-child { margin-bottom: 0; }
    .assist-lms-home__group-title {
      margin: 0 0 6px;
      font-size: 13px;
      font-weight: 700;
      color: #33525b;
    }
    .assist-lms-home__group-items { display: flex; flex-direction: column; gap: 6px; }
    .assist-lms-home__group-items--row { flex-direction: row; flex-wrap: wrap; }
    .assist-lms-home__item { width: 100%; justify-content: flex-start; border-radius: 8px; box-shadow: none; }
    .assist-lms-home__group-items--row .assist-lms-home__item { width: auto; }
    /* Pressed is shown by a mark as well as colour (SC 1.4.1). */
    .assist-lms-home__item[aria-pressed="true"] { background: #33525b; color: #ffffff; }
    .assist-lms-home__item[aria-pressed="true"]::before { content: '✓' / ''; }
    .assist-lms-home-panel .assist-lms-home__tablist {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 8px;
    }
    .assist-lms-home__tab { border-radius: 8px; box-shadow: none; }
    .assist-lms-home__tab[aria-selected="true"] {
      background: #33525b;
      color: #ffffff;
      border-width: 3px;
      text-decoration: underline;
      text-underline-offset: 3px;
    }
    /* The panel's own body does not scroll: the selected card fills it and scrolls inside its own
       body, so the card's header, with its close button, stays in reach however long the card is
       (and a hover on that button cannot add a scrollbar that moves it from under the pointer). */
    .assist-companion-card.assist-lms-home-panel > .assist-companion-card__body {
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .assist-lms-home-panel .assist-lms-home__tablist { flex: 0 0 auto; }
    .assist-lms-home__tabpanel:not([hidden]) {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
    }
    /* An adopted card keeps its header (title and its own close) but not its frame. */
    .assist-lms-home__tabpanel > .assist-companion-card {
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      background: transparent;
      max-width: none;
    }
    .assist-lms-home__tabpanel > .assist-companion-card:not([hidden]) {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
    }
    .assist-lms-home__tabpanel > .assist-companion-card > .assist-companion-card__header {
      flex: 0 0 auto;
    }
    .assist-lms-home__tabpanel > .assist-companion-card > .assist-companion-card__body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
    }
    /* The lane writes the card's bottom and max-height inline; a modal panel takes the viewport. */
    .assist-lms-home-panel.assist-lms-home-panel--modal {
      top: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      left: 0 !important;
      width: auto !important;
      max-height: none !important;
      border-radius: 0;
      z-index: ${Z.MODAL};
    }
    @media (forced-colors: active) {
      .assist-lms-home__btn, .assist-lms-home__menu { border: 2px solid ButtonText; }
      .assist-lms-home__item[aria-pressed="true"],
      .assist-lms-home__tab[aria-selected="true"] { border-color: Highlight; }
    }
  `;
  document.head.appendChild(style);
}

/** The site the student's level is remembered against (the same key as the chip dock's). */
function siteKey() {
  const origin = location.origin;
  if (origin && origin !== 'null') {
    return origin;
  }
  return location.hostname || 'page';
}

function isNarrow() {
  const width = window.innerWidth || 0;
  return width > 0 && width < NARROW_PX;
}

function runAll(cleanups) {
  for (const cleanup of cleanups) {
    cleanup();
  }
}

function button(className, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `assist-lms-home__btn ${className}`;
  btn.textContent = label;
  return btn;
}

/** A label with a decorative mark in front of it that is not part of its name. */
function markedLabel(btn, mark, label) {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = `${mark} `;
  btn.replaceChildren(icon, document.createTextNode(label));
}

/** The main action: the page's reader, else My week, else the first card that registered. */
function mainAction() {
  if (pageAction) {
    return { kind: 'page', key: null, ...pageAction };
  }
  const chosen = cards.get('myWeek') || cards.values().next().value;
  if (!chosen) {
    return null;
  }
  return {
    kind: 'card',
    key: chosen.key,
    label: chosen.label,
    short: chosen.short,
    run: chosen.open,
  };
}

function labelFor(item, narrow) {
  return (narrow && item.short) || item.label;
}

/** The control that stands for AssisT right now: the disclosure button, or the Away handle. */
function homeButton() {
  return level === 'away' ? handleBtn : toggleBtn;
}

function focusHomeButton() {
  homeButton()?.focus();
}

/** What the action buttons show; when it has not changed, they are left as they are. */
let renderedActions = null;

function renderHome() {
  if (!home) {
    return;
  }
  const narrow = isNarrow();
  wasNarrow = narrow;
  const away = level === 'away';
  actionsEl.hidden = away;
  toggleBtn.hidden = away;
  handleBtn.hidden = !away;

  const main = away ? null : mainAction();
  const extra =
    level === 'full'
      ? HOME_CARDS.filter(key => cards.has(key) && key !== main?.key).map(key => cards.get(key))
      : [];
  // A tool that registers later (citations, after its settings load) must not rebuild buttons
  // the student may be on: a replaced control loses a screen reader's place.
  const shown = JSON.stringify([
    main && [main.kind, main.key, labelFor(main, narrow)],
    extra.map(entry => [entry.key, labelFor(entry, narrow)]),
  ]);
  if (shown === renderedActions) {
    layoutRail(CORNER.BOTTOM_RIGHT);
    return;
  }
  renderedActions = shown;

  const hadFocus = actionsEl.contains(document.activeElement);
  runAll(actionCleanups);
  actionCleanups = [];
  actionsEl.replaceChildren();

  // The handlers look the action up when pressed, so a re-registration is always the one run.
  if (main) {
    const btn = button('assist-lms-home__main', '');
    if (main.kind === 'page') {
      markedLabel(btn, '▶', labelFor(main, narrow));
    } else {
      btn.textContent = labelFor(main, narrow);
    }
    actionCleanups.push(
      attachAccessibleHandler(btn, `AssisT: ${main.label}`, () => mainAction()?.run())
    );
    actionsEl.appendChild(btn);
  }

  for (const entry of extra) {
    const btn = button('assist-lms-home__card', labelFor(entry, narrow));
    actionCleanups.push(
      attachAccessibleHandler(btn, `AssisT: ${entry.label}`, () => cards.get(entry.key)?.open())
    );
    actionsEl.appendChild(btn);
  }

  if (hadFocus) {
    (actionsEl.querySelector('button') || homeButton()).focus();
  }
  layoutRail(CORNER.BOTTOM_RIGHT);
}

// ---- Menu ----

function setExpanded() {
  toggleBtn?.setAttribute('aria-expanded', String(menuOpen));
  handleBtn?.setAttribute('aria-expanded', String(menuOpen));
}

/** One labelled group of menu buttons; null when it would be empty. */
function menuGroup(id, title, items, row = false) {
  if (items.length === 0) {
    return null;
  }
  const group = document.createElement('div');
  group.className = 'assist-lms-home__group';
  group.setAttribute('role', 'group');
  const heading = document.createElement('p');
  heading.className = 'assist-lms-home__group-title';
  heading.id = `${MENU_ID}-${id}`;
  heading.textContent = title;
  group.setAttribute('aria-labelledby', heading.id);
  const list = document.createElement('div');
  list.className = `assist-lms-home__group-items${row ? ' assist-lms-home__group-items--row' : ''}`;
  for (const item of items) {
    list.appendChild(item);
  }
  group.append(heading, list);
  return group;
}

function menuItem(label, run, mark) {
  const btn = button('assist-lms-home__item', label);
  if (mark) {
    markedLabel(btn, mark, label);
  }
  menuCleanups.push(
    attachAccessibleHandler(btn, `AssisT menu: ${label}`, () => {
      closeMenu({ focus: true });
      run();
    })
  );
  return btn;
}

function cardItems(keys) {
  return keys
    .filter(key => cards.has(key))
    .map(key => {
      const entry = cards.get(key);
      return menuItem(entry.label, () => entry.open());
    });
}

function renderMenu() {
  runAll(menuCleanups);
  menuCleanups = [];
  menuEl.replaceChildren();

  // Only shown when the menu is a full-screen dialog: a touch screen has no Escape key.
  const header = document.createElement('div');
  header.className = 'assist-lms-home__menu-header';
  header.hidden = true;
  const title = document.createElement('p');
  title.className = 'assist-lms-home__menu-title';
  title.textContent = 'AssisT';
  const close = button('assist-lms-home__menu-close', '✕');
  close.setAttribute('aria-label', 'Close the AssisT menu');
  menuCleanups.push(
    attachAccessibleHandler(close, 'Close the AssisT menu', () => closeMenu({ focus: true }))
  );
  header.append(title, close);
  menuEl.appendChild(header);

  const onPage = [];
  if (pageAction) {
    const action = pageAction;
    onPage.push(menuItem(action.label, () => action.run(), '▶'));
  }
  onPage.push(...cardItems(ON_THIS_PAGE));

  const levels = LEVELS.map(value => {
    const btn = button('assist-lms-home__item', LEVEL_LABELS[value]);
    btn.setAttribute('aria-pressed', String(value === level));
    menuCleanups.push(
      attachAccessibleHandler(btn, `AssisT level: ${LEVEL_LABELS[value]}`, () => {
        chooseLevel(value);
        closeMenu({ focus: true });
      })
    );
    return btn;
  });

  for (const group of [
    menuGroup('page', 'On this page', onPage),
    menuGroup('course', 'Your course', cardItems(YOUR_COURSE)),
    menuGroup('level', 'How much AssisT shows', levels, true),
  ]) {
    if (group) {
      menuEl.appendChild(group);
    }
  }
}

function firstMenuItem() {
  return menuEl.querySelector('.assist-lms-home__group button');
}

/** Make the open menu a full-viewport modal dialog on a narrow screen, and a plain region otherwise. */
function applyMenuMode() {
  if (!menuOpen) {
    return;
  }
  const header = menuEl.querySelector('.assist-lms-home__menu-header');
  // A resize across the narrow line changes how the menu is shown, not where the student is.
  const inside = menuEl.contains(document.activeElement) ? document.activeElement : null;
  if (isNarrow()) {
    menuEl.setAttribute('role', 'dialog');
    menuEl.setAttribute('aria-modal', 'true');
    menuEl.setAttribute('aria-label', 'AssisT');
    home.classList.add('assist-lms-home--modal');
    header.hidden = false;
    menuTrapRelease ||= trapFocus(menuEl, { initialFocus: inside || firstMenuItem() });
    return;
  }
  menuEl.removeAttribute('role');
  menuEl.removeAttribute('aria-modal');
  menuEl.removeAttribute('aria-label');
  home.classList.remove('assist-lms-home--modal');
  header.hidden = true;
  if (menuTrapRelease) {
    menuTrapRelease();
    menuTrapRelease = null;
    inside?.focus();
  }
}

function openMenu({ focusFirst = false } = {}) {
  if (!home || menuOpen) {
    return;
  }
  // On a narrow screen the panel is a full-screen dialog too, and the menu would open under it.
  if (panel && isNarrow()) {
    panelCloseFocuses = false;
    closePanel();
  }
  renderMenu();
  menuEl.hidden = false;
  menuOpen = true;
  home.classList.add('assist-lms-home--menu-open');
  setExpanded();
  applyMenuMode();
  if (focusFirst && !menuTrapRelease) {
    firstMenuItem()?.focus();
  }
}

function closeMenu({ focus = false } = {}) {
  if (!menuOpen) {
    return;
  }
  menuOpen = false;
  menuEl.hidden = true;
  menuTrapRelease?.();
  menuTrapRelease = null;
  menuEl.removeAttribute('role');
  menuEl.removeAttribute('aria-modal');
  menuEl.removeAttribute('aria-label');
  home.classList.remove('assist-lms-home--modal', 'assist-lms-home--menu-open');
  runAll(menuCleanups);
  menuCleanups = [];
  menuEl.replaceChildren();
  setExpanded();
  if (focus) {
    focusHomeButton();
  }
}

function toggleMenu(options) {
  if (menuOpen) {
    closeMenu({ focus: true });
  } else {
    openMenu(options);
  }
}

function onHomeKeydown(event) {
  if (event.key === 'Escape' && menuOpen) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu({ focus: true });
  }
}

/**
 * A press outside the menu closes it. Capture phase, because the shared helpers stop the click at
 * every AssisT control and the page's own handlers may stop it at theirs.
 */
function onDocumentClick(event) {
  if (!menuOpen) {
    return;
  }
  const target = event.target;
  if (menuEl.contains(target) || toggleBtn.contains(target) || handleBtn.contains(target)) {
    return;
  }
  // Focus goes back to the AssisT button only if it was in the menu (or nowhere): a press on one of
  // the page's own fields keeps the focus it just gave that field.
  const active = document.activeElement;
  closeMenu({ focus: !active || active === document.body || menuEl.contains(active) });
}

function onShortcutKeydown(event) {
  // A menu opened with the mouse leaves focus where it was (the shared helper keeps a press from
  // focusing the button): on the page body, or in the panel the menu now sits over. Escape from
  // there closes the menu first, as the topmost thing. From the page's own controls it stays theirs.
  if (event.key === 'Escape' && menuOpen) {
    const active = document.activeElement;
    if (!active || active === document.body || panel?.card.root.contains(active)) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu({ focus: true });
      return;
    }
  }
  if (!home || !shortcut || !matchesShortcut(event, shortcut)) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  toggleMenu({ focusFirst: true });
}

// ---- Level ----

async function storeLevel(value) {
  try {
    const stored = await chrome.storage.local.get(LEVEL_KEY);
    const sites = { ...(stored?.[LEVEL_KEY] || {}) };
    if (value === DEFAULT_LEVEL) {
      delete sites[siteKey()];
    } else {
      sites[siteKey()] = value;
    }
    await chrome.storage.local.set({ [LEVEL_KEY]: sites });
  } catch {
    // The level still applies on this page; remembering it is a convenience.
  }
}

async function loadLevel(token) {
  let stored;
  try {
    stored = await chrome.storage.local.get(LEVEL_KEY);
  } catch {
    return;
  }
  const saved = (stored?.[LEVEL_KEY] || {})[siteKey()];
  if (token !== mountToken || levelChosen || !LEVELS.includes(saved) || saved === level) {
    return;
  }
  level = saved;
  renderHome();
}

function chooseLevel(value) {
  levelChosen = true;
  level = value;
  renderHome();
  storeLevel(value);
}

// ---- Shortcut ----

function onShortcutStorageChange(changes, area) {
  if (area && area !== 'local') {
    return;
  }
  const change = changes?.assist_settings;
  if (!change) {
    return;
  }
  const saved = change.newValue?.keyboardShortcuts || {};
  shortcut =
    SHORTCUT_FEATURE in saved ? saved[SHORTCUT_FEATURE] : DEFAULT_SHORTCUTS[SHORTCUT_FEATURE];
}

function watchShortcut(token) {
  try {
    storageListener = onShortcutStorageChange;
    chrome.storage.onChanged.addListener(storageListener);
  } catch {
    storageListener = null;
  }
  try {
    Promise.resolve(loadShortcuts())
      .then(map => {
        if (token === mountToken && map && SHORTCUT_FEATURE in map) {
          shortcut = map[SHORTCUT_FEATURE];
        }
      })
      .catch(() => {});
  } catch {
    // No storage in this realm: the registry default stands.
  }
}

function unwatchShortcut() {
  if (!storageListener) {
    return;
  }
  try {
    chrome.storage.onChanged.removeListener(storageListener);
  } catch {
    // A realm that could not add the listener has none to remove.
  }
  storageListener = null;
}

// ---- Placement ----

/** The rail's last word on the home: lift it clear of the page's own controls (Moodle's "?"). */
function settle() {
  if (!home) {
    return;
  }
  const base = parseFloat(home.style.bottom) || EDGE_INSET;
  const box = home.getBoundingClientRect();
  const height = home.offsetHeight || box.height || 0;
  const { offset } = liftClearOf(base, height, box, pageControlBoxes(), window.innerHeight || 0);
  home.style.bottom = `${offset}px`;
}

function onViewportChange() {
  if (frameRequest !== null) {
    return;
  }
  const run = () => {
    frameRequest = null;
    if (!home) {
      return;
    }
    if (isNarrow() !== wasNarrow) {
      renderHome();
    }
    applyMenuMode();
    applyPanelMode();
    layoutRail(CORNER.BOTTOM_RIGHT);
  };
  if (typeof requestAnimationFrame === 'function') {
    frameRequest = requestAnimationFrame(run);
  } else {
    run();
  }
}

// ---- Mounting ----

function mountHome() {
  if (home) {
    return;
  }
  injectStyles();

  home = document.createElement('div');
  home.id = HOME_ID;
  home.className = 'assist-lms-home';
  home.setAttribute('role', 'region');
  home.setAttribute('aria-label', 'AssisT');

  actionsEl = document.createElement('div');
  actionsEl.className = 'assist-lms-home__actions';

  toggleBtn = button('assist-lms-home__toggle', 'AssisT');
  const caret = document.createElement('span');
  caret.setAttribute('aria-hidden', 'true');
  caret.textContent = ' ▾';
  toggleBtn.appendChild(caret);

  handleBtn = button('assist-lms-home__handle', 'A');
  handleBtn.setAttribute('aria-label', 'AssisT, put away on this site. Opens the menu');
  handleBtn.hidden = true;

  for (const btn of [toggleBtn, handleBtn]) {
    btn.setAttribute('aria-controls', MENU_ID);
    btn.setAttribute('aria-expanded', 'false');
  }

  menuEl = document.createElement('div');
  menuEl.id = MENU_ID;
  menuEl.className = 'assist-lms-home__menu';
  menuEl.hidden = true;

  // In this order so Tab moves from the AssisT button straight into the menu it opened.
  home.append(actionsEl, toggleBtn, handleBtn, menuEl);

  homeCleanups.push(
    attachAccessibleHandler(toggleBtn, 'AssisT menu', () => toggleMenu()),
    attachAccessibleHandler(handleBtn, 'AssisT menu (put away)', () => toggleMenu())
  );
  home.addEventListener('keydown', onHomeKeydown);
  document.addEventListener('click', onDocumentClick, true);
  document.addEventListener('keydown', onShortcutKeydown, true);
  window.addEventListener('resize', onViewportChange, { passive: true });
  window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });

  document.body.appendChild(home);
  renderHome();
  placeInRail(home, SLOT_ID, { adjust: settle });

  const token = mountToken;
  watchShortcut(token);
  loadLevel(token);
}

/** Follow the Learning sites switch: off takes the home down, on brings it back. */
function watchSwitch() {
  if (stopWatchingSwitch) {
    return;
  }
  stopWatchingSwitch = watchLearningSites(on => {
    if (on === allowed) {
      return;
    }
    allowed = on;
    if (on) {
      refresh();
    } else {
      unmountHome();
    }
  });
}

/** Re-render after a registration changes, or take everything down when nothing is left. */
function refresh() {
  if (cards.size === 0 && !pageAction) {
    resetHome();
    return;
  }
  watchSwitch();
  if (allowed !== true) {
    return;
  }
  mountHome();
  renderHome();
  if (menuOpen) {
    const hadFocus = menuEl.contains(document.activeElement);
    renderMenu();
    applyMenuMode();
    if (hadFocus) {
      firstMenuItem()?.focus();
    }
  }
}

function assertCardKey(key) {
  if (!HOME_CARDS.includes(key)) {
    throw new Error(`lms-home: "${key}" is not a learning-site card`);
  }
}

// ---- Panel ----

/** Remember, for one task, that a press inside the panel is being handled (a card's own close). */
function trackPress() {
  pressedInPanel = true;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressedInPanel = false;
  }, 0);
}

function onPanelKeydown(event) {
  if (event.key !== 'Escape') {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  closePanel();
}

function onTablistKeydown(event) {
  if (!panel || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
    return;
  }
  const list = [...panel.entries.values()];
  const at = list.findIndex(entry => entry.tab === event.target);
  if (at === -1) {
    return;
  }
  event.preventDefault();
  const next = {
    ArrowRight: (at + 1) % list.length,
    ArrowLeft: (at - 1 + list.length) % list.length,
    Home: 0,
    End: list.length - 1,
  }[event.key];
  selectTab(list[next].key, { focus: true });
}

function ensurePanel() {
  if (panel) {
    return panel;
  }
  mountHome();
  const card = createCompanionCard({
    id: PANEL_ID,
    title: 'AssisT',
    floating: true,
    escapeCloses: false,
    // Focus is handed out in onPanelClosed, after the adopted cards have had their say.
    focusOnClose: () => null,
    onClose: onPanelClosed,
  });
  card.root.classList.add('assist-lms-home-panel');
  card.root
    .querySelector('.assist-companion-card__close')
    .setAttribute('aria-label', 'Close the AssisT panel');

  const tablist = document.createElement('div');
  tablist.className = 'assist-lms-home__tablist';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'AssisT tools');
  card.body.appendChild(tablist);

  tablist.addEventListener('keydown', onTablistKeydown);
  card.root.addEventListener('keydown', onPanelKeydown);
  card.root.addEventListener('click', trackPress, true);
  card.root.addEventListener('keydown', trackPress, true);

  // A card's own close button removes its root; that is how the panel learns a tab has gone.
  const observer = new MutationObserver(reconcileTabs);
  observer.observe(card.body, { childList: true, subtree: true });

  document.body.appendChild(card.root);
  const header = card.root.querySelector(':scope > .assist-companion-card__header');
  panel = { card, header, tablist, entries: new Map(), observer, trapRelease: null };
  return panel;
}

/**
 * One card needs no tab to choose it, and no second heading and close above its own: while the
 * panel holds one, the tab strip and the panel's header are hidden, and that card, named by its own
 * title, is not a tab panel. A second card brings them back.
 */
function applyTabMode() {
  const single = panel.entries.size === 1;
  panel.tablist.hidden = single;
  panel.header.hidden = single;
  for (const entry of panel.entries.values()) {
    if (single) {
      entry.tabpanel.removeAttribute('role');
      entry.tabpanel.removeAttribute('aria-labelledby');
    } else {
      entry.tabpanel.setAttribute('role', 'tabpanel');
      entry.tabpanel.setAttribute('aria-labelledby', entry.tab.id);
    }
  }
}

/** Where focus goes for a card: its tab, or the card itself while it has none to show. */
function focusTarget(entry) {
  return panel.entries.size === 1 ? entry.root : entry.tab;
}

function selectTab(key, { focus = false } = {}) {
  if (!panel) {
    return;
  }
  for (const entry of panel.entries.values()) {
    const selected = entry.key === key;
    entry.tab.setAttribute('aria-selected', String(selected));
    entry.tab.tabIndex = selected ? 0 : -1;
    entry.tabpanel.hidden = !selected;
  }
  const entry = panel.entries.get(key);
  if (focus && entry) {
    focusTarget(entry).focus();
  }
}

function selectedKey() {
  for (const entry of panel.entries.values()) {
    if (entry.tab.getAttribute('aria-selected') === 'true') {
      return entry.key;
    }
  }
  return null;
}

function applyPanelMode() {
  if (!panel) {
    return;
  }
  const { root } = panel.card;
  // A resize across the narrow line changes how the panel is shown, not where the student is.
  const inside = root.contains(document.activeElement) ? document.activeElement : null;
  if (isNarrow()) {
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.classList.add('assist-lms-home-panel--modal');
    const current = panel.entries.get(selectedKey());
    panel.trapRelease ||= trapFocus(root, {
      initialFocus: inside || (current && focusTarget(current)),
    });
    return;
  }
  root.removeAttribute('role');
  root.removeAttribute('aria-modal');
  root.classList.remove('assist-lms-home-panel--modal');
  if (panel.trapRelease) {
    panel.trapRelease();
    panel.trapRelease = null;
    inside?.focus();
  }
}

function dropEntry(entry) {
  entry.cleanup();
  entry.tab.remove();
  entry.tabpanel.remove();
  panel.entries.delete(entry.key);
}

/** Drop the tab of every adopted card whose root has left the panel. */
function reconcileTabs() {
  if (!panel || tearingDown) {
    return;
  }
  const list = [...panel.entries.values()];
  const gone = list.filter(entry => !entry.tabpanel.contains(entry.root));
  if (gone.length === 0) {
    return;
  }
  const active = document.activeElement;
  const moveFocus =
    pressedInPanel || !active || active === document.body || panel.card.root.contains(active);
  const wasSelected = selectedKey();
  let neighbour = null;
  for (const entry of gone) {
    const at = list.indexOf(entry);
    const stays = candidate => !gone.includes(candidate);
    neighbour =
      list.slice(at + 1).find(stays) || list.slice(0, at).reverse().find(stays) || neighbour;
    dropEntry(entry);
  }
  if (panel.entries.size === 0) {
    panelCloseFocuses = moveFocus;
    closePanel();
    return;
  }
  const keep = panel.entries.has(wasSelected) ? wasSelected : neighbour.key;
  applyTabMode();
  selectTab(keep, { focus: moveFocus });
}

function closePanel() {
  panel?.card.close();
}

/** The panel has gone (Escape, its own close, or its last tab): close every card it held. */
function onPanelClosed() {
  const closing = panel;
  if (!closing) {
    return;
  }
  panel = null;
  const focus = panelCloseFocuses;
  panelCloseFocuses = true;
  closing.observer.disconnect();
  closing.trapRelease?.();
  for (const entry of closing.entries.values()) {
    entry.cleanup();
    try {
      entry.close();
    } catch (error) {
      console.error(`lms-home: closing the "${entry.key}" card failed:`, error);
    }
  }
  closing.entries.clear();
  if (focus) {
    focusHomeButton();
  }
}

// ---- Public API ----

/**
 * Put a learning-site card on the AssisT home: in the menu, as a button at Full, and as the main
 * action when the page has no reader and it is My week (or the only card).
 *
 * @param {{key: string, label: string, short?: string, open: () => void}} card - key is one of
 *   HOME_CARDS; label is the visible text; short is used on a narrow screen; open()
 *   opens the card (usually by building it and calling showInPanel). Registering a key again
 *   replaces it.
 * @returns {() => void} unregister (does nothing once a newer registration has replaced it)
 */
export function registerLmsCard({ key, label, short, open }) {
  assertCardKey(key);
  const entry = { key, label, short, open };
  cards.set(key, entry);
  refresh();
  return () => {
    if (cards.get(key) !== entry) {
      return;
    }
    cards.delete(key);
    refresh();
  };
}

/**
 * Set the page's own action - its reader - as the main action. One at a time: the latest wins.
 *
 * @param {{label: string, short?: string, run: () => void}} action
 * @returns {() => void} clear (does nothing once a newer action has replaced this one)
 */
export function setPageAction({ label, short, run }) {
  const action = { label, short, run };
  pageAction = action;
  refresh();
  return () => {
    if (pageAction !== action) {
      return;
    }
    pageAction = null;
    refresh();
  };
}

/**
 * Adopt a card's root as a tab of the one AssisT panel, and select it. Showing a key that is
 * already in the panel selects its tab (and swaps in the new root if it changed).
 *
 * The root is a non-floating companion card (createCompanionCard with floating and escapeCloses
 * off). When it leaves the panel - its own close button removes it - its tab goes too.
 *
 * @param {{key: string, title: string, root: HTMLElement, close: () => void}} card - close is the
 *   card's own close, called when the whole panel closes or closeInPanel(key) is called
 */
export function showInPanel({ key, title, root, close }) {
  assertCardKey(key);
  if (allowed !== true) {
    return;
  }
  closeMenu();
  const current = ensurePanel();
  // Focus goes to the card itself while it is the only one (applyTabMode), never by Tab.
  root.tabIndex = -1;
  let entry = current.entries.get(key);
  if (entry) {
    entry.close = close;
    entry.tab.textContent = title;
    if (entry.root !== root) {
      entry.root = root;
      entry.tabpanel.replaceChildren(root);
    }
  } else {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `${PANEL_ID}-tab-${key}`;
    tab.className = 'assist-lms-home__btn assist-lms-home__tab';
    tab.setAttribute('role', 'tab');
    tab.textContent = title;

    const tabpanel = document.createElement('div');
    tabpanel.id = `${PANEL_ID}-tabpanel-${key}`;
    tabpanel.className = 'assist-lms-home__tabpanel';
    tabpanel.setAttribute('role', 'tabpanel');
    tabpanel.setAttribute('aria-labelledby', tab.id);
    tab.setAttribute('aria-controls', tabpanel.id);
    tabpanel.appendChild(root);

    entry = { key, root, close, tab, tabpanel, cleanup: null };
    entry.cleanup = attachAccessibleHandler(tab, `AssisT tab: ${title}`, () =>
      selectTab(key, { focus: true })
    );
    current.tablist.appendChild(tab);
    current.card.body.appendChild(tabpanel);
    current.entries.set(key, entry);
  }
  applyTabMode();
  selectTab(key, { focus: true });
  applyPanelMode();
}

/** @param {string} key @returns {boolean} whether that card is a tab of the panel */
export function isInPanel(key) {
  return Boolean(panel?.entries.has(key));
}

/** Close one card in the panel (its own close) and drop its tab. */
export function closeInPanel(key) {
  const entry = panel?.entries.get(key);
  if (!entry) {
    return;
  }
  try {
    entry.close();
  } catch (error) {
    console.error(`lms-home: closing the "${key}" card failed:`, error);
  }
  entry.root.remove();
  reconcileTabs();
}

/**
 * Take the home, the menu, the panel, every listener and the rail slot down, keeping the
 * registrations. The adopted cards are removed with the panel but their own close is not called.
 */
function unmountHome() {
  tearingDown = true;
  try {
    if (home) {
      closeMenu();
    }
    if (panel) {
      const closing = panel;
      panel = null;
      closing.observer.disconnect();
      closing.trapRelease?.();
      for (const entry of closing.entries.values()) {
        entry.cleanup();
      }
      closing.card.root.remove();
      restackFloatingCards();
    }
    clearTimeout(pressTimer);
    pressedInPanel = false;
    panelCloseFocuses = true;

    if (home) {
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('keydown', onShortcutKeydown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, { capture: true });
      if (frameRequest !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameRequest);
      }
      frameRequest = null;
      unwatchShortcut();
      home.removeEventListener('keydown', onHomeKeydown);
      runAll(homeCleanups);
      runAll(actionCleanups);
      homeCleanups = [];
      actionCleanups = [];
      releaseFromRail(SLOT_ID);
      home.remove();
    }
    document.getElementById(STYLE_ID)?.remove();
    home = null;
    actionsEl = null;
    renderedActions = null;
    toggleBtn = null;
    handleBtn = null;
    menuEl = null;
    mountToken += 1;
  } finally {
    tearingDown = false;
  }
}

/**
 * Take the home down and forget every registration (the cards register again when they start):
 * the adopted cards go with the panel, their own close not called, as their modules are being
 * cleaned up too. The Learning sites switch is still watched, so a page change that swaps the last
 * reader for the next one does not wait on a fresh read with the corner empty.
 */
function resetHome() {
  unmountHome();
  cards.clear();
  pageAction = null;
  level = DEFAULT_LEVEL;
  levelChosen = false;
  shortcut = DEFAULT_SHORTCUTS[SHORTCUT_FEATURE];
}

/** Take the home down, forget every registration and stop watching the switch. Idempotent. */
export function cleanupLmsHome() {
  resetHome();
  stopWatchingSwitch?.();
  stopWatchingSwitch = null;
  allowed = null;
}
