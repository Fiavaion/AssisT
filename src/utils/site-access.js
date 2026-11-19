/**
 * Which access the student has given AssisT to a page the manifest does not put it into.
 *
 * `chrome.permissions.contains` cannot answer this alone. It is true for every host permission
 * AssisT holds, and some of those are for its own services: the AI model downloads it holds from
 * install, and an online service the student allowed. Having access to such a host does not mean
 * the student asked for AssisT on its pages, so those hosts count only under all-sites access.
 *
 * Used by the service worker and the popup, so it touches no DOM.
 *
 * @module utils/site-access
 */

import { patternsNameHost, sitePermissionPattern } from '../adapters/lms-registry.js';

/**
 * @param {string} url - the page
 * @returns {Promise<'all'|'site'|null>} 'all' with access to every site, 'site' when the student
 *   added this one site, null when AssisT has not been asked onto this page
 */
export async function studentAccess(url) {
  if (await chrome.permissions.contains({ origins: ['<all_urls>'] })) {
    return 'all';
  }
  const pattern = sitePermissionPattern(url);
  if (!pattern) {
    return null;
  }
  const manifest = chrome.runtime.getManifest();
  const servicePatterns = [
    ...(manifest.host_permissions || []),
    ...(manifest.optional_host_permissions || []),
  ];
  if (patternsNameHost(url, servicePatterns)) {
    return null;
  }
  return (await chrome.permissions.contains({ origins: [pattern] })) ? 'site' : null;
}
