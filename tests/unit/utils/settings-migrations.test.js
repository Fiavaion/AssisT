/**
 * @jest-environment jsdom
 *
 * OCR auto-play defaulted to on, and older popup code wrote `ocr.autoTTS: true` into installs
 * whenever it created the OCR branch. The switch did nothing until 1.0.0, so a stored true is the
 * old default, never a student's choice. On the update to 1.0.0 it is set to the new default, off,
 * once: a student who switches it on afterwards has chosen it and is not overruled again.
 */

import { resetUnchosenOcrAutoPlay } from '../../../src/utils/settings-migrations.js';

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
});

test('a stored auto-play from the old default is switched off', async () => {
  disk.assist_settings = { ocr: { enabled: true, autoTTS: true, language: 'eng' }, tts: { rate: 1.2 } };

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
