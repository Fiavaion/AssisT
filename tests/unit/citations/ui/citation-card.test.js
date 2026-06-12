/**
 * @jest-environment jsdom
 *
 * Unit tests for ui/citation-card.js — createCitationCard().
 *
 * EVENT DISPATCH NOTE:
 *   attachInteractiveHandler() wires mousedown (not click) and calls
 *   e.preventDefault() + e.stopPropagation(). Trigger button handlers by
 *   dispatching a mousedown MouseEvent (bubbles + cancelable).
 */

import { createCitationCard } from '../../../../src/features/citations/ui/citation-card.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

/** A complete citation — assessCitation should return green. */
const COMPLETE = {
  id: 'abc-123',
  type: 'website',
  title: 'A Well-Formed Source',
  authors: ['Smith, Jane'],
  publicationDate: '2022',
  url: 'https://example.com/source',
  accessDate: '2024-01-01',
  siteName: 'Example Site',
};

/** A citation missing its title — assessCitation should return red. */
const NO_TITLE = {
  id: 'def-456',
  type: 'book',
  title: '',
  authors: ['Jones, Mark'],
  publicationDate: '2020',
  url: 'https://example.com/book',
  accessDate: '2024-06-01',
};

// ── Helper ────────────────────────────────────────────────────────────────────

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

// ── createCitationCard — structure ────────────────────────────────────────────

describe('createCitationCard()', () => {
  test('returns id, el, update, and destroy', () => {
    const card = createCitationCard(COMPLETE);
    expect(card.id).toBe('abc-123');
    expect(card.el).toBeInstanceOf(HTMLLIElement);
    expect(card.el.className).toBe('assist-cite-card');
    expect(typeof card.update).toBe('function');
    expect(typeof card.destroy).toBe('function');
  });

  test('id is an empty string when citation has no id', () => {
    const card = createCitationCard({ ...COMPLETE, id: undefined });
    expect(card.id).toBe('');
  });

  // ── Title ──────────────────────────────────────────────────────────────────

  test('renders the title via textContent — not as HTML', () => {
    const hostile = { ...COMPLETE, title: '<img src=x onerror=alert(1)>' };
    const card = createCitationCard(hostile);
    const h3 = card.el.querySelector('.assist-cite-card__title');
    expect(h3).not.toBeNull();
    // The raw string is the textContent, NOT parsed as markup.
    expect(h3.textContent).toBe('<img src=x onerror=alert(1)>');
    // No <img> element should exist inside the card.
    expect(card.el.querySelector('img')).toBeNull();
  });

  // ── Meta line ─────────────────────────────────────────────────────────────

  test('renders the meta line with author, year, type label, siteName', () => {
    const card = createCitationCard(COMPLETE);
    const meta = card.el.querySelector('.assist-cite-card__meta');
    expect(meta).not.toBeNull();
    // 'Smith' is the family name from 'Smith, Jane'
    expect(meta.textContent).toContain('Smith');
    expect(meta.textContent).toContain('2022');
    expect(meta.textContent).toContain('Example Site');
  });

  test('meta omits empty fields and joins the rest with ·', () => {
    const sparse = { ...COMPLETE, siteName: '', publicationDate: '' };
    const card = createCitationCard(sparse);
    const meta = card.el.querySelector('.assist-cite-card__meta');
    // Should not start or end with ' · ', and no double separators.
    expect(meta.textContent).not.toMatch(/^\s*·/);
    expect(meta.textContent).not.toMatch(/·\s*$/);
    expect(meta.textContent).not.toMatch(/·\s*·/);
  });

  // ── Formatted reference ───────────────────────────────────────────────────

  test('renders a formatted reference paragraph (non-empty for complete citation)', () => {
    const card = createCitationCard(COMPLETE, { style: 'harvard' });
    const ref = card.el.querySelector('.assist-cite-card__reference');
    expect(ref).not.toBeNull();
    expect(ref.textContent.length).toBeGreaterThan(0);
  });

  // ── Reassurance chip ──────────────────────────────────────────────────────

  test('chip has correct level class and visible word — green for a complete citation', () => {
    const card = createCitationCard(COMPLETE);
    const chip = card.el.querySelector('.assist-cite-chip');
    expect(chip).not.toBeNull();
    expect(chip.classList.contains('assist-cite-chip--green')).toBe(true);
    const word = chip.querySelector('.assist-cite-chip__word');
    expect(word.textContent).toBe('Looks right');
  });

  test('chip is red when title is missing', () => {
    const card = createCitationCard(NO_TITLE);
    const chip = card.el.querySelector('.assist-cite-chip');
    expect(chip.classList.contains('assist-cite-chip--red')).toBe(true);
    const word = chip.querySelector('.assist-cite-chip__word');
    expect(word.textContent).toBe('Needs fixing');
  });

  test('chip icon is marked aria-hidden', () => {
    const card = createCitationCard(COMPLETE);
    const icon = card.el.querySelector('.assist-cite-chip__icon');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
  });

  // ── Actions row ───────────────────────────────────────────────────────────

  test('renders no buttons when no callbacks are provided', () => {
    const card = createCitationCard(COMPLETE);
    const btns = card.el.querySelectorAll('button');
    expect(btns.length).toBe(0);
  });

  test('renders only the buttons for provided callbacks', () => {
    const onInsert = jest.fn();
    const card = createCitationCard(COMPLETE, { onInsert });
    const btns = card.el.querySelectorAll('button');
    expect(btns.length).toBe(1);
    expect(btns[0].textContent).toBe('Insert');
    expect(btns[0].classList.contains('assist-cite-btn--primary')).toBe(true);
  });

  test('Insert button calls onInsert with the citation on mousedown', () => {
    const onInsert = jest.fn();
    const card = createCitationCard(COMPLETE, { onInsert });
    const btn = card.el.querySelector('button');
    fireMousedown(btn);
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'abc-123' }));
  });

  test('Insert button is keyboard-activatable (Enter) — SC 2.1.1', () => {
    const onInsert = jest.fn();
    const card = createCitationCard(COMPLETE, { onInsert });
    const btn = card.el.querySelector('button');
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'abc-123' }));
  });

  test('Edit button calls onEdit with the citation on mousedown', () => {
    const onEdit = jest.fn();
    const card = createCitationCard(COMPLETE, { onEdit });
    const btn = card.el.querySelector('button');
    fireMousedown(btn);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'abc-123' }));
  });

  test('Remove button calls onRemove with the citation on mousedown', () => {
    const onRemove = jest.fn();
    const card = createCitationCard(COMPLETE, { onRemove });
    const btn = card.el.querySelector('button');
    fireMousedown(btn);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 'abc-123' }));
  });

  test('Remove button has ghost modifier class', () => {
    const card = createCitationCard(COMPLETE, { onRemove: jest.fn() });
    const btn = card.el.querySelector('button');
    expect(btn.classList.contains('assist-cite-btn--ghost')).toBe(true);
  });

  test('renders all three buttons when all callbacks are provided', () => {
    const card = createCitationCard(COMPLETE, {
      onInsert: jest.fn(),
      onEdit: jest.fn(),
      onRemove: jest.fn(),
    });
    const btns = card.el.querySelectorAll('button');
    expect(btns.length).toBe(3);
    const labels = Array.from(btns).map(b => b.textContent);
    expect(labels).toContain('Insert');
    expect(labels).toContain('Edit');
    expect(labels).toContain('Remove');
  });

  // ── update() — same el node reference ─────────────────────────────────────

  test('update() does not replace el — same node reference before and after', () => {
    const card = createCitationCard(COMPLETE);
    const before = card.el;
    card.update({ ...COMPLETE, title: 'Updated Title' });
    expect(card.el).toBe(before);
  });

  test('update() changes the title text in place', () => {
    const card = createCitationCard(COMPLETE);
    card.update({ ...COMPLETE, title: 'Brand New Title' });
    const h3 = card.el.querySelector('.assist-cite-card__title');
    expect(h3.textContent).toBe('Brand New Title');
  });

  test('update() re-formats the reference when style changes', () => {
    const card = createCitationCard(COMPLETE, { style: 'harvard' });
    const harvardText = card.el.querySelector('.assist-cite-card__reference').textContent;
    card.update(COMPLETE, { style: 'apa7' });
    const apa7Text = card.el.querySelector('.assist-cite-card__reference').textContent;
    // Different styles produce different output for the same citation.
    expect(apa7Text).not.toBe(harvardText);
  });

  test('update() swaps the chip level when citation completeness changes', () => {
    const card = createCitationCard(COMPLETE);
    const chip = card.el.querySelector('.assist-cite-chip');
    expect(chip.classList.contains('assist-cite-chip--green')).toBe(true);

    card.update({ ...COMPLETE, title: '' });
    expect(chip.classList.contains('assist-cite-chip--green')).toBe(false);
    expect(chip.classList.contains('assist-cite-chip--red')).toBe(true);
    expect(chip.querySelector('.assist-cite-chip__word').textContent).toBe('Needs fixing');
  });

  test('update() adds a button when a callback is provided for the first time', () => {
    const card = createCitationCard(COMPLETE);
    expect(card.el.querySelectorAll('button').length).toBe(0);
    card.update(COMPLETE, { onInsert: jest.fn() });
    expect(card.el.querySelectorAll('button').length).toBe(1);
  });

  test('update() removes a button when its callback is dropped', () => {
    const onEdit = jest.fn();
    const card = createCitationCard(COMPLETE, { onEdit });
    expect(card.el.querySelectorAll('button').length).toBe(1);
    card.update(COMPLETE, { onEdit: undefined });
    expect(card.el.querySelectorAll('button').length).toBe(0);
  });

  test('update() rewires the button when callback reference changes', () => {
    const first = jest.fn();
    const second = jest.fn();
    const card = createCitationCard(COMPLETE, { onEdit: first });
    const btn = card.el.querySelector('button');

    card.update(COMPLETE, { onEdit: second });

    fireMousedown(btn);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  // ── destroy() ─────────────────────────────────────────────────────────────

  test('destroy() removes el from its parent', () => {
    const card = createCitationCard(COMPLETE, { onInsert: jest.fn() });
    const parent = document.createElement('ul');
    parent.appendChild(card.el);
    document.body.appendChild(parent);

    expect(parent.contains(card.el)).toBe(true);
    card.destroy();
    expect(parent.contains(card.el)).toBe(false);
  });

  test('destroy() does not throw when el has no parent', () => {
    const card = createCitationCard(COMPLETE, { onRemove: jest.fn() });
    expect(() => card.destroy()).not.toThrow();
  });

  test('mousedown on a destroyed button does not throw', () => {
    const onInsert = jest.fn();
    const card = createCitationCard(COMPLETE, { onInsert });
    const btn = card.el.querySelector('button');
    card.destroy();
    // The button no longer has handlers registered; firing mousedown is safe.
    expect(() => fireMousedown(btn)).not.toThrow();
    expect(onInsert).not.toHaveBeenCalled();
  });

  // ── Claim Sentinel badge ───────────────────────────────────────────────────

  test('no sentinel badge when sentinel option is not provided (AI off)', () => {
    const card = createCitationCard(COMPLETE);
    expect(card.el.querySelector('.assist-cite-sentinel')).toBeNull();
  });

  test('sentinel badge is mounted in badgesEl when sentinel is provided', () => {
    const sentinel = { verify: jest.fn().mockReturnValue(new Promise(() => {})) };
    const card = createCitationCard(COMPLETE, { sentinel });
    expect(card.el.querySelector('.assist-cite-sentinel')).not.toBeNull();
  });

  test('badge starts as checking immediately after create (before verify resolves)', () => {
    const sentinel = { verify: jest.fn().mockReturnValue(new Promise(() => {})) };
    const card = createCitationCard(COMPLETE, { sentinel });
    const badge = card.el.querySelector('.assist-cite-sentinel');
    const word = badge.querySelector('.assist-cite-sentinel__word');
    expect(word.textContent).toBe('Checking…');
  });

  test('badge moves to supported when verifier returns verified', async () => {
    const sentinel = { verify: jest.fn().mockResolvedValue({ status: 'verified', details: {} }) };
    const card = createCitationCard(COMPLETE, { sentinel });
    await new Promise(r => setTimeout(r, 0));
    const word = card.el.querySelector('.assist-cite-sentinel__word');
    expect(word.textContent).toBe('Source supports this');
  });

  test('badge moves to unsupported when verifier returns flagged', async () => {
    const sentinel = { verify: jest.fn().mockResolvedValue({ status: 'flagged', details: {} }) };
    const card = createCitationCard(COMPLETE, { sentinel });
    await new Promise(r => setTimeout(r, 0));
    const word = card.el.querySelector('.assist-cite-sentinel__word');
    expect(word.textContent).toBe('Source may not support this');
  });

  test('badge reverts to unchecked when verifier returns unverifiable', async () => {
    const sentinel = {
      verify: jest.fn().mockResolvedValue({ status: 'unverifiable', details: {} }),
    };
    const card = createCitationCard(COMPLETE, { sentinel });
    await new Promise(r => setTimeout(r, 0));
    const word = card.el.querySelector('.assist-cite-sentinel__word');
    expect(word.textContent).toBe('Not checked');
  });

  test('sentinel.verify is called with the normalised citation on create', () => {
    const sentinel = { verify: jest.fn().mockReturnValue(new Promise(() => {})) };
    createCitationCard(COMPLETE, { sentinel });
    expect(sentinel.verify).toHaveBeenCalledTimes(1);
    expect(sentinel.verify).toHaveBeenCalledWith(expect.objectContaining({ id: 'abc-123' }));
  });

  test('update() re-triggers sentinel verification', async () => {
    const sentinel = { verify: jest.fn().mockResolvedValue({ status: 'verified', details: {} }) };
    const card = createCitationCard(COMPLETE, { sentinel });
    await new Promise(r => setTimeout(r, 0));
    card.update({ ...COMPLETE, title: 'Updated Title' }, { sentinel });
    expect(sentinel.verify).toHaveBeenCalledTimes(2);
  });
});
