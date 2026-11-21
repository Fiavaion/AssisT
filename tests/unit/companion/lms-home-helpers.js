/**
 * Shared steps for the learning-site card tests: the cards open from the AssisT home (lms-home.js)
 * and show as tabs of its one panel, so a test reaches them the way a student does.
 */

const HOME = '#assist-lms-home';
const MENU = '#assist-lms-home-menu';

export const homeToggle = () => document.querySelector(`${HOME} .assist-lms-home__toggle`);
export const homePanel = () => document.getElementById('assist-lms-home-panel');
export const panelTab = key => document.getElementById(`assist-lms-home-panel-tab-${key}`);
/** The card a tab shows. Focus goes here, not to the tab, while it is the panel's only card. */
export const panelCard = key =>
  document.getElementById(`assist-lms-home-panel-tabpanel-${key}`)?.firstElementChild ?? null;

function menuItem(label) {
  return [...(document.querySelector(MENU)?.querySelectorAll('button') || [])].find(
    btn => btn.textContent === label
  );
}

/** Open the AssisT menu (if it is not open already) and return the item with this exact label. */
export function homeMenuItem(label) {
  const toggle = homeToggle();
  if (!toggle) {
    throw new Error('There is no AssisT home on the page');
  }
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    toggle.click();
  }
  return menuItem(label);
}

/** Whether the AssisT menu lists a card with this label; the menu is left closed. */
export function homeOffers(label) {
  if (!homeToggle()) {
    return false;
  }
  const found = Boolean(homeMenuItem(label));
  homeToggle().click();
  return found;
}

/** Open (or, when it is open, select) a card the way a student does: AssisT, then the card. */
export function openFromHome(label) {
  const item = homeMenuItem(label);
  if (!item) {
    throw new Error(`The AssisT menu has no "${label}"`);
  }
  item.click();
}
