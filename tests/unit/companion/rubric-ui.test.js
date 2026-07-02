jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasAssignmentPage: jest.fn(),
}));

import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasAssignmentPage } from '../../../src/features/companion/companion-ui.js';
import { init, cleanup } from '../../../src/features/companion/rubric-ui.js';

const CARD_ID = 'assist-companion-rubric';
const EXPLAIN_LABEL = '✨ Explain each row';

function buildRubricTable() {
  const table = document.createElement('table');
  table.className = 'rubric_table';
  table.innerHTML = `
    <tbody>
      <tr class="criterion">
        <td class="criterion_description description">
          <div class="description_title">Thesis clarity and argument structure</div>
        </td>
        <td class="points_form"><span class="points_possible">10</span> pts</td>
      </tr>
      <tr class="criterion">
        <td class="criterion_description description">
          <div class="description_title">Grammar and spelling</div>
        </td>
        <td class="points_form"><span class="points_possible">5</span> pts</td>
      </tr>
    </tbody>
  `;
  return table;
}

function mountFixture({ withTable = true } = {}) {
  const container = document.createElement('div');
  const heading = document.createElement('h1');
  heading.textContent = 'Essay on rivers';
  container.appendChild(heading);

  let table = null;
  if (withTable) {
    table = buildRubricTable();
    container.appendChild(table);
  }
  document.body.appendChild(container);
  return { container, table };
}

function mousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

describe('rubric-ui', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasAssignmentPage.mockReturnValue(true);
    // Default: no AI mode configured (mirrors the real chrome.storage.local default of {}).
    chrome.storage.local.get.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  test('renders an in-flow checklist with one checkbox per rubric criterion', async () => {
    const { table } = mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();

    const checkboxes = card.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);

    // Mounted directly after the rubric table (in-flow, not floating).
    expect(table.nextElementSibling).toBe(card);
    expect(card.className).not.toMatch(/floating/);
  });

  test('checklist item text is plain-language and imperative', async () => {
    mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    const labels = Array.from(card.querySelectorAll('label')).map(l => l.textContent);
    expect(labels[0]).toMatch(/thesis clarity/i);
    expect(labels[1]).toMatch(/grammar and spelling/i);
  });

  test('ticking a checkbox updates the live "N of M checked" status line', async () => {
    mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    const status = card.querySelector('[role="status"]');
    expect(status.textContent).toBe('0 of 2 checked');

    const checkbox = card.querySelectorAll('input[type="checkbox"]')[0];
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(status.textContent).toBe('1 of 2 checked');

    const secondCheckbox = card.querySelectorAll('input[type="checkbox"]')[1];
    secondCheckbox.checked = true;
    secondCheckbox.dispatchEvent(new Event('change'));
    expect(status.textContent).toBe('2 of 2 checked');

    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(status.textContent).toBe('1 of 2 checked');
  });

  test('does not show the AI "Explain each row" button when no AI mode is configured', async () => {
    mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    const buttonLabels = Array.from(card.querySelectorAll('button')).map(b => b.textContent);
    expect(buttonLabels).not.toContain(EXPLAIN_LABEL);
  });

  test('shows the AI explain button when an AI mode is configured, and renders glosses on click', async () => {
    chrome.storage.local.get.mockResolvedValue({
      aiMode: 'cloud',
      cloudProvider: 'anthropic',
      cloudModel: 'haiku-4.5',
      featureModelAutoSelect: true,
    });
    chrome.runtime.sendMessage.mockImplementation(async message => {
      if (message.action === 'CLOUD_LLM_GENERATE') {
        return {
          success: true,
          data: JSON.stringify([
            'The grader wants a clear one-sentence argument.',
            'The grader wants no spelling or grammar slips.',
          ]),
        };
      }
      return {};
    });

    mountFixture();
    await init();

    const card = document.getElementById(CARD_ID);
    const explainBtn = Array.from(card.querySelectorAll('button')).find(
      b => b.textContent === EXPLAIN_LABEL
    );
    expect(explainBtn).toBeDefined();

    mousedown(explainBtn);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const glosses = card.querySelectorAll('.assist-rubric-gloss');
    expect(glosses).toHaveLength(2);
    expect(glosses[0].textContent).toMatch(/clear one-sentence argument/);
    expect(glosses[1].textContent).toMatch(/no spelling or grammar slips/);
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

  test('does nothing when no rubric table is present', async () => {
    mountFixture({ withTable: false });
    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('is idempotent: calling init twice does not duplicate the card or checkboxes', async () => {
    mountFixture();
    await init();
    await init();

    const cards = document.querySelectorAll(`#${CARD_ID}`);
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  });

  test('cleanup removes the card', async () => {
    mountFixture();
    await init();
    expect(document.getElementById(CARD_ID)).not.toBeNull();

    cleanup();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});
