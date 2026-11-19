/**
 * @jest-environment jsdom
 *
 * "Use AssisT on this learning site": the popup's offer for a college's own Canvas or Moodle, which
 * the manifest cannot list. One press asks Chrome for that one site, nothing is asked or put into
 * the page before it, and a student can take the site back the same way.
 */

import { renderLearningSiteOffer } from '../../../src/popup/learning-site-offer.js';

const SITE = 'https://canvas.someuni.ie/*';
const CANVAS_MARKERS = {
  found: { canvasApp: true, canvasHeader: true },
  bodyClasses: [],
  keywords: '',
};

let banner;
let held;
let probeAnswer;
// What the manifest holds from install, and may ask for later, for AssisT's own services.
const MANIFEST = {
  host_permissions: ['https://huggingface.co/*'],
  optional_host_permissions: ['<all_urls>', 'https://api.anthropic.com/*'],
};

beforeEach(() => {
  document.body.innerHTML =
    '<section><div id="permission-banner" class="permission-banner">' +
    '<button id="btn-enable-all-sites">Enable Everywhere</button></div></section>';
  banner = document.getElementById('permission-banner');
  held = [];
  probeAnswer = { found: {}, bodyClasses: [], keywords: '' };

  chrome.permissions = {
    contains: jest.fn(({ origins }) =>
      Promise.resolve(origins.every(origin => held.includes('<all_urls>') || held.includes(origin)))
    ),
    request: jest.fn(({ origins }) => {
      held.push(...origins);
      return Promise.resolve(true);
    }),
    remove: jest.fn(({ origins }) => {
      held = held.filter(origin => !origins.includes(origin));
      return Promise.resolve(true);
    }),
  };
  chrome.scripting = {
    executeScript: jest.fn(() => Promise.resolve([{ result: probeAnswer }])),
  };
  chrome.runtime.getManifest = jest.fn(() => MANIFEST);
});

const tab = url => ({ id: 21, url });
const offerButton = offer => offer.querySelector('button');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('a host AssisT holds for one of its own services', () => {
  beforeEach(() => {
    held = ['https://huggingface.co/*'];
  });

  test('is never called a site the student added, and gets no offer', async () => {
    probeAnswer = { found: { canvasApp: true, canvasHeader: true }, bodyClasses: [], keywords: '' };
    expect(
      await renderLearningSiteOffer({ tab: tab('https://huggingface.co/models'), banner })
    ).toBeNull();
    expect(document.body.textContent).not.toMatch(/which you added/);
  });
});

describe('when the popup offers nothing', () => {
  test.each([
    ['a learning site the manifest lists', 'https://uni.instructure.com/courses/7'],
    ['Google Docs, which the manifest injects into', 'https://docs.google.com/document/d/1/edit'],
    ['a browser page', 'chrome://extensions/'],
    ['a local file', 'file:///C:/notes.html'],
  ])('%s', async (_name, url) => {
    expect(await renderLearningSiteOffer({ tab: tab(url), banner })).toBeNull();
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  test('a site AssisT already has, through access to all sites', async () => {
    held = ['<all_urls>'];
    expect(
      await renderLearningSiteOffer({ tab: tab('https://canvas.someuni.ie/'), banner })
    ).toBeNull();
  });

  test('no tab', async () => {
    expect(await renderLearningSiteOffer({ tab: undefined, banner })).toBeNull();
  });
});

describe('a site that looks like Canvas', () => {
  let offer;

  beforeEach(async () => {
    probeAnswer = CANVAS_MARKERS;
    offer = await renderLearningSiteOffer({
      tab: tab('https://canvas.someuni.ie/courses/7'),
      banner,
    });
  });

  test('is offered on its own, ahead of the all-sites control, naming the host and the LMS', () => {
    expect(offer).not.toBeNull();
    expect(offer.nextElementSibling).toBe(banner);
    expect(offer.textContent).toContain('canvas.someuni.ie');
    expect(offer.textContent).toContain('Canvas');
    expect(offerButton(offer).tagName).toBe('BUTTON');
    expect(offerButton(offer).textContent).toBe('Use AssisT on this learning site');
  });

  test('the probe only reads the page: it puts no script file into it and asks for nothing', () => {
    const [call] = chrome.scripting.executeScript.mock.calls[0];
    expect(call.target).toEqual({ tabId: 21 });
    expect(typeof call.func).toBe('function');
    expect(call.files).toBeUndefined();
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  test('a press asks Chrome for that one site, from inside the press itself', () => {
    offerButton(offer).click();
    // Synchronously: Chrome shows the prompt only while the user gesture is still current.
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: [SITE] });
  });

  test('works from the keyboard', () => {
    const button = offerButton(offer);
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: [SITE] });
  });

  test('says what happened in a live region that was there, empty, before the press', async () => {
    const status = offer.querySelector('[role="status"]');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');

    offerButton(offer).click();
    await flush();

    expect(offer.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toMatch(/AssisT is now on for canvas\.someuni\.ie/);
  });

  test('after a yes, offers to take the site back, and keeps the keyboard on that control', async () => {
    offerButton(offer).click();
    await flush();

    const stop = offerButton(offer);
    expect(stop.textContent).toBe('Stop using AssisT on this site');
    expect(document.activeElement).toBe(stop);
  });

  test('a no changes nothing and says so', async () => {
    chrome.permissions.request.mockResolvedValueOnce(false);
    offerButton(offer).click();
    await flush();

    expect(offer.querySelector('[role="status"]').textContent).toMatch(/Nothing changed/);
    expect(offerButton(offer).textContent).toBe('Use AssisT on this learning site');
    expect(offerButton(offer).getAttribute('aria-disabled')).toBe('false');
  });

  test('a failed request says so and can be tried again', async () => {
    chrome.permissions.request.mockRejectedValueOnce(new Error('boom'));
    offerButton(offer).click();
    await flush();

    expect(offer.querySelector('[role="status"]').textContent).toMatch(/could not ask/i);
    expect(offerButton(offer).getAttribute('aria-disabled')).toBe('false');
  });
});

test('a site that looks like Moodle names Moodle', async () => {
  probeAnswer = {
    found: { sesskeyInput: true },
    bodyClasses: ['path-my'],
    keywords: 'moodle, Dashboard',
  };
  const offer = await renderLearningSiteOffer({ tab: tab('https://vle.someuni.ie/my/'), banner });
  expect(offer.textContent).toContain('Moodle');
  expect(offer.textContent).toContain('vle.someuni.ie');
});

test('a site that looks like neither is offered quietly, with the all-sites control', async () => {
  const offer = await renderLearningSiteOffer({ tab: tab('https://example.com/'), banner });
  expect(banner.contains(offer)).toBe(true);
  expect(offer.textContent).toContain('example.com');
  expect(offer.textContent).not.toMatch(/Canvas|Moodle/);
  expect(offerButton(offer).textContent).toBe('Use AssisT on this learning site');
});

test('a page the probe cannot read is offered quietly', async () => {
  chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents'));
  const offer = await renderLearningSiteOffer({ tab: tab('https://example.com/'), banner });
  expect(banner.contains(offer)).toBe(true);
});

describe('a site the student added', () => {
  let offer;

  beforeEach(async () => {
    held = [SITE];
    offer = await renderLearningSiteOffer({
      tab: tab('https://canvas.someuni.ie/courses/7'),
      banner,
    });
  });

  test('offers to stop, without probing the page', () => {
    expect(offerButton(offer).textContent).toBe('Stop using AssisT on this site');
    expect(offer.textContent).toContain('canvas.someuni.ie');
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  test('a press gives that one site back and says so', async () => {
    offerButton(offer).click();
    expect(chrome.permissions.remove).toHaveBeenCalledWith({ origins: [SITE] });
    await flush();

    expect(offer.querySelector('[role="status"]').textContent).toMatch(
      /AssisT is off for canvas\.someuni\.ie/
    );
    expect(offerButton(offer).textContent).toBe('Use AssisT on this learning site');
  });
});
