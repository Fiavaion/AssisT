/**
 * @jest-environment jsdom
 *
 * The three Google Classroom readers, wired end to end with the real adapter and the real AssisT home.
 *
 * Classroom renders a page after its address changes, so a reader that took the page's text when its
 * control was made read an empty or previous page. The reader is the home's page action for the kind
 * of page the address says, and the text is read when the main button is pressed.
 */

const mockToasts = [];
const mockInits = {};
const mockChanges = {};

jest.mock('../../../../src/core/ui/toast.js', () => ({
  showToast: message => mockToasts.push(message),
}));

jest.mock('../../../../src/content/utils/storage-utils.js', () => ({
  initFeatureSettings: (key, defaults, onInit, onChange) => {
    mockInits[key] = onInit;
    mockChanges[key] = onChange;
  },
}));

const COURSE = 'ODY1MTQz';
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const original = window.location;

function goTo(url) {
  Object.defineProperty(window, 'location', { configurable: true, value: new URL(url) });
}

/** The module, switched on, with read aloud injected the way the content script does it. */
async function start(url) {
  jest.resetModules();
  mockToasts.length = 0;
  goTo(url);
  const readAloud = require('../../../../src/features/lms/lms-read-aloud.js');
  const classroom = require('../../../../src/features/lms/googleClassroom.js');
  const readText = jest.fn();
  readAloud.initializeLmsReadAloud(readText, { enabled: true });
  mockInits.googleClassroomIntegration({ enabled: true });
  await settle();
  await settle();
  return { classroom, readText, readAloud };
}

const mainBtn = () => document.querySelector('#assist-lms-home .assist-lms-home__main');
/** The main button's name: its text without the decorative mark the home puts in front. */
const mainLabel = () =>
  mainBtn() &&
  [...mainBtn().childNodes]
    .filter(node => !(node.nodeType === 1 && node.getAttribute('aria-hidden') === 'true'))
    .map(node => node.textContent)
    .join('')
    .trim();
const press = () => mainBtn().click();

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: original });
});

describe('the stream', () => {
  it('offers Read the stream before the posts have rendered, and reads what is there when pressed', async () => {
    const { readText } = await start(`https://classroom.google.com/c/${COURSE}`);
    expect(mainLabel()).toBe('Read the stream');

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><div data-stream-item-id="1"><span></span>
        <div><div><div><h2><span>Post by Orla Kinsella</span></h2></div></div></div>
        <div><div><span>The crit moves to Thursday.</span></div></div>
      </div></div>`
    );
    press();

    expect(readText).toHaveBeenCalledTimes(1);
    expect(readText.mock.calls[0][0]).toBe('Post by Orla Kinsella. The crit moves to Thursday.');
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('1');
    expect(document.querySelector('.assist-google-classroom-fab')).toBeNull();
  });

  it('says there is nothing to read when the stream is still empty', async () => {
    const { readText, readAloud } = await start(`https://classroom.google.com/c/${COURSE}`);
    press();
    expect(readText).not.toHaveBeenCalled();
    expect(mockToasts).toContain(readAloud.NOTHING_TO_READ_MESSAGE);
  });
});

describe('classwork', () => {
  it('reads each row once, as type, title and due line', async () => {
    const { readText } = await start(`https://classroom.google.com/w/${COURSE}/t/all`);
    expect(mainLabel()).toBe('Read the classwork');

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><ol>
        <li data-stream-item-id="3"><div><div>Assignment</div><i aria-hidden="true">assignment</i></div>
          <div><span>Brief 01</span><div>Due 30 Nov</div><div>Due 30 Nov</div></div></li>
        <li data-stream-item-id="4"><div><div>Material</div></div><div><span>Reading list</span></div></li>
      </ol></div>`
    );
    press();

    expect(readText.mock.calls[0][0]).toBe(
      'Assignment. Brief 01. Due 30 Nov. Material. Reading list'
    );
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('3');
  });
});

describe('an assignment', () => {
  it('offers Read this assignment, and reads nothing until the page has the assignment', async () => {
    const workId = btoa('42').replace(/=+$/, '');
    const { readText, readAloud } = await start(
      `https://classroom.google.com/c/${COURSE}/a/${workId}/details`
    );
    expect(mainLabel()).toBe('Read this assignment');

    press();
    expect(readText).not.toHaveBeenCalled();
    expect(mockToasts).toContain(readAloud.NOTHING_TO_READ_MESSAGE);

    document.documentElement.setAttribute('lang', 'en-GB');
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><div><div data-stream-item-id="42">
        <div><h1><span>Brief 01</span></h1></div>
      </div><div><span>Design a type specimen sheet.</span></div></div></div>`
    );
    press();

    expect(readText).toHaveBeenCalledTimes(1);
    expect(readText.mock.calls[0][0]).toBe('Brief 01. Design a type specimen sheet.');
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('42');
  });
});

describe('moving between pages', () => {
  it('swaps the action for the new page, and sets none on a page with no reader', async () => {
    const { classroom } = await start(`https://classroom.google.com/c/${COURSE}`);
    expect(mainLabel()).toBe('Read the stream');

    goTo(`https://classroom.google.com/w/${COURSE}/t/all`);
    await classroom.googleClassroom_reinit();
    expect(document.querySelectorAll('.assist-lms-home__main')).toHaveLength(1);
    expect(mainLabel()).toBe('Read the classwork');

    goTo('https://classroom.google.com/a/not-turned-in/all');
    await classroom.googleClassroom_reinit();
    expect(mainBtn()).toBeNull();
  });

  it('leaves the later action when two re-mounts overlap', async () => {
    const { classroom } = await start(`https://classroom.google.com/c/${COURSE}`);
    goTo(`https://classroom.google.com/w/${COURSE}/t/all`);
    await Promise.all([classroom.googleClassroom_reinit(), classroom.googleClassroom_reinit()]);
    expect(document.querySelectorAll('.assist-lms-home__main')).toHaveLength(1);
    expect(mainLabel()).toBe('Read the classwork');

    classroom.googleClassroom_cleanup();
    expect(mainBtn()).toBeNull();
  });
});

describe('the integration switched off', () => {
  it('clears the action, and sets none while it is off', async () => {
    const { classroom } = await start(`https://classroom.google.com/c/${COURSE}`);
    expect(mainBtn()).not.toBeNull();

    mockChanges.googleClassroomIntegration({ enabled: false });
    expect(mainBtn()).toBeNull();

    await classroom.googleClassroom_initialize();
    await settle();
    expect(mainBtn()).toBeNull();
  });

  it('sets no reader when switched off before the reader is ready', async () => {
    jest.resetModules();
    goTo(`https://classroom.google.com/c/${COURSE}`);
    require('../../../../src/features/lms/googleClassroom.js');
    mockInits.googleClassroomIntegration({ enabled: true });
    // The adapter is still loading: the switch goes off before the reader can be set.
    mockChanges.googleClassroomIntegration({ enabled: false });
    await settle();
    await settle();
    expect(mainBtn()).toBeNull();
  });
});
