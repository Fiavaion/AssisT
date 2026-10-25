/**
 * The debug switch has to be off in a build nobody configured, or the redaction pass that put the
 * student's words behind it achieved nothing.
 */

import {
  debugLog,
  isDebugLoggingEnabled,
  setDebugLoggingForTests,
} from '../../../src/utils/debug-log.js';

describe('debugLog', () => {
  let spy;

  beforeEach(() => {
    spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    setDebugLoggingForTests(false);
  });

  afterEach(() => {
    spy.mockRestore();
    setDebugLoggingForTests(false);
  });

  test('is off in a build where nobody turned debug mode on', () => {
    expect(isDebugLoggingEnabled()).toBe(false);
    debugLog('[STT] Inserted text:', 'the whole essay');
    expect(spy).not.toHaveBeenCalled();
  });

  test('prints once the student has turned debug mode on', () => {
    setDebugLoggingForTests(true);
    debugLog('[STT] Inserted text:', 'the whole essay');
    expect(spy).toHaveBeenCalledWith('[STT] Inserted text:', 'the whole essay');
  });
});

describe('whenDebugModeKnown', () => {
  const saved = global.chrome;

  afterEach(() => {
    global.chrome = saved;
  });

  /** A fresh copy of the module, loaded against a storage holding `stored`. */
  function loadWith(stored) {
    global.chrome = {
      runtime: {},
      storage: {
        local: { get: (_key, callback) => setTimeout(() => callback(stored), 0) },
        onChanged: { addListener: () => {} },
      },
    };
    let mod;
    jest.isolateModules(() => {
      mod = require('../../../src/utils/debug-log.js');
    });
    return mod;
  }

  test('waits for the stored flag before answering', async () => {
    const mod = loadWith({ assist_settings: { appearance: { debug_mode: true } } });
    expect(mod.isDebugLoggingEnabled()).toBe(false);
    await expect(mod.whenDebugModeKnown()).resolves.toBe(true);
  });

  test('answers false when nobody turned it on', async () => {
    const mod = loadWith({});
    await expect(mod.whenDebugModeKnown()).resolves.toBe(false);
  });

  test('answers false in a realm with no storage', async () => {
    global.chrome = { runtime: {} };
    let mod;
    jest.isolateModules(() => {
      mod = require('../../../src/utils/debug-log.js');
    });
    await expect(mod.whenDebugModeKnown()).resolves.toBe(false);
  });
});
