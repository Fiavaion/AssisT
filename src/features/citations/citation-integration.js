/**
 * Citation Integration Module
 *
 * Main entry point for citation functionality in content script
 * Coordinates metadata extraction, storage, UI, and CrossRef API
 *
 * Exposed to window.assistFeatures.citation for message handlers
 */

import { extractMetadata, mergeMetadata, isPDF, extractPDFMetadata } from './metadata-extractor.js';
import {
  CitationStorageRPC as CitationStorage,
  ProjectStorageRPC as ProjectStorage,
  CitationMigrationRPC,
} from './citation-rpc.js';
import { showMigrationPrompt } from './ui/migration-prompt.js';
import { isNewExperienceEnabled } from '../new-experience/new-experience.js';
import { showSuccessToast, showErrorToast } from './citation-toast.js';
import { enrichMetadataWithDOI } from './crossref-api.js';
import { normalizeCitation } from './citation-types.js';
import { showSaveTray, showInfoTray } from './citation-save-tray.js';
import { showCitationWizard } from './ui/citation-wizard-modal.js';
import { openCitationLibrary } from './ui/citation-library-overlay.js';
import { createCitationStore } from './citation-store.js';
import { createCitationVoiceTrigger } from './capture/citation-voice-trigger.js';
import { createCaptureButtons } from './capture/citation-capture-buttons.js';
import { assessCitation, FIELDS } from './reassurance-engine.js';
import { getAIMode } from '../shared/ai-feature-client.js';
import { createCitationSentinel } from './sentinel/claim-sentinel.js';
import { analyseCitation } from './citation-ai-analyser.js';

/** Maps a flagged reassurance field to the wizard step that fixes it (for the tray's "Fix" link). */
const FIELD_STEP = {
  [FIELDS.TITLE]: 'what',
  [FIELDS.AUTHOR]: 'who',
  [FIELDS.YEAR]: 'when',
  [FIELDS.LINK]: 'where',
  [FIELDS.CONTAINER]: 'where',
};

// Lazily-created store backing the library overlay. Reads/writes go through the RPC client to the
// canonical store in the shared offscreen document (extension origin) — NOT a page-origin Dexie DB,
// which is what used to silo citations per website. The cross-context index projection is driven by
// the offscreen handler, so this realm only listens for its chrome.storage.onChanged signal (wired
// in createCitationStore) — it must NOT call initCitationIndex here (the DB no longer lives here).
let _store = null;
function getStore() {
  if (!_store) {
    _store = createCitationStore();
    _store.init();
  }
  return _store;
}

/**
 * Whether AI is switched on, from a single fast storage read. Gates BOTH AI affordances in the
 * library (the CrossRef sentinel badge and the "Analyse with AI" button) so opening the library
 * never waits on a network availability probe — the precise "is it actually usable" check happens
 * lazily at click time (analyseCitation re-checks and explains any gap). A failed read → AI off.
 * @returns {Promise<boolean>}
 */
async function aiIsOn() {
  try {
    const mode = await getAIMode('citationAnalyzer');
    return !!(mode && !mode.isOff);
  } catch {
    return false;
  }
}

/**
 * Open the in-page citation library overlay. Replaces the retired bibliography-manager and
 * project-manager overlays (projects are a filter inside the one library).
 *
 * When AI is on, each card gets the CrossRef sentinel badge AND an "Analyse with AI" button (the
 * educational source assessment). When AI is off, neither is created — the deterministic library is
 * unchanged (no-stub guarantee).
 * @returns {Promise<void>}
 */
export async function openLibrary() {
  await maybeOfferMigration();
  // New-experience opt-in: open the full-page library in its own tab. Default OFF keeps the proven
  // in-page overlay so 1.0 ships on the current UI (and the existing how-to videos stay accurate).
  if (await isNewExperienceEnabled()) {
    chrome.runtime.sendMessage({ type: 'OPEN_CITATION_LIBRARY' });
    return;
  }
  const aiOn = await aiIsOn();
  openCitationLibrary({
    store: getStore(),
    sentinel: aiOn ? createCitationSentinel() : undefined,
    analyser: aiOn ? { analyse: analyseCitation } : undefined,
  });
}

/**
 * First time the library is opened after the canonical store comes online, offer the migration
 * choice (start fresh / best-effort import). Resolves once the student chooses or dismisses; an
 * import lands before the library reads, so recovered stubs appear immediately. Never blocks the
 * library — any failure is logged and the library still opens.
 */
async function maybeOfferMigration() {
  try {
    const status = await CitationMigrationRPC.getStatus();
    if (status && status.done) {
      return;
    }
    await showMigrationPrompt({ migration: CitationMigrationRPC });
  } catch (err) {
    console.warn('[citation-integration] migration prompt skipped:', err);
  }
}

/**
 * Save citation from current page.
 *
 * Default flow is ONE-CLICK ("quick"): extract → normalise → save immediately → show a
 * non-blocking tray with Undo + Edit. This replaces the old forced confirm-modal-on-save,
 * which research showed adds friction for neurodivergent users. Pass `{ mode: 'review' }`
 * to open the edit modal before saving.
 *
 * @param {string} [selectedText] - Optional selected text to pre-fill as excerpt in notes
 * @param {{mode?: 'quick'|'review'}} [options]
 * @returns {Promise<Object|null>} - Saved citation, the existing duplicate, or null if cancelled
 */
export async function saveCitationFromCurrentPage(selectedText = '', options = {}) {
  const mode = options.mode === 'review' ? 'review' : 'quick';
  try {
    // Extract metadata from current page
    let citationData;
    if (isPDF()) {
      citationData = extractPDFMetadata();
    } else {
      const metadata = extractMetadata(document);
      citationData = mergeMetadata(metadata, window.location.href);
    }

    // Keep the highlighted text as the source's exact words — a first-class quote, not a note,
    // so it stays visibly "not your words" all the way to insertion (attribution firewall).
    if (selectedText && selectedText.trim()) {
      citationData.quote = selectedText.trim();
    }

    // Enrich with DOI if available
    if (citationData.doi) {
      citationData = await enrichMetadataWithDOI(citationData, citationData.doi);
    }

    // Normalise so journal fields / canonical type survive the save.
    citationData = normalizeCitation(citationData);

    // Duplicate check — NON-blocking: inform and offer to edit, never throw.
    const existingCitations = await CitationStorage.getByURL(citationData.url);
    if (existingCitations.length > 0) {
      showInfoTray({
        message: 'Already saved for this page',
        actionLabel: 'Edit',
        onAction: () => openEditFor(existingCitations[0]),
      });
      return existingCitations[0];
    }

    // Review mode: confirm/edit before saving.
    if (mode === 'review') {
      const editedData = await showCitationWizard(citationData);
      if (!editedData) {
        return null; // user cancelled — not an error
      }
      const merged = normalizeCitation({ ...citationData, ...editedData });
      const reviewId = await CitationStorage.add(merged);
      const reviewSaved = await CitationStorage.get(reviewId);
      await showSavedTray(reviewSaved);
      return reviewSaved;
    }

    // Quick mode: save immediately, then offer Undo / Edit.
    const citationId = await CitationStorage.add(citationData);
    const savedCitation = await CitationStorage.get(citationId);
    await showSavedTray(savedCitation);
    return savedCitation;
  } catch (error) {
    console.error('[Citation] Save failed:', error);
    showErrorToast(`Failed to save citation: ${error.message}`, 4000);
    throw error;
  }
}

/**
 * Resolve a friendly destination name for a saved citation (project name or "Library").
 * @param {Object} citation
 * @returns {Promise<string>}
 */
async function resolveProjectName(citation) {
  if (!citation || !citation.projectId) {
    return 'Library';
  }
  try {
    const project = await ProjectStorage.get(citation.projectId);
    return project && project.name ? project.name : 'Library';
  } catch {
    return 'Library';
  }
}

/**
 * Show the post-save tray (Undo deletes the just-saved citation; Edit opens the modal).
 * @param {Object} saved
 */
async function showSavedTray(saved) {
  if (!saved) {
    showSuccessToast('Citation saved', 2500);
    return;
  }
  const projectName = await resolveProjectName(saved);

  // Inline reassurance: green = done in one click; amber/red = a one-click "Fix" that opens the
  // wizard at the exact field that needs work (the step-rail as the guided fix path).
  const verdict = assessCitation(saved);
  const headline = verdict.reasons[0] ? verdict.reasons[0].message : '';
  const firstProblem = verdict.reasons.find(r => r.level !== 'green');
  const fixStep = firstProblem ? FIELD_STEP[firstProblem.field] : undefined;

  showSaveTray({
    title: saved.title,
    projectName,
    level: verdict.level,
    statusMessage: headline,
    editLabel: verdict.level === 'green' ? 'Edit' : 'Fix',
    onUndo: async () => {
      try {
        await CitationStorage.delete(saved.id);
        showInfoTray({ message: 'Citation removed' });
      } catch (err) {
        console.error('[Citation] Undo failed:', err);
        showErrorToast('Could not undo — please remove it from your library.', 3500);
      }
    },
    onEdit: () => openEditFor(saved, fixStep),
  });
}

/**
 * Open the wizard for an existing citation and persist any changes.
 * @param {Object} citation - existing (saved) citation with an id
 * @param {string} [step] - wizard step to open at (e.g. the field a "Fix" link targets)
 */
async function openEditFor(citation, step) {
  const edited = await showCitationWizard({ ...citation, _isEdit: true }, { initialStep: step });
  if (!edited) {
    return;
  }
  const merged = normalizeCitation({ ...citation, ...edited });
  try {
    await CitationStorage.update(citation.id, merged);
    showSuccessToast('Citation updated', 2500);
  } catch (err) {
    console.error('[Citation] Update failed:', err);
    showErrorToast(`Update failed: ${err.message}`, 3500);
  }
}

/**
 * Capture a citation from the current page (and any active text selection), opening the step-rail
 * wizard prefilled so the student reviews before saving. This is the "Cite this source" entry point.
 * @returns {Promise<Object|null>}
 */
export async function captureFromSelection() {
  const selection =
    typeof window !== 'undefined' && window.getSelection ? window.getSelection().toString() : '';
  // One-click capture: save immediately with the page's metadata, then the tray shows the
  // reassurance verdict + a one-click Fix. The wizard is the opt-in fix/edit path, never a toll gate.
  return saveCitationFromCurrentPage(selection, { mode: 'quick' });
}

/**
 * Map a capture draft (highlight or voice snapshot) to a wizard prefill.
 * @param {Object} draft
 * @returns {Object}
 */
function draftToPrefill(draft) {
  const prefill = { url: draft.url || '', title: draft.title || '' };
  const quote = draft.quotedText || draft.paragraph || '';
  if (quote) {
    prefill.quote = String(quote).trim();
  }
  return prefill;
}

/**
 * Open the wizard for a captured draft and persist it on save.
 * @param {Object} draft
 */
async function openWizardForDraft(draft) {
  const created = await showCitationWizard(draftToPrefill(draft));
  if (created) {
    await getStore().add(created);
  }
}

/**
 * Build the STT citation-trigger callback. Bind it to the live STT controller
 * (`controller.onCitationTrigger = citation.getVoiceTrigger()`) to enable hands-free capture: a
 * spoken trigger phrase snapshots the reading spot and opens the wizard, and the phrase itself is
 * suppressed from the dictated text.
 * @returns {(text: string) => boolean}
 */
export function getVoiceTrigger() {
  return createCitationVoiceTrigger({ onDraft: openWizardForDraft }).onCitationTrigger;
}

/** Arm/disarm hands-free voice capture by (un)binding the trigger on the live STT controller. */
let _voiceArmed = false;
function toggleVoiceCapture(buttons) {
  const controller =
    window.assistFeatures && window.assistFeatures.stt && window.assistFeatures.stt.controller;
  _voiceArmed = !_voiceArmed;
  buttons.setVoiceActive(_voiceArmed);
  if (controller) {
    controller.onCitationTrigger = _voiceArmed ? getVoiceTrigger() : () => false;
  }
}

/** chrome.storage.local key holding the extension settings. */
const SETTINGS_KEY = 'assist_settings';

/** Live capture-bar component (null when not mounted). */
let _captureButtons = null;

/**
 * Whether the citation manager is enabled. Default ON from 1.0: the capture bar shows unless the
 * student has explicitly turned it off (`citation.enabled === false`), so a fresh install — where
 * `citation` defaults to enabled — surfaces the feature. Matches the popup toggle, which defaults on
 * the same way.
 * @param {Object} [settings] - the assist_settings object
 * @returns {boolean}
 */
export function citationEnabledFrom(settings) {
  return ((settings && settings.citation) || {}).enabled !== false;
}

/**
 * Mount the in-page capture bar once. "Cite this source" snapshots the current page (deterministic,
 * no STT) into the wizard; the voice toggle arms hands-free capture on the live STT controller.
 */
function mountCaptureBar() {
  if (typeof document === 'undefined') {
    return;
  }
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', mountCaptureBar, { once: true });
    return;
  }
  if (document.getElementById('assist-citation-capture-host')) {
    return; // idempotent
  }
  const host = document.createElement('div');
  host.id = 'assist-citation-capture-host';
  _captureButtons = createCaptureButtons({
    onCiteSource: () => captureFromSelection(),
    onToggleVoice: () => toggleVoiceCapture(_captureButtons),
  });
  host.appendChild(_captureButtons.el);
  document.body.appendChild(host);
}

/** Remove the capture bar and disarm any live voice trigger (so a disabled feature can't capture). */
function unmountCaptureBar() {
  if (_voiceArmed) {
    const controller =
      window.assistFeatures && window.assistFeatures.stt && window.assistFeatures.stt.controller;
    if (controller) {
      controller.onCitationTrigger = () => false;
    }
    _voiceArmed = false;
  }
  if (_captureButtons) {
    _captureButtons.destroy();
    _captureButtons = null;
  }
  const host = document.getElementById('assist-citation-capture-host');
  if (host) {
    host.remove();
  }
}

/** Show or hide the capture bar to match the citation-manager enabled state. */
function applyCitationEnabled(enabled) {
  if (enabled) {
    mountCaptureBar();
  } else {
    unmountCaptureBar();
  }
}

/**
 * Get citation count for current URL
 * @returns {Promise<number>}
 */
export async function getCitationCountForCurrentPage() {
  const citations = await CitationStorage.getByURL(window.location.href);
  return citations.length;
}

/**
 * Check if current page has citation
 * @returns {Promise<boolean>}
 */
export async function hasCurrentPageCitation() {
  return await CitationStorage.exists(window.location.href);
}

/**
 * Get all citations for current URL
 * @returns {Promise<Array>}
 */
export async function getCitationsForCurrentPage() {
  return await CitationStorage.getByURL(window.location.href);
}

/**
 * Get all citations from storage
 * @returns {Promise<Array>}
 */
export async function getAllCitations() {
  return await CitationStorage.getAll();
}

/**
 * Get all projects from storage
 * @returns {Promise<Array>}
 */
export async function getAllProjects() {
  return await ProjectStorage.getAll();
}

/**
 * Initialize citation feature
 */
export function initCitation() {
  console.log('[Citation] Initializing citation feature');

  // Expose API to window.assistFeatures
  if (!window.assistFeatures) {
    window.assistFeatures = {};
  }

  window.assistFeatures.citation = {
    saveCitationFromCurrentPage,
    captureFromSelection,
    getVoiceTrigger,
    getCitationCountForCurrentPage,
    hasCurrentPageCitation,
    getCitationsForCurrentPage,
    getAllCitations,
    getAllProjects,
    openLibrary,
  };

  // The capture bar is only shown when the citation manager is enabled in Settings, and it follows
  // the toggle live — turning the feature off in the popup removes the bar immediately.
  if (chrome && chrome.storage && chrome.storage.local && chrome.storage.local.get) {
    chrome.storage.local.get(SETTINGS_KEY, result => {
      applyCitationEnabled(citationEnabledFrom(result && result[SETTINGS_KEY]));
    });
    if (chrome.storage.onChanged && chrome.storage.onChanged.addListener) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[SETTINGS_KEY]) {
          applyCitationEnabled(citationEnabledFrom(changes[SETTINGS_KEY].newValue));
        }
      });
    }
  }

  console.log('[Citation] Citation feature initialized');
}

export default {
  initCitation,
  saveCitationFromCurrentPage,
  captureFromSelection,
  getVoiceTrigger,
  getCitationCountForCurrentPage,
  hasCurrentPageCitation,
  getCitationsForCurrentPage,
  getAllCitations,
  getAllProjects,
  openLibrary,
};
