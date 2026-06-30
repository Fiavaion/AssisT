/**
 * Onboarding Queue
 *
 * Pure logic + thin chrome.storage wrappers for the P3 onboarding orchestrator.
 * Tracks which tracks the user selected and their completion state.
 */

/** @type {string} chrome.storage.local key for the serialised queue. */
export const QUEUE_STORAGE_KEY = 'onboardingQueue';

/**
 * Canonical display and queue ordering for tracks.
 * @type {string[]}
 */
export const TRACK_ORDER = ['accessibility', 'coursework', 'citations', 'writing'];

/**
 * Per-track configuration.
 * kind:'external' navigates to its own page; kind:'inline' is handled in the welcome page.
 * features = assist_settings dot-paths to set {enabled:true}.
 * visibility = ui_visibility.show_* keys to set true.
 *
 * @type {Record<string, {
 *   id: string,
 *   label: string,
 *   description: string,
 *   kind: 'external'|'inline',
 *   url?: string,
 *   requiresAI: boolean,
 *   features: string[],
 *   visibility: string[]
 * }>}
 */
export const TRACK_CONFIG = {
  accessibility: {
    id: 'accessibility',
    label: 'Accessibility & reading',
    description: 'Reading support, focus tools, and visual adjustments',
    kind: 'external',
    url: 'src/pages/discovery/discovery.html',
    requiresAI: false,
    features: [],
    visibility: [],
  },
  coursework: {
    id: 'coursework',
    label: 'Coursework help (AI)',
    description: 'Summaries, simplification, and study tools — sets up AI',
    kind: 'external',
    url: 'src/pages/ai-setup/ai-setup.html',
    requiresAI: true,
    features: [],
    visibility: [],
  },
  citations: {
    id: 'citations',
    label: 'Citations & references',
    description: 'Capture and format sources as you research',
    kind: 'inline',
    requiresAI: false,
    features: ['citation.enabled'],
    visibility: ['show_citations'],
  },
  writing: {
    id: 'writing',
    label: 'Writing & voice',
    description: 'Dictate text by voice (speech-to-text)',
    kind: 'inline',
    requiresAI: false,
    features: ['stt.enabled'],
    visibility: ['show_stt'],
  },
};

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Set a dot-path on an object, creating intermediate objects as needed.
 * Mirrors the pattern from src/pages/discovery/recommendations.js.
 *
 * @param {object} obj - Target object (mutated in-place).
 * @param {string} dotPath - e.g. 'citation.enabled'
 * @param {*} value - Value to set at the leaf.
 */
function setDotPath(obj, dotPath, value) {
  const parts = dotPath.split('.');
  let current = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (current[key] === null || typeof current[key] !== 'object') {
      current[key] = {};
    }
    current = current[key];
  }
  current[parts[parts.length - 1]] = value;
}

// ---------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------

/**
 * @typedef {{ trackId: string, kind: 'external'|'inline', label: string, requiresAI: boolean, status: 'pending'|'done', url?: string }} Step
 */

/**
 * Build an ordered, deduped queue from the user's selected track ids.
 * Unknown ids are silently dropped. Steps are ordered by TRACK_ORDER, not
 * by the order of selectedTrackIds.
 *
 * @param {string[]} selectedTrackIds
 * @returns {Step[]}
 */
export function buildQueue(selectedTrackIds) {
  if (!Array.isArray(selectedTrackIds)) {
    return [];
  }

  // Dedupe while preserving TRACK_ORDER ordering.
  const seen = new Set(selectedTrackIds);

  return TRACK_ORDER.filter(id => seen.has(id) && TRACK_CONFIG[id] !== undefined).map(id => {
    const cfg = TRACK_CONFIG[id];
    /** @type {Step} */
    const step = {
      trackId: id,
      kind: cfg.kind,
      label: cfg.label,
      requiresAI: cfg.requiresAI,
      status: 'pending',
    };
    if (cfg.kind === 'external') {
      step.url = cfg.url;
    }
    return step;
  });
}

/**
 * Return a new queue with the named step marked done.
 * Immutable — does not mutate the input array or its objects.
 *
 * @param {Step[]} queue
 * @param {string} trackId
 * @returns {Step[]}
 */
export function markDone(queue, trackId) {
  return queue.map(step => {
    if (step.trackId === trackId) {
      return { ...step, status: 'done' };
    }
    return { ...step };
  });
}

/**
 * Return the first step whose status is not 'done', or null when all are done.
 *
 * @param {Step[]} queue
 * @returns {Step|null}
 */
export function nextStep(queue) {
  return queue.find(step => step.status !== 'done') ?? null;
}

/**
 * Return true when every step is done. Empty queue → true.
 *
 * @param {Step[]} queue
 * @returns {boolean}
 */
export function isComplete(queue) {
  return queue.every(step => step.status === 'done');
}

/**
 * Return the number of steps that are not yet done.
 *
 * @param {Step[]} queue
 * @returns {number}
 */
export function remainingCount(queue) {
  return queue.filter(step => step.status !== 'done').length;
}

/**
 * Return true if any selected (and known) track requires AI setup.
 *
 * @param {string[]} selectedTrackIds
 * @returns {boolean}
 */
export function requiresAISetup(selectedTrackIds) {
  if (!Array.isArray(selectedTrackIds)) {
    return false;
  }
  return selectedTrackIds.some(
    id => TRACK_CONFIG[id] !== undefined && TRACK_CONFIG[id].requiresAI === true
  );
}

// ---------------------------------------------------------------------------
// Storage-backed functions (thin wrappers; guard against missing chrome API)
// ---------------------------------------------------------------------------

/**
 * Persist the queue to chrome.storage.local.
 *
 * @param {Step[]} queue
 * @returns {Promise<void>}
 */
export async function saveQueue(queue) {
  if (typeof chrome === 'undefined' || !chrome.storage) {
    return;
  }
  await chrome.storage.local.set({ [QUEUE_STORAGE_KEY]: queue });
}

/**
 * Load the queue from chrome.storage.local.
 * Returns the stored array, or null if absent.
 *
 * @returns {Promise<Step[]|null>}
 */
export async function loadQueue() {
  if (typeof chrome === 'undefined' || !chrome.storage) {
    return null;
  }
  const result = await chrome.storage.local.get(QUEUE_STORAGE_KEY);
  const val = result[QUEUE_STORAGE_KEY];
  return Array.isArray(val) ? val : null;
}

/**
 * Remove the queue from chrome.storage.local.
 *
 * @returns {Promise<void>}
 */
export async function clearQueue() {
  if (typeof chrome === 'undefined' || !chrome.storage) {
    return;
  }
  await chrome.storage.local.remove(QUEUE_STORAGE_KEY);
}

/**
 * Apply the two-layer enable for an inline track.
 *
 * Reads assist_settings, then for each dot-path in features[] sets the nested
 * value to true (e.g. 'citation.enabled' → assist_settings.citation.enabled = true),
 * and for each key in visibility[] sets assist_settings.ui_visibility[key] = true.
 * Merges — never clobbers unrelated keys.
 *
 * No-ops safely for external tracks (empty arrays) and when chrome is unavailable.
 *
 * @param {string} trackId
 * @returns {Promise<void>}
 */
export async function applyTrackEnables(trackId) {
  if (typeof chrome === 'undefined' || !chrome.storage) {
    return;
  }

  const cfg = TRACK_CONFIG[trackId];
  if (!cfg) {
    return;
  }

  const { features, visibility } = cfg;

  // Nothing to write for this track — still a clean no-op.
  if (features.length === 0 && visibility.length === 0) {
    return;
  }

  const stored = await chrome.storage.local.get('assist_settings');
  const assistSettings = stored && stored.assist_settings ? stored.assist_settings : {};

  // Apply feature dot-paths.
  for (const dotPath of features) {
    setDotPath(assistSettings, dotPath, true);
  }

  // Apply visibility keys under ui_visibility.
  if (visibility.length > 0) {
    if (!assistSettings.ui_visibility || typeof assistSettings.ui_visibility !== 'object') {
      assistSettings.ui_visibility = {};
    }
    for (const key of visibility) {
      assistSettings.ui_visibility[key] = true;
    }
  }

  await chrome.storage.local.set({ assist_settings: assistSettings });
}
