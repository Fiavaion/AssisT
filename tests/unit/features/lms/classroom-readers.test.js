/**
 * @jest-environment jsdom
 *
 * The three Google Classroom read buttons, wired end to end with the real adapter.
 *
 * Classroom renders a page after its address changes, so a reader that took the page's text when the
 * button was made read an empty or previous page. The button now stands for the kind of page the
 * address says, and the text is read when it is pressed.
 */

const mockToasts = [];
const mockInits = {};

jest.mock('../../../../src/core/ui/toast.js', () => ({
  showToast: message => mockToasts.push(message),
}));

jest.mock('../../../../src/content/utils/storage-utils.js', () => ({
  initFeatureSettings: (key, defaults, onInit) => {
    mockInits[key] = onInit;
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

const fab = () => document.querySelector('.assist-google-classroom-fab');
const press = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: original });
});

describe('the stream', () => {
  it('offers Read Stream before the posts have rendered, and reads what is there when pressed', async () => {
    const { readText } = await start(`https://classroom.google.com/c/${COURSE}`);
    expect(fab()?.getAttribute('aria-label')).toBe('Read Stream');

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><div data-stream-item-id="1"><span></span>
        <div><div><div><h2><span>Post by Orla Kinsella</span></h2></div></div></div>
        <div><div><span>The crit moves to Thursday.</span></div></div>
      </div></div>`
    );
    press(fab());

    expect(readText).toHaveBeenCalledTimes(1);
    expect(readText.mock.calls[0][0]).toBe('Post by Orla Kinsella. The crit moves to Thursday.');
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('1');
  });

  it('says there is nothing to read when the stream is still empty', async () => {
    const { readText, readAloud } = await start(`https://classroom.google.com/c/${COURSE}`);
    press(fab());
    expect(readText).not.toHaveBeenCalled();
    expect(mockToasts).toContain(readAloud.NOTHING_TO_READ_MESSAGE);
  });
});

describe('classwork', () => {
  it('reads each row once, as type, title and due line', async () => {
    const { readText } = await start(`https://classroom.google.com/w/${COURSE}/t/all`);
    expect(fab()?.getAttribute('aria-label')).toBe('Read Classwork');

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><ol>
        <li data-stream-item-id="3"><div><div>Assignment</div><i aria-hidden="true">assignment</i></div>
          <div><span>Brief 01</span><div>Due 30 Nov</div><div>Due 30 Nov</div></div></li>
        <li data-stream-item-id="4"><div><div>Material</div></div><div><span>Reading list</span></div></li>
      </ol></div>`
    );
    press(fab());

    expect(readText.mock.calls[0][0]).toBe(
      'Assignment. Brief 01. Due 30 Nov. Material. Reading list'
    );
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('3');
  });
});

describe('an assignment', () => {
  it('offers Read Assignment, and reads nothing until the page has the assignment', async () => {
    const workId = btoa('42').replace(/=+$/, '');
    const { readText, readAloud } = await start(
      `https://classroom.google.com/c/${COURSE}/a/${workId}/details`
    );
    expect(fab()?.getAttribute('aria-label')).toBe('Read Assignment');

    press(fab());
    expect(readText).not.toHaveBeenCalled();
    expect(mockToasts).toContain(readAloud.NOTHING_TO_READ_MESSAGE);

    document.documentElement.setAttribute('lang', 'en-GB');
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="main"><div><div data-stream-item-id="42">
        <div><h1><span>Brief 01</span></h1></div>
      </div><div><span>Design a type specimen sheet.</span></div></div></div>`
    );
    press(fab());

    expect(readText).toHaveBeenCalledTimes(1);
    expect(readText.mock.calls[0][0]).toBe('Brief 01. Design a type specimen sheet.');
    expect(readText.mock.calls[0][1].getAttribute('data-stream-item-id')).toBe('42');
  });
});

describe('moving between pages', () => {
  it('swaps the button for the new page, and leaves none on a page with no reader', async () => {
    const { classroom } = await start(`https://classroom.google.com/c/${COURSE}`);
    expect(document.querySelectorAll('.assist-google-classroom-fab')).toHaveLength(1);

    goTo(`https://classroom.google.com/w/${COURSE}/t/all`);
    await classroom.googleClassroom_reinit();
    expect(document.querySelectorAll('.assist-google-classroom-fab')).toHaveLength(1);
    expect(fab().getAttribute('aria-label')).toBe('Read Classwork');

    goTo('https://classroom.google.com/a/not-turned-in/all');
    await classroom.googleClassroom_reinit();
    expect(fab()).toBeNull();
  });

  it('leaves one button when two re-mounts overlap', async () => {
    const { classroom } = await start(`https://classroom.google.com/c/${COURSE}`);
    goTo(`https://classroom.google.com/w/${COURSE}/t/all`);
    await Promise.all([classroom.googleClassroom_reinit(), classroom.googleClassroom_reinit()]);
    expect(document.querySelectorAll('.assist-google-classroom-fab')).toHaveLength(1);
  });
});
