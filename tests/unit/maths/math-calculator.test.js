/**
 * Unit tests (jsdom) for the on-page calculator + scratchpad overlay.
 *
 * Focus: idempotent mount/unmount, chip open/close, keyboard entry into the live-region display,
 * Escape behaviour, roving-tabindex keypad navigation, debounced scratchpad persistence, and copy.
 *
 * Note: interactive buttons are wired with attachAccessibleHandler, which listens on `click`
 * (and Enter/Space `keydown`); a bare `mousedown` does nothing. Tests dispatch `click` to activate.
 */

import {
  mountMathCalculator,
  unmountMathCalculator,
  isMathCalculatorMounted,
  SCRATCHPAD_STORAGE_KEY,
} from '../../../src/features/maths/math-calculator.js';

function press(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function keydown(target, key) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function q(sel) {
  return document.querySelector(sel);
}

function keyByLabel(label) {
  return Array.from(document.querySelectorAll('.assist-mathcalc__key')).find(
    b => b.getAttribute('aria-label') === label
  );
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => {
  unmountMathCalculator();
  document.body.innerHTML = '';
  // Remove any stray injected style so re-mount re-injects cleanly.
  const style = document.getElementById('assist-mathcalc-styles');
  if (style) {
    style.remove();
  }
});

describe('mount / unmount lifecycle', () => {
  it('mounts a chip in the dock and reports mounted', () => {
    mountMathCalculator();
    expect(isMathCalculatorMounted()).toBe(true);
    const chip = q('#assist-mathcalc-chip');
    expect(chip).not.toBeNull();
    expect(chip.tagName).toBe('BUTTON');
    expect(chip.getAttribute('aria-label')).toBe('Maths tools');
    expect(q('#assist-companion-dock-chips').contains(chip)).toBe(true);
    // The dock owns placement: the chip places nothing itself.
    expect(chip.style.position).toBe('');
  });

  it('shows a visible word label, not an icon alone, inside its accessible name', () => {
    mountMathCalculator();
    const chip = q('#assist-mathcalc-chip');
    expect(chip.textContent).toMatch(/Maths/);
    // SC 2.5.3: the visible label is part of the name speech users say.
    expect(chip.getAttribute('aria-label')).toContain('Maths');
  });

  it('is idempotent — a second mount does not duplicate DOM', () => {
    mountMathCalculator();
    mountMathCalculator();
    expect(document.querySelectorAll('#assist-mathcalc-chip').length).toBe(1);
    expect(document.querySelectorAll('#assist-mathcalc-root').length).toBe(1);
  });

  it('unmounts, removes DOM, and is idempotent', () => {
    mountMathCalculator();
    unmountMathCalculator();
    expect(isMathCalculatorMounted()).toBe(false);
    expect(q('#assist-mathcalc-chip')).toBeNull();
    expect(q('#assist-mathcalc-root')).toBeNull();
    // The chip was the only one docked, so the dock goes with it.
    expect(q('#assist-companion-dock')).toBeNull();
    expect(() => unmountMathCalculator()).not.toThrow();
  });

  it('opens a NON-modal dialog (no aria-modal)', () => {
    mountMathCalculator();
    const panel = q('.assist-mathcalc__panel');
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-label')).toBe('Calculator and scratchpad');
    expect(panel.hasAttribute('aria-modal')).toBe(false);
  });
});

describe('chip open / close', () => {
  it('opens the panel on chip activation and sets aria-expanded', () => {
    mountMathCalculator();
    const chip = q('#assist-mathcalc-chip');
    const panel = q('.assist-mathcalc__panel');
    expect(panel.hidden).toBe(true);
    press(chip);
    expect(panel.hidden).toBe(false);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
  });

  it('toggles closed on a second chip activation', () => {
    mountMathCalculator();
    const chip = q('#assist-mathcalc-chip');
    const panel = q('.assist-mathcalc__panel');
    press(chip);
    press(chip);
    expect(panel.hidden).toBe(true);
    expect(chip.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens on the left edge, above the dock, when the dock is on the left', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    expect(panel.style.left).toBe('16px');
    expect(panel.style.right).toBe('');
  });

  it('follows a dock that has moved to the right edge', () => {
    mountMathCalculator();
    const dock = q('#assist-companion-dock');
    dock.style.left = '';
    dock.style.right = '16px';
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    expect(panel.style.right).toBe('16px');
    expect(panel.style.left).toBe('');
  });

  it('folds another chip panel when it opens, and folds when another opens', async () => {
    const { chipPanelOpened } = await import('../../../src/features/companion/chip-dock.js');
    mountMathCalculator();
    const foldOther = jest.fn();
    chipPanelOpened('text-stats', foldOther);
    const chip = q('#assist-mathcalc-chip');
    press(chip);
    expect(foldOther).toHaveBeenCalledTimes(1);

    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    chipPanelOpened('text-stats', jest.fn());
    expect(q('.assist-mathcalc__panel').hidden).toBe(true);
    // Folded for another panel: the keyboard stays where the other one put it.
    expect(document.activeElement).toBe(elsewhere);
  });

  it('display starts at 0 and has a polite live region', () => {
    mountMathCalculator();
    const display = q('.assist-mathcalc__display');
    expect(display.getAttribute('role')).toBe('status');
    expect(display.getAttribute('aria-live')).toBe('polite');
    expect(display.textContent).toBe('0');
  });
});

describe('on-screen keypad', () => {
  it('builds an expression and evaluates it into the display', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    press(keyByLabel('2'));
    press(keyByLabel('Plus'));
    press(keyByLabel('3'));
    press(keyByLabel('Equals'));
    expect(q('.assist-mathcalc__display').textContent).toBe('5');
  });

  it('Clear resets the entry', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    press(keyByLabel('9'));
    press(keyByLabel('Clear'));
    expect(q('.assist-mathcalc__display').textContent).toBe('0');
  });

  it('shows a friendly error, not a throw, on divide by zero', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    press(keyByLabel('5'));
    press(keyByLabel('Divide'));
    press(keyByLabel('0'));
    press(keyByLabel('Equals'));
    expect(q('.assist-mathcalc__display').textContent).toMatch(/divide by zero/i);
  });
});

describe('roving tabindex keypad', () => {
  it('has exactly one key in the tab order initially', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const inTab = Array.from(document.querySelectorAll('.assist-mathcalc__key')).filter(
      b => b.tabIndex === 0
    );
    expect(inTab.length).toBe(1);
  });

  it('ArrowRight moves the roving focus to the next key', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const first = keyByLabel('Clear'); // index 0
    first.focus();
    keydown(first, 'ArrowRight');
    const inTab = Array.from(document.querySelectorAll('.assist-mathcalc__key')).filter(
      b => b.tabIndex === 0
    );
    expect(inTab.length).toBe(1);
    expect(inTab[0].getAttribute('aria-label')).toBe('Open bracket'); // index 1
  });

  it('ArrowDown moves down a row (Clear → 7)', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const first = keyByLabel('Clear');
    first.focus();
    keydown(first, 'ArrowDown');
    const inTab = document.querySelector('.assist-mathcalc__key[tabindex="0"]');
    expect(inTab.getAttribute('aria-label')).toBe('7');
  });
});

describe('physical keyboard input', () => {
  it('evaluates a typed expression into the display', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    keydown(panel, '7');
    keydown(panel, '*');
    keydown(panel, '6');
    keydown(panel, 'Enter');
    expect(q('.assist-mathcalc__display').textContent).toBe('42');
  });

  it('Backspace removes the last character', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    keydown(panel, '1');
    keydown(panel, '2');
    keydown(panel, 'Backspace');
    expect(q('.assist-mathcalc__display').textContent).toBe('1');
  });
});

describe('Escape behaviour', () => {
  it('clears a non-empty entry first, then closes on a second press', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    keydown(panel, '5');
    expect(panel.hidden).toBe(false);
    keydown(panel, 'Escape'); // clears
    expect(q('.assist-mathcalc__display').textContent).toBe('0');
    expect(panel.hidden).toBe(false);
    keydown(panel, 'Escape'); // closes
    expect(panel.hidden).toBe(true);
  });

  it('returns focus to the chip when it closes', () => {
    mountMathCalculator();
    const chip = q('#assist-mathcalc-chip');
    press(chip);
    const panel = q('.assist-mathcalc__panel');
    keydown(panel, 'Escape'); // entry empty → closes
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(chip);
  });

  // On the live Canvas login page the page's own Escape handler moved focus to the body as the
  // calculator cleared its entry, so the second Escape never reached the calculator.
  it('keeps an Escape it uses from reaching the page', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    const pageHeard = jest.fn();
    document.addEventListener('keydown', pageHeard);
    try {
      keydown(panel, '5');
      keydown(panel, 'Escape'); // clears
      keydown(q('.assist-mathcalc__scratch'), 'Escape'); // closes from the scratchpad
      expect(pageHeard.mock.calls.filter(([e]) => e.key === 'Escape')).toHaveLength(0);
    } finally {
      document.removeEventListener('keydown', pageHeard);
    }
  });

  it('closes from within the scratchpad', () => {
    mountMathCalculator();
    press(q('#assist-mathcalc-chip'));
    const panel = q('.assist-mathcalc__panel');
    const scratch = q('.assist-mathcalc__scratch');
    keydown(scratch, 'Escape');
    expect(panel.hidden).toBe(true);
  });
});

describe('scratchpad persistence', () => {
  it('loads a previously stored value on mount', async () => {
    chrome.storage.local.get.mockResolvedValue({ [SCRATCHPAD_STORAGE_KEY]: 'my working notes' });
    mountMathCalculator();
    await flush();
    expect(q('.assist-mathcalc__scratch').value).toBe('my working notes');
  });

  it('saves the scratchpad debounced (500ms) to chrome.storage.local', () => {
    jest.useFakeTimers();
    try {
      mountMathCalculator();
      const scratch = q('.assist-mathcalc__scratch');
      scratch.value = '3 apples + 2';
      scratch.dispatchEvent(new Event('input', { bubbles: true }));
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      jest.advanceTimersByTime(500);
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        [SCRATCHPAD_STORAGE_KEY]: '3 apples + 2',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('degrades gracefully when chrome.storage is absent', () => {
    const savedChrome = global.chrome;
    global.chrome = undefined;
    try {
      expect(() => {
        const handle = mountMathCalculator();
        expect(handle).not.toBeNull();
        const scratch = q('.assist-mathcalc__scratch');
        scratch.value = 'notes';
        scratch.dispatchEvent(new Event('input', { bubbles: true }));
      }).not.toThrow();
    } finally {
      global.chrome = savedChrome;
    }
  });
});

describe('copy result', () => {
  it('writes the display value to the clipboard and announces "Copied"', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    const savedClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    try {
      mountMathCalculator();
      press(q('#assist-mathcalc-chip'));
      press(keyByLabel('8'));
      const copyBtn = q('.assist-mathcalc__btn');
      press(copyBtn);
      await flush();
      expect(writeText).toHaveBeenCalledWith('8');
      expect(q('.assist-mathcalc__sr-only').textContent).toBe('Copied');
    } finally {
      if (savedClipboard) {
        Object.defineProperty(navigator, 'clipboard', {
          value: savedClipboard,
          configurable: true,
        });
      } else {
        delete navigator.clipboard;
      }
    }
  });
});
