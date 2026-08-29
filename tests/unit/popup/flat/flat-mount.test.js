/**
 * @jest-environment jsdom
 *
 * Tests for mounting Flat over the real popup markup.
 *
 * These load popup.html itself rather than a fixture, because the whole design rests on Flat
 * reaching the controls that are actually there: it sets their value and fires the event their
 * existing handler listens for, so the handler does the storing and the telling-the-content-script.
 * A test against a hand-built fixture would prove nothing about that.
 */

import fs from 'fs';
import path from 'path';

import {
  mountFlat,
  proxySwitch,
  proxyControl,
  proxyAction,
} from '../../../../src/popup/flat/flat-mount.js';
import { toolById } from '../../../../src/popup/registry/tool-registry.js';

const POPUP_HTML = fs.readFileSync(
  path.join(__dirname, '../../../../src/popup/popup.html'),
  'utf8'
);

/** The popup's own markup, and a container for Flat beside it. */
function setup() {
  document.body.innerHTML = POPUP_HTML.slice(POPUP_HTML.indexOf('<div class="popup-container">'));
  const controlsRoot = document.querySelector('.popup-main');
  const container = document.createElement('div');
  document.body.appendChild(container);
  return { controlsRoot, container };
}

beforeEach(() => {
  window.matchMedia =
    window.matchMedia ||
    (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

describe('the popup markup this depends on', () => {
  it('contains the controls the registry names', () => {
    const { controlsRoot } = setup();
    expect(controlsRoot).not.toBeNull();
    expect(controlsRoot.querySelector('#tts-enabled')).not.toBeNull();
    expect(controlsRoot.querySelector('#rate-slider')).not.toBeNull();
  });
});

describe('proxySwitch', () => {
  it('flips the real checkbox and tells its handler', () => {
    const { controlsRoot } = setup();
    const real = controlsRoot.querySelector('#tts-enabled');
    const heard = [];
    real.addEventListener('change', () => heard.push(real.checked));

    expect(proxySwitch(controlsRoot, 'tts-enabled', true)).toBe(true);
    expect(real.checked).toBe(true);
    expect(heard).toEqual([true]);
  });

  it('stays quiet when the control is already in that state', () => {
    // Firing anyway would make the popup save and message the tab for a change that did not happen.
    const { controlsRoot } = setup();
    const real = controlsRoot.querySelector('#tts-enabled');
    real.checked = true;
    const heard = [];
    real.addEventListener('change', () => heard.push(1));

    proxySwitch(controlsRoot, 'tts-enabled', true);
    expect(heard).toEqual([]);
  });

  it('reports honestly when the control is not there', () => {
    const { controlsRoot } = setup();
    expect(proxySwitch(controlsRoot, 'no-such-control', true)).toBe(false);
  });
});

describe('proxyControl', () => {
  it('drives a slider on input, which is what its handler listens for', () => {
    const { controlsRoot } = setup();
    const control = toolById('tts').controls.find(c => c.id === 'rate-slider');
    const real = controlsRoot.querySelector('#rate-slider');
    const heard = [];
    real.addEventListener('input', () => heard.push(real.value));

    proxyControl(controlsRoot, control, 1.5);
    expect(real.value).toBe('1.5');
    expect(heard).toEqual(['1.5']);
  });

  it('scales a value back into the units the real slider uses', () => {
    // Letter spacing is stored in em and the slider works in whole percent points.
    const { controlsRoot } = setup();
    const control = toolById('text-customization').controls.find(
      c => c.id === 'text-letter-spacing'
    );
    proxyControl(controlsRoot, control, 0.2);
    expect(controlsRoot.querySelector('#text-letter-spacing').value).toBe('20');
  });

  it('drives a select on change', () => {
    const { controlsRoot } = setup();
    const control = toolById('tts').controls.find(c => c.id === 'reading-scope');
    const real = controlsRoot.querySelector('#reading-scope');
    const heard = [];
    real.addEventListener('change', () => heard.push(real.value));

    proxyControl(controlsRoot, control, 'page');
    expect(real.value).toBe('page');
    expect(heard).toEqual(['page']);
  });

  it('checks the radio the student chose, flags and all', () => {
    const { controlsRoot } = setup();
    const bionic = toolById('dyslexia-mode').controls.find(c => c.id === 'dyslexia-bionic');
    const real = controlsRoot.querySelector('#dyslexia-bionic');
    const heard = [];
    real.addEventListener('change', () => heard.push(real.checked));

    proxyControl(controlsRoot, bionic, {
      syllableHighlighting: false,
      grammarColors: false,
      bionicReading: true,
    });
    expect(real.checked).toBe(true);
    expect(heard).toEqual([true]);
  });

  it('presses only the chips whose state has to change', () => {
    const { controlsRoot } = setup();
    const chips = toolById('stt').controls.find(c => c.type === 'chips');
    const medical = controlsRoot.querySelector('#vocab-preset-medical');
    const stem = controlsRoot.querySelector('#vocab-preset-stem');
    medical.setAttribute('aria-pressed', 'true');
    stem.setAttribute('aria-pressed', 'false');

    const pressed = [];
    [medical, stem].forEach(chip =>
      chip.addEventListener('mousedown', () => pressed.push(chip.id))
    );

    proxyControl(controlsRoot, chips, ['medical', 'stem']);
    expect(pressed).toEqual(['vocab-preset-stem']);
  });
});

describe('proxyAction', () => {
  it('presses the real button the way its handler listens', () => {
    const { controlsRoot } = setup();
    const real = controlsRoot.querySelector('#btn-read-page');
    const pressed = [];
    real.addEventListener('mousedown', () => pressed.push(1));

    expect(proxyAction(controlsRoot, { id: 'btn-read-page' })).toBe(true);
    expect(pressed).toEqual([1]);
  });
});

describe('mountFlat', () => {
  it('draws the whole registry over the real popup', () => {
    const { controlsRoot, container } = setup();
    mountFlat({ controlsRoot, container, getSettings: () => ({}) });
    expect(container.querySelectorAll('.assist-flat__row').length).toBeGreaterThan(20);
  });

  it('switching a support on in Flat flips the accordion control', () => {
    const { controlsRoot, container } = setup();
    mountFlat({ controlsRoot, container, getSettings: () => ({}) });

    const flatSwitch = container.querySelector('#flat-tts');
    flatSwitch.checked = true;
    flatSwitch.dispatchEvent(new Event('change'));

    expect(controlsRoot.querySelector('#tts-enabled').checked).toBe(true);
  });

  it('reads a control value from the live element rather than a stale copy', () => {
    const { controlsRoot, container } = setup();
    controlsRoot.querySelector('#tts-enabled').checked = true;
    controlsRoot.querySelector('#rate-slider').value = '1.8';

    mountFlat({
      controlsRoot,
      container,
      getSettings: () => ({ tts: { enabled: true } }),
    });

    expect(container.querySelector('#rate-slider').value).toBe('1.8');
  });

  it('leaves the switch the student just touched exactly where it was', () => {
    // Redrawing would replace it under their finger and drop focus to the top of the popup.
    const { controlsRoot, container } = setup();
    mountFlat({ controlsRoot, container, getSettings: () => ({}) });

    const flatSwitch = container.querySelector('#flat-tts');
    flatSwitch.focus();
    flatSwitch.checked = true;
    flatSwitch.dispatchEvent(new Event('change'));

    expect(container.querySelector('#flat-tts')).toBe(flatSwitch);
    expect(document.activeElement).toBe(flatSwitch);
  });

  it('reveals a support’s settings under its row when it is switched on', () => {
    const { controlsRoot, container } = setup();
    mountFlat({ controlsRoot, container, getSettings: () => ({ tts: { enabled: false } }) });
    expect(container.querySelector('[data-settings-for="tts"]')).toBeNull();

    const flatSwitch = container.querySelector('#flat-tts');
    flatSwitch.checked = true;
    flatSwitch.dispatchEvent(new Event('change'));

    expect(container.querySelector('[data-settings-for="tts"]')).not.toBeNull();
  });

  it('updates a support that was waiting on the one just switched', () => {
    const { controlsRoot, container } = setup();
    mountFlat({
      controlsRoot,
      container,
      getSettings: () => ({ tts: { enabled: false, highlightEnabled: true } }),
    });
    expect(container.querySelector('#flat-highlight-needs')).not.toBeNull();

    // Switching Read Aloud on makes Highlight While Reading usable, so its row must stop saying
    // it is waiting.
    const flatSwitch = container.querySelector('#flat-tts');
    flatSwitch.checked = true;
    flatSwitch.dispatchEvent(new Event('change'));

    expect(container.querySelector('#flat-highlight-needs')).toBeNull();
  });

  it('gives the container back on destroy, leaving the popup untouched', () => {
    const { controlsRoot, container } = setup();
    const flat = mountFlat({ controlsRoot, container, getSettings: () => ({}) });
    flat.destroy();
    expect(container.textContent).toBe('');
    expect(controlsRoot.querySelector('#tts-enabled')).not.toBeNull();
  });
});
