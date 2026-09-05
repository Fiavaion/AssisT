/**
 * @jest-environment jsdom
 *
 * The keyboard map is the whole product on this page, so the list of keys has to be reachable from
 * the keyboard itself and has to hand focus back where it came from.
 */

import { mountShortcutsDialog } from '../../../../src/pages/mind-map/shortcuts-dialog.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(value) {
    this.open = false;
    this.returnValue = value === undefined ? '' : value;
    this.dispatchEvent(new Event('close'));
  };
});

let host;
let dialog;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dialog = mountShortcutsDialog(host);
});

afterEach(() => {
  dialog.destroy();
  host.remove();
  document.body.innerHTML = '';
});

const element = () => host.querySelector('dialog');

it('lists the keys the page actually binds', () => {
  const text = element().textContent;

  for (const key of ['Ctrl+Z', 'Ctrl+S', 'F2', 'Alt+Up', 'Shift+Enter', 'Escape']) {
    expect(text).toContain(key);
  }
});

it('is closed until it is asked for', () => {
  expect(element().open).toBe(false);
  expect(dialog.isOpen()).toBe(false);

  dialog.open();

  expect(element().open).toBe(true);
  expect(dialog.isOpen()).toBe(true);
});

it('gives focus back to whatever opened it', () => {
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();

  dialog.open();
  element().dispatchEvent(new Event('close'));

  expect(document.activeElement).toBe(opener);
});

it('closes from its own button', () => {
  dialog.open();

  element()
    .querySelector('[data-action="close"]')
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

  expect(element().open).toBe(false);
});

it('closes from the keyboard, which is the only way half its readers can reach it', () => {
  dialog.open();
  const close = element().querySelector('[data-action="close"]');

  close.focus();
  close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

  expect(element().open).toBe(false);
});

it('is titled, so a screen reader names the window', () => {
  const labelledBy = element().getAttribute('aria-labelledby');

  expect(element().querySelector(`#${labelledBy}`).textContent).toMatch(/shortcut/i);
});

it('empties the host on destroy', () => {
  dialog.destroy();

  expect(host.innerHTML).toBe('');
});
