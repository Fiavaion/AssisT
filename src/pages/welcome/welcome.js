/**
 * Welcome / Onboarding Page
 *
 * Entry point for the AssisT front-door page shown after install (P3 onboarding).
 * Handles two views:
 *   View 1 — Intent picker: lets the user choose tracks (multi-select cards).
 *   View 2 — Hub checklist: shows queue progress; "Set up" buttons for external tracks.
 *
 * Resume handling: parses location.search for ?resume=1&done=<trackId>.
 * On Continue with inline tracks: calls applyTrackEnables() + markDone() before
 * rendering the hub. External tracks remain pending until the user launches them.
 *
 * @module pages/welcome/welcome
 */

import {
  TRACK_CONFIG,
  TRACK_ORDER,
  buildQueue,
  saveQueue,
  loadQueue,
  markDone,
  isComplete,
  applyTrackEnables,
} from '../onboarding/onboarding-queue.js';

import { attachAccessibleHandler, attachInteractiveHandler } from '../../utils/event-handlers.js';

// ---------------------------------------------------------------------------
// Inline-track reassurance text (shown in hub for inline tracks)
// ---------------------------------------------------------------------------

const INLINE_NOTES = {
  citations: 'AssisT will help you capture and format references as you go.',
  writing: 'You can dictate text by voice on any page.',
};

// ---------------------------------------------------------------------------
// Pure DOM builders (exported for unit tests)
// ---------------------------------------------------------------------------

/**
 * Create a selectable track card element.
 * The card behaves as a custom checkbox: role="checkbox", aria-checked, keyboard-operable.
 *
 * @param {{ id: string, label: string, description: string }} track
 * @returns {HTMLElement} A div with role="checkbox"
 */
export function createTrackCard(track) {
  const card = document.createElement('div');
  card.className = 'track-card';
  card.setAttribute('role', 'checkbox');
  card.setAttribute('aria-checked', 'false');
  card.setAttribute('tabindex', '0');
  card.dataset.trackId = track.id;

  // Indicator (visual checkmark)
  const indicator = document.createElement('span');
  indicator.className = 'track-card__indicator';
  indicator.setAttribute('aria-hidden', 'true');
  card.appendChild(indicator);

  // Label + description
  const body = document.createElement('div');
  body.className = 'track-card__body';

  const labelEl = document.createElement('span');
  labelEl.className = 'track-card__label';
  labelEl.textContent = track.label;

  const descEl = document.createElement('p');
  descEl.className = 'track-card__desc';
  descEl.textContent = track.description;

  body.appendChild(labelEl);
  body.appendChild(descEl);
  card.appendChild(body);

  return card;
}

/**
 * Toggle the checked state of a track card and return the new state.
 *
 * @param {HTMLElement} card
 * @returns {boolean} New aria-checked value
 */
export function toggleCard(card) {
  const isChecked = card.getAttribute('aria-checked') === 'true';
  const next = !isChecked;
  card.setAttribute('aria-checked', String(next));
  return next;
}

/**
 * Return the track IDs of all currently-checked cards within a container.
 *
 * @param {HTMLElement} container
 * @returns {string[]}
 */
export function getSelectedTrackIds(container) {
  const checked = container.querySelectorAll('[role="checkbox"][aria-checked="true"]');
  return Array.from(checked)
    .map(el => el.dataset.trackId)
    .filter(Boolean);
}

/**
 * Create a single hub checklist row (<li>) for a queue step.
 *
 * Done steps show a ✓ icon and the track's inline note (if any).
 * Pending external steps show a "Set up" button.
 * Pending inline steps show as done (they're applied inline on Continue).
 *
 * @param {{ trackId: string, label: string, kind: string, status: string, url?: string }} step
 * @param {Function} onSetup - Called with the step when the user clicks "Set up"
 * @returns {HTMLLIElement}
 */
export function createHubStep(step, onSetup) {
  const li = document.createElement('li');
  li.className = 'hub-step' + (step.status === 'done' ? ' hub-step--done' : '');
  li.dataset.trackId = step.trackId;

  // Status icon — colour + icon (SC 1.4.1)
  const iconEl = document.createElement('span');
  iconEl.className = 'hub-step__status-icon';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = step.status === 'done' ? '✓' : '○';
  li.appendChild(iconEl);

  // Body
  const body = document.createElement('div');
  body.className = 'hub-step__body';

  const labelEl = document.createElement('span');
  labelEl.className = 'hub-step__label';
  labelEl.textContent = step.label;
  body.appendChild(labelEl);

  // Inline note for done inline tracks
  const note = INLINE_NOTES[step.trackId];
  if (note && step.status === 'done') {
    const noteEl = document.createElement('p');
    noteEl.className = 'hub-step__note';
    noteEl.textContent = note;
    body.appendChild(noteEl);
  }

  li.appendChild(body);

  // Action area — "Set up" button for pending external steps
  if (step.status === 'pending' && step.kind === 'external') {
    const action = document.createElement('div');
    action.className = 'hub-step__action';

    const setupBtn = document.createElement('button');
    setupBtn.type = 'button';
    setupBtn.className = 'btn btn-secondary btn-setup';
    setupBtn.textContent = 'Set up';
    setupBtn.setAttribute('aria-label', 'Set up ' + step.label);

    attachInteractiveHandler(setupBtn, 'Set up ' + step.label, () => {
      if (onSetup) {
        onSetup(step);
      }
    });

    action.appendChild(setupBtn);
    li.appendChild(action);
  }

  // Done badge (sr text) for screen reader
  if (step.status === 'done') {
    const srDone = document.createElement('span');
    srDone.className = 'sr-only';
    srDone.textContent = '(done)';
    labelEl.appendChild(srDone);
  }

  return li;
}

/**
 * Render the full hub checklist into the given container.
 * Replaces any existing children.
 *
 * @param {HTMLElement} container - The <ol id="hub-checklist"> element
 * @param {Array} queue - Array of Step objects from buildQueue / loadQueue
 * @param {Function} onSetup - Handler called with a step when "Set up" is clicked
 */
export function renderHub(container, queue, onSetup) {
  container.innerHTML = '';
  for (const step of queue) {
    const item = createHubStep(step, onSetup);
    container.appendChild(item);
  }
}

// ---------------------------------------------------------------------------
// Live region helper
// ---------------------------------------------------------------------------

/**
 * Announce a message through the aria-live status region.
 *
 * @param {string} message
 */
function announce(message) {
  const region = document.getElementById('welcome-status');
  if (!region) {
    return;
  }
  // Clear then set to ensure AT re-reads even identical text
  region.textContent = '';
  // Small timeout gives ATs time to recognise the mutation
  setTimeout(() => {
    region.textContent = message;
  }, 50);
}

// ---------------------------------------------------------------------------
// View switching
// ---------------------------------------------------------------------------

/**
 * Show the intent-picker view (View 1) and hide the hub (View 2).
 */
function showIntentView() {
  const v1 = document.getElementById('view-intent');
  const v2 = document.getElementById('view-hub');
  if (v1) {
    v1.removeAttribute('hidden');
  }
  if (v2) {
    v2.setAttribute('hidden', '');
  }
  announce('Choose the areas you want AssisT to help with.');
}

/**
 * Show the hub view (View 2) and hide the intent picker (View 1).
 *
 * @param {Array} queue
 */
function showHubView(queue) {
  const v1 = document.getElementById('view-intent');
  const v2 = document.getElementById('view-hub');
  if (v1) {
    v1.setAttribute('hidden', '');
  }
  if (v2) {
    v2.removeAttribute('hidden');
  }

  const checklist = document.getElementById('hub-checklist');
  if (checklist) {
    renderHub(checklist, queue, handleSetupStep);
  }

  refreshHubCompletion(queue);
  announce('Your setup checklist is ready.');
}

// ---------------------------------------------------------------------------
// Hub: completion check + "All set!" panel
// ---------------------------------------------------------------------------

/**
 * Show or hide the "All set!" panel based on queue completion.
 *
 * @param {Array} queue
 */
function refreshHubCompletion(queue) {
  const panel = document.getElementById('hub-complete');
  if (!panel) {
    return;
  }
  if (isComplete(queue)) {
    panel.removeAttribute('hidden');
    announce('All set! AssisT is ready to support you.');
  } else {
    panel.setAttribute('hidden', '');
  }
}

// ---------------------------------------------------------------------------
// "Set up" handler for external steps
// ---------------------------------------------------------------------------

/**
 * Navigate the user to an external onboarding step page.
 * Appends ?onboarding=1 to the destination URL.
 *
 * @param {{ url: string, trackId: string }} step
 */
function handleSetupStep(step) {
  if (!step.url) {
    return;
  }
  const base =
    typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL
      ? chrome.runtime.getURL(step.url)
      : step.url;
  window.location.href = base + '?onboarding=1';
}

// ---------------------------------------------------------------------------
// Continue button state
// ---------------------------------------------------------------------------

/**
 * Update the Continue button's enabled/disabled state based on card selection.
 * Enables when ≥1 card is checked; disables otherwise.
 */
function updateContinueState() {
  const continueBtn = document.getElementById('btn-continue');
  if (!continueBtn) {
    return;
  }
  const group = document.getElementById('track-cards-group');
  const selected = group ? getSelectedTrackIds(group) : [];
  const hasSelection = selected.length > 0;
  continueBtn.disabled = !hasSelection;
  continueBtn.setAttribute('aria-disabled', String(!hasSelection));
}

// ---------------------------------------------------------------------------
// Mount the intent picker (View 1)
// ---------------------------------------------------------------------------

/**
 * Build and attach the track cards to the intent picker.
 */
function mountIntentPicker() {
  const group = document.getElementById('track-cards-group');
  if (!group) {
    return;
  }
  group.innerHTML = '';

  for (const trackId of TRACK_ORDER) {
    const track = TRACK_CONFIG[trackId];
    if (!track) {
      continue;
    }
    const card = createTrackCard(track);

    // Click + keyboard (Enter / Space) toggle via attachAccessibleHandler
    attachAccessibleHandler(card, 'Track card: ' + track.label, () => {
      toggleCard(card);
      updateContinueState();
    });

    group.appendChild(card);
  }
}

// ---------------------------------------------------------------------------
// Continue handler
// ---------------------------------------------------------------------------

/**
 * Handle the Continue button press:
 *  - Build the queue from selected tracks
 *  - Apply enables for inline tracks immediately
 *  - Save the queue
 *  - Render the hub
 *
 * @returns {Promise<void>}
 */
async function handleContinue() {
  const group = document.getElementById('track-cards-group');
  const selectedIds = group ? getSelectedTrackIds(group) : [];

  if (selectedIds.length === 0) {
    return;
  }

  let queue = buildQueue(selectedIds);

  // Apply inline tracks immediately (no external page needed)
  for (const step of queue) {
    if (step.kind === 'inline') {
      await applyTrackEnables(step.trackId);
      queue = markDone(queue, step.trackId);
    }
  }

  await saveQueue(queue);
  showHubView(queue);
}

// ---------------------------------------------------------------------------
// Skip handler
// ---------------------------------------------------------------------------

/**
 * "Skip for now" — builds an empty queue, saves it, goes straight to hub
 * (which will show as complete with no steps).
 *
 * @returns {Promise<void>}
 */
async function handleSkip() {
  const queue = [];
  await saveQueue(queue);
  showHubView(queue);
}

// ---------------------------------------------------------------------------
// Finish handler ("Open AssisT")
// ---------------------------------------------------------------------------

/**
 * Mark onboarding complete and close (or show done state).
 *
 * @returns {Promise<void>}
 */
async function handleFinish() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ onboardingComplete: true });
  }
  // If opened as a tab we can close it; otherwise show a done message.
  if (typeof window !== 'undefined' && window.close) {
    window.close();
  }
}

// ---------------------------------------------------------------------------
// Resume handling
// ---------------------------------------------------------------------------

/**
 * Parse the URL query string and determine which view to render on load.
 *
 * ?resume=1              → load queue from storage → show hub
 * ?resume=1&done=<id>   → markDone(id) → save → show hub
 * (no params)            → show intent picker
 *
 * @returns {Promise<void>}
 */
async function handleResume() {
  const params = new URLSearchParams(window.location.search);
  const isResume = params.get('resume') === '1';

  if (!isResume) {
    showIntentView();
    return;
  }

  let queue = await loadQueue();

  // Guard: if storage returned nothing, fall back to intent picker
  if (!queue || !Array.isArray(queue) || queue.length === 0) {
    showIntentView();
    return;
  }

  const doneId = params.get('done');
  if (doneId) {
    queue = markDone(queue, doneId);
    await saveQueue(queue);
  }

  showHubView(queue);
}

// ---------------------------------------------------------------------------
// Wire up static buttons (Continue, Skip, Select All, Finish)
// ---------------------------------------------------------------------------

/**
 * Attach event handlers to all static buttons in the page.
 */
function wireButtons() {
  const continueBtn = document.getElementById('btn-continue');
  if (continueBtn) {
    attachInteractiveHandler(continueBtn, 'Continue', () => {
      handleContinue();
    });
  }

  const skipBtn = document.getElementById('btn-skip');
  if (skipBtn) {
    attachInteractiveHandler(skipBtn, 'Skip for now', () => {
      handleSkip();
    });
  }

  const selectAllBtn = document.getElementById('btn-select-all');
  if (selectAllBtn) {
    attachInteractiveHandler(selectAllBtn, 'Show me everything', () => {
      const group = document.getElementById('track-cards-group');
      if (!group) {
        return;
      }
      const cards = group.querySelectorAll('[role="checkbox"]');
      cards.forEach(card => {
        card.setAttribute('aria-checked', 'true');
      });
      updateContinueState();
    });
  }

  const finishBtn = document.getElementById('btn-finish');
  if (finishBtn) {
    attachInteractiveHandler(finishBtn, 'Open AssisT', () => {
      handleFinish();
    });
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

/**
 * Main entry point — called on DOMContentLoaded.
 *
 * @returns {Promise<void>}
 */
async function init() {
  mountIntentPicker();
  wireButtons();
  await handleResume();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
