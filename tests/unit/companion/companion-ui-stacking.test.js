/**
 * Floating-card stacking — simultaneously-open companion cards must never cover each other.
 */
import {
  createCompanionCard,
  restackFloatingCards,
} from '../../../src/features/companion/companion-ui.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

test('two floating cards get distinct bottom offsets', () => {
  const a = createCompanionCard({ id: 'card-a', title: 'A', floating: true });
  document.body.appendChild(a.root);
  const b = createCompanionCard({ id: 'card-b', title: 'B', floating: true });
  document.body.appendChild(b.root);

  restackFloatingCards();

  expect(a.root.style.bottom).not.toBe('');
  expect(b.root.style.bottom).not.toBe('');
  expect(a.root.style.bottom).not.toBe(b.root.style.bottom);
});

test('closing a card restacks the remainder back toward the base offset', () => {
  const a = createCompanionCard({ id: 'card-a', title: 'A', floating: true });
  document.body.appendChild(a.root);
  const b = createCompanionCard({ id: 'card-b', title: 'B', floating: true });
  document.body.appendChild(b.root);
  restackFloatingCards();

  a.close();

  expect(document.getElementById('card-a')).toBeNull();
  expect(b.root.style.bottom).toBe('16px');
});

test('in-flow cards are untouched by restacking', () => {
  const inflow = createCompanionCard({ id: 'card-inflow', title: 'In flow' });
  document.body.appendChild(inflow.root);
  restackFloatingCards();
  expect(inflow.root.style.bottom).toBe('');
});
