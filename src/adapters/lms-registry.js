/**
 * The learning sites AssisT knows by name: one list, read by the service worker, the popup, the
 * companion features and lms-detect.js.
 *
 * Every entry is a host the manifest's content script matches, and `manifest.json` lists them by
 * hand (it is a change boundary, so it is not generated). `tests/unit/adapters/lms-registry.test.js`
 * fails if the two ever disagree.
 *
 * A host matches only as itself or, where `subdomains` is set, as a name ending in "." plus itself.
 * Nothing is matched as a substring of the URL, so `example.com/?next=instructure.com` and
 * `notmoodle.org.evil.test` are not learning sites. A college's own Canvas or Moodle is not on this
 * list: the student adds it from the popup, which asks Chrome for that one origin.
 *
 * Plain data and pure functions only. The service worker imports this module, so it must not touch
 * the DOM.
 *
 * Entry fields:
 *  - host: the registrable name, lower case.
 *  - subdomains: true when every subdomain is the same platform (`*://*.host/*` in the manifest).
 *  - platform: 'canvas' | 'moodle' | 'classroom', or null for a site that is not an LMS.
 *  - provesPlatform: the name alone is proof enough to make requests to its API (ADR 0011).
 *    canvas.com is listed for page reading, but no request is sent there on its name alone.
 *  - lms: false for a site AssisT is injected into that is not a learning platform.
 *
 * @module adapters/lms-registry
 */

export const LMS_HOSTS = Object.freeze(
  [
    {
      host: 'instructure.com',
      subdomains: true,
      platform: 'canvas',
      provesPlatform: true,
      lms: true,
    },
    { host: 'canvas.com', subdomains: true, platform: 'canvas', provesPlatform: false, lms: true },
    { host: 'moodle.org', subdomains: true, platform: 'moodle', provesPlatform: true, lms: true },
    {
      host: 'moodlecloud.com',
      subdomains: true,
      platform: 'moodle',
      provesPlatform: true,
      lms: true,
    },
    {
      host: 'classroom.google.com',
      subdomains: false,
      platform: 'classroom',
      provesPlatform: true,
      lms: true,
    },
    // Injected for the Google Docs reading and dictation work. Not an LMS.
    {
      host: 'docs.google.com',
      subdomains: false,
      platform: null,
      provesPlatform: false,
      lms: false,
    },
  ].map(entry => Object.freeze(entry))
);

/**
 * The registry entry a hostname belongs to.
 * @param {string} hostname - e.g. location.hostname
 * @returns {object|null}
 */
export function hostEntry(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/\.$/, '');
  if (!host) {
    return null;
  }
  return (
    LMS_HOSTS.find(
      entry => host === entry.host || (entry.subdomains && host.endsWith(`.${entry.host}`))
    ) || null
  );
}

/**
 * Is this hostname one the manifest injects AssisT into?
 * @param {string} hostname
 * @returns {boolean}
 */
export function isManifestHost(hostname) {
  return hostEntry(hostname) !== null;
}

/** An http(s) URL, parsed, or null for anything else. */
function webUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Is this URL a page the manifest injects AssisT into? Only http(s) pages are (a `*://` pattern).
 * @param {string} url
 * @returns {boolean}
 */
export function isManifestUrl(url) {
  const parsed = webUrl(url);
  return parsed !== null && isManifestHost(parsed.hostname);
}

/**
 * The manifest match pattern for each entry, in registry order.
 * @returns {string[]}
 */
export function manifestMatchPatterns() {
  return LMS_HOSTS.map(entry =>
    entry.subdomains ? `*://*.${entry.host}/*` : `*://${entry.host}/*`
  );
}

/**
 * Does one of these match patterns name this URL's host? A pattern names a host when it spells
 * one out (`https://api.example.com/*`, `https://*.example.com/*`), with the same scheme and,
 * where it gives one, the same port. `<all_urls>`, and a pattern whose host is a bare `*`, name
 * no host.
 * @param {string} url
 * @param {string[]} patterns - match patterns, as in the manifest's host permission lists
 * @returns {boolean}
 */
export function patternsNameHost(url, patterns) {
  const parsed = webUrl(url);
  if (!parsed) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return patterns.some(pattern => {
    const match = /^(\*|https?):\/\/([^/:]+)(?::(\d+))?\//.exec(pattern);
    if (!match || match[2] === '*') {
      return false;
    }
    const [, scheme, named, port] = match;
    if (scheme !== '*' && `${scheme}:` !== parsed.protocol) {
      return false;
    }
    if (port && port !== parsed.port) {
      return false;
    }
    const name = named.toLowerCase();
    return name.startsWith('*.')
      ? host === name.slice(2) || host.endsWith(name.slice(1))
      : host === name;
  });
}

/**
 * The host permission to ask Chrome for, for one site: its scheme and host, any port. `chrome.permissions.contains`
 * is also true for this pattern with `<all_urls>` held, and for a host AssisT holds for one of its
 * own services, so ask utils/site-access.js whether the student added a site.
 * @param {string} url
 * @returns {string|null} e.g. 'https://canvas.someuni.ie/*', or null for a non-http(s) URL
 */
export function sitePermissionPattern(url) {
  const parsed = webUrl(url);
  return parsed ? `${parsed.protocol}//${parsed.hostname}/*` : null;
}
