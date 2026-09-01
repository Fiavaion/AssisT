/**
 * Step-Rail Wizard
 *
 * The executive-function-aware capture/edit flow for a citation. Five plain-language steps —
 * WHAT / WHO / WHEN / WHERE / CHECK — each asking one question, so a student is never faced with a
 * wall of fields. The draft is pre-filled from whatever the capture step already knows (a DOI/URL
 * lookup, a highlight, a voice note) so nothing is entered twice (SC 3.3.7). The final CHECK step
 * shows the deterministic "Is this right?" reassurance verdict and a live formatted preview, with
 * each issue deep-linking back to the exact step that fixes it.
 *
 * No confirmation dialogs anywhere: saving just completes (the caller offers an 8-second Undo via
 * the save tray), and Cancel just cancels (SC 3.3.4 — the safety net is undo, not a nag).
 *
 * Public API:
 *   createStepRailWizard({ draft, style, onComplete, onCancel })
 *     -> { el, goToStep(id), getDraft(), destroy() }
 */

import { createBreadcrumb } from './breadcrumb.js';
import { createWizardStep } from './wizard-step.js';
import { createReassurancePanel } from '../reassurance-panel.js';
import { injectCitationStyles } from '../citation-styles.js';
import { formatReference } from '../../citation-styles/index.js';
import { normalizeCitation, UI_TYPE_OPTIONS } from '../../citation-types.js';
import { attachAccessibleHandler } from '../../../../utils/event-handlers.js';

/** The EF step labels shown in the breadcrumb rail. */
const STEP_RAIL = [
  { id: 'what', label: 'What' },
  { id: 'who', label: 'Who' },
  { id: 'when', label: 'When' },
  { id: 'where', label: 'Where' },
  { id: 'notes', label: 'Notes' },
  { id: 'check', label: 'Check' },
];

const STEP_ORDER = STEP_RAIL.map(s => s.id);

/**
 * @param {Object} [options]
 * @param {Object} [options.draft] - prefilled citation (from capture / DOI lookup)
 * @param {Array<{id: string|number, name: string}>} [options.projects] - the student's collections,
 *        offered on the NOTES step so a source can be filed as it is saved. Omitted (or empty) when
 *        there are none yet, in which case no picker is drawn — an empty menu is not a choice.
 * @param {string} [options.style='harvard'] - style id for the CHECK preview
 * @param {Function} [options.onComplete] - called with the finished citation when the user saves
 * @param {Function} [options.onCancel] - called when the user cancels
 * @returns {{ el: HTMLDivElement, goToStep: Function, getDraft: Function, destroy: Function }}
 */
export function createStepRailWizard(options = {}) {
  const { style = 'harvard', onComplete, onCancel } = options;
  const projects = Array.isArray(options.projects) ? options.projects : [];

  injectCitationStyles();

  // Working draft — normalised once so every field has a known shape (authors array, etc.).
  const draft = normalizeCitation(options.draft || {}) || {};

  // Start at the requested step when deep-linked (e.g. a "Fix the year" tray action), else step 1.
  let currentIndex = Math.max(0, STEP_ORDER.indexOf(options.initialStep));
  const completed = new Set();

  // ── Shell ────────────────────────────────────────────────────────────────────

  const el = document.createElement('div');
  el.className = 'assist-cite-root assist-cite-wizard';

  const breadcrumb = createBreadcrumb({ steps: STEP_RAIL, current: 'what' });
  el.appendChild(breadcrumb.el);

  const stepHost = document.createElement('div');
  stepHost.className = 'assist-cite-wizard__host';
  el.appendChild(stepHost);

  // ── Input steps (WHAT/WHO/WHEN/WHERE) ─────────────────────────────────────────

  const onFieldChange = (key, value) => {
    if (key === 'authors' || key === 'tags') {
      draft[key] = Array.isArray(value) ? value : [];
    } else if (key === 'projectId') {
      // "No collection" is an absence, not an empty-string collection that matches nothing.
      draft.projectId = value ? value : null;
    } else {
      draft[key] = value;
    }
  };

  /**
   * The NOTES-step fields that organise a source rather than describe it: which collection it
   * belongs to, and the student's own tags. The collection picker is only built when there is at
   * least one collection to pick — the library rail is where the first one is made.
   * @returns {Array<Object>}
   */
  function organiseFields() {
    const fields = [];
    if (projects.length > 0) {
      fields.push({
        key: 'projectId',
        label: 'Collection',
        type: 'select',
        options: [
          { value: '', label: 'No collection' },
          ...projects.map(p => ({ value: String(p.id), label: String(p.name) })),
        ],
        hint: 'Which assignment or module this source is for.',
      });
    }
    fields.push({
      key: 'tags',
      label: 'Tags',
      type: 'tags',
      placeholder: 'e.g. memory, ADHD',
      hint: 'Separate tags with commas. Your own words for finding this again.',
    });
    return fields;
  }

  const inputSteps = {
    what: createWizardStep({
      id: 'what',
      legend: 'What is the source?',
      help: 'Start with its title and what kind of thing it is.',
      draft,
      onChange: onFieldChange,
      fields: [
        {
          key: 'title',
          label: 'Title',
          type: 'text',
          required: true,
          placeholder: 'e.g. The Origin of Species',
          hint: 'The name of the page, article, or book.',
        },
        {
          key: 'type',
          label: 'Type',
          type: 'select',
          options: UI_TYPE_OPTIONS,
          hint: 'What kind of source is it?',
        },
      ],
    }),
    who: createWizardStep({
      id: 'who',
      legend: 'Who is behind it?',
      help: 'The author or authors. It is fine to leave this blank if no one is named.',
      draft,
      onChange: onFieldChange,
      fields: [
        {
          key: 'authors',
          label: 'Author(s)',
          type: 'authors',
          placeholder: 'e.g. Darwin, Charles',
          hint: 'One author per line.',
        },
      ],
    }),
    when: createWizardStep({
      id: 'when',
      legend: 'When was it published?',
      help: 'A year is enough. Leave it blank if you cannot find one.',
      draft,
      onChange: onFieldChange,
      fields: [
        {
          key: 'publicationDate',
          label: 'Year published',
          type: 'text',
          placeholder: 'e.g. 2021',
          hint: 'Just the year, or a full date if you have it.',
        },
      ],
    }),
    where: createWizardStep({
      id: 'where',
      legend: 'Where can it be found?',
      help: 'A link or DOI lets a reader get to the source.',
      draft,
      onChange: onFieldChange,
      fields: [
        {
          key: 'url',
          label: 'Link (URL)',
          type: 'text',
          placeholder: 'e.g. https://example.com/article',
          hint: 'Where you found it online.',
        },
        {
          key: 'doi',
          label: 'DOI',
          type: 'text',
          placeholder: 'e.g. 10.1037/0003-066X.59.1.29',
          hint: 'For journal articles, if it has one.',
        },
        {
          key: 'siteName',
          label: 'Site or journal name',
          type: 'text',
          placeholder: 'e.g. Nature',
        },
        {
          key: 'publisher',
          label: 'Publisher',
          type: 'text',
          placeholder: 'e.g. Oxford University Press',
        },
      ],
    }),
    notes: createWizardStep({
      id: 'notes',
      legend: 'What did it say?',
      help: 'Optional — capture the exact words and where they live now, so you never have to hunt for them at a deadline.',
      draft,
      onChange: onFieldChange,
      fields: [
        {
          key: 'quote',
          label: 'The source’s exact words',
          type: 'textarea',
          placeholder: 'Paste or type the sentence you might quote.',
          hint: 'Kept marked as a quote — these are not your words.',
        },
        {
          key: 'locator',
          label: 'Page or spot',
          type: 'text',
          placeholder: 'e.g. 24, pp. 3-4, or 02:15',
          hint: 'Where in the source — a page, paragraph, or timestamp.',
        },
        {
          key: 'notes',
          label: 'Why you saved it (your words)',
          type: 'textarea',
          placeholder: 'e.g. Backs up my point about rehearsal and memory.',
          hint: 'Your own words — a safe starting point when you paraphrase.',
        },
        ...organiseFields(),
      ],
    }),
  };

  // ── CHECK step (reassurance + live preview) ───────────────────────────────────

  const checkEl = document.createElement('section');
  checkEl.className = 'assist-cite-step';
  checkEl.setAttribute('aria-labelledby', 'assist-cite-check-legend');

  const checkLegend = document.createElement('h2');
  checkLegend.className = 'assist-cite-step__legend';
  checkLegend.id = 'assist-cite-check-legend';
  checkLegend.tabIndex = -1;
  checkLegend.textContent = 'Is this right?';
  checkEl.appendChild(checkLegend);

  const checkHelp = document.createElement('p');
  checkHelp.className = 'assist-cite-step__help';
  checkHelp.textContent = 'Here is how your citation will read. Fix anything flagged, or save it.';
  checkEl.appendChild(checkHelp);

  const reassurance = createReassurancePanel({ onFix: stepId => goToStep(stepId) });
  checkEl.appendChild(reassurance.el);

  const previewLabel = document.createElement('p');
  previewLabel.className = 'assist-cite-step__help';
  previewLabel.textContent = 'Preview:';
  checkEl.appendChild(previewLabel);

  const previewEl = document.createElement('p');
  previewEl.className = 'assist-cite-card__reference';
  previewEl.setAttribute('aria-live', 'polite');
  checkEl.appendChild(previewEl);

  /** Refresh the CHECK step from the current draft. */
  function refreshCheck() {
    reassurance.update(draft);
    previewEl.textContent = formatReference(draft, style);
  }

  // ── Navigation bar ─────────────────────────────────────────────────────────

  const nav = document.createElement('div');
  nav.className = 'assist-cite-step__nav';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'assist-cite-btn assist-cite-btn--ghost';
  cancelBtn.textContent = 'Cancel';

  const rightGroup = document.createElement('div');
  rightGroup.style.display = 'flex';
  rightGroup.style.gap = '8px';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'assist-cite-btn';
  backBtn.textContent = 'Back';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'assist-cite-btn';
  nextBtn.textContent = 'Next';

  // Save is always available — you can finish the moment the citation is good enough, without
  // marching through every step (the title is the only hard requirement).
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'assist-cite-btn assist-cite-btn--primary';
  saveBtn.textContent = 'Save';

  rightGroup.appendChild(backBtn);
  rightGroup.appendChild(nextBtn);
  rightGroup.appendChild(saveBtn);
  nav.appendChild(cancelBtn);
  nav.appendChild(rightGroup);
  el.appendChild(nav);

  // ── Rendering ────────────────────────────────────────────────────────────────

  /** Mount the step at currentIndex, refresh it from the draft, sync rail + nav + focus. */
  function renderCurrentStep() {
    const id = STEP_ORDER[currentIndex];

    // Swap the mounted step.
    while (stepHost.firstChild) {
      stepHost.removeChild(stepHost.firstChild);
    }

    let legendToFocus;
    if (id === 'check') {
      refreshCheck();
      stepHost.appendChild(checkEl);
      legendToFocus = checkLegend;
    } else {
      const step = inputSteps[id];
      step.refresh(draft); // re-populate from the latest draft (prefill + back-and-forth)
      stepHost.appendChild(step.el);
      legendToFocus = step.el.querySelector('.assist-cite-step__legend');
    }

    // Rail.
    breadcrumb.setCurrent(id);
    breadcrumb.setCompleted(completed);

    // Nav: Save is always available; Next advances through the optional steps and is hidden on the
    // final CHECK step.
    backBtn.hidden = currentIndex === 0;
    nextBtn.hidden = id === 'check';

    // Move focus to the step's question so it is announced (orientation before action).
    if (legendToFocus) {
      legendToFocus.focus();
    }
  }

  // ── Navigation actions ───────────────────────────────────────────────────────

  function goNext() {
    const id = STEP_ORDER[currentIndex];
    // Validate the current input step before advancing (only WHAT has a required field).
    const step = inputSteps[id];
    if (step) {
      const { valid } = step.validate();
      if (!valid) {
        return; // stay put; validate() has surfaced + focused the error
      }
    }
    completed.add(id);
    currentIndex = Math.min(currentIndex + 1, STEP_ORDER.length - 1);
    renderCurrentStep();
  }

  /**
   * Save from any step. The title is the only hard requirement; if it is missing we route to the
   * WHAT step and surface the error there rather than failing silently.
   */
  function save() {
    if (!String(draft.title || '').trim()) {
      goToStep('what');
      inputSteps.what.validate();
      return;
    }
    if (typeof onComplete === 'function') {
      onComplete(getDraft());
    }
  }

  function goBack() {
    if (currentIndex > 0) {
      currentIndex -= 1;
      renderCurrentStep();
    }
  }

  /**
   * Jump directly to a step by id (used by the reassurance panel's "Fix the …" deep-links).
   * Always allowed — these jumps move the student to the field that resolves a flagged issue.
   * @param {string} id
   */
  function goToStep(id) {
    const idx = STEP_ORDER.indexOf(id);
    if (idx === -1) {
      return;
    }
    currentIndex = idx;
    renderCurrentStep();
  }

  /** @returns {Object} a normalised copy of the working draft. */
  function getDraft() {
    return normalizeCitation({ ...draft });
  }

  const cancelCleanup = attachAccessibleHandler(cancelBtn, 'Cancel', () => {
    if (typeof onCancel === 'function') {
      onCancel();
    }
  });
  const backCleanup = attachAccessibleHandler(backBtn, 'Back', goBack);
  const nextCleanup = attachAccessibleHandler(nextBtn, 'Next', goNext);
  const saveCleanup = attachAccessibleHandler(saveBtn, 'Save citation', save);

  // Initial paint.
  renderCurrentStep();

  function destroy() {
    cancelCleanup();
    backCleanup();
    nextCleanup();
    saveCleanup();
    Object.values(inputSteps).forEach(s => s.destroy());
    reassurance.destroy();
    breadcrumb.destroy();
  }

  return { el, goToStep, getDraft, destroy };
}

export default { createStepRailWizard };
