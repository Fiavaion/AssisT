/**
 * Consent to send something off the device, one answer per destination (ADR 0006).
 *
 * A destination is a named service, not a URL: the service worker's request module owns the URLs,
 * and this module owns the student's answer. Every realm that needs the answer reads it from here
 * — the worker before it sends anything, the first-use panel and the first-run wizard when they
 * record it, the popup when a student withdraws it — so there is one storage shape and one reading
 * of it.
 *
 * Storage: `chrome.storage.local[CONSENT_STORAGE_KEY]` is
 *   { [destination]: { granted: boolean, at: ISO-8601 string } }
 *
 * Three rules, each with a test:
 *   - An answer that is missing, malformed or unreadable is NOT consent. It means "ask".
 *   - Nothing is cached. Every read goes to storage, so a withdrawal in the popup refuses the very
 *     next request everywhere.
 *   - The key is local to the device. It is absent from the settings-export allowlist
 *     (`settings-portability.js`), and `consent-does-not-travel.test.js` keeps it absent.
 *
 * A new third-party service is one entry in DESTINATIONS, plus its request builder in the worker.
 * The cloud AI providers are destinations too, but their prompts are arbitrary text, so they have
 * no request builder: the cloud router checks `hasConsent(provider)` itself before any request.
 *
 * A destination whose host is an OPTIONAL host permission in the manifest has its origins listed
 * beside its request builder, in the worker's request module (the only file that may name a
 * third-party host), and `utils/host-permissions.js` asks Chrome for exactly those.
 *
 * @module utils/consent
 */

export const CONSENT_STORAGE_KEY = 'assist_consent';

/** A cloud AI provider, described the same way for each. */
function cloudAI(service) {
  return Object.freeze({
    service,
    feature: 'Cloud AI',
    sends: 'the text you ask about and your question',
    action: 'answer with cloud AI',
  });
}

/**
 * Every destination a student can be asked about, described in the words the panel and the wizard
 * show them. `service` is a name a student would recognise; `sends` says exactly what leaves the
 * device; `action` is what the feature was doing, for the message shown after a "not now".
 */
export const DESTINATIONS = Object.freeze({
  dictionary: Object.freeze({
    service: 'Free Dictionary',
    feature: 'Dictionary',
    sends: 'the word you selected',
    action: 'look up words',
  }),
  translation: Object.freeze({
    service: 'MyMemory',
    feature: 'Translation',
    sends: 'the text you selected and the two languages',
    action: 'translate text',
  }),
  citations: Object.freeze({
    service: 'Crossref',
    feature: 'Citations',
    sends: 'the DOI of the source (a code like 10.1000/xyz123)',
    action: 'fill in source details from a DOI',
  }),
  citationVerification: Object.freeze({
    service: 'Semantic Scholar',
    feature: 'Citation checking',
    sends: 'the first few words of the title of the source',
    action: 'check a reference by its title',
  }),
  anthropic: cloudAI('Anthropic (Claude)'),
  openai: cloudAI('OpenAI (ChatGPT)'),
  google: cloudAI('Google Gemini'),
  perplexity: cloudAI('Perplexity'),
});

/** The cloud AI providers, by the ids the cloud router and `cloudProvider` use. */
export const CLOUD_AI_DESTINATIONS = Object.freeze(['anthropic', 'openai', 'google', 'perplexity']);

/**
 * The words shown beside a cloud AI key field: which provider, what is sent, and that saving the
 * key is the yes. Saving the key is where consent to a provider is recorded.
 *
 * @param {string} provider - one of CLOUD_AI_DESTINATIONS
 * @returns {string}
 */
export function describeCloudConsent(provider) {
  const description = DESTINATIONS[provider];
  if (!CLOUD_AI_DESTINATIONS.includes(provider) || !description) {
    return '';
  }
  return (
    `When you use AI, AssisT sends ${description.sends} to ${description.service}. ` +
    'Saving your key allows this. You can stop it at any time in the AssisT popup: ' +
    'Settings, then Your data.'
  );
}

/** @typedef {'granted'|'declined'|'unasked'} ConsentState */

function isKnownDestination(destination) {
  return typeof destination === 'string' && Object.hasOwn(DESTINATIONS, destination);
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The whole stored map, or an empty one when it is missing, malformed or unreadable.
 * @returns {Promise<Object>}
 */
async function readAll() {
  try {
    const result = await chrome.storage.local.get(CONSENT_STORAGE_KEY);
    const all = result && result[CONSENT_STORAGE_KEY];
    return isPlainObject(all) ? all : {};
  } catch {
    return {};
  }
}

/**
 * The state one stored entry represents. Only a real boolean is an answer.
 * @param {*} entry
 * @returns {ConsentState}
 */
function stateOf(entry) {
  if (!isPlainObject(entry)) {
    return 'unasked';
  }
  if (entry.granted === true) {
    return 'granted';
  }
  if (entry.granted === false) {
    return 'declined';
  }
  return 'unasked';
}

/**
 * The student's answer for a destination.
 * @param {string} destination
 * @returns {Promise<ConsentState>}
 */
export async function getConsent(destination) {
  if (!isKnownDestination(destination)) {
    return 'unasked';
  }
  const all = await readAll();
  return stateOf(all[destination]);
}

/**
 * True only when the student has said yes to this destination and the answer can be read.
 * @param {string} destination
 * @returns {Promise<boolean>}
 */
export async function hasConsent(destination) {
  return (await getConsent(destination)) === 'granted';
}

/**
 * Writes queue behind each other so two answers recorded at once cannot overwrite each other.
 * @type {Promise<void>}
 */
let writeQueue = Promise.resolve();

/**
 * Record a yes or a no, with the time it was given.
 * @param {string} destination
 * @param {boolean} granted - only `true` is a yes
 * @param {Date} [now]
 * @returns {Promise<void>}
 */
export function recordConsent(destination, granted, now = new Date()) {
  if (!isKnownDestination(destination)) {
    return Promise.reject(new Error(`Unknown destination: ${String(destination)}`));
  }
  const write = writeQueue.then(async () => {
    const all = await readAll();
    await chrome.storage.local.set({
      [CONSENT_STORAGE_KEY]: {
        ...all,
        [destination]: { granted: granted === true, at: now.toISOString() },
      },
    });
  });
  writeQueue = write.catch(() => {});
  return write;
}

/**
 * Withdraw consent. Recorded as a no, so the feature explains itself rather than asking again.
 * @param {string} destination
 * @param {Date} [now]
 * @returns {Promise<void>}
 */
export function withdrawConsent(destination, now = new Date()) {
  return recordConsent(destination, false, now);
}

/**
 * Every destination this build knows, with its state and when it was answered.
 * @returns {Promise<Array<{destination: string, state: ConsentState, at: string|null, service: string, feature: string, sends: string, action: string}>>}
 */
export async function listConsents() {
  const all = await readAll();
  return Object.entries(DESTINATIONS).map(([destination, description]) => {
    const entry = all[destination];
    const state = stateOf(entry);
    return {
      destination,
      state,
      at: state === 'unasked' ? null : String(entry.at || '') || null,
      ...description,
    };
  });
}
