/**
 * @jest-environment jsdom
 *
 * OCR auto-play defaulted to on, and older popup code wrote `ocr.autoTTS: true` into installs
 * whenever it created the OCR branch. The switch did nothing until 1.0.0, so a stored true is the
 * old default, never a student's choice. On the update to 1.0.0 it is set to the new default, off,
 * once: a student who switches it on afterwards has chosen it and is not overruled again.
 *
 * Two withdrawals clean up after themselves the same way: the Text Customization "Apply to all
 * windows" switch, and the Azure Speech engine, whose stored key is deleted.
 */

import {
  resetUnchosenOcrAutoPlay,
  forgetTextCustomizationSyncSwitch,
  withdrawAzureSpeech,
  markSettingsMigrationsDone,
} from '../../../src/utils/settings-migrations.js';

let disk;

beforeEach(() => {
  disk = {};
  chrome.storage.local.get.mockImplementation(async keys => {
    const wanted = Array.isArray(keys) ? keys : [keys];
    return Object.fromEntries(wanted.filter(key => key in disk).map(key => [key, disk[key]]));
  });
  chrome.storage.local.set.mockImplementation(async items => {
    Object.assign(disk, structuredClone(items));
  });
  chrome.storage.local.remove.mockImplementation(async keys => {
    [].concat(keys).forEach(key => delete disk[key]);
  });
});

test('a stored auto-play from the old default is switched off', async () => {
  disk.assist_settings = {
    ocr: { enabled: true, autoTTS: true, language: 'eng' },
    tts: { rate: 1.2 },
  };

  await resetUnchosenOcrAutoPlay();

  expect(disk.assist_settings.ocr.autoTTS).toBe(false);
  expect(disk.assist_settings.ocr.language).toBe('eng');
  expect(disk.assist_settings.tts.rate).toBe(1.2);
});

test('it runs once, so a student who switches auto-play on afterwards keeps it', async () => {
  disk.assist_settings = { ocr: { autoTTS: true } };
  await resetUnchosenOcrAutoPlay();

  disk.assist_settings.ocr.autoTTS = true;
  await resetUnchosenOcrAutoPlay();

  expect(disk.assist_settings.ocr.autoTTS).toBe(true);
});

test('an install with auto-play already off, or no OCR settings, is left as it was', async () => {
  disk.assist_settings = { tts: { rate: 1 } };

  await resetUnchosenOcrAutoPlay();

  expect(disk.assist_settings).toEqual({ tts: { rate: 1 } });
});

describe('a fresh install, which has nothing to migrate', () => {
  test('marks every migration done, so a later update overrules nothing', async () => {
    await markSettingsMigrationsDone();
    disk.assist_settings = { ocr: { autoTTS: true } };
    disk.textCustomSync = true;
    disk.azure_api_key = 'written later';

    await resetUnchosenOcrAutoPlay();
    await forgetTextCustomizationSyncSwitch();
    await withdrawAzureSpeech();

    expect(disk.assist_settings.ocr.autoTTS).toBe(true);
    expect(disk.textCustomSync).toBe(true);
    expect(disk.azure_api_key).toBe('written later');
  });

  test('changes no setting itself', async () => {
    disk.assist_settings = { ocr: { autoTTS: true } };

    await markSettingsMigrationsDone();

    expect(disk.assist_settings).toEqual({ ocr: { autoTTS: true } });
  });
});

describe('the withdrawn "Apply to all windows" switch', () => {
  test("its stored state is removed and the student's text choices are kept", async () => {
    disk.textCustomSync = false;
    disk.assist_settings = { textCustomization: { enabled: true, fontFamily: 'lexend' } };

    await forgetTextCustomizationSyncSwitch();

    expect(disk).not.toHaveProperty('textCustomSync');
    expect(disk.assist_settings.textCustomization).toEqual({ enabled: true, fontFamily: 'lexend' });
  });

  test('it runs once', async () => {
    disk.textCustomSync = true;
    await forgetTextCustomizationSyncSwitch();
    disk.textCustomSync = true;

    await forgetTextCustomizationSyncSwitch();

    expect(disk.textCustomSync).toBe(true);
  });
});

describe('the withdrawn Azure Speech engine', () => {
  const AZURE_KEYS = ['secure_apikey_azure', 'azure_api_key', 'apiKey_azure_encrypted'];

  test('every stored Azure Speech key is deleted, and nothing else', async () => {
    disk.secure_apikey_azure = { encrypted: 'opaque', version: 2 };
    disk.azure_api_key = 'plain';
    disk.apiKey_azure_encrypted = 'old';
    disk.secure_apikey_anthropic = { encrypted: 'keep', version: 2 };
    disk.assist_settings = { stt: { engine: 'web-speech', language: 'en-IE' } };

    await withdrawAzureSpeech();

    for (const key of AZURE_KEYS) {
      expect(disk).not.toHaveProperty(key);
    }
    expect(disk.secure_apikey_anthropic).toEqual({ encrypted: 'keep', version: 2 });
    expect(disk.assist_settings.stt).toEqual({ engine: 'web-speech', language: 'en-IE' });
  });

  test('a stored choice of the Azure engine goes back to the browser engine', async () => {
    disk.assist_settings = { stt: { engine: 'azure', language: 'en-IE' }, tts: { rate: 1.1 } };

    await withdrawAzureSpeech();

    expect(disk.assist_settings.stt).toEqual({ engine: 'auto', language: 'en-IE' });
    expect(disk.assist_settings.tts.rate).toBe(1.1);
  });

  test('it runs once', async () => {
    await withdrawAzureSpeech();
    disk.azure_api_key = 'written later';

    await withdrawAzureSpeech();

    expect(disk.azure_api_key).toBe('written later');
  });
});
