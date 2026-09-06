/**
 * @jest-environment jsdom
 *
 * Tests for the Flat view's DOM.
 *
 * The model's tests cover what should be shown. These cover how it is presented: that the count is
 * announced rather than only drawn, that the filter says what pressing it will do, that a support
 * which cannot act yet says so in words, and that switching one on reveals its settings under its
 * own row rather than somewhere else.
 */

import fs from 'fs';
import path from 'path';

import { createFlatView } from '../../../../src/popup/flat/flat-view.js';
import { createFlatModel } from '../../../../src/popup/flat/flat-model.js';
import { toolById } from '../../../../src/popup/registry/tool-registry.js';

const DEFAULT_ON = [
  'highlight',
  'ocr',
  'highlight-menu',
  'citation',
  'mindmap',
  'canvas',
  'moodle',
  'google-classroom',
];

const write = (settings, id, value) => {
  const [root, key] = toolById(id).state.path.split('.');
  settings[root] = { ...(settings[root] || {}), [key]: value };
  return settings;
};

const settingsWith = ids => {
  const settings = {};
  DEFAULT_ON.filter(id => !ids.includes(id)).forEach(id => write(settings, id, false));
  ids.forEach(id => write(settings, id, true));
  return settings;
};

/** Mount a view over a model and return both, plus the container. */
function mount(settings = {}, handlers = {}) {
  const model = createFlatModel({ settings });
  const view = createFlatView({ model, valueOf: control => control.default, ...handlers });
  const container = document.createElement('div');
  document.body.appendChild(container);
  view.mount(container);
  return { model, view, container };
}

beforeEach(() => {
  document.body.textContent = '';
  window.matchMedia =
    window.matchMedia ||
    (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

describe('the bar', () => {
  it('announces the count rather than only drawing it', () => {
    const { container } = mount();
    const count = container.querySelector('.assist-flat__count');
    expect(count.getAttribute('role')).toBe('status');
    expect(count.getAttribute('aria-live')).toBe('polite');
    expect(count.textContent).toMatch(/^All \d+ supports$/);
  });

  it('names the filter by what pressing it will do', () => {
    const { container } = mount();
    const filter = container.querySelector('.assist-flat__filter');
    expect(filter.getAttribute('aria-pressed')).toBe('false');
    expect(filter.getAttribute('aria-label')).toMatch(/^Show only the \d+ supports in use$/);
  });

  it('collapses the list when pressed, and says how much is hidden', () => {
    const { container } = mount(settingsWith(['tts', 'pomodoro']));
    const before = container.querySelectorAll('.assist-flat__row').length;

    container
      .querySelector('.assist-flat__filter')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(container.querySelectorAll('.assist-flat__row').length).toBeLessThan(before);
    expect(container.querySelector('.assist-flat__count').textContent).toMatch(
      /Showing \d+ in use — \d+ hidden/
    );
    expect(container.querySelector('.assist-flat__filter').getAttribute('aria-pressed')).toBe(
      'true'
    );
  });

  it('keeps focus on the filter across the redraw', () => {
    // Pressing it rebuilds the whole view; losing focus to the body would strand a keyboard user
    // at the top of the document.
    const { container } = mount(settingsWith(['tts']));
    container
      .querySelector('.assist-flat__filter')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.activeElement).toBe(container.querySelector('.assist-flat__filter'));
  });

  it('explains an empty list instead of showing nothing', () => {
    const { container } = mount(settingsWith([]));
    container
      .querySelector('.assist-flat__filter')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(container.querySelector('.assist-flat__empty').textContent).toMatch(/Show all/);
    expect(container.querySelector('.assist-flat__count').textContent).toMatch(/Nothing in use/);
  });
});

describe('the bar holding still', () => {
  // The bug: pressing the filter changed the count's wording AND the button's wording, and with
  // each box sized to whatever it happened to say, the bar re-laid itself out under the pointer.
  // Each box now carries every wording it can ever show, so its size is fixed by the longest of
  // them and the press changes nothing but which one is visible.

  it('holds space for every wording the count can take', () => {
    const { model, container } = mount(settingsWith(['tts']));
    const box = container.querySelector('.assist-flat__countbox');
    const sizers = [...box.querySelectorAll('.assist-flat__count-sizer')];

    expect(sizers.map(node => node.textContent).sort()).toEqual(
      [...model.summaryVariants()].sort()
    );
    // Reserved silently: a screen reader must hear one line, not four.
    sizers.forEach(node => expect(node.getAttribute('aria-hidden')).toBe('true'));
  });

  it('keeps the live region to the wording actually shown', () => {
    const { model, container } = mount(settingsWith(['tts']));
    expect(container.querySelector('.assist-flat__count').textContent).toBe(model.summary());
  });

  it('holds space for both filter wordings, showing one', () => {
    const { container } = mount(settingsWith(['tts']));
    const wordings = [...container.querySelectorAll('.assist-flat__filter-text')];
    expect(wordings.map(node => node.textContent).sort()).toEqual(['In use only', 'Show all']);

    const visible = wordings.filter(
      node => !node.classList.contains('assist-flat__filter-text--sizer')
    );
    expect(visible.map(node => node.textContent)).toEqual(['In use only']);
    expect(visible[0].hasAttribute('aria-hidden')).toBe(false);
  });

  it('is announced once, however many wordings are drawn', () => {
    const { container } = mount(settingsWith(['tts']));
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(container.querySelector('[role="status"]').className).toBe('assist-flat__count');
  });

  it('has a stylesheet that actually stacks and hides the space-holders', () => {
    // Jest maps the stylesheet to a stub, so every assertion above would pass just as well with a
    // bar that draws all four wordings underneath one another in Chrome. Read the real file: the
    // reservation is a CSS technique, and the markup on its own does not implement it.
    const css = fs
      .readFileSync(path.join(__dirname, '../../../../src/popup/flat/flat-view.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ');
    const rule = selector => {
      const at = css.indexOf(selector);
      expect(at).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };

    // One grid cell for every wording, so the box is sized by the largest of them.
    expect(rule('.assist-flat__countbox, .assist-flat__filter-stack')).toMatch(/display: grid/);
    expect(rule('.assist-flat__countbox > *, .assist-flat__filter-stack > *')).toMatch(
      /grid-area: 1 \/ 1/
    );

    // Hidden, not removed: display:none would reserve nothing, opacity:0 would still be read out.
    const held = rule('.assist-flat__count-sizer, .assist-flat__filter-text--sizer');
    expect(held).toMatch(/visibility: hidden/);
    expect(held).not.toMatch(/display: none|opacity: 0/);
  });

  it('swaps which wording is visible without adding or removing one', () => {
    const { container } = mount(settingsWith(['tts']));
    container
      .querySelector('.assist-flat__filter')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    const wordings = [...container.querySelectorAll('.assist-flat__filter-text')];
    expect(wordings).toHaveLength(2);
    const visible = wordings.filter(
      node => !node.classList.contains('assist-flat__filter-text--sizer')
    );
    expect(visible.map(node => node.textContent)).toEqual(['Show all']);
  });
});

describe('the theme control', () => {
  // theme.js offers two states and no third: 'system' was retired, so there is nothing to follow.
  const themeStub = (current = 'dark') => {
    const chosen = { value: current };
    return {
      choices: [
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ],
      current: () => chosen.value,
      set: value => {
        chosen.value = value;
      },
      chosen,
    };
  };

  const arrow = (container, key) =>
    container
      .querySelector('.assist-flat__theme')
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

  it('is absent unless the popup supplies one', () => {
    const { container } = mount();
    expect(container.querySelector('.assist-flat__theme')).toBeNull();
  });

  it('offers Light and Dark as one choice of two', () => {
    const theme = themeStub();
    const { container } = mount({}, { theme });
    const group = container.querySelector('.assist-flat__theme');
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('Popup theme');
    expect([...group.querySelectorAll('[role="radio"]')].map(b => b.textContent)).toEqual([
      'Light',
      'Dark',
    ]);
  });

  it('marks the current choice, and only that one', () => {
    const { container } = mount({}, { theme: themeStub('dark') });
    expect(container.querySelector('[data-theme-choice="dark"]').getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(
      container.querySelector('[data-theme-choice="light"]').getAttribute('aria-checked')
    ).toBe('false');
  });

  it('keeps one tab stop for the group, as a radiogroup should', () => {
    const { container } = mount({}, { theme: themeStub('light') });
    const stops = [...container.querySelectorAll('[data-theme-choice]')].filter(
      button => button.tabIndex === 0
    );
    expect(stops).toHaveLength(1);
    expect(stops[0].dataset.themeChoice).toBe('light');
  });

  it('reports the choice and moves the marking to it', () => {
    const theme = themeStub('light');
    const { container } = mount({}, { theme });

    container
      .querySelector('[data-theme-choice="dark"]')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(theme.chosen.value).toBe('dark');
    expect(container.querySelector('[data-theme-choice="dark"]').getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(
      container.querySelector('[data-theme-choice="light"]').getAttribute('aria-checked')
    ).toBe('false');
  });

  it('moves and chooses with the arrow keys', () => {
    // The unchosen option is deliberately not tabbable, so without the arrow keys there is no way
    // to reach it from the keyboard at all.
    const theme = themeStub('light');
    const { container } = mount({}, { theme });

    arrow(container, 'ArrowRight');
    expect(theme.chosen.value).toBe('dark');
    expect(container.querySelector('[data-theme-choice="dark"]').tabIndex).toBe(0);
    expect(container.querySelector('[data-theme-choice="light"]').tabIndex).toBe(-1);

    arrow(container, 'ArrowLeft');
    expect(theme.chosen.value).toBe('light');
  });

  it('wraps around the two options rather than stopping at the end', () => {
    const theme = themeStub('dark');
    const { container } = mount({}, { theme });
    arrow(container, 'ArrowDown');
    expect(theme.chosen.value).toBe('light');
  });

  it('answers to Enter, not only to the mouse', () => {
    const theme = themeStub('dark');
    const { container } = mount({}, { theme });
    container
      .querySelector('[data-theme-choice="light"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(theme.chosen.value).toBe('light');
  });
});

describe('groups', () => {
  it('draws a real heading for each group', () => {
    const { container } = mount();
    const headings = [...container.querySelectorAll('h2.assist-flat__group')];
    expect(headings.map(h => h.textContent)).toEqual([
      'Reading',
      'Writing',
      'Seeing',
      'Focus',
      'Study',
    ]);
  });

  it('offers a jump only for groups that have something in them', () => {
    const { container } = mount(settingsWith(['pomodoro']));
    container
      .querySelector('.assist-flat__filter')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const jumps = [...container.querySelectorAll('.assist-flat__jump-btn')].map(b => b.textContent);
    expect(jumps).toEqual(['Focus']);
  });

  it('labels the jump strip as a group of controls', () => {
    const { container } = mount();
    const strip = container.querySelector('.assist-flat__jump');
    expect(strip.getAttribute('role')).toBe('group');
    expect(strip.getAttribute('aria-label')).toBe('Jump to a group');
  });
});

describe('rows', () => {
  it('gives every support a switch that announces its state', () => {
    const { container } = mount(settingsWith(['tts']));
    const input = container.querySelector('#flat-tts');
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.getAttribute('aria-checked')).toBe('true');
    expect(input.getAttribute('aria-label')).toBe('Read Aloud');
  });

  it('reports a switch change to the caller', () => {
    const changes = [];
    const { container } = mount(settingsWith([]), {
      onToggleTool: (tool, on) => changes.push([tool.id, on]),
    });
    const input = container.querySelector('#flat-tts');
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    expect(changes).toEqual([['tts', true]]);
  });

  it('says in words when a support needs another one first', () => {
    // Greying the switch out would tell a screen reader nothing and a sighted student nothing
    // about what to do next.
    const { container } = mount(settingsWith(['highlight']));
    const row = container.querySelector('[data-tool="highlight"]');
    expect(row.querySelector('.assist-flat__needs').textContent).toBe('Needs Read Aloud');
    expect(container.querySelector('#flat-highlight').getAttribute('aria-describedby')).toBe(
      'flat-highlight-needs'
    );
    expect(container.querySelector('#flat-highlight-needs')).not.toBeNull();
  });

  it('says Beta in words on a support that declares it, and nothing on one that does not', () => {
    const { container } = mount();

    const beta = container.querySelector('[data-tool="mindmap"] .assist-flat__beta');
    expect(beta.textContent).toBe('Beta');
    // Beside the name, not inside it: the name is the support's name and nothing else.
    expect(container.querySelector('[data-tool="mindmap"] .assist-flat__name').textContent).toBe(
      'Mind Map'
    );
    expect(container.querySelector('[data-tool="tts"] .assist-flat__beta')).toBeNull();
  });

  it('does not let the Beta mark change what the support can do', () => {
    // Presentation only. The row keeps its switch, its settings and its buttons.
    const { container } = mount(settingsWith(['mindmap']));
    const row = container.querySelector('[data-tool="mindmap"]');
    expect(row.querySelector('input[type="checkbox"]').disabled).toBe(false);
    expect(container.querySelector('[data-settings-for="mindmap"]')).not.toBeNull();
  });

  it('marks Beta in a chip the stylesheet can see against both popup themes', () => {
    // Jest stubs the stylesheet, so the markup alone would pass with an invisible chip.
    const css = fs
      .readFileSync(path.join(__dirname, '../../../../src/popup/flat/flat-view.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ');
    const rule = selector => {
      const at = css.indexOf(`${selector} {`);
      expect(at).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };

    // Both colours come from the view's own tokens, which each theme redefines.
    const chip = rule('.assist-flat__beta');
    expect(chip).toMatch(/color: var\(--flat-text-quiet\)/);
    expect(chip).toMatch(/border: 1px solid var\(--flat-line\)/);
    // On the name's line rather than under it.
    expect(rule('.assist-flat__nameline')).toMatch(/display: flex/);
  });

  it('gives an action-only support its button instead of a switch', () => {
    const { container } = mount();
    const row = container.querySelector('[data-tool="translation"]');
    expect(row.querySelector('input[type="checkbox"]')).toBeNull();
    expect(row.querySelector('button').textContent).toBe('Translate Page');
  });
});

describe('settings under a row', () => {
  it('shows a switched-on support its settings, and a switched-off one none', () => {
    const { container } = mount(settingsWith(['tts']));
    const rows = [...container.querySelectorAll('.assist-flat__row, .assist-flat__settings')];
    const ttsIndex = rows.findIndex(node => node.dataset && node.dataset.tool === 'tts');

    // Directly under its own row, not collected elsewhere.
    expect(rows[ttsIndex + 1].className).toContain('assist-flat__settings');
    expect(container.querySelector('[data-tool="word-by-word"]')).not.toBeNull();
    expect(rows.filter(node => node.className.includes('settings')).length).toBeGreaterThan(0);
  });

  it('names every control with its tool', () => {
    const { container } = mount(settingsWith(['tts']));
    const speed = container.querySelector('#flat-rate-slider');
    expect(speed.getAttribute('aria-label')).toBe('Read Aloud — Speed');
  });

  it('reports a control change with the tool and control it belongs to', () => {
    const changes = [];
    const { container } = mount(settingsWith(['tts']), {
      onControlChange: (tool, control, value) => changes.push([tool.id, control.id, value]),
    });
    const speed = container.querySelector('#flat-rate-slider');
    speed.value = '1.5';
    speed.dispatchEvent(new Event('input'));
    expect(changes).toEqual([['tts', 'rate-slider', 1.5]]);
  });

  it('offers a switched-on support its actions', () => {
    const invoked = [];
    const { container } = mount(settingsWith(['tts']), {
      onAction: (tool, action) => invoked.push([tool.id, action.id]),
    });
    const button = container.querySelector('#flat-btn-read-page');
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(invoked).toEqual([['tts', 'btn-read-page']]);
  });

  it('leaves the Advanced Options controls out of the popup surface', () => {
    // Annotations' six settings are drawn by the modal, not here; showing them twice would give a
    // student two places to change one thing.
    const { container } = mount(settingsWith(['annotations']));
    expect(container.querySelector('#flat-annotations-auto-save')).toBeNull();
  });
});

describe('lifecycle', () => {
  it('gives the container back on destroy', () => {
    const { view, container } = mount();
    view.destroy();
    expect(container.textContent).toBe('');
    expect(container.classList.contains('assist-flat')).toBe(false);
  });
});

describe('the bar and the jump strip from the keyboard', () => {
  // A native button never emits mousedown from the keyboard — Enter and Space produce a click —
  // so these press the key itself. Wired to mousedown alone, both controls pass every test above
  // and are still dead to a keyboard (WCAG 2.2 SC 2.1.1).
  const pressKey = (el, key) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  it('turns the filter over on Enter', () => {
    const { model, container } = mount();
    pressKey(container.querySelector('.assist-flat__filter'), 'Enter');
    expect(model.isFiltering()).toBe(true);
    expect(container.querySelector('.assist-flat__filter').getAttribute('aria-pressed')).toBe(
      'true'
    );
  });

  it('turns the filter over on Space', () => {
    const { model, container } = mount();
    pressKey(container.querySelector('.assist-flat__filter'), ' ');
    expect(model.isFiltering()).toBe(true);
  });

  it('jumps to a group on Enter', () => {
    const { container } = mount(settingsWith(['pomodoro']));
    const jump = container.querySelector('.assist-flat__jump-btn');
    const heading = container.querySelector(`[data-group="${jump.textContent}"]`);
    heading.scrollIntoView = jest.fn();
    pressKey(jump, 'Enter');
    expect(heading.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(heading);
  });
});
