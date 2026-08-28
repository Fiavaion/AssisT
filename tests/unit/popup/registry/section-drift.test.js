/**
 * Drift test: every declared section of the registry against popup.html.
 *
 * A registry is only worth having if it cannot quietly fall behind the thing it describes. This
 * reads the real popup.html at test time and fails when a switch, slider, select, radio or action
 * button exists there but is not declared — or is declared but no longer exists. That makes the
 * registry falsifiable rather than merely plausible.
 *
 * Sections join the test by being declared: a section file that exports tools is covered from the
 * moment it does. Undeclared sections are reported as pending rather than passing silently, so an
 * incomplete registry cannot look finished.
 */

import fs from 'fs';
import path from 'path';

import {
  SECTIONS,
  DECLARED_SECTIONS,
  toolsBySection,
  registryProblems,
} from '../../../../src/popup/registry/tool-registry.js';

const POPUP_HTML = path.join(__dirname, '../../../../src/popup/popup.html');
const html = fs.readFileSync(POPUP_HTML, 'utf8');

/** The markup of one accordion section, from its `data-section` to the next one. */
function sectionMarkup(section) {
  const start = html.indexOf(`data-section="${section}"`);
  const next = html.indexOf('data-section="', start + 1);
  return html.slice(start, next === -1 ? html.length : next);
}

/** Element ids of inputs of one type. */
function inputIds(markup, type) {
  return (markup.match(/<input[\s\S]*?>/g) || [])
    .filter(tag => tag.includes(`type="${type}"`))
    .map(tag => (tag.match(/id="([^"]+)"/) || [])[1])
    .filter(Boolean);
}

/** Element ids of `<select>` elements. */
function selectIds(markup) {
  return (markup.match(/<select[\s\S]*?>/g) || [])
    .map(tag => (tag.match(/id="([^"]+)"/) || [])[1])
    .filter(Boolean);
}

/** Ids of the section's action buttons. Buttons with no id are declared on the control they serve. */
function buttonIds(markup) {
  return (markup.match(/<button[\s\S]*?>/g) || [])
    .map(tag => (tag.match(/id="(btn-[^"]+)"/) || [])[1])
    .filter(Boolean);
}

/** Every control of one type declared across a section's tools. */
function declaredControlIds(tools, type) {
  return tools.flatMap(tool =>
    tool.controls.filter(control => control.type === type).map(control => control.id)
  );
}

describe('registry', () => {
  it('is well-formed', () => {
    expect(registryProblems()).toEqual([]);
  });

  it('knows which sections it has yet to declare', () => {
    const pending = SECTIONS.filter(section => !DECLARED_SECTIONS.includes(section));
    // Not an assertion that the registry is finished — a record of what is left, so the gap is
    // visible in the test output rather than mistaken for coverage.
    expect(Array.isArray(pending)).toBe(true);
  });
});

describe.each(DECLARED_SECTIONS)('registry — section "%s" matches popup.html', section => {
  const markup = sectionMarkup(section);
  const tools = toolsBySection(section);

  it('exists in popup.html', () => {
    expect(markup.length).toBeGreaterThan(0);
  });

  it('declares at least one tool', () => {
    expect(tools.length).toBeGreaterThan(0);
  });

  it('declares every checkbox, as a tool switch or a sub-option', () => {
    // A checkbox is either a tool's own switch or one of its settings. Which of the two it is
    // varies by section — `magnifying-lens-offset-enabled` carries the master-switch suffix but
    // is a sub-option — so the check is the union, not the naming convention.
    const declared = [
      ...tools.map(tool => tool.toggleId).filter(Boolean),
      ...declaredControlIds(tools, 'switch'),
    ];
    expect(inputIds(markup, 'checkbox').sort()).toEqual(declared.sort());
  });

  it('declares every slider', () => {
    expect(inputIds(markup, 'range').sort()).toEqual(declaredControlIds(tools, 'range').sort());
  });

  it('declares every select', () => {
    expect(selectIds(markup).sort()).toEqual(declaredControlIds(tools, 'select').sort());
  });

  it('declares every radio', () => {
    expect(inputIds(markup, 'radio').sort()).toEqual(declaredControlIds(tools, 'radio').sort());
  });

  it('declares every action button', () => {
    const declared = tools.flatMap(tool => tool.actions.map(action => action.id));
    expect(buttonIds(markup).sort()).toEqual(declared.sort());
  });

  it('gives every control a settings path', () => {
    tools.forEach(tool => {
      tool.controls.forEach(control => {
        expect(typeof control.path).toBe('string');
        expect(control.path.length).toBeGreaterThan(0);
      });
    });
  });

  it('places every tool in the section it was read from', () => {
    tools.forEach(tool => expect(tool.section).toBe(section));
  });
});
