/**
 * Two callers must never put AssisT into the same page at once.
 *
 * AssisT is injected into a page from three places: a tab finishing loading, a catch-up sweep after
 * an install or a browser restart, and the moment a student grants access to all sites. Nothing in
 * the content script stops a second evaluation, so if two of those reach one tab at the same moment
 * the student gets two of every listener and two of every floating control.
 *
 * The other suites in this directory read the worker as source, which cannot see a race. This one
 * runs the real listeners the worker registers, against a faked `chrome` whose PING can be held
 * open, so a second caller is guaranteed to arrive while the first is still mid-injection.
 */

/** A promise with its resolve/reject exposed, to hold an injection open. */
function deferred() {
  let settle;
  const promise = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });
  return { promise, ...settle };
}

/**
 * A stand-in for the `chrome` namespace.
 *
 * Anything the worker touches at import time answers with a callable proxy, so the worker can
 * register all of its listeners without the test having to model APIs it is not about to exercise.
 * `addListener` calls are recorded by path ('permissions.onAdded'), and `overrides` replaces named
 * calls ('tabs.query') with the behaviour a test needs.
 */
function fakeChrome(overrides) {
  const listeners = new Map();

  const node = path => {
    const callable = function () {};
    return new Proxy(callable, {
      apply(_target, _thisArg, args) {
        const override = overrides[path];
        if (override) {
          return override(...args);
        }
        if (path.endsWith('.addListener')) {
          const event = path.slice(0, -'.addListener'.length);
          const found = listeners.get(event) || [];
          found.push(args[0]);
          listeners.set(event, found);
          return undefined;
        }
        return Promise.resolve(undefined);
      },
      get(_target, prop) {
        if (typeof prop !== 'string' || prop === 'then' || prop === 'inspect') {
          return undefined;
        }
        return node(path ? `${path}.${prop}` : prop);
      },
    });
  };

  return {
    api: node(''),
    /** The single listener registered for an event, e.g. 'permissions.onAdded'. */
    listener(event) {
      const found = listeners.get(event) || [];
      if (found.length !== 1) {
        throw new Error(`expected one listener for ${event}, found ${found.length}`);
      }
      return found[0];
    },
  };
}

const CONTENT_SCRIPT = 'assets/content-simple.js';

describe('injecting one tab from two callers at once', () => {
  let chromeFake;
  let ping;
  let injectedFiles;
  let toasted;
  let tabs;
  let realChrome;

  beforeEach(() => {
    realChrome = global.chrome;
    jest.resetModules();
    injectedFiles = [];
    toasted = [];
    ping = deferred();
    tabs = [{ id: 7, url: 'https://example.com/article' }];

    chromeFake = fakeChrome({
      'runtime.getManifest': () => ({ content_scripts: [{ js: [CONTENT_SCRIPT] }] }),
      // The worker reads its settings as it starts; empty storage is enough for this suite.
      'storage.local.get': () => Promise.resolve({}),
      'storage.sync.get': () => Promise.resolve({}),
      'storage.session.get': () => Promise.resolve({}),
      'permissions.contains': () => Promise.resolve(true),
      'tabs.query': query => Promise.resolve(query?.active ? [tabs[0]] : tabs.slice()),
      'tabs.get': tabId => Promise.resolve(tabs.find(tab => tab.id === tabId)),
      // The page is asked whether AssisT is already there. Held open until the test releases it,
      // which is what lets a second caller arrive mid-injection.
      'tabs.sendMessage': () => ping.promise,
      'scripting.executeScript': options => {
        if (options.files) {
          injectedFiles.push(options.target.tabId);
        } else {
          toasted.push(options.target.tabId);
        }
        return Promise.resolve([]);
      },
    });

    global.chrome = chromeFake.api;
    require('../../../src/background/service-worker.js');
  });

  afterEach(() => {
    global.chrome = realChrome;
  });

  /** Let the pending PING fail, as it does on a page with no AssisT in it yet. */
  const releasePing = () => {
    ping.reject(new Error('Receiving end does not exist'));
    return ping.promise.catch(() => {});
  };

  it('injects the tab once when a startup sweep and a permission grant race it', async () => {
    const startup = chromeFake.listener('runtime.onStartup')();
    const granted = chromeFake.listener('permissions.onAdded')({ origins: ['<all_urls>'] });

    await releasePing();
    await Promise.all([startup, granted]);

    expect(injectedFiles).toEqual([7]);
  });

  it('injects the tab once when the tab listener and a sweep race it', async () => {
    const loaded = chromeFake.listener('tabs.onUpdated')(7, { status: 'complete' }, tabs[0]);
    const swept = chromeFake.listener('runtime.onStartup')();

    await releasePing();
    await Promise.all([loaded, swept]);

    expect(injectedFiles).toEqual([7]);
  });

  it('injects the tab once when an install sweep and a permission grant race it', async () => {
    const installed = chromeFake.listener('runtime.onInstalled')({ reason: 'install' });
    const granted = chromeFake.listener('permissions.onAdded')({ origins: ['<all_urls>'] });

    await releasePing();
    await Promise.all([installed, granted]);

    expect(injectedFiles).toEqual([7]);
  });

  it('still injects and still confirms to the student when the permission is granted', async () => {
    const granted = chromeFake.listener('permissions.onAdded')({ origins: ['<all_urls>'] });

    await releasePing();
    await granted;

    expect(injectedFiles).toEqual([7]);
    expect(toasted).toEqual([7]);
  });

  it('leaves a page that already has AssisT alone', async () => {
    ping.resolve({ loaded: true });
    await chromeFake.listener('permissions.onAdded')({ origins: ['<all_urls>'] });

    expect(injectedFiles).toEqual([]);
    expect(toasted).toEqual([7]);
  });

  it('does nothing on a grant of some other permission', async () => {
    await chromeFake.listener('permissions.onAdded')({ permissions: ['downloads'] });

    expect(injectedFiles).toEqual([]);
    expect(toasted).toEqual([]);
  });
});
