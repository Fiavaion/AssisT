/**
 * Shared steps for the learning-site card tests: the cards open from the AssisT home (lms-home.js)
 * and show as tabs of its one panel, so a test reaches them the way a student does.
 *
 * The home reaches the page only once the stored Learning sites switch has been read, so every
 * step here lets that read answer (homeReady) before looking for it.
 */

/**
 * Let pending storage reads answer, as they will before a student can press anything. Microtask
 * turns rather than a timer, so it works the same in suites that fake their timers.
 */
export async function homeReady() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

const HOME = '#assist-lms-home';
const MENU = '#assist-lms-home-menu';

export const homeToggle = () => document.querySelector(`${HOME} .assist-lms-home__toggle`);
export const homePanel = () => document.getElementById('assist-lms-home-panel');
export const panelTab = key => document.getElementById(`assist-lms-home-panel-tab-${key}`);
/** The card a tab shows. Focus goes here, not to the tab, while it is the panel's only card. */
export const panelCard = key =>
  document.getElementById(`assist-lms-home-panel-tabpanel-${key}`)?.firstElementChild ?? null;

/**
 * Whether the AssisT home stays off the page once the switch has been read. A check made sooner
 * passes whatever the card did, as the home would not be there yet either way.
 */
export async function homeAbsent() {
  await homeReady();
  return homeToggle() === null;
}

function menuItem(label) {
  return [...(document.querySelector(MENU)?.querySelectorAll('button') || [])].find(
    btn => btn.textContent === label
  );
}

/** Open the AssisT menu (if it is not open already) and return the item with this exact label. */
export async function homeMenuItem(label) {
  await homeReady();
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
export async function homeOffers(label) {
  await homeReady();
  if (!homeToggle()) {
    return false;
  }
  const found = Boolean(await homeMenuItem(label));
  homeToggle().click();
  return found;
}

/** Open (or, when it is open, select) a card the way a student does: AssisT, then the card. */
export async function openFromHome(label) {
  const item = await homeMenuItem(label);
  if (!item) {
    throw new Error(`The AssisT menu has no "${label}"`);
  }
  item.click();
}
