/**
 * @jest-environment jsdom
 *
 * The Canvas and Moodle readers are the AssisT home's page action.
 *
 * Each reader used to be a round 56px button fixed 20px from the bottom-right corner, outside the
 * shared corner rail, beside the AssisT home that now holds every other learning-site control. The
 * reader is the home's main action instead: "Read this assignment", "Read this discussion" or "Read
 * this page", short label "Read". The adapters are mocked so each test chooses the page type and
 * what the page holds; the home is the real one.
 */

const mockPage = { canvas: 'assignment', moodle: 'assignment' };
const mockContent = {};
/** What the adapters' wait-for-content resolves on; a test swaps in a held promise. */
const mockWait = { content: () => Promise.resolve(true) };
const mockInits = {};
const mockChanges = {};

jest.mock('../../../../src/core/ui/toast.js', () => ({ showToast: () => {} }));

jest.mock('../../../../src/content/utils/storage-utils.js', () => ({
  initFeatureSettings: (key, defaults, onInit, onChange) => {
    mockInits[key] = onInit;
    mockChanges[key] = onChange;
  },
}));

jest.mock('../../../../src/adapters/canvas-adapter.js', () => ({
  CanvasPageType: { ASSIGNMENT: 'assignment', QUIZ: 'quiz', OTHER: 'other' },
  detectCanvasPageType: () => mockPage.canvas,
  waitForCanvasContent: () => mockWait.content(),
  extractAssignmentContent: () => mockContent.assignment ?? null,
  extractQuizQuestions: () => [],
}));

jest.mock('../../../../src/adapters/moodle-adapter.js', () => ({
  MoodlePageType: { ASSIGNMENT: 'assignment', FORUM: 'forum', PAGE: 'page', OTHER: 'other' },
  detectMoodlePageType: () => mockPage.moodle,
  waitForMoodleContent: () => mockWait.content(),
  extractAssignmentContent: () => mockContent.assignment ?? null,
  extractForumPosts: () => mockContent.posts ?? null,
  extractPageContent: () => mockContent.page ?? null,
}));

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
};

const mainBtn = () => document.querySelector('#assist-lms-home .assist-lms-home__main');
/** The main button's name: its text without the decorative mark the home puts in front. */
const mainLabel = () =>
  [...mainBtn().childNodes]
    .filter(node => !(node.nodeType === 1 && node.getAttribute('aria-hidden') === 'true'))
    .map(node => node.textContent)
    .join('')
    .trim();
const anyReaderFab = () => document.querySelector('[class*="-fab"]');

/** One platform module, switched on, with read aloud injected the way the content script does it. */
async function start(platform) {
  jest.resetModules();
  const readAloud = require('../../../../src/features/lms/lms-read-aloud.js');
  const module = require(`../../../../src/features/lms/${platform}.js`);
  const readText = jest.fn();
  readAloud.initializeLmsReadAloud(readText, { enabled: true });
  mockInits[`${platform}Integration`]({ enabled: true });
  await settle();
  return { module, readText };
}

/** Hold every wait-for-content until the returned function is called. */
function holdContent() {
  let release;
  const held = new Promise(resolve => {
    release = () => resolve(true);
  });
  mockWait.content = () => held;
  return release;
}

beforeEach(() => {
  document.body.innerHTML = '';
  for (const key of Object.keys(mockContent)) {
    delete mockContent[key];
  }
  mockWait.content = () => Promise.resolve(true);
});

describe('Canvas', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="application"></div>';
    mockPage.canvas = 'assignment';
  });

  it('sets "Read this assignment" as the page action, and reads the assignment when pressed', async () => {
    const element = document.createElement('section');
    mockContent.assignment = { title: 'Essay one', text: 'Compare the two sources.', element };
    const { readText } = await start('canvas');

    expect(mainLabel()).toBe('Read this assignment');
    mainBtn().click();

    expect(readText).toHaveBeenCalledTimes(1);
    expect(readText.mock.calls[0][0]).toBe('Essay one. Compare the two sources.');
    expect(readText.mock.calls[0][1]).toBe(element);
    expect(anyReaderFab()).toBeNull();
  });

  it('sets no action on a page with no reader, and clears the old one when the page changes', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Body', element: null };
    const { module } = await start('canvas');
    expect(mainBtn()).not.toBeNull();

    mockPage.canvas = 'other';
    await module.canvas_reinit();
    expect(mainBtn()).toBeNull();
  });

  it('clears the action on cleanup and when Canvas integration is switched off', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Body', element: null };
    const { module } = await start('canvas');
    module.canvas_cleanup();
    expect(mainBtn()).toBeNull();

    await module.canvas_reinit();
    expect(mainBtn()).not.toBeNull();
    mockChanges.canvasIntegration({ enabled: false });
    expect(mainBtn()).toBeNull();
  });

  it('leaves no reader from the old page when the page changes while the assignment loads', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Body', element: null };
    const release = holdContent();
    const { module } = await start('canvas');

    mockPage.canvas = 'other';
    const reinit = module.canvas_reinit();
    release();
    await reinit;
    await settle();
    expect(mainBtn()).toBeNull();
  });

  it('sets no reader when Canvas integration is switched off while the assignment loads', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Body', element: null };
    const release = holdContent();
    await start('canvas');

    mockChanges.canvasIntegration({ enabled: false });
    release();
    await settle();
    expect(mainBtn()).toBeNull();
  });

  it('reads the assignment as the page shows it when pressed, not as it was at load', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Draft brief.', element: null };
    const { readText } = await start('canvas');

    // Canvas re-renders the description in place: new text, a new element.
    const element = document.createElement('section');
    mockContent.assignment = { title: 'Essay one', text: 'Final brief.', element };
    mainBtn().click();
    expect(readText.mock.calls[0][0]).toBe('Essay one. Final brief.');
    expect(readText.mock.calls[0][1]).toBe(element);
  });

  it('reads what it found at load when the assignment cannot be found at the press', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Draft brief.', element: null };
    const { readText } = await start('canvas');

    delete mockContent.assignment;
    mainBtn().click();
    expect(readText.mock.calls[0][0]).toBe('Essay one. Draft brief.');
  });

  it('sets no action while Canvas integration is off', async () => {
    mockContent.assignment = { title: 'Essay one', text: 'Body', element: null };
    jest.resetModules();
    require('../../../../src/features/lms/canvas.js');
    mockInits.canvasIntegration({ enabled: false });
    await settle();
    expect(mainBtn()).toBeNull();
  });
});

describe('Moodle', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="page-wrapper"></div>';
  });

  it('sets "Read this assignment" on an assignment and reads it when pressed', async () => {
    mockPage.moodle = 'assignment';
    const element = document.createElement('div');
    mockContent.assignment = { title: 'Brief', text: 'Make a poster.', element };
    const { readText } = await start('moodle');

    expect(mainLabel()).toBe('Read this assignment');
    mainBtn().click();
    expect(readText.mock.calls[0][0]).toBe('Brief. Make a poster.');
    expect(readText.mock.calls[0][1]).toBe(element);
  });

  it('sets "Read this discussion" on a forum and reads the posts when pressed', async () => {
    mockPage.moodle = 'forum';
    const element = document.createElement('article');
    mockContent.posts = [{ author: 'Ada', content: 'First thought.', element }];
    const { readText } = await start('moodle');

    expect(mainLabel()).toBe('Read this discussion');
    mainBtn().click();
    expect(readText.mock.calls[0][0]).toBe('Ada says: First thought.');
    expect(readText.mock.calls[0][1]).toBe(element);
  });

  it('sets "Read this page" on a page resource and reads it when pressed', async () => {
    mockPage.moodle = 'page';
    const element = document.createElement('div');
    mockContent.page = { title: 'Week one', text: 'Welcome.', element };
    const { readText } = await start('moodle');

    expect(mainLabel()).toBe('Read this page');
    mainBtn().click();
    expect(readText.mock.calls[0][0]).toBe('Week one. Welcome.');
    expect(readText.mock.calls[0][1]).toBe(element);
    expect(anyReaderFab()).toBeNull();
  });

  it('clears the action when the page changes to one with no reader, on cleanup and when switched off', async () => {
    mockPage.moodle = 'page';
    mockContent.page = { title: 'Week one', text: 'Welcome.', element: null };
    const { module } = await start('moodle');
    expect(mainBtn()).not.toBeNull();

    mockPage.moodle = 'other';
    await module.moodle_reinit();
    await settle();
    expect(mainBtn()).toBeNull();

    mockPage.moodle = 'page';
    await module.moodle_reinit();
    await settle();
    expect(mainLabel()).toBe('Read this page');
    module.moodle_cleanup();
    expect(mainBtn()).toBeNull();

    await module.moodle_reinit();
    await settle();
    expect(mainBtn()).not.toBeNull();
    mockChanges.moodleIntegration({ enabled: false });
    expect(mainBtn()).toBeNull();
  });

  it('leaves no reader from the old page when the page changes while the content loads', async () => {
    mockPage.moodle = 'page';
    mockContent.page = { title: 'Week one', text: 'Welcome.', element: null };
    const release = holdContent();
    const { module } = await start('moodle');

    mockPage.moodle = 'other';
    const reinit = module.moodle_reinit();
    release();
    await reinit;
    await settle();
    expect(mainBtn()).toBeNull();
  });

  it('sets no reader when Moodle integration is switched off while the content loads', async () => {
    mockPage.moodle = 'page';
    mockContent.page = { title: 'Week one', text: 'Welcome.', element: null };
    const release = holdContent();
    await start('moodle');

    mockChanges.moodleIntegration({ enabled: false });
    release();
    await settle();
    expect(mainBtn()).toBeNull();
  });

  it('sets no action while Moodle integration is off', async () => {
    mockPage.moodle = 'page';
    mockContent.page = { title: 'Week one', text: 'Welcome.', element: null };
    jest.resetModules();
    require('../../../../src/features/lms/moodle.js');
    mockInits.moodleIntegration({ enabled: false });
    await settle();
    expect(mainBtn()).toBeNull();
  });
});
