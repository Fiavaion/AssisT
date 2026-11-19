/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://classroom.google.com/"}
 *
 * This page's reading time on Google Classroom: on an assignment page it counts the instructions,
 * not the page around them (icon names, tooltips, the teacher, the class comments); elsewhere it
 * counts the main region without icon names and tooltips. Fixtures are synthetic
 * (classroom-assignment-fixtures.js: measured on the teacher view, student view unmeasured).
 */

jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  ...jest.requireActual('../../../src/features/companion/companion-settings.js'),
  isCompanionEnabled: jest.fn(),
}));

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const thisPage = require('../../../src/features/companion/this-page-ui.js');
const {
  COURSE_ID,
  WORK_ID,
  OTHER_ITEM_ID,
  assignmentDoc,
} = require('../adapters/classroom-assignment-fixtures.js');

const TOGGLE_ID = 'assist-companion-this-page-toggle';
const CARD_ID = 'assist-companion-this-page';

const words = (word, n) => Array.from({ length: n }, () => word).join(' ');

function showDoc(doc) {
  document.documentElement.lang = doc.documentElement.lang || 'en-GB';
  document.body.innerHTML = doc.body.innerHTML;
}

async function readingTime() {
  await thisPage.init();
  document
    .getElementById(TOGGLE_ID)
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
  const heading = Array.from(document.querySelectorAll(`#${CARD_ID} h3`)).find(
    h => h.textContent === 'Reading time'
  );
  return heading.nextElementSibling.textContent;
}

beforeEach(() => {
  isCompanionEnabled.mockResolvedValue(true);
  chrome.storage.local.get.mockResolvedValue({});
});

afterEach(() => {
  thisPage.cleanup();
  window.history.pushState({}, '', '/');
});

test('an assignment page counts the instructions only, not the comments around them', async () => {
  window.history.pushState({}, '', `/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`);
  const doc = assignmentDoc({ instructions: words('build', 450) });
  doc
    .querySelector('[role="main"]')
    .insertAdjacentHTML('beforeend', `<div><span>${words('comment', 900)}</span></div>`);
  showDoc(doc);
  // 450 words at 200 a minute; the 900 words of comments would make it 7 minutes.
  expect(await readingTime()).toBe('About 3 minutes to read');
});

test('an assignment page it cannot read counts nothing, not the page around it', async () => {
  window.history.pushState({}, '', `/u/0/c/${COURSE_ID}/a/${WORK_ID}/details`);
  // The page still shows another assignment, with its comments.
  const doc = assignmentDoc({ itemId: OTHER_ITEM_ID, instructions: words('build', 450) });
  doc
    .querySelector('[role="main"]')
    .insertAdjacentHTML('beforeend', `<div><span>${words('comment', 900)}</span></div>`);
  showDoc(doc);
  expect(await readingTime()).toBe("There's no text on this page to time.");
});

test('a page left behind by in-place navigation, hidden by the browser, is not the one timed', async () => {
  // Measured on Classroom: earlier pages stay in the document, before the live one, hidden only by
  // a stylesheet. jsdom has no layout, so the browser's answer is stubbed.
  window.history.pushState({}, '', `/u/0/c/${COURSE_ID}`);
  document.body.innerHTML = `
    <div role="main" id="stale"><p>${words('old', 2000)}</p></div>
    <div role="main" id="live"><p>${words('stream', 300)}</p></div>`;
  document.getElementById('stale').checkVisibility = () => false;
  document.getElementById('live').checkVisibility = () => true;
  expect(await readingTime()).toBe('About 2 minutes to read');
});

test('another Classroom page counts the main region without icon names or tooltips', async () => {
  window.history.pushState({}, '', `/u/0/c/${COURSE_ID}`);
  document.body.innerHTML = `
    <nav aria-label="Main menu">${words('menu', 900)}</nav>
    <div role="main">
      <p>${words('stream', 300)}</p>
      <i aria-hidden="true">${words('more_vert', 900)}</i>
      <div role="tooltip" aria-hidden="true">${words('tip', 900)}</div>
    </div>`;
  expect(await readingTime()).toBe('About 2 minutes to read');
});
