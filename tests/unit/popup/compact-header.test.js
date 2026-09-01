/**
 * @jest-environment jsdom
 *
 * Tests for the compact header, and for the classic one surviving underneath it.
 *
 * The compact header is a look-and-layout change behind the new-experience flag, and the standing
 * rule for that flag is that no capability may be reachable only when it is on — or only when it
 * is off. So the load-bearing assertions here are the pairings: every action the compact header
 * offers still has its classic control in the document, and every control the classic header had
 * is still there to be reached with the flag off. Both halves are read off the real popup.html,
 * because a fixture would prove nothing about the markup that actually ships.
 */

import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '../../..');
const POPUP_HTML = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
const POPUP_CSS = fs.readFileSync(path.join(ROOT, 'src/popup/popup.css'), 'utf8');

/** The popup's own markup. */
function load() {
  document.body.innerHTML = POPUP_HTML.slice(POPUP_HTML.indexOf('<div class="popup-container">'));
}

beforeEach(load);

/**
 * Every action the header offers, and the control that reaches it on each path.
 *
 * `compact: null` means the action is deliberately absent from the compact header. That is only
 * allowed where the action does nothing under the new experience, and each one is justified in the
 * test that reads this table.
 */
const ACTIONS = [
  { action: 'Advanced options', classic: 'btn-options', compact: 'btn-options-compact' },
  { action: 'Help', classic: 'btn-help', compact: 'menu-help' },
  { action: 'Report a bug', classic: 'btn-report-bug', compact: 'menu-report-bug' },
  { action: 'Discover your tools', classic: 'btn-discovery', compact: 'menu-discovery' },
  { action: 'Reset settings', classic: 'btn-reset', compact: 'menu-reset' },
  { action: 'Support us', classic: 'btn-support', compact: 'menu-support' },
  { action: 'Organize layout', classic: 'btn-organize', compact: null },
  { action: 'Hide unused tools', classic: 'btn-hide-unused', compact: null },
];

describe('the classic header keeps everything it had', () => {
  it.each(ACTIONS)('$action is still in the document as #$classic', ({ classic }) => {
    expect(document.getElementById(classic)).not.toBeNull();
  });

  it('still carries its heading, so the off path names itself as before', () => {
    const header = document.querySelector('.popup-header');
    expect(header.querySelector('h1').textContent.trim()).toBe('AssisT');
  });

  it('is still the six-button row the videos show', () => {
    expect(document.querySelectorAll('.popup-header .header-actions .header-btn')).toHaveLength(6);
  });
});

describe('the compact header', () => {
  it('exists alongside the classic one rather than replacing it', () => {
    expect(document.querySelector('.popup-header')).not.toBeNull();
    expect(document.querySelector('.popup-header-compact')).not.toBeNull();
  });

  it('carries the heading, so hiding the classic header loses no accessible name', () => {
    const compact = document.querySelector('.popup-header-compact');
    expect(compact.querySelector('h1').textContent.trim()).toBe('AssisT');
  });

  it('keeps settings out where it can be reached in one press', () => {
    const compact = document.querySelector('.popup-header-compact');
    expect(compact.querySelector('#btn-options-compact')).not.toBeNull();
  });

  it('is one row: settings, the menu trigger, and nothing else to press', () => {
    const compact = document.querySelector('.popup-header-compact');
    const row = [...compact.querySelectorAll(':scope > button')].map(b => b.id);
    expect(row).toEqual(['btn-options-compact', 'btn-header-more']);
  });

  it('drops the subtitle, which is not worth a line of a 340px popup', () => {
    expect(document.querySelector('.popup-header-compact .subtitle')).toBeNull();
  });
});

describe('the overflow menu', () => {
  it('is a menu, wired to its trigger', () => {
    const trigger = document.getElementById('btn-header-more');
    const menu = document.getElementById('header-menu');
    expect(menu.getAttribute('role')).toBe('menu');
    expect(trigger.getAttribute('aria-controls')).toBe('header-menu');
  });

  it('holds exactly the actions folded away from the row', () => {
    const items = [...document.querySelectorAll('#header-menu [role="menuitem"]')].map(i => i.id);
    expect(items).toEqual([
      'menu-discovery',
      'menu-help',
      'menu-report-bug',
      'menu-support',
      'menu-reset',
    ]);
  });

  it('names every item in text, so no item is an icon alone', () => {
    document.querySelectorAll('#header-menu [role="menuitem"]').forEach(item => {
      expect(item.querySelector('.header-menu__label').textContent.trim().length).toBeGreaterThan(
        0
      );
    });
  });

  it('hides the decorative icons from the reading order', () => {
    document.querySelectorAll('#header-menu .header-menu__icon').forEach(icon => {
      expect(icon.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('sends Support Us to the same place the classic button does', () => {
    const classic = document.getElementById('btn-support');
    const item = document.getElementById('menu-support');
    expect(item.getAttribute('href')).toBe(classic.getAttribute('href'));
    expect(item.getAttribute('rel')).toContain('noopener');
  });
});

describe('every action reaches the same place on both paths', () => {
  const paired = ACTIONS.filter(a => a.compact);

  it.each(paired)('$action has a control on each path', ({ classic, compact }) => {
    expect(document.getElementById(classic)).not.toBeNull();
    expect(document.getElementById(compact)).not.toBeNull();
  });

  it('drops only the two actions that do nothing under the new experience', () => {
    // Organize rearranges the accordion sections, and Flat hides those; the hide-unused filter is
    // superseded by Flat's own filter and count. Both keep working on the off path, where they
    // still have something to act on.
    expect(ACTIONS.filter(a => !a.compact).map(a => a.classic)).toEqual([
      'btn-organize',
      'btn-hide-unused',
    ]);
  });
});

describe('the flag is what chooses between them', () => {
  it('shows only the classic header by default', () => {
    expect(POPUP_CSS).toMatch(/\.popup-header-compact\s*\{[^}]*display:\s*none/);
  });

  it('hides the whole classic header once Flat is up', () => {
    expect(POPUP_CSS).toMatch(
      /\.popup-container\.flat-active\s+\.popup-header\b[^{]*\{[^}]*display:\s*none/
    );
  });

  it('shows the compact header once Flat is up', () => {
    expect(POPUP_CSS).toMatch(
      /\.popup-container\.flat-active\s+\.popup-header-compact\s*\{[^}]*display:\s*flex/
    );
  });

  it('no longer needs its own rule for the hide-unused button, now the header goes as a whole', () => {
    expect(POPUP_CSS).not.toContain('.popup-container.flat-active #btn-hide-unused');
  });
});
