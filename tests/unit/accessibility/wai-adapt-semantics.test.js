/**
 * @jest-environment jsdom
 *
 * WAI-Adapt semantics on AssisT's own controls.
 *
 * The project's accessibility rule has always asked for WAI-Adapt semantics alongside WCAG 2.2 AA,
 * and until ADR 0005 nothing in the source emitted a single one of these attributes. The vocabulary
 * is the W3C WAI-Adapt Content Module, Working Draft of 9 June 2022: `data-action` on a control that
 * does something, `data-destination` on one that takes the student somewhere. Only the tokens that
 * draft enumerates are used; a control with no matching token is left bare, because a confidently
 * wrong purpose is worse for somebody relying on it than no purpose at all.
 *
 * Nothing consumes these attributes yet — no browser and no assistive technology reads them today,
 * and AssisT deliberately reads none from host pages either. An attribute with no consumer is
 * exactly the kind of thing a refactor drops without anybody noticing, which is why this file
 * exists and why it names every marked control individually rather than counting them.
 *
 * Two jsdom traps this file stays clear of: `offsetParent` is always null here and
 * `getComputedStyle` reports only an element's own `display`, so nothing below asserts visibility.
 * These are attribute assertions, and a control that currently ships hidden still carries its
 * semantics correctly.
 */

import fs from 'fs';
import path from 'path';

import { sanitizeHTML } from '../../../src/utils/sanitize.js';

const ROOT = path.join(__dirname, '../../..');

/**
 * The enumerated token lists from the Content Module, verbatim. Their job is to fail a future
 * edit that invents a plausible-looking token: an invented one reads as authoritative and is
 * worse than a missing one.
 */
const ACTION_TOKENS = new Set([
  'add', 'brightness', 'buy', 'cancel', 'captions', 'channel', 'checkout', 'close', 'color',
  'compose', 'confirm', 'connect', 'copy', 'cut', 'date', 'decrease', 'delete', 'down', 'download',
  'drag', 'edit', 'end', 'escape', 'expand', 'forward', 'opens-in-page-help', 'increase', 'label',
  'language', 'left', 'loop', 'media-position', 'mode', 'more', 'move', 'mute', 'new', 'next',
  'open', 'order', 'paste', 'pause', 'play', 'previous', 'print', 'profile', 'properties',
  'received', 'refresh', 'remove', 'reply', 'reset', 'resize', 'right', 'save', 'scroll', 'send',
  'sent', 'settings', 'skip', 'start', 'submit', 'temperature', 'toc', 'undo', 'up', 'upload',
  'voice-commands', 'volume',
]);

const DESTINATION_TOKENS = new Set([
  'about', 'accessibility-statement', 'begin', 'chat', 'contact', 'email-recipient', 'end',
  'feedback', 'help', 'home', 'phone', 'post', 'products', 'related', 'services', 'signin',
  'signout', 'sitemap', 'social', 'terms', 'tools',
]);

/** Every popup control that carries a purpose, by id, with the attribute it must carry. */
const POPUP_BY_ID = {
  // Header and its overflow menu — the same five affordances in two presentations.
  'btn-reset': ['data-action', 'reset'],
  'menu-reset': ['data-action', 'reset'],
  'btn-help': ['data-destination', 'help'],
  'menu-help': ['data-destination', 'help'],
  'btn-report-bug': ['data-destination', 'feedback'],
  'menu-report-bug': ['data-destination', 'feedback'],
  'btn-options': ['data-action', 'settings'],
  'btn-options-compact': ['data-action', 'settings'],
  'btn-open-extension-settings': ['data-action', 'settings'],

  // Reading
  'btn-read-page': ['data-action', 'play'],
  'btn-toggle-reading-mode': ['data-action', 'mode'],

  // Writing and dictation
  'stt-voice-commands': ['data-action', 'voice-commands'],
  'btn-add-vocab-word': ['data-action', 'add'],
  'btn-create-sticky-note': ['data-action', 'new'],
  'translation-target-language': ['data-action', 'language'],

  // Citations
  'btn-save-citation': ['data-action', 'save'],
  'btn-citation-guide': ['data-destination', 'help'],
  'btn-expand-citations': ['data-action', 'expand'],

  // AI and the student's own record
  'btn-delete-learning-data': ['data-action', 'delete'],
  'btn-ai-setup-cta': ['data-action', 'settings'],
  'btn-ai-advanced': ['data-action', 'settings'],

  // Footer
  'link-settings': ['data-action', 'settings'],

  // Modals
  'btn-cancel-save-profile': ['data-action', 'cancel'],
  'btn-confirm-save-profile': ['data-action', 'save'],
  'btn-cancel-delete-profile': ['data-action', 'cancel'],
  'btn-confirm-delete-profile': ['data-action', 'delete'],
  'btn-migration-close': ['data-action', 'close'],
};

/** The two footer links that have no id of their own, addressed by where they go. */
const POPUP_BY_HREF = {
  'https://github.com/Fiavaion/AssisT': ['data-destination', 'help'],
  'https://github.com/Fiavaion/AssisT/issues/new?template=bug_report.md': [
    'data-destination',
    'feedback',
  ],
};

/** Parse one of the extension's own pages into a queryable document. */
function pageOf(file) {
  return new DOMParser().parseFromString(
    fs.readFileSync(path.join(ROOT, file), 'utf8'),
    'text/html'
  );
}

describe('the popup declares the purpose of its controls', () => {
  const popup = pageOf('src/popup/popup.html');

  test.each(Object.entries(POPUP_BY_ID))('#%s carries %s', (id, [attr, value]) => {
    const el = popup.getElementById(id);
    expect(el).not.toBeNull();
    expect(el.getAttribute(attr)).toBe(value);
  });

  test.each(Object.entries(POPUP_BY_HREF))('the footer link to %s carries %s', (href, [attr, value]) => {
    const el = popup.querySelector(`.footer-links a[href="${href}"]`);
    expect(el).not.toBeNull();
    expect(el.getAttribute(attr)).toBe(value);
  });

  test('every token emitted anywhere in the popup is one the specification defines', () => {
    const emitted = [...popup.querySelectorAll('[data-action], [data-destination]')];
    expect(emitted.length).toBe(Object.keys(POPUP_BY_ID).length + Object.keys(POPUP_BY_HREF).length);

    for (const el of emitted) {
      if (el.hasAttribute('data-action')) {
        expect(ACTION_TOKENS).toContain(el.getAttribute('data-action'));
      }
      if (el.hasAttribute('data-destination')) {
        expect(DESTINATION_TOKENS).toContain(el.getAttribute('data-destination'));
      }
    }
  });

  test('help and the bug report are declared in both the full header and the compact one', () => {
    // SC 3.2.6 in a different vocabulary: the same help mechanism, reachable the same way, in
    // whichever header the student is looking at.
    expect(popup.querySelectorAll('[data-destination="help"]').length).toBeGreaterThanOrEqual(2);
    expect(popup.querySelectorAll('[data-destination="feedback"]').length).toBeGreaterThanOrEqual(2);
  });
});

describe('the mind map declares where its Help button goes', () => {
  const mindmap = pageOf('src/pages/mind-map/mindmap.html');

  test('#assist-mm-help is a help destination', () => {
    expect(mindmap.getElementById('assist-mm-help').getAttribute('data-destination')).toBe('help');
  });
});

describe('the sanitizer keeps these attributes', () => {
  // Markup the extension renders with innerHTML goes through sanitizeHTML, which strips any
  // attribute its allowlist does not name. `data-*` is already allowed wholesale there, so no
  // allowlist change was needed for this work — these tests pin that, because narrowing the
  // allowlist later would silently erase the semantics from every rendered control.
  const sanitized = html => {
    const host = document.createElement('div');
    host.innerHTML = sanitizeHTML(html);
    return host.firstElementChild;
  };

  test('data-action survives sanitizeHTML', () => {
    expect(sanitized('<button data-action="play">Read</button>').getAttribute('data-action')).toBe(
      'play'
    );
  });

  test('data-destination survives sanitizeHTML', () => {
    expect(
      sanitized('<a href="#" data-destination="help">Help</a>').getAttribute('data-destination')
    ).toBe('help');
  });
});
