/**
 * @jest-environment jsdom
 *
 * SC 2.5.7 Dragging Movements: a floating panel that can be moved by dragging its header can also
 * be moved with the arrow keys. Pointer drag keeps working, and the arrows are not taken from the
 * controls inside the header.
 */

import { makeDraggablePanel } from '../../../src/utils/draggable-panel.js';

const VIEW_W = 1000;
const VIEW_H = 800;
const PANEL_W = 300;
const PANEL_H = 200;

let panel;
let header;
let select;
let closeButton;
let stop;

function mountPanel(options = {}) {
  document.body.innerHTML = `
    <div id="panel" style="position:fixed;top:80px;right:20px">
      <div id="header">
        <span>Title</span>
        <div class="controls">
          <select aria-label="Level"><option>a</option><option>b</option></select>
          <button class="close" type="button">x</button>
        </div>
      </div>
    </div>`;
  panel = document.getElementById('panel');
  header = document.getElementById('header');
  select = header.querySelector('select');
  closeButton = header.querySelector('.close');
  Object.defineProperty(panel, 'offsetWidth', { configurable: true, value: PANEL_W });
  Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: PANEL_H });
  // jsdom has no layout: the panel's box is whatever its inline left/top say, else the start box.
  panel.getBoundingClientRect = () => {
    const left = parseFloat(panel.style.left);
    const top = parseFloat(panel.style.top);
    return {
      left: Number.isNaN(left) ? 600 : left,
      top: Number.isNaN(top) ? 80 : top,
      width: PANEL_W,
      height: PANEL_H,
    };
  };
  stop = makeDraggablePanel(panel, header, {
    label: 'Summary',
    ignoreSelector: '.controls',
    ...options,
  });
}

function press(target, init) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  window.innerWidth = VIEW_W;
  window.innerHeight = VIEW_H;
});

afterEach(() => {
  stop?.();
  document.body.innerHTML = '';
});

describe('the handle', () => {
  it('is focusable and says it can be moved with the arrow keys', () => {
    mountPanel();
    expect(header.getAttribute('tabindex')).toBe('0');
    expect(header.getAttribute('role')).toBe('group');
    const name = header.getAttribute('aria-label');
    expect(name).toMatch(/Summary/);
    expect(name).toMatch(/arrow keys/i);
  });

  it('gives the attributes back when it is torn down', () => {
    mountPanel();
    stop();
    expect(header.hasAttribute('tabindex')).toBe(false);
    expect(header.hasAttribute('aria-label')).toBe(false);
    press(header, { key: 'ArrowLeft' });
    expect(panel.style.left).toBe('');
  });
});

describe('moving with the arrow keys', () => {
  it('moves by a small step per arrow and takes the key', () => {
    mountPanel();
    expect(press(header, { key: 'ArrowLeft' }).defaultPrevented).toBe(true);
    expect(panel.style.left).toBe('590px');
    expect(panel.style.top).toBe('80px');
    press(header, { key: 'ArrowDown' });
    expect(panel.style.top).toBe('90px');
    press(header, { key: 'ArrowRight' });
    expect(panel.style.left).toBe('600px');
    press(header, { key: 'ArrowUp' });
    expect(panel.style.top).toBe('80px');
  });

  it('moves further with Shift held', () => {
    mountPanel();
    press(header, { key: 'ArrowLeft', shiftKey: true });
    expect(panel.style.left).toBe('550px');
  });

  it('keeps the panel inside the viewport on every side', () => {
    mountPanel();
    for (let i = 0; i < 40; i++) {
      press(header, { key: 'ArrowLeft', shiftKey: true });
      press(header, { key: 'ArrowUp', shiftKey: true });
    }
    expect(panel.style.left).toBe('0px');
    expect(panel.style.top).toBe('0px');
    for (let i = 0; i < 40; i++) {
      press(header, { key: 'ArrowRight', shiftKey: true });
      press(header, { key: 'ArrowDown', shiftKey: true });
    }
    expect(panel.style.left).toBe(`${VIEW_W - PANEL_W}px`);
    expect(panel.style.top).toBe(`${VIEW_H - PANEL_H}px`);
  });

  it('leaves arrows with Ctrl, Alt or Meta held to the browser and the page', () => {
    mountPanel();
    for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
      const event = press(header, { key: 'ArrowLeft', [mod]: true });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(panel.style.left).toBe('');
  });

  it('does not take the arrows from a control inside the header', () => {
    mountPanel();
    const event = press(select, { key: 'ArrowDown' });
    expect(event.defaultPrevented).toBe(false);
    expect(panel.style.left).toBe('');
  });

  it('does not take Enter or Space from the handle or the buttons in it', () => {
    mountPanel();
    for (const target of [header, closeButton]) {
      expect(press(target, { key: 'Enter' }).defaultPrevented).toBe(false);
      expect(press(target, { key: ' ' }).defaultPrevented).toBe(false);
    }
  });

  it('runs onBeforeMove before it positions, so a caller can drop its own anchor class', () => {
    const onBeforeMove = jest.fn(() => {
      expect(panel.style.left).toBe('');
    });
    mountPanel({ onBeforeMove });
    press(header, { key: 'ArrowLeft' });
    expect(onBeforeMove).toHaveBeenCalledTimes(1);
  });

  it('does nothing while canMove says no', () => {
    mountPanel({ canMove: () => false });
    const event = press(header, { key: 'ArrowLeft' });
    expect(event.defaultPrevented).toBe(false);
    expect(panel.style.left).toBe('');
  });
});

describe('pointer drag', () => {
  const mouse = (target, type, x, y) =>
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
    );

  it('still follows the pointer and stops on release', () => {
    mountPanel({ draggingClass: 'dragging' });
    mouse(header, 'mousedown', 650, 90);
    expect(panel.classList.contains('dragging')).toBe(true);
    mouse(document, 'mousemove', 630, 110);
    expect(panel.style.left).toBe('580px');
    expect(panel.style.top).toBe('100px');
    mouse(document, 'mouseup', 630, 110);
    expect(panel.classList.contains('dragging')).toBe(false);
    mouse(document, 'mousemove', 100, 100);
    expect(panel.style.left).toBe('580px');
  });

  it('does not start a drag from a control in the header', () => {
    mountPanel();
    mouse(closeButton, 'mousedown', 650, 90);
    mouse(document, 'mousemove', 100, 100);
    expect(panel.style.left).toBe('');
  });

  it('removes its document listeners when torn down mid-drag', () => {
    mountPanel();
    mouse(header, 'mousedown', 650, 90);
    stop();
    mouse(document, 'mousemove', 100, 100);
    expect(panel.style.left).toBe('');
  });
});
