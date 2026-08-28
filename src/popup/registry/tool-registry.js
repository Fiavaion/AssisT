/**
 * The popup's tool registry — one declaration of what the extension offers.
 *
 * Sections are added here as they are transcribed. Until every section is declared, this is not
 * yet the whole popup, and nothing may treat it as such: `isComplete()` says so honestly rather
 * than letting a half-populated registry masquerade as the full list.
 *
 * Two axes, both kept:
 *   - `section` is the shipped accordion (`data-section` in popup.html). `ui_visibility` and the
 *     current popup depend on it, so it does not change.
 *   - `group` is one of the five the Flat view arranges tools into. Presentation only.
 */

import { validateRegistry } from './tool-schema.js';
import { READING_TOOLS } from './tools/reading.js';

/** Accordion sections in popup.html, in the order they appear. */
export const SECTIONS = [
  'reading',
  'writing',
  'lookup',
  'reading-aids',
  'pointer-zoom',
  'visual-comfort',
  'productivity',
  'school',
  'ai-assist',
];

/** Sections transcribed into the registry so far. */
export const DECLARED_SECTIONS = ['reading'];

/** @type {Object[]} every declared tool, in section order. */
export const TOOLS = [...READING_TOOLS];

/**
 * Whether every accordion section has been declared. Until it is true, a surface that needs the
 * complete picture (the Flat view, a rewritten Console) must keep its existing source.
 * @returns {boolean}
 */
export function isComplete() {
  return SECTIONS.every(section => DECLARED_SECTIONS.includes(section));
}

/**
 * One tool by id.
 * @param {string} id
 * @returns {Object|undefined}
 */
export function toolById(id) {
  return TOOLS.find(tool => tool.id === id);
}

/**
 * Every tool in one accordion section.
 * @param {string} section
 * @returns {Object[]}
 */
export function toolsBySection(section) {
  return TOOLS.filter(tool => tool.section === section);
}

/**
 * Every tool in one Flat group.
 * @param {string} group
 * @returns {Object[]}
 */
export function toolsByGroup(group) {
  return TOOLS.filter(tool => tool.group === group);
}

/**
 * Problems with the registry as it currently stands.
 * @returns {string[]} empty when the registry is well-formed
 */
export function registryProblems() {
  return validateRegistry(TOOLS);
}
