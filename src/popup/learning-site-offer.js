/**
 * "Use AssisT on this learning site": the popup's offer for a college's own Canvas or Moodle.
 *
 * The manifest injects AssisT into the learning sites the LMS registry lists. A college that hosts
 * Canvas or Moodle on its own name (canvas.someuni.ie) is not on that list, and access to all sites
 * is far more than such a student needs. So on an http(s) page the registry does not list, and that
 * AssisT has no access to, the popup offers to ask Chrome for that one site. The service worker
 * then injects it exactly as it does with access to all sites (ADR 0013).
 *
 * - The page is probed for Canvas or Moodle markers (lms-detect.js) under `activeTab`. A page that
 *   looks like one gets a prominent offer that names it; any other page a quiet one, inside the
 *   all-sites banner.
 * - The press itself calls `chrome.permissions.request`, before anything is awaited: Chrome shows the
 *   prompt only while the user gesture is current. Nothing is asked or injected before the press.
 * - A site added this way can be taken back from the same place.
 * - The outcome is said in a polite live region that exists, empty, from the first render.
 *
 * @module popup/learning-site-offer
 */

import {
  isManifestUrl,
  patternsNameHost,
  sitePermissionPattern,
} from '../adapters/lms-registry.js';
import { studentAccess } from '../utils/site-access.js';
import { MARKER_SELECTORS, readMarkers, lmsFromMarkers } from '../adapters/lms-detect.js';
import { attachAccessibleHandler } from '../utils/event-handlers.js';

const LMS_NAMES = { canvas: 'Canvas', moodle: 'Moodle' };
const OFFER_LABEL = 'Use AssisT on this learning site';
const STOP_LABEL = 'Stop using AssisT on this site';

/** Which LMS the active tab looks like, from its markers; null if unreadable or neither. */
async function probeLms(tabId) {
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: readMarkers,
      args: [MARKER_SELECTORS],
    });
    return lmsFromMarkers(frame?.result);
  } catch {
    // A page the popup may not read (the Web Store, an error page) is offered quietly.
    return null;
  }
}

/**
 * Render the offer for the active tab, if it should have one.
 * @param {{tab: chrome.tabs.Tab|undefined, banner: HTMLElement}} options - banner is the all-sites
 *   permission banner the quiet offer sits in, and the prominent one sits ahead of.
 * @returns {Promise<HTMLElement|null>} the offer, or null when there is nothing to offer
 */
export async function renderLearningSiteOffer({ tab, banner }) {
  const pattern = sitePermissionPattern(tab?.url);
  if (!tab?.id || !pattern || isManifestUrl(tab.url) || !banner) {
    return null;
  }

  const manifest = chrome.runtime.getManifest();
  // A host AssisT holds for one of its own services is not a learning site to add or remove.
  if (
    patternsNameHost(tab.url, [
      ...(manifest.host_permissions || []),
      ...(manifest.optional_host_permissions || []),
    ])
  ) {
    return null;
  }

  let access;
  try {
    access = await studentAccess(tab.url);
  } catch {
    return null;
  }
  if (access === 'all') {
    return null;
  }
  const thisSite = access === 'site';

  const host = new URL(tab.url).hostname;
  const lms = thisSite ? null : await probeLms(tab.id);

  const offer = document.createElement('div');
  offer.className = 'learning-site-offer';
  const text = document.createElement('p');
  text.className = 'learning-site-text';
  text.id = 'learning-site-text';
  const slot = document.createElement('div');
  const status = document.createElement('p');
  status.className = 'learning-site-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  offer.append(text, slot, status);

  if (lms) {
    offer.classList.add('is-prominent');
    banner.before(offer);
  } else {
    banner.append(offer);
  }

  let cleanup = () => {};

  /** Show one state: the offer to add this site, or the control to stop. */
  const show = (added, { focus = false } = {}) => {
    cleanup();
    if (added) {
      text.textContent = `AssisT is on for ${host}, which you added.`;
    } else if (lms) {
      text.textContent = `${host} looks like ${LMS_NAMES[lms]}. AssisT can work on this site to show you what is due.`;
    } else {
      text.textContent = `Is ${host} your college's learning site? AssisT can work on this one site.`;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'learning-site-btn';
    button.textContent = added ? STOP_LABEL : OFFER_LABEL;
    button.setAttribute('aria-describedby', text.id);
    slot.replaceChildren(button);

    // aria-disabled, not disabled, while Chrome is asking: disabling the focused button would drop
    // the keyboard to the top of the popup.
    const setBusy = busy => button.setAttribute('aria-disabled', String(busy));
    setBusy(false);

    cleanup = attachAccessibleHandler(button, 'Learning site access', () => {
      if (button.getAttribute('aria-disabled') === 'true') {
        return;
      }
      // First thing, nothing awaited before it: the prompt needs the user gesture.
      const asked = added
        ? chrome.permissions.remove({ origins: [pattern] })
        : chrome.permissions.request({ origins: [pattern] });
      setBusy(true);
      Promise.resolve(asked).then(
        changed => {
          if (!changed) {
            status.textContent = added
              ? `Nothing changed. AssisT is still on for ${host}.`
              : `Nothing changed. AssisT is still off for ${host}.`;
            setBusy(false);
            return;
          }
          status.textContent = added
            ? `AssisT is off for ${host}. Reload the page to clear it from this tab.`
            : `AssisT is now on for ${host}.`;
          show(!added, { focus: true });
        },
        () => {
          status.textContent = `AssisT could not ask Chrome about ${host}. Try again.`;
          setBusy(false);
        }
      );
    });

    if (focus) {
      button.focus();
    }
  };

  show(thisSite);
  return offer;
}
