/**
 * @jest-environment jsdom
 *
 * The shared focus trap, tested on its own.
 *
 * Every modal dialog in the product goes through this helper, and the containment it claimed
 * did not hold: it only swallowed Tab when the active element WAS the first or the last
 * focusable. The moment the focused control was re-rendered away, focus sat on <body>, matched
 * neither end, and the next Tab walked out onto the page behind the dialog (SC 2.1.2).
 */

import { trapFocus } from '../../../src/utils/focus-trap.js';

/**
 * jsdom has no layout, so `offsetParent` is always null and the helper's visibility filter
 * would discard every candidate but the active element — which is exactly what made the
 * panel-level test vacuous. Report layout the way a browser would instead.
 */
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return this.isConnected && this.style.display !== 'none' ? document.body : null;
    },
  });
});

/** trapFocus moves focus in on the next macrotask. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** @param {EventTarget} target @param {boolean} [shiftKey] */
function pressTab(target, shiftKey = false) {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe('trapFocus', () => {
  let outside;
  let dialog;
  let release;

  beforeEach(async () => {
    outside = document.createElement('button');
    outside.id = 'outside';
    document.body.appendChild(outside);

    dialog = document.createElement('div');
    dialog.innerHTML = `
      <button id="first">First</button>
      <input id="middle" type="text">
      <button id="last">Last</button>
    `;
    document.body.appendChild(dialog);

    release = trapFocus(dialog);
    await settle();
  });

  afterEach(() => {
    release();
    dialog.remove();
    outside.remove();
  });

  const el = id => document.getElementById(id);

  test('Tab from the last focusable wraps to the first', () => {
    el('last').focus();

    expect(pressTab(el('last')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el('first'));
  });

  test('Shift+Tab from the first focusable wraps to the last', () => {
    el('first').focus();

    expect(pressTab(el('first'), true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el('last'));
  });

  test('Tab from inside the dialog is left to the browser', () => {
    el('first').focus();

    expect(pressTab(el('first')).defaultPrevented).toBe(false);
  });

  test('Tab pulls focus back in when the focused control has been re-rendered away', () => {
    el('middle').focus();
    el('middle').remove(); // a re-render: focus falls to <body>
    expect(document.activeElement).toBe(document.body);

    const event = pressTab(document.activeElement);

    expect(event.defaultPrevented).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(el('first'));
  });

  test('Shift+Tab pulls focus back in from outside the dialog as well', () => {
    outside.focus();

    const event = pressTab(outside, true);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el('last'));
  });

  test('Tab pulls focus back in from a control on the page behind the dialog', () => {
    outside.focus();

    expect(pressTab(outside).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el('first'));
  });

  test('release stops trapping', () => {
    release();
    outside.focus();

    expect(pressTab(outside).defaultPrevented).toBe(false);
  });
});
