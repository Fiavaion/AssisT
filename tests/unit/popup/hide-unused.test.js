/**
 * @jest-environment jsdom
 *
 * The filter that collapses the popup to the tools actually in use. The risky part is not the
 * hiding — it is everything that must NOT be hidden: sections the student switched off in
 * ui_visibility, and sections whose state cannot be read from the DOM at all.
 */

import {
  HIDDEN_CLASS,
  applyHideUnused,
  hideUnusedSummary,
  unusedTargets,
} from '../../../src/popup/hide-unused.js';

/** Build a section shaped like popup.html's accordion markup. */
function section({ id, blocks = [], hidden = false }) {
  const el = document.createElement('div');
  el.className = 'accordion-section';
  el.dataset.section = id;
  if (hidden) {
    el.classList.add('hidden');
  }

  const content = document.createElement('div');
  content.className = 'accordion-content';

  blocks.forEach((toggles, i) => {
    const block = document.createElement('section');
    block.className = 'control-section';
    block.dataset.block = `${id}-${i}`;
    toggles.forEach(t => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.id = `${t.id}-enabled`;
      input.checked = Boolean(t.checked);
      block.appendChild(input);
    });
    content.appendChild(block);
  });

  el.appendChild(content);
  document.body.appendChild(el);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('unusedTargets', () => {
  it('marks a section whose every switch is off', () => {
    section({ id: 'productivity', blocks: [[{ id: 'pomodoro' }, { id: 'simplify' }]] });

    const { sections } = unusedTargets(document.body);
    expect(sections.map(s => s.dataset.section)).toEqual(['productivity']);
  });

  it('keeps a section where anything is on, and thins the off blocks inside it', () => {
    section({
      id: 'reading',
      blocks: [[{ id: 'tts', checked: true }], [{ id: 'ocr' }], [{ id: 'dyslexia' }]],
    });

    const { sections, blocks } = unusedTargets(document.body);
    expect(sections).toHaveLength(0);
    expect(blocks.map(b => b.dataset.block)).toEqual(['reading-1', 'reading-2']);
  });

  it('never hides a section that has no switches of its own', () => {
    // AI Assist: its state is the aiMode key, unreadable here. Guessing would hide a working tool.
    section({ id: 'ai-assist', blocks: [] });

    const result = unusedTargets(document.body);
    expect(result.sections).toHaveLength(0);
    expect(result.activeSections).toBe(1);
  });

  it('leaves alone a section already hidden by ui_visibility', () => {
    section({ id: 'school', hidden: true, blocks: [[{ id: 'citation' }]] });

    const result = unusedTargets(document.body);
    expect(result.sections).toHaveLength(0);
    expect(result.totalSections).toBe(0);
  });

  it('counts active against visible sections only', () => {
    section({ id: 'reading', blocks: [[{ id: 'tts', checked: true }]] });
    section({ id: 'writing', blocks: [[{ id: 'stt' }]] });
    section({ id: 'school', hidden: true, blocks: [[{ id: 'citation', checked: true }]] });

    const result = unusedTargets(document.body);
    expect(result.activeSections).toBe(1);
    expect(result.totalSections).toBe(2);
  });
});

describe('applyHideUnused', () => {
  it('hides the unused and reports what it did', () => {
    section({ id: 'reading', blocks: [[{ id: 'tts', checked: true }], [{ id: 'ocr' }]] });
    section({ id: 'writing', blocks: [[{ id: 'stt' }]] });

    const counts = applyHideUnused(document.body, true);

    expect(counts).toMatchObject({ hiddenSections: 1, hiddenBlocks: 1, activeSections: 1 });
    expect(document.querySelector('[data-section="writing"]').classList).toContain(HIDDEN_CLASS);
    expect(document.querySelector('[data-block="reading-1"]').classList).toContain(HIDDEN_CLASS);
    expect(document.querySelector('[data-block="reading-0"]').classList).not.toContain(
      HIDDEN_CLASS
    );
  });

  it('reveals everything again when switched off', () => {
    section({ id: 'writing', blocks: [[{ id: 'stt' }]] });

    applyHideUnused(document.body, true);
    const counts = applyHideUnused(document.body, false);

    expect(document.querySelectorAll(`.${HIDDEN_CLASS}`)).toHaveLength(0);
    expect(counts.hiddenSections).toBe(0);
  });

  it('is idempotent — re-applying does not accumulate or double-hide', () => {
    section({ id: 'writing', blocks: [[{ id: 'stt' }]] });

    applyHideUnused(document.body, true);
    applyHideUnused(document.body, true);

    expect(document.querySelectorAll(`.${HIDDEN_CLASS}`)).toHaveLength(1);
  });

  it('lifts a stale hide once the tool has been switched on', () => {
    section({ id: 'writing', blocks: [[{ id: 'stt' }]] });
    applyHideUnused(document.body, true);

    document.querySelector('#stt-enabled').checked = true;
    applyHideUnused(document.body, true);

    expect(document.querySelector('[data-section="writing"]').classList).not.toContain(
      HIDDEN_CLASS
    );
  });

  it("never removes the popup's own ui_visibility hiding", () => {
    section({ id: 'school', hidden: true, blocks: [[{ id: 'citation' }]] });

    applyHideUnused(document.body, true);
    applyHideUnused(document.body, false);

    expect(document.querySelector('[data-section="school"]').classList).toContain('hidden');
  });

  it('survives a missing root', () => {
    expect(() => applyHideUnused(null, true)).not.toThrow();
  });
});

describe('hideUnusedSummary', () => {
  it('tells the student how many tools are hidden, so they can get them back', () => {
    expect(hideUnusedSummary({ activeSections: 3, totalSections: 9 })).toBe(
      'Showing 3 of 9 tools in use'
    );
  });

  it('says so plainly when nothing is filtered out', () => {
    expect(hideUnusedSummary({ activeSections: 9, totalSections: 9 })).toBe('Showing all 9 tools');
  });

  it('handles an empty popup', () => {
    expect(hideUnusedSummary({ activeSections: 0, totalSections: 0 })).toBe('No tools to show');
    expect(hideUnusedSummary()).toBe('No tools to show');
  });
});
