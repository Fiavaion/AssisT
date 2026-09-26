/**
 * @jest-environment jsdom
 *
 * The popup's cloud AI panel asks Chrome for the provider's host permission in the same click that
 * saves its key (ADR 0006: Anthropic, OpenAI and Perplexity are optional host permissions).
 *
 * Chrome shows a permission prompt only from inside the gesture, and the gesture does not survive
 * an `await`, so the request must already have been made when the event handler returns. A refused
 * permission saves nothing and records no consent: the key stays in the field for another try.
 *
 * An install from before the change has its consent carried over but not the permission. Its panel
 * shows a button that asks Chrome for it, which works from the keyboard like any other.
 */

jest.mock('../../../src/core/storage/secure-key-storage.js', () => ({
  saveSecureAPIKey: jest.fn(),
  getSecureAPIKey: jest.fn(),
  hasSecureAPIKey: jest.fn(),
  listSecureAPIKeys: jest.fn(),
  deleteSecureAPIKey: jest.fn(),
}));

import { saveSecureAPIKey, getSecureAPIKey } from '../../../src/core/storage/secure-key-storage.js';
import { getConsent, recordConsent } from '../../../src/utils/consent.js';

let PopupController;
let stored;

beforeAll(async () => {
  chrome.storage.onChanged = { addListener: jest.fn(), removeListener: jest.fn() };
  ({ PopupController } = await import('../../../src/popup/popup.js'));
});

beforeEach(() => {
  stored = {};
  chrome.storage.local.get = jest.fn(async keys => {
    const names = keys === null ? Object.keys(stored) : [].concat(keys);
    return Object.fromEntries(
      names.filter(key => key in stored).map(key => [key, structuredClone(stored[key])])
    );
  });
  chrome.storage.local.set = jest.fn(async items => {
    Object.assign(stored, structuredClone(items));
  });
  chrome.permissions = {
    request: jest.fn().mockResolvedValue(true),
    contains: jest.fn().mockResolvedValue(true),
    remove: jest.fn().mockResolvedValue(true),
  };
  saveSecureAPIKey.mockResolvedValue(true);
  getSecureAPIKey.mockResolvedValue(null);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  delete chrome.permissions;
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

async function renderPanel(provider) {
  stored.cloudProvider = provider;
  document.body.innerHTML = '<div id="panel"></div>';
  const container = document.getElementById('panel');
  await new PopupController()._renderCloudPanel(container, false);
  return container;
}

function saveKey(container, key) {
  container.querySelector('.ai-panel-key-input').value = key;
  container
    .querySelector('.ai-panel-save-btn')
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

function statusText(container) {
  return container.querySelector('.ai-panel-status').textContent;
}

describe('saving a cloud AI key in the popup', () => {
  it('asks Chrome for the provider host within the click, then saves and records the yes', async () => {
    const container = await renderPanel('anthropic');

    saveKey(container, 'sk-ant-test-0101');
    // Synchronously, before anything was awaited.
    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://api.anthropic.com/*'],
    });
    await settle();

    expect(saveSecureAPIKey).toHaveBeenCalledWith('anthropic', 'sk-ant-test-0101');
    await expect(getConsent('anthropic')).resolves.toBe('granted');
  });

  it('saves nothing and records nothing when Chrome is refused', async () => {
    chrome.permissions.request.mockResolvedValue(false);
    const container = await renderPanel('openai');

    saveKey(container, 'sk-openai-test-0102');
    await settle();

    expect(saveSecureAPIKey).not.toHaveBeenCalled();
    await expect(getConsent('openai')).resolves.toBe('unasked');
    expect(statusText(container)).toMatch(/Chrome did not give AssisT access to OpenAI/);
    expect(container.querySelector('.ai-panel-key-input').value).toBe('sk-openai-test-0102');
  });

  it('asks nothing for Google, whose host is a required permission', async () => {
    const container = await renderPanel('google');

    saveKey(container, 'AIza-test-0103');
    await settle();

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(saveSecureAPIKey).toHaveBeenCalledWith('google', 'AIza-test-0103');
  });
});

describe('an install whose consent carried over but whose permission did not', () => {
  function allowButton(container) {
    return [...container.querySelectorAll('button')].find(
      b => !b.hidden && /Allow access/.test(b.textContent)
    );
  }

  it('offers a button that asks Chrome for the permission, from the keyboard', async () => {
    getSecureAPIKey.mockResolvedValue('sk-ant-stored');
    await recordConsent('anthropic', true);
    chrome.permissions.contains.mockResolvedValue(false);
    const container = await renderPanel('anthropic');
    await settle();

    const button = allowButton(container);
    expect(button).toBeDefined();
    expect(button.textContent).toBe('Allow access to Anthropic (Claude)');
    expect(statusText(container)).toMatch(/Chrome has not given AssisT access/);

    chrome.permissions.contains.mockResolvedValue(true);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['https://api.anthropic.com/*'],
    });
    await settle();

    expect(allowButton(container)).toBeUndefined();
    expect(statusText(container)).toMatch(/API key configured/);
  });

  it('shows no button while the permission is held', async () => {
    getSecureAPIKey.mockResolvedValue('sk-ant-stored');
    await recordConsent('anthropic', true);
    const container = await renderPanel('anthropic');
    await settle();

    expect(allowButton(container)).toBeUndefined();
  });
});
