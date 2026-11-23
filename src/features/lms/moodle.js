/**
 * @fileoverview Moodle LMS Integration Feature Module
 * @module features/lms/moodle
 * @version 1.1.0
 * @description Provides integration with Moodle LMS including assignment, forum, and page readers
 * offered as the AssisT home's page action for content accessibility.
 *
 * @features
 * - Dynamic adapter loading for Moodle-specific DOM selectors
 * - Assignment content reader with TTS support
 * - Forum post reader with multi-post handling
 * - Page resource reader for text content
 * - Each reader is the AssisT home's main action on its page
 * - Chrome storage integration for settings persistence
 * - Auto-initialization based on page detection
 *
 * @architecture
 * - Self-initializing module with Chrome storage listeners
 * - Lazy-loads MoodleAdapter only when on Moodle pages
 * - Integrates with core TTS (readText) and UI (showToast) modules
 *
 * @accessibility
 * - Supports WCAG 2.2 AA compliance through TTS integration
 * - Provides alternative access to educational content for neurodivergent students
 *
 * @security
 * - FERPA compliant (no data storage, client-side only)
 * - Uses Chrome Extension isolated world for DOM injection
 *
 * @since Sprint 9
 */

// === IMPORTS ===
import { showToast } from '../../core/ui/toast.js';
import { initFeatureSettings } from '../../content/utils/storage-utils.js';
import { isMoodlePage } from '../../adapters/lms-detect.js';
import { joinForSpeech, readAloud } from './lms-read-aloud.js';
import { setPageAction } from '../companion/lms-home.js';

// === MODULE STATE ===

/**
 * Moodle integration enabled state
 * @type {boolean}
 * @private
 */
let moodle_enabled = false;

/**
 * Takes this page's reader off the AssisT home; null while none is set
 * @type {(() => void)|null}
 * @private
 */
let moodle_clearReadAction = null;

/**
 * Counts cleanups. Initialisation waits for the adapter and for the page's content, and the
 * student can move on or switch the integration off meanwhile: a run that finds the count changed
 * when it wakes belongs to a page that is gone, and sets nothing.
 * @type {number}
 * @private
 */
let moodle_generation = 0;

/**
 * Dynamically imported Moodle Adapter module
 * @type {Object|null}
 * @private
 */
let MoodleAdapter = null;

// === ADAPTER LOADING ===

/**
 * Loads the Moodle Adapter, but only on a Moodle page
 * @async
 * @function moodle_loadAdapter
 * @returns {Promise<Object|null>} The loaded MoodleAdapter module, or null off Moodle / on failure
 * @description The page check comes first and is the reason this is the only gate: every entry point
 * goes through here, so a page that is not Moodle never fetches the adapter chunk and never logs.
 * The import is a plain specifier so Vite bundles the adapter into assets/ — the previous
 * `chrome.runtime.getURL('src/adapters/moodle-adapter.js')` loaded a raw copy of the source, whose
 * own imports had to exist as raw files beside it, and one of them did not.
 */
export async function moodle_loadAdapter() {
  if (!isMoodlePage()) {
    return null;
  }

  if (!MoodleAdapter) {
    try {
      MoodleAdapter = await import('../../adapters/moodle-adapter.js');
      console.log('[Moodle] Adapter loaded');
    } catch (error) {
      console.error('[Moodle] Failed to load adapter:', error);
    }
  }
  return MoodleAdapter;
}

// === INITIALIZATION ===

/**
 * Initialize Moodle features based on detected page type
 * @async
 * @function moodle_initialize
 * @description
 * - Checks if Moodle integration is enabled
 * - Loads the Moodle adapter, which no-ops off Moodle
 * - Detects the current Moodle page type (assignment, forum, page)
 * - Initializes the reader for the page as the AssisT home's page action
 * @fires moodle_initializeAssignmentReader
 * @fires moodle_initializeForumReader
 * @fires moodle_initializePageReader
 */
export async function moodle_initialize() {
  if (!moodle_enabled) {
    return;
  }
  const generation = moodle_generation;

  // Off Moodle, loadAdapter returns null without importing anything.
  const adapter = await moodle_loadAdapter();
  if (!adapter || generation !== moodle_generation) {
    return;
  }

  const pageType = adapter.detectMoodlePageType();
  console.log('[Moodle] Page type detected:', pageType);

  // Wait for content to load
  await adapter.waitForMoodleContent();
  if (generation !== moodle_generation) {
    return;
  }

  // Initialize features based on page type
  if (pageType === adapter.MoodlePageType.ASSIGNMENT) {
    moodle_initializeAssignmentReader();
  } else if (pageType === adapter.MoodlePageType.FORUM) {
    moodle_initializeForumReader();
  } else if (pageType === adapter.MoodlePageType.PAGE) {
    moodle_initializePageReader();
  }
}

// === FEATURE INITIALIZERS ===

/**
 * Initialize Assignment Reader feature
 * @async
 * @function moodle_initializeAssignmentReader
 * @description
 * - Extracts assignment content (title, description, instructions)
 * - Sets "Read this assignment" as the page action, which calls moodle_readContent
 */
export async function moodle_initializeAssignmentReader() {
  const adapter = await moodle_loadAdapter();
  if (!adapter) {
    return;
  }

  const assignment = adapter.extractAssignmentContent();
  if (!assignment) {
    console.log('[Moodle] No assignment content found');
    return;
  }

  console.log('[Moodle] Assignment detected');

  moodle_setReadAction('Read this assignment', () => moodle_readContent(assignment));
  console.log('[Moodle] Assignment Reader initialized');
}

/**
 * Initialize Forum Reader feature
 * @async
 * @function moodle_initializeForumReader
 * @description
 * - Extracts all forum posts (author, content, metadata)
 * - Sets "Read this discussion" as the page action, which calls moodle_readPosts
 */
export async function moodle_initializeForumReader() {
  const adapter = await moodle_loadAdapter();
  if (!adapter) {
    return;
  }

  const posts = adapter.extractForumPosts();
  if (!posts || posts.length === 0) {
    console.log('[Moodle] No forum posts found');
    return;
  }

  console.log('[Moodle] Forum detected with', posts.length, 'posts');

  moodle_setReadAction('Read this discussion', () => moodle_readPosts(posts));
  console.log('[Moodle] Forum Reader initialized');
}

/**
 * Initialize Page Reader feature
 * @async
 * @function moodle_initializePageReader
 * @description
 * - Extracts page resource content (title, body text)
 * - Sets "Read this page" as the page action, which calls moodle_readContent
 */
export async function moodle_initializePageReader() {
  const adapter = await moodle_loadAdapter();
  if (!adapter) {
    return;
  }

  const page = adapter.extractPageContent();
  if (!page) {
    console.log('[Moodle] No page content found');
    return;
  }

  console.log('[Moodle] Page resource detected');

  moodle_setReadAction('Read this page', () => moodle_readContent(page));
  console.log('[Moodle] Page Reader initialized');
}

// === READING ACTIONS ===

/**
 * Read Moodle content aloud.
 * @function moodle_readContent
 * @param {Object} content - Content object to read
 * @param {string} content.title - Content title
 * @param {string} content.text - Content body text
 * @param {HTMLElement} content.element - Associated DOM element for highlighting
 * @returns {boolean} true if reading started
 * @description Builds the spoken text from whatever the page supplied and hands it to the shared
 * read-aloud path, which refuses with a plain reason when read-aloud is off or the page is empty.
 */
export function moodle_readContent(content) {
  return readAloud({
    text: joinForSpeech([content.title, content.text]),
    element: content.element,
    announcement: `Reading: ${content.title || 'this page'}`,
  });
}

/**
 * Read forum posts aloud.
 * @function moodle_readPosts
 * @param {Array<Object>} posts - Array of forum post objects
 * @param {string} posts[].author - Post author name
 * @param {string} posts[].content - Post content text
 * @param {HTMLElement} posts[].element - Associated DOM element for highlighting
 * @returns {boolean} true if reading started
 * @description Posts with no text of their own are dropped rather than spoken as an empty turn, so a
 * thread of attachments reports "nothing to read" instead of reciting author names into silence.
 */
export function moodle_readPosts(posts) {
  const spoken = (posts || []).filter(post => post && post.content && post.content.trim());

  return readAloud({
    text: spoken.map(post => `${post.author} says: ${post.content.trim()}`).join('. Next post. '),
    element: spoken.length > 0 ? spoken[0].element : null,
    announcement: `Reading ${spoken.length} forum ${spoken.length === 1 ? 'post' : 'posts'}`,
  });
}

// === CLEANUP ===

/** Make one reader the AssisT home's page action, replacing any this module set before. */
function moodle_setReadAction(label, run) {
  moodle_removeReadAction();
  moodle_clearReadAction = setPageAction({ label, short: 'Read', run });
}

/** Take this page's reader off the AssisT home, if this module set one. */
function moodle_removeReadAction() {
  moodle_clearReadAction?.();
  moodle_clearReadAction = null;
}

/**
 * Tear down what this module put on the page (the reader action). Safe to call on any page.
 */
export function moodle_cleanup() {
  moodle_generation += 1;
  moodle_removeReadAction();
}

/**
 * Re-detect the current page and re-mount Moodle features after an SPA navigation.
 * Cleans up first so nothing is duplicated; no-ops off Moodle / when disabled.
 */
export async function moodle_reinit() {
  moodle_cleanup();
  await moodle_initialize();
}

// === SETTINGS MANAGEMENT ===

/** @type {Object} Default settings for Moodle integration */
const DEFAULT_SETTINGS = {
  enabled: false,
};

/**
 * Applies settings from storage to the module state
 * @param {Object} settings - Settings object from storage
 * @param {boolean} isInit - Whether this is initial load (true) or change (false)
 */
function applySettings(settings, isInit = false) {
  const wasEnabled = moodle_enabled;
  const newEnabled = settings.enabled || false;

  if (newEnabled && !wasEnabled) {
    moodle_enabled = true;
    moodle_initialize();
    // Announced only on this platform: the setting is shared, so a change made anywhere reaches
    // every tab, and a message about another LMS is noise to a student who is not on it.
    if (!isInit && isMoodlePage()) {
      showToast('📚 Moodle Integration enabled');
    }
  } else if (!newEnabled && wasEnabled) {
    moodle_enabled = false;
    moodle_cleanup();
    if (!isInit && isMoodlePage()) {
      showToast('Moodle Integration disabled');
    }
  }

  console.log(`[Moodle] Settings ${isInit ? 'loaded' : 'updated'}:`, newEnabled);
}

/**
 * Initialize Moodle integration using centralized storage utility.
 * Uses initFeatureSettings for consistent storage access pattern.
 */
initFeatureSettings(
  'moodleIntegration',
  DEFAULT_SETTINGS,
  settings => applySettings(settings, true),
  settings => applySettings(settings, false)
);

console.log('[Moodle] Module loaded');
