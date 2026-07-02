jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasAssignmentPage: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasAssignmentPage } from '../../../src/features/companion/companion-ui.js';
import { init, cleanup } from '../../../src/features/companion/submit-check-ui.js';

const CARD_ID = 'assist-companion-submit-check';
const CHECK_BTN_LABEL = '🔎 Check my citations';
const RUN_BTN_LABEL = '▶ Run check';

function mountFixture({ withSubmit = true } = {}) {
  const container = document.createElement('div');
  const heading = document.createElement('h1');
  heading.textContent = 'Essay on rivers';
  container.appendChild(heading);

  let form = null;
  if (withSubmit) {
    form = document.createElement('form');
    form.id = 'submit_assignment_form';
    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.textContent = 'Submit Assignment';
    form.appendChild(btn);
    container.appendChild(form);
  }
  document.body.appendChild(container);
  return { container, form };
}

function mousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function findButton(root, label) {
  return Array.from(root.querySelectorAll('button')).find(b => b.textContent === label);
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('submit-check-ui', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    chrome.storage.local.get.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  test('renders an in-flow card with 4 checklist items mounted before the submit affordance', async () => {
    const { form } = mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    expect(card.querySelectorAll('input[type="checkbox"]')).toHaveLength(4);
    expect(card.className).not.toMatch(/floating/);

    // In-flow, mounted right before the submit affordance — never wraps or replaces it.
    expect(card.nextElementSibling).toBe(form);
  });

  test('checklist covers file name, re-reading, rubric coverage, and reference matching', async () => {
    mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    const labels = Array.from(card.querySelectorAll('label')).map(l => l.textContent);
    expect(labels).toEqual([
      'My file has a sensible name',
      "I've re-read the first and last paragraph",
      'The rubric items are covered',
      'My references match my citations',
    ]);
  });

  test('never intercepts or blocks the real submit affordance', async () => {
    const { form } = mountFixture();
    await init();

    const submitEvent = new Event('submit', { bubbles: true, cancelable: true });
    expect(() => form.dispatchEvent(submitEvent)).not.toThrow();
    expect(submitEvent.defaultPrevented).toBe(false);
    expect(document.getElementById(CARD_ID)).not.toBeNull();
  });

  test('the rubric checklist item has a jump button that scrolls to the rubric card when present', async () => {
    mountFixture();
    const rubricCard = document.createElement('section');
    rubricCard.id = 'assist-companion-rubric';
    rubricCard.scrollIntoView = jest.fn();
    document.body.appendChild(rubricCard);

    await init();
    const card = document.getElementById(CARD_ID);
    const jumpBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Jump to rubric')
    );
    expect(jumpBtn).toBeDefined();

    mousedown(jumpBtn);
    expect(rubricCard.scrollIntoView).toHaveBeenCalled();
  });

  test('the jump button is a harmless no-op when no rubric card is mounted', async () => {
    mountFixture();
    await init();
    const card = document.getElementById(CARD_ID);
    const jumpBtn = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent.includes('Jump to rubric')
    );
    expect(() => mousedown(jumpBtn)).not.toThrow();
  });

  test('clicking "Check my citations" reveals a textarea and Run button', async () => {
    mountFixture();
    await init();
    const card = document.getElementById(CARD_ID);
    expect(card.querySelector('textarea')).toBeNull();

    const checkBtn = findButton(card, CHECK_BTN_LABEL);
    expect(checkBtn).toBeDefined();
    mousedown(checkBtn);

    expect(card.querySelector('textarea')).not.toBeNull();
    expect(findButton(card, RUN_BTN_LABEL)).toBeDefined();
  });

  test('running the check renders matched, missing, and unused findings against the saved library', async () => {
    chrome.storage.local.get.mockImplementation(async key => {
      const k = typeof key === 'string' ? key : key[0];
      if (k === 'citationIndex') {
        return {
          citationIndex: [
            { id: '1', title: 'Climate Change Effects', firstAuthor: 'Smith', year: '2020', assistType: 'website' },
            { id: '2', title: 'Ocean Acidification', firstAuthor: 'Jones', year: '2019', assistType: 'journal-article' },
          ],
        };
      }
      return {};
    });

    mountFixture();
    await init();
    const card = document.getElementById(CARD_ID);
    mousedown(findButton(card, CHECK_BTN_LABEL));

    const textarea = card.querySelector('textarea');
    textarea.value =
      'Recent research (Smith, 2020) and (Doe, 2021) shows warming trends. ' +
      'Ocean life remains understudied.';
    mousedown(findButton(card, RUN_BTN_LABEL));
    await flushMicrotasks();

    const results = card.querySelector('.assist-submit-check-results');
    expect(results.textContent).toMatch(/Smith/);
    expect(results.textContent).toMatch(/Matched/);
    expect(results.textContent).toMatch(/Doe/);
    expect(results.textContent).toMatch(/Cited but not in your list/);
    expect(results.textContent).toMatch(/Jones/);
    expect(results.textContent).toMatch(/never cited/);
  });

  test('an empty citation library shows a kind suggestion instead of findings', async () => {
    chrome.storage.local.get.mockImplementation(async key => {
      const k = typeof key === 'string' ? key : key[0];
      if (k === 'citationIndex') {
        return { citationIndex: [] };
      }
      return {};
    });

    mountFixture();
    await init();
    const card = document.getElementById(CARD_ID);
    mousedown(findButton(card, CHECK_BTN_LABEL));

    const textarea = card.querySelector('textarea');
    textarea.value = 'Some essay text (Smith, 2020).';
    mousedown(findButton(card, RUN_BTN_LABEL));
    await flushMicrotasks();

    const results = card.querySelector('.assist-submit-check-results');
    expect(results.textContent).toMatch(/haven't saved any sources/i);
    const status = card.querySelector('[role="status"]');
    expect(status.textContent).toMatch(/no saved citations/i);
  });

  test('does nothing when the companion feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    mountFixture();
    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('does nothing when not on a Canvas assignment page', async () => {
    isCanvasAssignmentPage.mockReturnValue(false);
    mountFixture();
    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('does nothing when no submit affordance is present', async () => {
    mountFixture({ withSubmit: false });
    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('is idempotent: calling init twice does not duplicate the card', async () => {
    mountFixture();
    await init();
    await init();

    expect(document.querySelectorAll(`#${CARD_ID}`)).toHaveLength(1);
  });

  test('cleanup removes the card', async () => {
    mountFixture();
    await init();
    expect(document.getElementById(CARD_ID)).not.toBeNull();

    cleanup();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});
