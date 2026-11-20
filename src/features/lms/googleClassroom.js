/**
 * Google Classroom Integration Module
 *
 * Provides TTS (Text-to-Speech) functionality for Google Classroom pages,
 * including assignments, stream posts, and classwork items.
 *
 * Features:
 * - Dynamic adapter loading for Google Classroom DOM interaction
 * - Page type detection (Assignment, Stream, Classwork)
 * - Floating Action Button (FAB) creation for TTS activation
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

/**
 * Flag indicating whether Google Classroom integration is enabled
 * @type {boolean}
 */
let googleClassroom_enabled = false;

/**
 * Reference to the currently displayed Floating Action Button element
 * @type {HTMLElement|null}
 */
let googleClassroom_fabElement = null;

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

  // Off Classroom, loadAdapter returns null without importing anything.
  const adapter = await googleClassroom_loadAdapter();
  if (!adapter) {
    return;
  }

  // The address says which reader the page gets. Classroom renders after the address changes, so
  // nothing is read from the page here: each reader reads it when its button is pressed.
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
 * Put one read button on the page. Its handler reads the page when it is pressed.
 * @param {Object} adapter
 * @param {{text: string, icon: string, onClick: Function}} options
 */
function googleClassroom_showFAB(adapter, { text, icon, onClick }) {
  // Two re-mounts can overlap (Classroom changes its title and its history together), and each one
  // awaits the adapter before it gets here: the later one replaces the earlier one's button.
  googleClassroom_removeFAB();
  googleClassroom_fabElement = adapter.createGoogleClassroomFAB({
    text,
    icon,
    onClick,
    position: 'bottom-right',
  });
  document.body.appendChild(googleClassroom_fabElement);
  console.log(`[GoogleClassroom] ${text} ready`);
}

/** Read Assignment: the title, due line and brief of the assignment open now. */
async function googleClassroom_initializeAssignmentReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_showFAB(adapter, {
      text: 'Read Assignment',
      icon: '📖',
      onClick: () =>
        googleClassroom_readContent(
          adapter.extractAssignmentContent() || { title: '', text: '', element: null }
        ),
    });
  }
}

/** Read Stream: every post on the stream as it is now. */
async function googleClassroom_initializeStreamReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_showFAB(adapter, {
      text: 'Read Stream',
      icon: '📢',
      onClick: () => googleClassroom_readPosts(adapter.extractStreamPosts()),
    });
  }
}

/** Read Classwork: every row of the classwork list as it is now. */
async function googleClassroom_initializeClassworkReader() {
  const adapter = await googleClassroom_loadAdapter();
  if (adapter) {
    googleClassroom_showFAB(adapter, {
      text: 'Read Classwork',
      icon: '📚',
      onClick: () => googleClassroom_readClasswork(adapter.extractClassworkItems()),
    });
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
 * Removes the Google Classroom FAB from the DOM
 *
 * Called when integration is disabled via settings or when page
 * navigation occurs.
 *
 * @returns {void}
 */
function googleClassroom_removeFAB() {
  if (googleClassroom_fabElement) {
    googleClassroom_fabElement.remove();
    googleClassroom_fabElement = null;
  }
}

/**
 * Tear down what this module injected (the FAB). Safe to call on any page.
 */
function googleClassroom_cleanup() {
  googleClassroom_removeFAB();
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
    googleClassroom_removeFAB();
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
  googleClassroom_removeFAB,
  googleClassroom_cleanup,
  googleClassroom_reinit,
};
