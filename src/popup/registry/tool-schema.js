/**
 * The shape of a tool in the popup's registry.
 *
 * The popup has never had a list of its own tools. Each feature's icon, label, description and
 * sub-controls are hand-written into a fixed position in popup.html, and popup.js binds to those
 * element ids one at a time. Every surface that needs to answer "what tools exist, and which are
 * switched on?" has therefore had to re-derive the answer — the Console reads it back out of the
 * rendered DOM, the hide-unused filter walks the same DOM again, the discovery quiz keeps its own
 * list. This module is the schema for saying it once.
 *
 * It is deliberately only a schema and a validator. The data lives per section (see `tools/`), and
 * rendering lives elsewhere: a registry that knew how to draw itself would be the monolith again.
 */

/** The five groups the Flat view arranges tools into. Sections stay as they are in popup.html. */
export const GROUPS = ['Reading', 'Writing', 'Seeing', 'Focus', 'Study'];

/**
 * Where a piece of state lives.
 *  - `settings`: a path inside `assist_settings`, which is what almost everything uses.
 *  - `local`: a top-level chrome.storage.local key. AI Assist is the one tool that works this way
 *    (`aiMode`), which is why it has no `-enabled` checkbox for the DOM scrapers to find.
 */
const STORES = ['settings', 'local'];

/**
 * Where a control is drawn today.
 *
 *  - `popup`: static markup in popup.html — the default, and the only surface the drift test can
 *    hold the registry to.
 *  - `advanced`: built by popup.js as innerHTML when the Advanced Options modal opens. Just as real
 *    to the student, and invisible to a test that reads popup.html. Declaring these keeps the
 *    registry a description of the popup rather than of one file, and stops a view showing a
 *    switched-on tool with nothing under it.
 */
const SURFACES = ['popup', 'advanced'];

/**
 * Control types the generic renderer will understand.
 *
 * `chips` is a multi-select drawn as a row of toggle buttons, each writing its membership of one
 * array (the STT vocabulary presets). It is not a select: several may be on at once, and each chip
 * is its own button with its own id.
 */
const CONTROL_TYPES = ['switch', 'range', 'select', 'radio', 'chips'];

const isNonEmptyString = value => typeof value === 'string' && value.trim() !== '';

/**
 * Check one control.
 * @param {Object} control
 * @returns {string[]} problems, empty when the control is well-formed
 */
export function validateControl(control) {
  const problems = [];
  if (!control || typeof control !== 'object') {
    return ['control: not an object'];
  }
  const where = control.id || control.label || 'control';

  if (!CONTROL_TYPES.includes(control.type)) {
    problems.push(`${where}: type must be one of ${CONTROL_TYPES.join(', ')}`);
  }
  if (!isNonEmptyString(control.id)) {
    problems.push(`${where}: id is required`);
  }
  if (!isNonEmptyString(control.label)) {
    problems.push(`${where}: label is required`);
  }
  if (!isNonEmptyString(control.path)) {
    problems.push(`${where}: path is required`);
  }
  // Controls live in `assist_settings` unless they say otherwise. AI Assist's mode radios are the
  // exception — they write the top-level `aiMode` key.
  if (control.store !== undefined && !STORES.includes(control.store)) {
    problems.push(`${where}: store must be one of ${STORES.join(', ')}`);
  }
  if (control.surface !== undefined && !SURFACES.includes(control.surface)) {
    problems.push(`${where}: surface must be one of ${SURFACES.join(', ')}`);
  }

  if (control.type === 'range') {
    if (typeof control.min !== 'number' || typeof control.max !== 'number') {
      problems.push(`${where}: a range needs a numeric min and max`);
    }
    if (typeof control.step !== 'number') {
      problems.push(`${where}: a range needs a step`);
    }
  }

  if (control.type === 'select') {
    const hasStaticOptions = Array.isArray(control.options) && control.options.length > 0;
    // Voices are enumerated by the speech engine at runtime, so a select may name its source
    // instead of listing options here.
    if (!hasStaticOptions && !isNonEmptyString(control.optionsFrom)) {
      problems.push(`${where}: a select needs options or an optionsFrom source`);
    }
  }

  if (control.type === 'chips') {
    const options = Array.isArray(control.options) ? control.options : [];
    if (options.length === 0) {
      problems.push(`${where}: a chip group needs options`);
    }
    options.forEach(option => {
      if (!isNonEmptyString(option.id) || !isNonEmptyString(option.label)) {
        problems.push(`${where}: every chip needs its own element id and a label`);
      }
      if (option.value === undefined) {
        problems.push(`${where}: every chip needs the value it adds to the array`);
      }
    });
  }

  if (control.type === 'radio') {
    if (!isNonEmptyString(control.group)) {
      problems.push(`${where}: a radio needs the group (input name) it belongs to`);
    }
    // Most radio groups store one value. Dyslexia Mode's variant is stored as three parallel
    // booleans instead, so an option may declare the sub-keys it writes rather than a scalar.
    const writesFlags = control.writes && typeof control.writes === 'object';
    if (control.value === undefined && !writesFlags) {
      problems.push(`${where}: a radio needs the value it selects, or a writes map`);
    }
  }

  // A control may mirror its value onto further keys — the STT punctuation switch writes both
  // `punctuationCommands` and `autoPunctuation`. Declaring that beats a comment nobody reads.
  if (control.alsoWrites !== undefined) {
    const mirrors = Array.isArray(control.alsoWrites) ? control.alsoWrites : [];
    if (mirrors.length === 0 || !mirrors.every(isNonEmptyString)) {
      problems.push(`${where}: alsoWrites must be a non-empty array of settings paths`);
    }
  }

  return problems;
}

/**
 * Check one tool.
 * @param {Object} tool
 * @returns {string[]} problems, empty when the tool is well-formed
 */
export function validateTool(tool) {
  const problems = [];
  if (!tool || typeof tool !== 'object') {
    return ['tool: not an object'];
  }
  const where = tool.id || 'tool';

  ['id', 'icon', 'name', 'description', 'section'].forEach(field => {
    if (!isNonEmptyString(tool[field])) {
      problems.push(`${where}: ${field} is required`);
    }
  });

  if (!GROUPS.includes(tool.group)) {
    problems.push(`${where}: group must be one of ${GROUPS.join(', ')}`);
  }

  // Most tools have a switch. A few are purely something you DO — Translate Page is a button and
  // two selects, and nothing in the codebase reads a `translation.enabled`. Those declare
  // `actionOnly: true` and carry no state, rather than being given an invented always-true switch
  // that a view would then draw as a control the student cannot use.
  if (tool.actionOnly === true) {
    if (tool.state) {
      problems.push(`${where}: an action-only tool must not claim state`);
    }
    if (!Array.isArray(tool.actions) || tool.actions.length === 0) {
      problems.push(`${where}: an action-only tool needs at least one action`);
    }
  } else if (!tool.state || typeof tool.state !== 'object') {
    problems.push(`${where}: state is required — a tool with no state cannot be switched`);
  } else {
    if (!STORES.includes(tool.state.store)) {
      problems.push(`${where}: state.store must be one of ${STORES.join(', ')}`);
    }
    if (!isNonEmptyString(tool.state.path)) {
      problems.push(`${where}: state.path is required`);
    }
    if (tool.state.default === undefined) {
      problems.push(`${where}: state.default is required — the popup must not guess`);
    }
  }

  // `toggleId` may be null (AI Assist has no checkbox), but when present it is the element id in
  // popup.html, and the drift test holds it to that.
  if (tool.toggleId !== null && !isNonEmptyString(tool.toggleId)) {
    problems.push(`${where}: toggleId must be an element id or null`);
  }

  (tool.controls || []).forEach(control => problems.push(...validateControl(control)));

  (tool.actions || []).forEach(action => {
    if (!isNonEmptyString(action.id) || !isNonEmptyString(action.label)) {
      problems.push(`${where}: an action needs an id and a label`);
    }
  });

  return problems;
}

/**
 * Check a whole registry: every tool valid, ids unique, and every `dependsOn` resolvable.
 * @param {Object[]} tools
 * @returns {string[]} problems, empty when the registry is well-formed
 */
export function validateRegistry(tools) {
  const problems = [];
  if (!Array.isArray(tools)) {
    return ['registry: not an array'];
  }

  const seen = new Set();
  tools.forEach(tool => {
    problems.push(...validateTool(tool));
    if (tool && tool.id) {
      if (seen.has(tool.id)) {
        problems.push(`${tool.id}: duplicate tool id`);
      }
      seen.add(tool.id);
    }
  });

  tools.forEach(tool => {
    if (tool && tool.dependsOn && !seen.has(tool.dependsOn)) {
      problems.push(`${tool.id}: dependsOn names no tool in the registry (${tool.dependsOn})`);
    }
  });

  return problems;
}

/**
 * The accessible name for a control: its tool, then the control's own label.
 *
 * A student meeting a bare "Speed" in a flat list of two dozen supports has no way to tell which
 * tool it belongs to, and a screen reader reads it with no more context than the eye gets.
 *
 * @param {{name:string}} tool
 * @param {{label:string}} control
 * @returns {string}
 */
export function controlAriaLabel(tool, control) {
  const toolName = (tool && tool.name) || '';
  const label = (control && control.label) || '';
  if (!toolName || label === toolName) {
    return label || toolName;
  }
  return `${toolName} — ${label}`;
}

/**
 * Read a dotted path out of a settings object, without throwing on an absent branch.
 * @param {Object} source
 * @param {string} path
 * @returns {*}
 */
export function readSettingPath(source, path) {
  if (!source || !isNonEmptyString(path)) {
    return undefined;
  }
  return path.split('.').reduce((node, key) => {
    return node === null || node === undefined ? undefined : node[key];
  }, source);
}
