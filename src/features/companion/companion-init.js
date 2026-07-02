/**
 * Companion bootstrapper — lazily starts each enabled companion feature UI.
 *
 * Each feature lives in its own module exporting `init()` / `cleanup()` (both idempotent) and is
 * registered here with one loader line, so reverting a feature's commit removes both its file and
 * its registration cleanly. Toggles are read at (re)init — flipping a toggle takes effect on the
 * next page load or SPA navigation.
 *
 * @module features/companion/companion-init
 */

import { getCompanionSettings } from './companion-settings.js';

const FEATURE_LOADERS = {
  // One line per feature, added by that feature's [C20-##] commit:
  studySuite: () => import('./study-suite-ui.js'),
  taskStarter: () => import('./task-starter-ui.js'),
  deadlines: () => import('./deadline-ui.js'),
  announcements: () => import('./announcement-ui.js'),
  discussions: () => import('./discussion-ui.js'),
  quizCalm: () => import('./quiz-calm-ui.js'),
  feedbackBuffer: () => import('./feedback-buffer-ui.js'),
  focusSessions: () => import('./focus-sessions-ui.js'),
  flashcards: () => import('../flashcards/flashcards-ui.js'),
  authorship: () => import('../authorship/authorship-ui.js'),
  lecture: () => import('./lecture-ui.js'),
  rubric: () => import('./rubric-ui.js'),
  preSubmit: () => import('./submit-check-ui.js'),
  voiceCommands: () => import('./voice-palette-ui.js'),
  quizStudyPath: () => import('./quiz-study-path-ui.js'),
};

const loadedModules = new Map();

async function startFeature(key) {
  try {
    let mod = loadedModules.get(key);
    if (!mod) {
      mod = await FEATURE_LOADERS[key]();
      loadedModules.set(key, mod);
    }
    if (typeof mod.init === 'function') {
      await mod.init();
    }
  } catch (error) {
    console.error(`[Companion] Feature "${key}" failed to start:`, error);
  }
}

export async function companion_initialize() {
  try {
    const settings = await getCompanionSettings();
    const enabled = Object.keys(FEATURE_LOADERS).filter(key => settings[key] === true);
    await Promise.allSettled(enabled.map(startFeature));
    if (enabled.length > 0) {
      console.log('[Companion] Started:', enabled.join(', '));
    }
  } catch (error) {
    console.error('[Companion] Initialization failed:', error);
  }
}

/**
 * SPA-navigation hook: tear down every started feature, then re-detect on the new page.
 */
export async function companion_reinit() {
  for (const mod of loadedModules.values()) {
    try {
      mod.cleanup?.();
    } catch {
      // A failed cleanup must not block the others
    }
  }
  await companion_initialize();
}

companion_initialize();
