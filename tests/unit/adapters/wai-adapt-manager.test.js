/**
 * @jest-environment jsdom
 *
 * Unit tests for src/adapters/wai-adapt-manager.js — WAIAdaptManager class.
 *
 * Regression-locks:
 *  - applyColorScheme 'custom': valid colours written into <style>;
 *    CSS-injection payloads rejected (guard added in recent fix).
 *  - addFocusModeIndicator: idempotent — calling twice creates only ONE indicator.
 *  - removeFocusModeIndicator: removes BOTH #assist-focus-mode-indicator AND
 *    #assist-focus-mode-style (no style accumulation across toggle cycles).
 *  - applyColorScheme 'high-contrast': expected rules applied.
 *  - applyTextSpacing: style tag written with supplied values.
 */

import { WAIAdaptManager } from '../../../src/adapters/wai-adapt-manager.js';
import { DOMAdapter } from '../../../src/adapters/dom-adapter.js';

// ── Shared setup ────────────────────────────────────────────────────────────────

let adapter;
let manager;

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';

  // DOMAdapter.getMainContentArea() falls back to document.body when no known
  // selector matches — that is fine for these tests.
  adapter = new DOMAdapter();
  manager = new WAIAdaptManager(adapter);
});

// ── applyColorScheme — custom mode, CSS-injection guard ─────────────────────────

describe('applyColorScheme() — custom mode', () => {
  test('writes valid hex colours into the injected <style>', () => {
    manager.applyColorScheme({ mode: 'custom', backgroundColor: '#fff', textColor: '#111' });
    const style = document.getElementById('assist-color-scheme');
    expect(style).not.toBeNull();
    expect(style.textContent).toContain('#fff');
    expect(style.textContent).toContain('#111');
  });

  test('writes valid rgb() colours into the injected <style>', () => {
    manager.applyColorScheme({
      mode: 'custom',
      backgroundColor: 'rgb(255, 255, 255)',
      textColor: 'rgb(0, 0, 0)',
    });
    const style = document.getElementById('assist-color-scheme');
    expect(style.textContent).toContain('rgb(255, 255, 255)');
    expect(style.textContent).toContain('rgb(0, 0, 0)');
  });

  test('writes valid named colour (single word) into the <style>', () => {
    manager.applyColorScheme({ mode: 'custom', backgroundColor: 'white', textColor: 'black' });
    const style = document.getElementById('assist-color-scheme');
    expect(style.textContent).toContain('white');
    expect(style.textContent).toContain('black');
  });

  test('REJECTS a CSS-injection payload in backgroundColor — style must be empty', () => {
    const malicious = 'red; } body { display:none';
    manager.applyColorScheme({ mode: 'custom', backgroundColor: malicious, textColor: '#000' });
    const style = document.getElementById('assist-color-scheme');
    // The guard must produce an empty string (one colour invalid → both dropped).
    expect(style.textContent.trim()).toBe('');
    // The injected payload must not appear anywhere in the style content.
    expect(style.textContent).not.toContain('display:none');
    expect(style.textContent).not.toContain('display: none');
  });

  test('REJECTS a CSS-injection payload in textColor — style must be empty', () => {
    const malicious = '#fff; } html { visibility: hidden';
    manager.applyColorScheme({ mode: 'custom', backgroundColor: '#000', textColor: malicious });
    const style = document.getElementById('assist-color-scheme');
    expect(style.textContent.trim()).toBe('');
    expect(style.textContent).not.toContain('visibility');
  });

  test('REJECTS when backgroundColor is not a string', () => {
    manager.applyColorScheme({ mode: 'custom', backgroundColor: null, textColor: '#000' });
    const style = document.getElementById('assist-color-scheme');
    expect(style.textContent.trim()).toBe('');
  });

  test('REJECTS when textColor is not a string', () => {
    manager.applyColorScheme({ mode: 'custom', backgroundColor: '#fff', textColor: 123 });
    const style = document.getElementById('assist-color-scheme');
    expect(style.textContent.trim()).toBe('');
  });

  test('reuses the same <style> element on repeated calls (no duplicates)', () => {
    manager.applyColorScheme({ mode: 'custom', backgroundColor: '#fff', textColor: '#000' });
    manager.applyColorScheme({ mode: 'custom', backgroundColor: '#eee', textColor: '#111' });
    expect(document.querySelectorAll('#assist-color-scheme').length).toBe(1);
  });
});

// ── applyColorScheme — high-contrast mode ──────────────────────────────────────

describe('applyColorScheme() — high-contrast mode', () => {
  test('injects black-background/white-text rule', () => {
    manager.applyColorScheme({ mode: 'high-contrast' });
    const style = document.getElementById('assist-color-scheme');
    expect(style).not.toBeNull();
    expect(style.textContent).toContain('#000000');
    expect(style.textContent).toContain('#FFFFFF');
  });

  test('adds the assist-adapted-colors class to the content area', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    manager.applyColorScheme({ mode: 'high-contrast' });
    expect(div.classList.contains('assist-adapted-colors')).toBe(true);
  });
});

// ── applyColorScheme — default mode ────────────────────────────────────────────

describe('applyColorScheme() — default mode', () => {
  test('does not add assist-adapted-colors class to the content area', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    manager.applyColorScheme({ mode: 'default' });
    expect(div.classList.contains('assist-adapted-colors')).toBe(false);
  });
});

// ── addFocusModeIndicator — idempotency ─────────────────────────────────────────

describe('addFocusModeIndicator() — idempotency', () => {
  test('calling once inserts exactly one #assist-focus-mode-indicator', () => {
    manager.addFocusModeIndicator();
    expect(document.querySelectorAll('#assist-focus-mode-indicator').length).toBe(1);
  });

  test('calling twice does NOT create a second #assist-focus-mode-indicator', () => {
    manager.addFocusModeIndicator();
    manager.addFocusModeIndicator();
    expect(document.querySelectorAll('#assist-focus-mode-indicator').length).toBe(1);
  });

  test('calling twice does NOT create a second #assist-focus-mode-style', () => {
    manager.addFocusModeIndicator();
    manager.addFocusModeIndicator();
    expect(document.querySelectorAll('#assist-focus-mode-style').length).toBe(1);
  });

  test('the indicator has role=status and aria-live=polite', () => {
    manager.addFocusModeIndicator();
    const indicator = document.getElementById('assist-focus-mode-indicator');
    expect(indicator.getAttribute('role')).toBe('status');
    expect(indicator.getAttribute('aria-live')).toBe('polite');
  });
});

// ── removeFocusModeIndicator — style cleanup ───────────────────────────────────

describe('removeFocusModeIndicator() — style accumulation regression', () => {
  test('removes the #assist-focus-mode-indicator element', () => {
    manager.addFocusModeIndicator();
    manager.removeFocusModeIndicator();
    expect(document.getElementById('assist-focus-mode-indicator')).toBeNull();
  });

  test('ALSO removes the #assist-focus-mode-style element', () => {
    manager.addFocusModeIndicator();
    manager.removeFocusModeIndicator();
    expect(document.getElementById('assist-focus-mode-style')).toBeNull();
  });

  test('add → remove → add → remove leaves no orphaned style in <head>', () => {
    manager.addFocusModeIndicator();
    manager.removeFocusModeIndicator();
    manager.addFocusModeIndicator();
    manager.removeFocusModeIndicator();
    expect(document.querySelectorAll('#assist-focus-mode-style').length).toBe(0);
    expect(document.querySelectorAll('#assist-focus-mode-indicator').length).toBe(0);
  });

  test('is safe to call when no indicator exists (no-op, no throw)', () => {
    expect(() => manager.removeFocusModeIndicator()).not.toThrow();
  });
});

// ── enableFocusMode / disableFocusMode ─────────────────────────────────────────

describe('enableFocusMode() / disableFocusMode()', () => {
  function addSidebar() {
    const aside = document.createElement('aside');
    aside.textContent = 'Sidebar';
    document.body.appendChild(aside);
    return aside;
  }

  test('enableFocusMode hides extraneous elements with display:none', () => {
    const aside = addSidebar();
    manager.enableFocusMode();
    expect(aside.style.display).toBe('none');
    expect(aside.getAttribute('aria-hidden')).toBe('true');
    expect(aside.getAttribute('data-assist-hidden')).toBe('true');
  });

  test('enableFocusMode sets focusModeActive to true', () => {
    addSidebar();
    manager.enableFocusMode();
    expect(manager.focusModeActive).toBe(true);
  });

  test('enableFocusMode is a no-op when already active', () => {
    addSidebar();
    manager.enableFocusMode();
    // Add a second sidebar that should NOT be hidden (mode already on)
    const extra = document.createElement('aside');
    extra.textContent = 'Late sidebar';
    document.body.appendChild(extra);
    manager.enableFocusMode(); // called a second time
    expect(extra.style.display).toBe('');
  });

  test('disableFocusMode restores hidden elements', () => {
    const aside = addSidebar();
    manager.enableFocusMode();
    manager.disableFocusMode();
    expect(aside.style.display).not.toBe('none');
    expect(aside.hasAttribute('aria-hidden')).toBe(false);
    expect(aside.hasAttribute('data-assist-hidden')).toBe(false);
  });

  test('disableFocusMode sets focusModeActive to false', () => {
    addSidebar();
    manager.enableFocusMode();
    manager.disableFocusMode();
    expect(manager.focusModeActive).toBe(false);
  });

  test('disableFocusMode also removes the focus mode indicator', () => {
    addSidebar();
    manager.enableFocusMode();
    manager.disableFocusMode();
    expect(document.getElementById('assist-focus-mode-indicator')).toBeNull();
  });

  test('disableFocusMode removes the injected style so it cannot accumulate', () => {
    addSidebar();
    manager.enableFocusMode();
    manager.disableFocusMode();
    expect(document.getElementById('assist-focus-mode-style')).toBeNull();
  });

  test('toggleFocusMode switches state on each call', () => {
    addSidebar();
    expect(manager.focusModeActive).toBe(false);
    manager.toggleFocusMode();
    expect(manager.focusModeActive).toBe(true);
    manager.toggleFocusMode();
    expect(manager.focusModeActive).toBe(false);
  });
});

// ── applyTextSpacing ────────────────────────────────────────────────────────────

describe('applyTextSpacing()', () => {
  const settings = { lineHeight: 1.8, paragraphSpacing: 1.5, letterSpacing: 0.12, wordSpacing: 0.16 };

  test('creates an #assist-text-spacing <style> element in <head>', () => {
    manager.applyTextSpacing(settings);
    expect(document.getElementById('assist-text-spacing')).not.toBeNull();
  });

  test('interpolates lineHeight into the style content', () => {
    manager.applyTextSpacing(settings);
    const style = document.getElementById('assist-text-spacing');
    expect(style.textContent).toContain('1.8');
  });

  test('adds assist-adapted-text class to the main content area', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    manager.applyTextSpacing(settings);
    expect(div.classList.contains('assist-adapted-text')).toBe(true);
  });

  test('reuses the same <style> element on repeated calls', () => {
    manager.applyTextSpacing(settings);
    manager.applyTextSpacing({ ...settings, lineHeight: 2.0 });
    expect(document.querySelectorAll('#assist-text-spacing').length).toBe(1);
    expect(document.getElementById('assist-text-spacing').textContent).toContain('2');
  });
});

// ── removeTextSpacing ───────────────────────────────────────────────────────────

describe('removeTextSpacing()', () => {
  test('removes the #assist-text-spacing style element', () => {
    manager.applyTextSpacing({ lineHeight: 1.5, paragraphSpacing: 1, letterSpacing: 0.1, wordSpacing: 0.1 });
    manager.removeTextSpacing();
    expect(document.getElementById('assist-text-spacing')).toBeNull();
  });

  test('removes the assist-adapted-text class from the content area', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    manager.applyTextSpacing({ lineHeight: 1.5, paragraphSpacing: 1, letterSpacing: 0.1, wordSpacing: 0.1 });
    manager.removeTextSpacing();
    expect(div.classList.contains('assist-adapted-text')).toBe(false);
  });

  test('is safe to call when no text spacing was applied (no throw)', () => {
    expect(() => manager.removeTextSpacing()).not.toThrow();
  });
});

// ── applyTypography ─────────────────────────────────────────────────────────────

describe('applyTypography()', () => {
  test('injects OpenDyslexic font when useOpenDyslexic is true', () => {
    manager.applyTypography({ font: 'system', fontSize: 16, useOpenDyslexic: true });
    const style = document.getElementById('assist-typography');
    expect(style.textContent).toContain('OpenDyslexic');
  });

  test('uses system font stack when useOpenDyslexic is false and font is "system"', () => {
    manager.applyTypography({ font: 'system', fontSize: 16, useOpenDyslexic: false });
    const style = document.getElementById('assist-typography');
    expect(style.textContent).toContain('-apple-system');
  });

  test('uses the provided font name directly when not system or OpenDyslexic', () => {
    manager.applyTypography({ font: 'Georgia', fontSize: 18, useOpenDyslexic: false });
    const style = document.getElementById('assist-typography');
    expect(style.textContent).toContain('Georgia');
  });

  test('adds assist-adapted-typography class to the content area', () => {
    const div = document.createElement('div');
    div.id = 'content';
    document.body.appendChild(div);
    manager.applyTypography({ font: 'system', fontSize: 16, useOpenDyslexic: false });
    expect(div.classList.contains('assist-adapted-typography')).toBe(true);
  });
});
