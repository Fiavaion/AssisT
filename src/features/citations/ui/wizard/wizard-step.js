/**
 * Wizard Step
 *
 * Renders one executive-function-labelled step of the citation wizard: a plain-language legend
 * (the question — "Where did you find it?"), a short help line, and a small set of fields with
 * real labels, ghost-text examples, and per-field hints. Keeping each step to one concept reduces
 * the working-memory load of citing a source.
 *
 * Each field carries a real <label> (placeholders are examples, never the label — SC 3.3.2), is
 * described by its hint via aria-describedby, and surfaces validation as a plain-language,
 * role="alert" message tied to the field with aria-invalid + aria-describedby (SC 3.3.1 / 3.3.3).
 *
 * Public API:
 *   createWizardStep({ id, legend, help, fields, draft, onChange })
 *     -> { id, el, focusFirst(), getControl(key), validate(), refresh(draft), destroy() }
 *
 * A field descriptor:
 *   { key, label, type?: 'text'|'textarea'|'select'|'authors'|'tags', placeholder?, hint?, required?, options? }
 *   - 'authors' renders a textarea (one author per line) and reads/writes draft.authors as an array.
 *   - 'tags' renders a one-line input of comma-separated tags and reads/writes draft.tags as an array.
 *   - 'select' uses `options: [{ value, label }]`.
 *   onChange(key, value) fires live as the user types/picks, so the draft stays current for the
 *   CHECK step's live preview and so navigating back and forth never loses an entry.
 */

let stepSeq = 0;

/**
 * Read a field's current value out of its control, typed per the descriptor.
 * @param {Object} field
 * @param {HTMLElement} control
 * @returns {string|string[]}
 */
function readValue(field, control) {
  if (field.type === 'authors') {
    return control.value
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);
  }
  if (field.type === 'tags') {
    // Commas are how people already write a list, so that is what the box accepts. Blanks and
    // repeats are dropped rather than stored: a tag with no name filters nothing.
    return [
      ...new Set(
        control.value
          .split(',')
          .map(tag => tag.trim())
          .filter(Boolean)
      ),
    ];
  }
  return control.value;
}

/**
 * Write a draft value into a field's control.
 * @param {Object} field
 * @param {HTMLElement} control
 * @param {Object} draft
 */
function writeValue(field, control, draft) {
  if (field.type === 'authors') {
    const authors = Array.isArray(draft.authors) ? draft.authors : [];
    control.value = authors.join('\n');
    return;
  }
  if (field.type === 'tags') {
    const tags = Array.isArray(draft.tags) ? draft.tags : [];
    control.value = tags.join(', ');
    return;
  }
  const v = draft[field.key];
  control.value = v === undefined || v === null ? '' : String(v);
}

/** True when a field's value counts as empty (for required-field validation). */
function isEmpty(value) {
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  return !String(value || '').trim();
}

/**
 * @param {Object} options
 * @returns {{ id: string, el: HTMLElement, focusFirst: Function, getControl: Function, validate: Function, refresh: Function, destroy: Function }}
 */
export function createWizardStep(options = {}) {
  const { id, legend, help, onChange } = options;
  const fields = Array.isArray(options.fields) ? options.fields : [];
  const draft = options.draft && typeof options.draft === 'object' ? options.draft : {};

  const uid = `assist-cite-step-${++stepSeq}`;

  const el = document.createElement('section');
  el.className = 'assist-cite-step';
  el.setAttribute('aria-labelledby', `${uid}-legend`);

  const legendEl = document.createElement('h2');
  legendEl.className = 'assist-cite-step__legend';
  legendEl.id = `${uid}-legend`;
  legendEl.textContent = legend || '';
  // Make the legend programmatically focusable so the wizard can move focus here on step change.
  legendEl.tabIndex = -1;
  el.appendChild(legendEl);

  if (help) {
    const helpEl = document.createElement('p');
    helpEl.className = 'assist-cite-step__help';
    helpEl.textContent = help;
    el.appendChild(helpEl);
  }

  /** Per-field bookkeeping: control element, error element, descriptor, change-listener. */
  const entries = [];

  fields.forEach((field, index) => {
    const fieldId = `${uid}-f${index}`;
    const hintId = `${fieldId}-hint`;
    const errId = `${fieldId}-err`;

    const wrap = document.createElement('div');
    wrap.className = 'assist-cite-step__field-wrap';

    const label = document.createElement('label');
    label.className = 'assist-cite-step__label';
    label.setAttribute('for', fieldId);
    label.textContent = field.required ? `${field.label} (required)` : field.label;
    wrap.appendChild(label);

    let control;
    if (field.type === 'select') {
      control = document.createElement('select');
      (field.options || []).forEach(opt => {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        control.appendChild(o);
      });
    } else if (field.type === 'textarea' || field.type === 'authors') {
      control = document.createElement('textarea');
      control.rows = field.type === 'authors' ? 3 : 2;
    } else {
      control = document.createElement('input');
      control.type = 'text';
    }
    control.id = fieldId;
    control.className = 'assist-cite-step__field';
    if (field.placeholder) {
      control.placeholder = field.placeholder;
    }

    const describedBy = [];

    let hintEl = null;
    if (field.hint) {
      hintEl = document.createElement('p');
      hintEl.className = 'assist-cite-step__hint';
      hintEl.id = hintId;
      hintEl.textContent = field.hint;
      describedBy.push(hintId);
    }

    // Error message — empty until validate() flags this field. role="alert" announces it.
    const errEl = document.createElement('p');
    errEl.className = 'assist-cite-step__error';
    errEl.id = errId;
    errEl.setAttribute('role', 'alert');
    errEl.hidden = true;
    describedBy.push(errId);

    if (describedBy.length > 0) {
      control.setAttribute('aria-describedby', describedBy.join(' '));
    }

    // Initial value from the draft (redundant-entry pre-fill — SC 3.3.7).
    writeValue(field, control, draft);

    const evt = field.type === 'select' ? 'change' : 'input';
    const listener = () => {
      // Clear a previous error as soon as the user starts fixing the field.
      if (!errEl.hidden) {
        errEl.hidden = true;
        errEl.textContent = '';
        control.removeAttribute('aria-invalid');
      }
      if (typeof onChange === 'function') {
        onChange(field.key, readValue(field, control));
      }
    };
    control.addEventListener(evt, listener);

    wrap.appendChild(control);
    if (hintEl) {
      wrap.appendChild(hintEl);
    }
    wrap.appendChild(errEl);
    el.appendChild(wrap);

    entries.push({ field, control, errEl, evt, listener });
  });

  /** Focus the first field control, or the legend when there are none. */
  function focusFirst() {
    if (entries.length > 0) {
      entries[0].control.focus();
    } else {
      legendEl.focus();
    }
  }

  /**
   * The live control for a field key, so the wizard can manage a field it does not own — the
   * verification lock flips `readOnly` on the bibliographic controls scattered across steps.
   * @param {string} key
   * @returns {HTMLElement|null} null when this step has no such field
   */
  function getControl(key) {
    const entry = entries.find(e => e.field.key === key);
    return entry ? entry.control : null;
  }

  /**
   * Validate required fields. Shows inline errors and focuses the first invalid control.
   * @returns {{ valid: boolean, firstInvalidKey: string|null }}
   */
  function validate() {
    let firstInvalid = null;
    for (const { field, control, errEl } of entries) {
      if (field.required && isEmpty(readValue(field, control))) {
        errEl.textContent = `Please add ${field.label.toLowerCase()} before moving on.`;
        errEl.hidden = false;
        control.setAttribute('aria-invalid', 'true');
        if (!firstInvalid) {
          firstInvalid = { key: field.key, control };
        }
      } else {
        errEl.hidden = true;
        errEl.textContent = '';
        control.removeAttribute('aria-invalid');
      }
    }
    if (firstInvalid) {
      firstInvalid.control.focus();
      return { valid: false, firstInvalidKey: firstInvalid.key };
    }
    return { valid: true, firstInvalidKey: null };
  }

  /**
   * Re-populate every field control from a draft (used on prefill and when navigating back).
   * @param {Object} next
   */
  function refresh(next) {
    const d = next && typeof next === 'object' ? next : {};
    for (const { field, control } of entries) {
      writeValue(field, control, d);
    }
  }

  function destroy() {
    for (const { control, evt, listener } of entries) {
      control.removeEventListener(evt, listener);
    }
    entries.length = 0;
  }

  return { id, el, focusFirst, getControl, validate, refresh, destroy };
}

export default { createWizardStep };
