/**
 * @jest-environment jsdom
 *
 * Closing a companion card puts focus back on the control that opened it. The shared button helper
 * swallows mousedown, so a chip pressed with the mouse never takes focus: without help the card
 * would remember the page body, and a keyboard student's place would be lost at the top of the page
 * once the card closed.
 */

import {
  createCompanionCard,
  companionButton,
} from '../../../src/features/companion/companion-ui.js';

/** A chip that opens a card, the way the four learning-site chips do. */
function mountChip() {
  const chip = companionButton('chip', () => {
    const { root, close } = createCompanionCard({ id: 'card', title: 'Card' });
    document.body.appendChild(root);
    chip.closeCard = close;
  });
  document.body.appendChild(chip);
  return chip;
}

const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

test('a card opened with the mouse returns focus to its chip on close', () => {
  const chip = mountChip();
  expect(document.activeElement).toBe(document.body);

  click(chip);
  expect(document.getElementById('card')).not.toBeNull();
  chip.closeCard();

  expect(document.getElementById('card')).toBeNull();
  expect(document.activeElement).toBe(chip);
});

test('a mouse press on the chip beats a field that happened to hold focus', () => {
  const field = document.createElement('input');
  document.body.appendChild(field);
  field.focus();
  const chip = mountChip();

  click(chip);
  chip.closeCard();

  expect(document.activeElement).toBe(chip);
});

test('a card opened from the keyboard returns focus to the focused chip', () => {
  const chip = mountChip();
  chip.focus();

  chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  chip.closeCard();

  expect(document.activeElement).toBe(chip);
});

test('a card opened by no press falls back to what was focused', () => {
  const field = document.createElement('input');
  document.body.appendChild(field);
  field.focus();

  const { root, close } = createCompanionCard({ id: 'card', title: 'Card' });
  document.body.appendChild(root);
  field.blur();
  close();

  expect(document.activeElement).toBe(field);
});

test('an old click is not mistaken for the opener of a later card', async () => {
  const chip = mountChip();
  click(chip);
  chip.closeCard();
  chip.blur();
  await new Promise(resolve => setTimeout(resolve, 0));

  const { root, close } = createCompanionCard({ id: 'other', title: 'Other' });
  document.body.appendChild(root);
  close();

  expect(document.activeElement).not.toBe(chip);
});

test('a chip that has gone leaves focus where the browser puts it', () => {
  const chip = mountChip();
  click(chip);
  chip.remove();

  expect(() => chip.closeCard()).not.toThrow();
  expect(document.activeElement).toBe(document.body);
});

test('focusOnClose chooses where focus goes, and null leaves it alone', () => {
  const chip = mountChip();
  const other = document.createElement('button');
  document.body.appendChild(other);
  click(chip);

  const { root, close } = createCompanionCard({
    id: 'choosy',
    title: 'Choosy',
    focusOnClose: ({ hadFocus }) => (hadFocus ? other : null),
  });
  document.body.appendChild(root);
  root.querySelector('button').focus();
  close();
  expect(document.activeElement).toBe(other);

  other.blur();
  const second = createCompanionCard({
    id: 'choosy2',
    title: 'Choosy',
    focusOnClose: ({ hadFocus }) => (hadFocus ? other : null),
  });
  document.body.appendChild(second.root);
  second.close();
  expect(document.activeElement).toBe(document.body);
});
