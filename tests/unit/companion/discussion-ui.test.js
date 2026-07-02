jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-ui.js'),
  isCanvasDiscussionPage: jest.fn(),
}));

import { init, cleanup } from '../../../src/features/companion/discussion-ui.js';
import { isCompanionEnabled } from '../../../src/features/companion/companion-settings.js';
import { isCanvasDiscussionPage } from '../../../src/features/companion/companion-ui.js';

const ENTRY_CARD_ID = 'assist-companion-discussion';
const VIEW_CARD_ID = 'assist-companion-discussion-view';
const SCRIPTS_CARD_ID = 'assist-companion-discussion-scripts';

/** A 3-post thread: Alice (top level), Bob (reply to Alice), Carol (top level). */
function mountFixture() {
  document.body.innerHTML = `
    <div class="discussion-entries" id="discussion_subentries">
      <div class="discussion_entry" id="entry_1">
        <div class="author_name">Alice</div>
        <div class="message">Top level post from Alice.</div>
        <div class="replies">
          <div class="discussion_entry" id="entry_2">
            <div class="author_name">Bob</div>
            <div class="message">Reply from Bob.</div>
          </div>
        </div>
      </div>
      <div class="discussion_entry" id="entry_3">
        <div class="author_name">Carol</div>
        <div class="message">Another top level post from Carol.</div>
      </div>
    </div>
  `;
}

function dispatchClick(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function flushPromises() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function findButtonByText(root, text) {
  return Array.from(root.querySelectorAll('button')).find(btn => btn.textContent === text);
}

describe('discussion-ui', () => {
  beforeEach(() => {
    mountFixture();
    isCompanionEnabled.mockResolvedValue(true);
    isCanvasDiscussionPage.mockReturnValue(true);

    global.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    window.speechSynthesis.speak = jest.fn();
    window.speechSynthesis.cancel = jest.fn();

    navigator.clipboard = { writeText: jest.fn().mockResolvedValue(undefined) };
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  test('does nothing when the companion feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    await init();
    expect(document.getElementById(ENTRY_CARD_ID)).toBeNull();
  });

  test('does nothing off a Canvas discussion page', async () => {
    isCanvasDiscussionPage.mockReturnValue(false);
    await init();
    expect(document.getElementById(ENTRY_CARD_ID)).toBeNull();
  });

  test('mounts the entry card in-flow before the entries container with a correct summary', async () => {
    await init();

    const card = document.getElementById(ENTRY_CARD_ID);
    expect(card).not.toBeNull();
    expect(card.className).not.toMatch(/--floating/);

    const container = document.getElementById('discussion_subentries');
    expect(card.nextElementSibling).toBe(container);

    const summaryText = card.lastElementChild.querySelector('p').textContent;
    expect(summaryText).toBe('3 posts from 3 people, replies up to 1 deep');
  });

  test('entry card is idempotent: calling init twice does not duplicate the card', async () => {
    await init();
    await init();
    expect(document.querySelectorAll(`#${ENTRY_CARD_ID}`)).toHaveLength(1);
  });

  test('"Open readable view" lists all 3 posts in order with a reply-to prefix on the nested post', async () => {
    await init();
    const entryCard = document.getElementById(ENTRY_CARD_ID);
    dispatchClick(findButtonByText(entryCard, 'Open readable view'));

    const viewCard = document.getElementById(VIEW_CARD_ID);
    expect(viewCard).not.toBeNull();

    const items = viewCard.querySelectorAll('li');
    expect(items).toHaveLength(3);

    expect(items[0].querySelector('strong').textContent).toBe('Alice');
    expect(items[0].textContent).not.toMatch(/reply to/);

    expect(items[1].querySelector('strong').textContent).toBe('Bob');
    expect(items[1].textContent).toContain('↳ reply to Alice');

    expect(items[2].querySelector('strong').textContent).toBe('Carol');
    expect(items[2].textContent).not.toMatch(/reply to/);

    expect(viewCard.textContent).not.toMatch(/showing first/i);
  });

  test('reading a post via 🔊 cancels any current speech and speaks the post text', async () => {
    await init();
    dispatchClick(findButtonByText(document.getElementById(ENTRY_CARD_ID), 'Open readable view'));

    const viewCard = document.getElementById(VIEW_CARD_ID);
    const readBtn = findButtonByText(viewCard.querySelectorAll('li')[0], '🔊');
    dispatchClick(readBtn);

    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
    expect(window.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    const utterance = window.speechSynthesis.speak.mock.calls[0][0];
    expect(utterance.text).toBe('Top level post from Alice.');
  });

  test('"Reply starters" lists starters with «placeholders» and copies a template on click', async () => {
    await init();
    dispatchClick(findButtonByText(document.getElementById(ENTRY_CARD_ID), 'Reply starters'));

    const scriptsCard = document.getElementById(SCRIPTS_CARD_ID);
    expect(scriptsCard).not.toBeNull();

    const starterParagraphs = Array.from(scriptsCard.querySelectorAll('ul li p'));
    expect(starterParagraphs.length).toBeGreaterThanOrEqual(3);
    starterParagraphs.forEach(p => expect(p.textContent).toMatch(/«[^»]+»/));

    const copyBtn = findButtonByText(starterParagraphs[0].parentElement, '📋 Copy');
    dispatchClick(copyBtn);
    await flushPromises();

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(starterParagraphs[0].textContent);
    const status = scriptsCard.querySelector('[role="status"]');
    expect(status.textContent).toBe('Copied — paste and fill in the blanks');
  });

  test('the group-script <select> switches the displayed template on change', async () => {
    await init();
    dispatchClick(findButtonByText(document.getElementById(ENTRY_CARD_ID), 'Reply starters'));

    const scriptsCard = document.getElementById(SCRIPTS_CARD_ID);
    const select = scriptsCard.querySelector('select');
    expect(select.options.length).toBeGreaterThanOrEqual(5);

    const initialTemplateText = select.nextElementSibling.querySelector('p').textContent;
    expect(initialTemplateText).toMatch(/«[^»]+»/);

    select.value = 'ask-help';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    const updatedTemplateText = select.nextElementSibling.querySelector('p').textContent;
    expect(updatedTemplateText).not.toBe(initialTemplateText);
    expect(updatedTemplateText).toMatch(/stuck/i);
  });

  test('cleanup removes all three cards and stops speech', async () => {
    await init();
    dispatchClick(findButtonByText(document.getElementById(ENTRY_CARD_ID), 'Open readable view'));
    dispatchClick(findButtonByText(document.getElementById(ENTRY_CARD_ID), 'Reply starters'));

    expect(document.getElementById(ENTRY_CARD_ID)).not.toBeNull();
    expect(document.getElementById(VIEW_CARD_ID)).not.toBeNull();
    expect(document.getElementById(SCRIPTS_CARD_ID)).not.toBeNull();

    cleanup();

    expect(document.getElementById(ENTRY_CARD_ID)).toBeNull();
    expect(document.getElementById(VIEW_CARD_ID)).toBeNull();
    expect(document.getElementById(SCRIPTS_CARD_ID)).toBeNull();
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });
});
