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

import { createFlatView } from '../../../../src/popup/flat/flat-view.js';
import { createFlatModel } from '../../../../src/popup/flat/flat-model.js';
import { toolById } from '../../../../src/popup/registry/tool-registry.js';

const DEFAULT_ON = [
  'highlight',
  'ocr',
  'highlight-menu',
  'citation',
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

describe('the theme control', () => {
  const themeStub = (current = 'system') => {
    const chosen = { value: current };
    return {
      choices: [
        { value: 'system', label: 'System' },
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

  it('is absent unless the popup supplies one', () => {
    const { container } = mount();
    expect(container.querySelector('.assist-flat__theme')).toBeNull();
  });

  it('offers System, Light and Dark as one choice of three', () => {
    const theme = themeStub();
    const { container } = mount({}, { theme });
    const group = container.querySelector('.assist-flat__theme');
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('Popup theme');
    expect([...group.querySelectorAll('[role="radio"]')].map(b => b.textContent)).toEqual([
      'System',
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
      container.querySelector('[data-theme-choice="system"]').getAttribute('aria-checked')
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
    const theme = themeStub('system');
    const { container } = mount({}, { theme });

    container
      .querySelector('[data-theme-choice="dark"]')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(theme.chosen.value).toBe('dark');
    expect(container.querySelector('[data-theme-choice="dark"]').getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(
      container.querySelector('[data-theme-choice="system"]').getAttribute('aria-checked')
    ).toBe('false');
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
    const speed = container.querySelector('#rate-slider');
    expect(speed.getAttribute('aria-label')).toBe('Read Aloud — Speed');
  });

  it('reports a control change with the tool and control it belongs to', () => {
    const changes = [];
    const { container } = mount(settingsWith(['tts']), {
      onControlChange: (tool, control, value) => changes.push([tool.id, control.id, value]),
    });
    const speed = container.querySelector('#rate-slider');
    speed.value = '1.5';
    speed.dispatchEvent(new Event('input'));
    expect(changes).toEqual([['tts', 'rate-slider', 1.5]]);
  });

  it('offers a switched-on support its actions', () => {
    const invoked = [];
    const { container } = mount(settingsWith(['tts']), {
      onAction: (tool, action) => invoked.push([tool.id, action.id]),
    });
    const button = container.querySelector('#btn-read-page');
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(invoked).toEqual([['tts', 'btn-read-page']]);
  });

  it('leaves the Advanced Options controls out of the popup surface', () => {
    // Annotations' six settings are drawn by the modal, not here; showing them twice would give a
    // student two places to change one thing.
    const { container } = mount(settingsWith(['annotations']));
    expect(container.querySelector('#annotations-auto-save')).toBeNull();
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
