/**
 * Keyboard Shortcuts Manager
 *
 * Centralized management for all keyboard shortcuts in the extension.
 * Provides conflict detection, validation, and persistence.
 *
 * Features:
 * - Default shortcuts configuration
 * - Chrome reserved shortcuts detection
 * - Conflict validation
 * - Key combination validation (requires modifiers)
 * - Load/save from chrome.storage
 * - Register/unregister event listeners
 *
 * Architecture:
 * - Self-contained utility module
 * - Integrates with settings-manager for persistence
 * - Used by all features (OCR, Reading Mode, Dictionary, TTS)
 *
 * @module utils/keyboard-shortcuts
 */

/**
 * Default keyboard shortcuts for all features
 * Format: { featureName: 'Modifier+Key' }
 *
 * Modifier keys: Ctrl, Alt, Shift (can be combined: Ctrl+Shift+Key)
 * @type {Object}
 */
export const DEFAULT_SHORTCUTS = {
  // TTS Controls
  tts_play_pause: 'Ctrl+Shift+Space',
  tts_stop: 'Ctrl+Shift+S',

  // Reading & Accessibility
  ocr_activate: 'Alt+O',
  reading_mode_toggle: 'Alt+R',
  reading_mode_exit: 'Escape',
  dictionary_lookup: 'Alt+Shift+D',
  text_stats_toggle: 'Ctrl+Shift+W',
  highlight_menu_toggle: 'Ctrl+Shift+H',

  // Writing Tools
  sticky_note_create: 'Alt+N',
  translation_toggle: 'Alt+T',
  citation_save: 'Alt+C',
  stt_dictate: 'Alt+Shift+V',

  // Study Tools
  open_mind_map: 'Alt+Shift+M',

  // Confirmation tray (Saved … Undo)
  action_tray_focus: 'Alt+Shift+U',

  // Display Modes
  focus_mode_toggle: 'Alt+F',
  reading_guide_toggle: 'Alt+G',
  screen_overlay_toggle: 'Alt+Shift+O',
  dyslexia_mode_toggle: 'Alt+Y',
};

/**
 * Human-readable labels for shortcuts
 * Used in UI display
 * @type {Object}
 */
export const SHORTCUT_LABELS = {
  // TTS Controls
  tts_play_pause: 'TTS: Play/Pause',
  tts_stop: 'TTS: Stop',

  // Reading & Accessibility
  ocr_activate: 'OCR: Activate Screenshot',
  reading_mode_toggle: 'Reading Mode: Toggle',
  reading_mode_exit: 'Reading Mode: Exit',
  dictionary_lookup: 'Dictionary: Lookup Selected Text',
  text_stats_toggle: 'Text Statistics: Toggle Display',
  highlight_menu_toggle: 'Highlight Menu: Toggle',

  // Writing Tools
  sticky_note_create: 'Sticky Notes: Create New Note',
  translation_toggle: 'Translation: Toggle',
  citation_save: 'Citations: Save Selected Text',
  stt_dictate: 'Voice Typing: Start/Stop Dictation',

  // Study Tools
  open_mind_map: 'Open Mind Maps',

  // Confirmation tray (Saved … Undo)
  action_tray_focus: 'Saved tray: Move focus to Undo',

  // Display Modes
  focus_mode_toggle: 'Focus Mode: Toggle',
  reading_guide_toggle: 'Reading Guide: Toggle',
  screen_overlay_toggle: 'Screen Overlay: Toggle',
  dyslexia_mode_toggle: 'Dyslexia Mode: Toggle',
};

/**
 * Chrome reserved keyboard shortcuts that cannot be overridden
 * These are blocked from use in the extension
 * @type {Array<string>}
 */
export const CHROME_RESERVED_SHORTCUTS = [
  // Tab management
  'Ctrl+T',
  'Ctrl+W',
  'Ctrl+Shift+T',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+1',
  'Ctrl+2',
  'Ctrl+3',
  'Ctrl+4',
  'Ctrl+5',
  'Ctrl+6',
  'Ctrl+7',
  'Ctrl+8',
  'Ctrl+9',

  // Window management
  'Ctrl+N',
  'Ctrl+Shift+N',
  'Alt+F4',

  // Navigation
  'Ctrl+L',
  'Ctrl+K',
  'Alt+D',
  'Alt+Left',
  'Alt+Right',
  'Backspace',

  // Page actions
  'Ctrl+R',
  'Ctrl+Shift+R',
  'F5',
  'Ctrl+F5',
  'Ctrl+P',
  'Ctrl+S',

  // Browser functions
  'Ctrl+H',
  'Ctrl+J',
  'Ctrl+Shift+Delete',
  'Ctrl+Shift+B',

  // Text editing (common)
  'Ctrl+A',
  'Ctrl+C',
  'Ctrl+V',
  'Ctrl+X',
  'Ctrl+Z',
  'Ctrl+Y',
  'Ctrl+F',
  'Ctrl+G',

  // DevTools
  'F12',
  'Ctrl+Shift+I',
  'Ctrl+Shift+J',
  'Ctrl+Shift+C',

  // Zoom
  'Ctrl+Plus',
  'Ctrl+Minus',
  'Ctrl+0',

  // Miscellaneous
  'Ctrl+O',
  'Ctrl+U',
  'Ctrl+D',
];

/**
 * Descriptions for Chrome reserved shortcuts
 * Maps each reserved shortcut to its functionality
 * @type {Object<string, string>}
 */
export const CHROME_SHORTCUT_DESCRIPTIONS = {
  // Tab management
  'Ctrl+T': 'Open new tab',
  'Ctrl+W': 'Close current tab',
  'Ctrl+Shift+T': 'Reopen closed tab',
  'Ctrl+Tab': 'Switch to next tab',
  'Ctrl+Shift+Tab': 'Switch to previous tab',
  'Ctrl+1': 'Switch to tab 1',
  'Ctrl+2': 'Switch to tab 2',
  'Ctrl+3': 'Switch to tab 3',
  'Ctrl+4': 'Switch to tab 4',
  'Ctrl+5': 'Switch to tab 5',
  'Ctrl+6': 'Switch to tab 6',
  'Ctrl+7': 'Switch to tab 7',
  'Ctrl+8': 'Switch to tab 8',
  'Ctrl+9': 'Switch to last tab',

  // Window management
  'Ctrl+N': 'Open new window',
  'Ctrl+Shift+N': 'Open incognito window',
  'Alt+F4': 'Close window',

  // Navigation
  'Ctrl+L': 'Focus address bar',
  'Ctrl+K': 'Search from address bar',
  'Alt+D': 'Focus address bar',
  'Alt+Left': 'Go back',
  'Alt+Right': 'Go forward',
  Backspace: 'Go back',

  // Page actions
  'Ctrl+R': 'Reload page',
  'Ctrl+Shift+R': 'Hard reload page',
  F5: 'Reload page',
  'Ctrl+F5': 'Hard reload page',
  'Ctrl+P': 'Print page',
  'Ctrl+S': 'Save page',

  // Browser functions
  'Ctrl+H': 'Open history',
  'Ctrl+J': 'Open downloads',
  'Ctrl+Shift+Delete': 'Clear browsing data',
  'Ctrl+Shift+B': 'Toggle bookmarks bar',

  // Text editing (common)
  'Ctrl+A': 'Select all',
  'Ctrl+C': 'Copy',
  'Ctrl+V': 'Paste',
  'Ctrl+X': 'Cut',
  'Ctrl+Z': 'Undo',
  'Ctrl+Y': 'Redo',
  'Ctrl+F': 'Find in page',
  'Ctrl+G': 'Find next',

  // DevTools
  F12: 'Open DevTools',
  'Ctrl+Shift+I': 'Open DevTools',
  'Ctrl+Shift+J': 'Open DevTools Console',
  'Ctrl+Shift+C': 'Inspect element',

  // Zoom
  'Ctrl+Plus': 'Zoom in',
  'Ctrl+Minus': 'Zoom out',
  'Ctrl+0': 'Reset zoom',

  // Miscellaneous
  'Ctrl+O': 'Open file',
  'Ctrl+U': 'View page source',
  'Ctrl+D': 'Bookmark current page',
};

/**
 * Parses a keyboard shortcut string into components
 *
 * @param {string} shortcut - Shortcut string (e.g., 'Ctrl+Shift+A')
 * @returns {Object} Parsed shortcut { ctrl, alt, shift, key }
 * @example
 * parseShortcut('Ctrl+Shift+A') // { ctrl: true, alt: false, shift: true, key: 'A' }
 */
export function parseShortcut(shortcut) {
  const parts = shortcut.split('+').map(p => p.trim());
  const lowerParts = parts.map(p => p.toLowerCase());

  return {
    ctrl: lowerParts.includes('ctrl'),
    alt: lowerParts.includes('alt'),
    shift: lowerParts.includes('shift'),
    key: parts[parts.length - 1], // Last part is always the key
  };
}

/**
 * Normalizes a keyboard shortcut string to a consistent format
 * Ensures consistent ordering: Ctrl+Alt+Shift+Key
 *
 * @param {string} shortcut - Shortcut string
 * @returns {string} Normalized shortcut
 * @example
 * normalizeShortcut('shift+ctrl+a') // 'Ctrl+Shift+A'
 */
export function normalizeShortcut(shortcut) {
  const parsed = parseShortcut(shortcut);
  const modifiers = [];

  if (parsed.ctrl) {
    modifiers.push('Ctrl');
  }
  if (parsed.alt) {
    modifiers.push('Alt');
  }
  if (parsed.shift) {
    modifiers.push('Shift');
  }

  // Capitalize key
  const key = parsed.key.charAt(0).toUpperCase() + parsed.key.slice(1);

  return [...modifiers, key].join('+');
}

/**
 * Checks if a shortcut is valid (has at least one modifier or is Escape)
 *
 * @param {string} shortcut - Shortcut string to validate
 * @returns {boolean} True if valid
 * @example
 * isValidShortcut('Ctrl+A') // true
 * isValidShortcut('A') // false (no modifier)
 * isValidShortcut('Escape') // true (special case)
 */
export function isValidShortcut(shortcut) {
  // Normalize first
  const normalized = normalizeShortcut(shortcut);

  // Special case: Escape is always valid
  if (normalized === 'Escape') {
    return true;
  }

  // Must have at least one modifier
  const parsed = parseShortcut(normalized);
  return parsed.ctrl || parsed.alt || parsed.shift;
}

/**
 * Checks if a shortcut conflicts with Chrome reserved shortcuts
 *
 * @param {string} shortcut - Shortcut to check
 * @returns {Object|null} { shortcut, description } if conflicts, null otherwise
 * @example
 * isConflictWithChrome('Ctrl+T') // { shortcut: 'Ctrl+T', description: 'Open new tab' }
 * isConflictWithChrome('Ctrl+Shift+X') // null
 */
export function isConflictWithChrome(shortcut) {
  const normalized = normalizeShortcut(shortcut);

  if (CHROME_RESERVED_SHORTCUTS.includes(normalized)) {
    return {
      shortcut: normalized,
      description: CHROME_SHORTCUT_DESCRIPTIONS[normalized] || 'Chrome system function',
    };
  }

  return null;
}

/**
 * Checks if a shortcut conflicts with another extension shortcut
 *
 * @param {string} shortcut - Shortcut to check
 * @param {Object} currentShortcuts - Current shortcuts object
 * @param {string} excludeKey - Feature key to exclude from conflict check (when editing)
 * @returns {string|null} Conflicting feature key, or null if no conflict
 * @example
 * const shortcuts = { ocr_activate: 'Alt+O', dictionary_lookup: 'Alt+O' };
 * isConflictWithExtension('Alt+O', shortcuts, 'ocr_activate') // 'dictionary_lookup'
 */
export function isConflictWithExtension(shortcut, currentShortcuts, excludeKey = null) {
  const normalized = normalizeShortcut(shortcut);

  for (const [key, value] of Object.entries(currentShortcuts)) {
    if (key === excludeKey) {
      continue;
    } // Skip the shortcut being edited
    if (normalizeShortcut(value) === normalized) {
      return key; // Return the conflicting feature key
    }
  }

  return null; // No conflict
}

/**
 * Validates a shortcut and returns validation result
 *
 * @param {string} shortcut - Shortcut to validate
 * @param {Object} currentShortcuts - Current shortcuts object
 * @param {string} excludeKey - Feature key to exclude from conflict check
 * @returns {Object} { valid: boolean, error: string|null, conflictWith: string|null }
 * @example
 * validateShortcut('Ctrl+T', {}) // { valid: false, error: 'Chrome reserved', conflictWith: null }
 * validateShortcut('A', {}) // { valid: false, error: 'No modifier key', conflictWith: null }
 */
export function validateShortcut(shortcut, currentShortcuts = {}, excludeKey = null) {
  // Check if valid format
  if (!isValidShortcut(shortcut)) {
    return {
      valid: false,
      error: 'Shortcut must include a modifier key (Ctrl, Alt, or Shift)',
      conflictWith: null,
    };
  }

  // Check Chrome conflicts
  const chromeConflict = isConflictWithChrome(shortcut);
  if (chromeConflict) {
    return {
      valid: false,
      error: `⚠️ Conflicts with Chrome: ${chromeConflict.description}`,
      conflictWith: 'Chrome',
      description: chromeConflict.description,
    };
  }

  // Check extension conflicts
  const conflictKey = isConflictWithExtension(shortcut, currentShortcuts, excludeKey);
  if (conflictKey) {
    return {
      valid: false,
      error: `This shortcut is already used by: ${SHORTCUT_LABELS[conflictKey] || conflictKey}`,
      conflictWith: conflictKey,
    };
  }

  return {
    valid: true,
    error: null,
    conflictWith: null,
  };
}

/**
 * Loads shortcuts from chrome.storage.local
 *
 * The saved map is laid OVER the defaults rather than used in place of them. A student who set
 * their shortcuts before a feature shipped has a map with no key for it, and returning that map
 * verbatim meant the new feature had no card in the settings grid and never registered its
 * handler — the shortcut existed everywhere except where the student is. Merging gives every new
 * key its default while every key they have touched keeps its value, including one they cleared
 * to '' on purpose: empty means off, and off is a choice, not an absence.
 *
 * @returns {Promise<Object>} Shortcuts object
 * @example
 * const shortcuts = await loadShortcuts();
 * console.log(shortcuts.ocr_activate); // 'Alt+O'
 */
export async function loadShortcuts() {
  return new Promise(resolve => {
    chrome.storage.local.get('assist_settings', result => {
      const settings = result.assist_settings || {};
      const shortcuts = { ...DEFAULT_SHORTCUTS, ...(settings.keyboardShortcuts || {}) };

      console.log('[Keyboard Shortcuts] Loaded shortcuts:', shortcuts);
      resolve(shortcuts);
    });
  });
}

/**
 * Saves shortcuts to chrome.storage.local
 *
 * @param {Object} shortcuts - Shortcuts object to save
 * @returns {Promise<void>}
 * @example
 * await saveShortcuts({ ocr_activate: 'Alt+Shift+O' });
 */
export async function saveShortcuts(shortcuts) {
  return new Promise(resolve => {
    chrome.storage.local.get('assist_settings', result => {
      const settings = result.assist_settings || {};
      settings.keyboardShortcuts = shortcuts;

      chrome.storage.local.set({ assist_settings: settings }, () => {
        console.log('[Keyboard Shortcuts] Saved shortcuts:', shortcuts);
        resolve();
      });
    });
  });
}

/**
 * Resets shortcuts to defaults
 *
 * @returns {Promise<Object>} Default shortcuts
 * @example
 * const defaults = await resetShortcuts();
 */
export async function resetShortcuts() {
  const defaults = { ...DEFAULT_SHORTCUTS };
  await saveShortcuts(defaults);
  return defaults;
}

/**
 * Converts a keyboard event to a shortcut string
 *
 * @param {KeyboardEvent} event - Keyboard event
 * @returns {string} Shortcut string (e.g., 'Ctrl+Shift+A')
 * @example
 * eventToShortcut(event) // 'Ctrl+Shift+A'
 */
export function eventToShortcut(event) {
  const modifiers = [];

  if (event.ctrlKey) {
    modifiers.push('Ctrl');
  }
  if (event.altKey) {
    modifiers.push('Alt');
  }
  if (event.shiftKey) {
    modifiers.push('Shift');
  }

  // Normalize key name
  let key = event.key;

  // Handle special keys
  if (key === ' ') {
    key = 'Space';
  }
  if (key.length === 1) {
    key = key.toUpperCase();
  }

  return [...modifiers, key].join('+');
}

/**
 * Does the event's physical key and modifier set match the shortcut?
 *
 * The character a key produces is not the key. With Alt held, macOS turns V into '◊' and O
 * into 'ø', and several European layouts do the same, so a student pressing exactly the keys
 * the shortcut names got nothing at all. `event.code` names the key they actually pressed.
 *
 * @param {KeyboardEvent} event
 * @param {string} normalized - An already-normalized shortcut string.
 * @returns {boolean}
 * @private
 */
function matchesPhysicalKey(event, normalized) {
  const parsed = parseShortcut(normalized);

  if (parsed.key.length !== 1) {
    return false; // Only letters and digits have a stable code we can name
  }
  if (parsed.ctrl !== event.ctrlKey || parsed.alt !== event.altKey) {
    return false;
  }
  if (parsed.shift !== event.shiftKey) {
    return false;
  }

  const key = parsed.key.toUpperCase();
  if (key >= 'A' && key <= 'Z') {
    return event.code === `Key${key}`;
  }
  if (key >= '0' && key <= '9') {
    return event.code === `Digit${key}`;
  }
  return false;
}

/**
 * Checks if a keyboard event matches a shortcut
 *
 * @param {KeyboardEvent} event - Keyboard event
 * @param {string} shortcut - Shortcut string to match
 * @returns {boolean} True if matches
 * @example
 * matchesShortcut(event, 'Ctrl+Shift+A') // true if event is Ctrl+Shift+A
 */
export function matchesShortcut(event, shortcut) {
  const eventShortcut = eventToShortcut(event);
  const normalized = normalizeShortcut(shortcut);

  if (eventShortcut === normalized) {
    return true;
  }

  return matchesPhysicalKey(event, normalized);
}

/**
 * Creates a keyboard event handler for a shortcut
 *
 * @param {string} shortcut - Shortcut to listen for
 * @param {Function} callback - Function to call when shortcut is pressed
 * @returns {Function} Event handler function (for removeEventListener)
 * @example
 * const handler = createShortcutHandler('Ctrl+Shift+A', () => console.log('Pressed!'));
 * document.addEventListener('keydown', handler);
 */
export function createShortcutHandler(shortcut, callback) {
  return event => {
    if (matchesShortcut(event, shortcut)) {
      event.preventDefault();
      event.stopPropagation();
      callback(event);
    }
  };
}

/**
 * Global registry of active shortcut handlers
 * Maps feature keys to `{ handler, capture }` — the flag has to travel with the handler
 * because removeEventListener only matches a listener registered in the same phase.
 * @private
 */
const shortcutHandlers = new Map();

/**
 * Global registry of registered callbacks
 * Kept separately so reloadShortcuts() can re-register with new key bindings
 * @private
 */
const shortcutCallbacks = new Map();

/**
 * Registers a keyboard shortcut for a feature
 *
 * @param {string} featureKey - Feature key (e.g., 'ocr_activate')
 * @param {Function} callback - Function to call when shortcut is pressed
 * @param {Object} [options] - Registration options
 * @param {boolean} [options.capture=false] - Listen in the capture phase. Needed only where the
 *   page itself would swallow the key first: a rich editor (Google Docs) stops keydown before it
 *   reaches the document, which would leave voice typing unreachable in the very field the
 *   student is writing in.
 * @returns {Promise<Function>} Unregister function
 * @example
 * const unregister = await registerShortcut('ocr_activate', () => console.log('OCR activated!'));
 * // Later: unregister();
 */
export async function registerShortcut(featureKey, callback, options = {}) {
  // Unregister existing handler if any
  if (shortcutHandlers.has(featureKey)) {
    unregisterShortcut(featureKey);
  }

  const capture = options.capture === true;

  // Load current shortcuts
  const shortcuts = await loadShortcuts();
  const shortcut = shortcuts[featureKey];

  if (!shortcut) {
    console.warn(`[Keyboard Shortcuts] No shortcut found for: ${featureKey}`);
    return () => {}; // Return no-op unregister
  }

  // Create and register handler
  const handler = createShortcutHandler(shortcut, callback);
  document.addEventListener('keydown', handler, capture);

  // Store handler and callback (callback kept for reloadShortcuts)
  shortcutHandlers.set(featureKey, { handler, capture });
  shortcutCallbacks.set(featureKey, { callback, options: { capture } });

  console.log(`[Keyboard Shortcuts] Registered: ${featureKey} → ${shortcut}`);

  // Return unregister function
  return () => unregisterShortcut(featureKey);
}

/**
 * Unregisters a keyboard shortcut for a feature
 *
 * @param {string} featureKey - Feature key to unregister
 * @example
 * unregisterShortcut('ocr_activate');
 */
export function unregisterShortcut(featureKey) {
  const registration = shortcutHandlers.get(featureKey);

  if (registration) {
    document.removeEventListener('keydown', registration.handler, registration.capture);
    shortcutHandlers.delete(featureKey);
    console.log(`[Keyboard Shortcuts] Unregistered: ${featureKey}`);
  }
}

/**
 * Unregisters all keyboard shortcuts
 *
 * @example
 * unregisterAllShortcuts();
 */
export function unregisterAllShortcuts() {
  for (const featureKey of shortcutHandlers.keys()) {
    unregisterShortcut(featureKey);
  }
  console.log('[Keyboard Shortcuts] Unregistered all shortcuts');
}

/**
 * Reloads all registered shortcuts from storage
 * Useful after shortcuts are updated in settings
 *
 * @returns {Promise<void>}
 * @example
 * await reloadShortcuts();
 */
export async function reloadShortcuts() {
  // Snapshot callbacks before unregistering (unregisterShortcut only clears handlers)
  const callbacks = new Map(shortcutCallbacks);

  unregisterAllShortcuts();

  for (const [featureKey, { callback, options }] of callbacks) {
    await registerShortcut(featureKey, callback, options);
  }

  console.log(`[Keyboard Shortcuts] Reloaded ${callbacks.size} shortcuts`);
}

export default {
  DEFAULT_SHORTCUTS,
  SHORTCUT_LABELS,
  CHROME_RESERVED_SHORTCUTS,
  parseShortcut,
  normalizeShortcut,
  isValidShortcut,
  isConflictWithChrome,
  isConflictWithExtension,
  validateShortcut,
  loadShortcuts,
  saveShortcuts,
  resetShortcuts,
  eventToShortcut,
  matchesShortcut,
  createShortcutHandler,
  registerShortcut,
  unregisterShortcut,
  unregisterAllShortcuts,
  reloadShortcuts,
};
