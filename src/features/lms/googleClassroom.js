/**
 * Google Classroom Integration Module
 *
 * Provides TTS (Text-to-Speech) functionality for Google Classroom pages,
 * including assignments, stream posts, and classwork items.
 *
 * Features:
 * - Dynamic adapter loading for Google Classroom DOM interaction
 * - Page type detection (Assignment, Stream, Classwork)
 * - Each reader is the AssisT home's page action
 * - Content extraction and reading via TTS
 * - Settings persistence via Chrome Storage API
 * - Real-time settings updates via storage change listener
 *
 * @module features/lms/googleClassroom
 * @version 1.1.0
 * @requires core/ui/toast
 * @requires chrome.storage
 * @requires chrome.runtime
 */

import { showToast } from '../../core/ui/toast.js';
import { initFeatureSettings } from '../../content/utils/storage-utils.js';
import { isGoogleClassroomPage } from '../../adapters/lms-detect.js';
import { joinForSpeech, readAloud } from './lms-read-aloud.js';
import { setPageAction } from '../companion/lms-home.js';

/**
 * Flag indicating whether Google Classroom integration is enabled
 * @type {boolean}
 */
let googleClassroom_enabled = false;

/**
 * Takes this page's reader off the AssisT home; null while none is set
 * @type {(() => void)|null}
 */
let googleClassroom_clearReadAction = null;

/**
 * Counts cleanups. Initialisation waits for the adapter, and the student can move on or switch the
 * integration off meanwhile: a run that finds the count changed when it wakes sets nothing.
 * @type {number}
 */
let googleClassroom_generation = 0;

/**
 * Dynamically loaded Google Classroom Adapter module
 * @type {Object|null}
 */
let GoogleClassroomAdapter = null;

/**
 * Loads the Google Classroom Adapter, but only on a Google Classroom page
 *
 * The page check comes first and is the reason this is the only gate: every entry point goes
 * through here, so a page that is not Classroom never fetches the adapter chunk and never logs.
 * The import is a plain specifier so Vite bundles the adapter into assets/ — the previous
 * `chrome.runtime.getURL('src/adapters/google-classroom-adapter.js')` loaded a raw copy of the
 * source, whose own imports had to exist as raw files beside it, and one of them did not.
 *
 * @async
 * @returns {Promise<Object|null>} The adapter module, or null off Classroom / on failure
 */
async function googleClassroom_loadAdapter() {
  if (!isGoogleClassroomPage()) {
    return null;
  }

  if (!GoogleClassroomAdapter) {
    try {
      GoogleClassroomAdapter = await import('../../adapters/google-classroom-adapter.js');
      console.log('[GoogleClassroom] Adapter loaded');
    } catch (error) {
      console.error('[GoogleClassroom] Failed to load adapter:', error);
    }
  }
  return GoogleClassroomAdapter;
}

/**
 * Initializes Google Classroom integration based on current page type
 *
 * Workflow:
 * 1. Check if integration is enabled
 * 2. Load the Google Classroom adapter, which no-ops off Classroom
 * 3. Identify page type (Assignment, Stream, Classwork)
 * 4. Initialize appropriate reader features
 *
 * @async
 * @returns {Promise<void>}
 */
async function googleClassroom_initialize() {
  if (!googleClassroom_enabled) {
    return;
  }
  const generation = googleClassroom_generation;

  // Off Classroom, loadAdapter returns null without importing anything.
  const adapter = await googleClassroom_loadAdapter();
  if (!adapter || generation !== googleClassroom_generation) {
    return;
  }

  // The address says which reader the page gets. Classroom renders after the address changes, so
  // nothing is read from the page here: each reader reads it when the student presses it.
  const pageType = adapter.detectGoogleClassroomPageType();
  console.log('[GoogleClassroom] Page type detected:', pageType);

  if (pageType === adapter.GoogleClassroomPageType.ASSIGNMENT) {
    googleClassroom_initializeAssignmentReader();
  } else if (pageType === adapter.GoogleClassroomPageType.STREAM) {
    googleClassroom_initializeStreamReader();
  } else if (pageType === adapter.GoogleClassroomPageType.CLASSWORK) {
    googleClassroom_initializeClassworkReader();
  }
}

/**
 * Make one reader the AssisT home's page action. It reads the page when it is pressed.
 * @param {string} label
 * @param {() => void} run
 */
function googleClassroom_setReadAction(label, run) {
  googleClassroom_removeReadAction();
  googleClassroom_clearReadAction = setPageAction({ label, short: 'Read', run });
  console.log(`[GoogleClassroom] ${label} ready`);
}

/** Read this assignment: the title, due line and brief of the assignment open now. */
async function googleClassroom_initializeAssignmentReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_setReadAction('Read this assignment', () =>
      googleClassroom_readContent(
        adapter.extractAssignmentContent() || { title: '', text: '', element: null }
      )
    );
  }
}

/** Read the stream: every post on the stream as it is now. */
async function googleClassroom_initializeStreamReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_setReadAction('Read the stream', () =>
      googleClassroom_readPosts(adapter.extractStreamPosts())
    );
  }
}

/** Read the classwork: every row of the classwork list as it is now. */
async function googleClassroom_initializeClassworkReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_setReadAction('Read the classwork', () =>
      googleClassroom_readClasswork(adapter.extractClassworkItems())
    );
  }
}

/**
 * Reads Google Classroom content aloud.
 *
 * Builds the spoken text from whatever the page supplied and hands it to the shared read-aloud path,
 * which refuses with a plain reason when read-aloud is off or the page holds nothing to speak.
 *
 * @param {Object} content - Content object from adapter
 * @param {string} content.title - Content title
 * @param {string} content.text - Content body text
 * @param {HTMLElement} content.element - DOM element for highlighting
 * @returns {boolean} true if reading started
 */
function googleClassroom_readContent(content) {
  return readAloud({
    text: joinForSpeech([content.title, content.text]),
    element: content.element,
    announcement: `Reading: ${content.title || 'this page'}`,
  });
}

/**
 * Reads multiple stream posts aloud.
 *
 * A post is its heading ("Assignment: …", "Post by …") and, for an announcement, its text. A post
 * with neither is dropped rather than spoken as an empty turn.
 *
 * @param {Array<Object>|null} posts - Array of post objects from adapter
 * @param {string} posts[].title - Post heading
 * @param {string} posts[].content - An announcement's text, else ''
 * @param {HTMLElement} posts[].element - DOM element for highlighting
 * @returns {boolean} true if reading started
 */
function googleClassroom_readPosts(posts) {
  const spoken = (posts || [])
    .map(post => joinForSpeech([post?.title, post?.content]))
    .map((text, index) => ({ text, element: posts[index]?.element ?? null }))
    .filter(post => post.text);

  return readAloud({
    text: spoken.map(post => post.text).join('. Next post. '),
    element: spoken.length > 0 ? spoken[0].element : null,
    announcement: `Reading ${spoken.length} ${spoken.length === 1 ? 'post' : 'posts'}`,
  });
}

/**
 * Reads multiple classwork items aloud.
 *
 * @param {Array<Object>|null} items - Array of classwork rows from adapter
 * @param {string} items[].text - The row as one line: type, title, due line
 * @param {HTMLElement} items[].element - DOM element for highlighting
 * @returns {boolean} true if reading started
 */
function googleClassroom_readClasswork(items) {
  const spoken = (items || []).filter(item => item?.text?.trim());

  return readAloud({
    text: joinForSpeech(spoken.map(item => item.text)),
    element: spoken.length > 0 ? spoken[0].element : null,
    announcement: `Reading ${spoken.length} classwork ${spoken.length === 1 ? 'item' : 'items'}`,
  });
}

/**
 * Takes this page's reader off the AssisT home, if this module set one.
 *
 * Called when integration is disabled via settings or when page
 * navigation occurs.
 *
 * @returns {void}
 */
function googleClassroom_removeReadAction() {
  googleClassroom_clearReadAction?.();
  googleClassroom_clearReadAction = null;
}

/**
 * Tear down what this module put on the page (the reader action). Safe to call on any page.
 */
function googleClassroom_cleanup() {
  googleClassroom_generation += 1;
  googleClassroom_removeReadAction();
}

/**
 * Re-detect the current page and re-mount Classroom features after an SPA navigation.
 * Cleans up first so nothing is duplicated; no-ops off Classroom / when disabled.
 */
async function googleClassroom_reinit() {
  googleClassroom_cleanup();
  await googleClassroom_initialize();
}

/**
 * Loads Google Classroom integration settings from Chrome Storage
 *
 * Reads the assist_settings.googleClassroomIntegration object and
 * initializes the integration if enabled.
 *
 * Storage Structure:
 * {
 *   assist_settings: {
 *     googleClassroomIntegration: {
 *       enabled: boolean
 *     }
 *   }
 * }
 */
/** @type {Object} Default settings for Google Classroom integration */
const DEFAULT_SETTINGS = {
  enabled: false,
};

/**
 * Applies settings from storage to the module state
 * @param {Object} settings - Settings object from storage
 * @param {boolean} isInit - Whether this is initial load (true) or change (false)
 */
function applySettings(settings, isInit = false) {
  const wasEnabled = googleClassroom_enabled;
  const newEnabled = settings.enabled || false;

  if (newEnabled && !wasEnabled) {
    googleClassroom_enabled = true;
    googleClassroom_initialize();
    // Announced only on this platform: the setting is shared, so a change made anywhere reaches
    // every tab, and a message about another LMS is noise to a student who is not on it.
    if (!isInit && isGoogleClassroomPage()) {
      showToast('🎒 Google Classroom Integration enabled');
    }
  } else if (!newEnabled && wasEnabled) {
    googleClassroom_enabled = false;
    googleClassroom_cleanup();
    if (!isInit && isGoogleClassroomPage()) {
      showToast('Google Classroom Integration disabled');
    }
  }

  console.log(`[GoogleClassroom] Settings ${isInit ? 'loaded' : 'updated'}:`, newEnabled);
}

/**
 * Initialize Google Classroom integration using centralized storage utility.
 * Uses initFeatureSettings for consistent storage access pattern.
 */
initFeatureSettings(
  'googleClassroomIntegration',
  DEFAULT_SETTINGS,
  settings => applySettings(settings, true),
  settings => applySettings(settings, false)
);

/**
 * Export all functions for testing and potential external use
 *
 * Note: This module is self-initializing via Chrome Storage listeners,
 * but exports are provided for modularity and testability.
 */
export {
  googleClassroom_loadAdapter,
  googleClassroom_initialize,
  googleClassroom_initializeAssignmentReader,
  googleClassroom_initializeStreamReader,
  googleClassroom_initializeClassworkReader,
  googleClassroom_readContent,
  googleClassroom_readPosts,
  googleClassroom_readClasswork,
  googleClassroom_cleanup,
  googleClassroom_reinit,
};
