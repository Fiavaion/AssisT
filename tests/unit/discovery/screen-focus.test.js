/**
 * @jest-environment jsdom
 *
 * Where focus goes when the discovery quiz swaps one screen for another.
 *
 * "Retake quiz" used to leave focus on BODY with the page still scrolled to the bottom of the
 * results, so a keyboard or screen-reader user was told nothing had happened and a sighted one
 * was looking at the wrong part of the page. `showScreen` did call `focus()` on the new screen's
 * heading, but a heading is not focusable without `tabindex="-1"`, so the call did nothing at all.
 */

import fs from 'fs';
import path from 'path';

const PAGE = fs.readFileSync(
  path.join(__dirname, '../../../src/pages/discovery/discovery.html'),
  'utf8'
);

/** The page's markup, without the module script jsdom would not run anyway. */
function pageBody() {
  const body = PAGE.slice(PAGE.indexOf('<body>') + 6, PAGE.indexOf('</body>'));
  return body.replace(/<script[\s\S]*?<\/script>/g, '');
}

/** Mount the real page markup and boot the controller against it. */
async function mountPage() {
  jest.resetModules();
  document.body.innerHTML = pageBody();
  await import('../../../src/pages/discovery/discovery.js');
  document.dispatchEvent(new Event('DOMContentLoaded'));
}

beforeEach(() => {
  // jsdom implements no scrolling at all; the page's call is what we are checking for.
  Element.prototype.scrollIntoView = jest.fn();
});

describe('discovery screen changes', () => {
  it('leaves focus alone on first paint', async () => {
    await mountPage();
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the new screen heading when the quiz starts', async () => {
    await mountPage();
    document.getElementById('btn-start').click();

    expect(document.activeElement).toBe(document.getElementById('question-heading'));
    expect(document.activeElement.getAttribute('tabindex')).toBe('-1');
  });

  it('puts focus on the intro heading when the quiz is retaken', async () => {
    await mountPage();
    document.getElementById('btn-start').click();
    document.getElementById('btn-retake').click();

    expect(document.activeElement).toBe(document.getElementById('welcome-heading'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('scrolls the screen it moved to into view', async () => {
    await mountPage();
    Element.prototype.scrollIntoView.mockClear();

    document.getElementById('btn-start').click();
    document.getElementById('btn-retake').click();

    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('keeps the headings out of the tab order', async () => {
    await mountPage();
    document.getElementById('btn-start').click();

    const focusables = Array.from(
      document.querySelectorAll('[tabindex]:not([tabindex="-1"])')
    ).filter(el => /^H[1-6]$/.test(el.tagName));
    expect(focusables).toEqual([]);
  });
});
