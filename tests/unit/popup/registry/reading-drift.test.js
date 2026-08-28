/**
 * Drift test: the Reading section of the registry against the Reading section of popup.html.
 *
 * A registry is only worth having if it cannot quietly fall behind the thing it describes. This
 * reads the real popup.html at test time and fails when a switch, slider, select, radio or action
 * button exists there but is not declared — or is declared but no longer exists. That makes the
 * registry falsifiable rather than merely plausible, which is the whole point of building it
 * before any view reads from it.
 */

import fs from 'fs';
import path from 'path';

import { toolsBySection, registryProblems } from '../../../../src/popup/registry/tool-registry.js';

const POPUP_HTML = path.join(__dirname, '../../../../src/popup/popup.html');

/** The markup of one accordion section, from its `data-section` to the next one. */
function sectionMarkup(html, section) {
  const start = html.indexOf(`data-section="${section}"`);
  expect(start).toBeGreaterThan(-1);
  const next = html.indexOf('data-section="', start + 1);
  return html.slice(start, next === -1 ? html.length : next);
}

/** Element ids of inputs of one type. */
function inputIds(markup, type) {
  const ids = [];
  const inputs = markup.match(/<input[\s\S]*?>/g) || [];
  inputs.forEach(tag => {
    if (!tag.includes(`type="${type}"`)) {
      return;
    }
    const id = tag.match(/id="([^"]+)"/);
    if (id) {
      ids.push(id[1]);
    }
  });
  return ids;
}

/** Element ids of `<select>` elements. */
function selectIds(markup) {
  return (markup.match(/<select[\s\S]*?>/g) || [])
    .map(tag => (tag.match(/id="([^"]+)"/) || [])[1])
    .filter(Boolean);
}

/** Ids of the section's action buttons. Preset buttons carry no id and are declared on a control. */
function buttonIds(markup) {
  return (markup.match(/<button[\s\S]*?>/g) || [])
    .map(tag => (tag.match(/id="(btn-[^"]+)"/) || [])[1])
    .filter(Boolean);
}

describe('registry — Reading section matches popup.html', () => {
  const html = fs.readFileSync(POPUP_HTML, 'utf8');
  const markup = sectionMarkup(html, 'reading');
  const tools = toolsBySection('reading');

  const declaredControlIds = tools.flatMap(tool => tool.controls.map(control => control.id));
  const declaredToggleIds = tools.map(tool => tool.toggleId).filter(Boolean);
  const declaredActionIds = tools.flatMap(tool => tool.actions.map(action => action.id));

  it('is a well-formed registry', () => {
    expect(registryProblems()).toEqual([]);
  });

  it('declares every feature switch in the section', () => {
    const inHtml = inputIds(markup, 'checkbox').filter(id => id.endsWith('-enabled'));
    expect(inHtml.sort()).toEqual(declaredToggleIds.sort());
  });

  it('declares every sub-option checkbox in the section', () => {
    const inHtml = inputIds(markup, 'checkbox').filter(id => !id.endsWith('-enabled'));
    const declaredSwitches = tools.flatMap(tool =>
      tool.controls.filter(control => control.type === 'switch').map(control => control.id)
    );
    expect(inHtml.sort()).toEqual(declaredSwitches.sort());
  });

  it('declares every slider in the section', () => {
    const declaredRanges = tools.flatMap(tool =>
      tool.controls.filter(control => control.type === 'range').map(control => control.id)
    );
    expect(inputIds(markup, 'range').sort()).toEqual(declaredRanges.sort());
  });

  it('declares every select in the section', () => {
    const declaredSelects = tools.flatMap(tool =>
      tool.controls.filter(control => control.type === 'select').map(control => control.id)
    );
    expect(selectIds(markup).sort()).toEqual(declaredSelects.sort());
  });

  it('declares every radio in the section', () => {
    const declaredRadios = tools.flatMap(tool =>
      tool.controls.filter(control => control.type === 'radio').map(control => control.id)
    );
    expect(inputIds(markup, 'radio').sort()).toEqual(declaredRadios.sort());
  });

  it('declares every action button in the section', () => {
    expect(buttonIds(markup).sort()).toEqual(declaredActionIds.sort());
  });

  it('declares no control that popup.html does not have', () => {
    const everyIdInHtml = new Set([
      ...inputIds(markup, 'checkbox'),
      ...inputIds(markup, 'range'),
      ...inputIds(markup, 'radio'),
      ...selectIds(markup),
    ]);
    declaredControlIds.forEach(id => expect(everyIdInHtml.has(id)).toBe(true));
  });
});

describe('registry — Reading section internal consistency', () => {
  const tools = toolsBySection('reading');

  it('holds the seven Reading supports', () => {
    expect(tools.map(tool => tool.id)).toEqual([
      'tts',
      'highlight',
      'word-by-word',
      'reading-mode',
      'dyslexia-mode',
      'ocr',
      'maths',
    ]);
  });

  it('marks the two TTS sub-options as depending on Read Aloud', () => {
    expect(tools.find(tool => tool.id === 'highlight').dependsOn).toBe('tts');
    expect(tools.find(tool => tool.id === 'word-by-word').dependsOn).toBe('tts');
  });

  it('gives every control a settings path, so nothing is declared without somewhere to live', () => {
    tools.forEach(tool => {
      tool.controls.forEach(control => {
        expect(typeof control.path).toBe('string');
        expect(control.path.length).toBeGreaterThan(0);
      });
    });
  });

  it('carries the default each popup.js handler actually applies', () => {
    // Read off the live handlers, not the prototype's mock data — two of these are on by default
    // and a registry that said otherwise would show the switch in the wrong position.
    const defaults = Object.fromEntries(tools.map(tool => [tool.id, tool.state.default]));
    expect(defaults).toEqual({
      tts: false, // popup.js: `this.settings?.tts?.enabled || false`
      highlight: true, // popup.js: `this.settings?.tts?.highlightEnabled ?? true`
      'word-by-word': false, // popup.js: `this.settings?.tts?.wordByWordEnabled || false`
      'reading-mode': false, // popup.js: `this.settings.readingMode.enabled || false`
      'dyslexia-mode': false, // popup.js: `this.settings.dyslexiaMode.enabled || false`
      ocr: true, // popup.js: `this.settings.ocr.enabled !== false`
      maths: false, // popup.js: seeded `{ enabled: false, ... }`
    });
  });

  it('lists the dyslexia variants with syllable first and bionic last', () => {
    const variants = tools
      .find(tool => tool.id === 'dyslexia-mode')
      .controls.filter(control => control.group === 'dyslexia-variant')
      .map(control => control.id);
    expect(variants).toEqual(['dyslexia-syllable', 'dyslexia-grammar', 'dyslexia-bionic']);
  });
});
