/**
 * One-off changes to settings already stored by an earlier version, run on update.
 *
 * Each runs once per install and records that it has, so a choice a student makes afterwards is
 * never overruled by the same migration again. A fresh install has nothing to migrate, so it
 * records every one as done straight away (markSettingsMigrationsDone); otherwise the first update
 * after it would treat the student's own choices as leftovers from an earlier version.
 *
 * @module utils/settings-migrations
 */

import { applySettingWrites } from './setting-writes.js';

const OCR_AUTO_PLAY_MARKER = 'migration_ocrAutoPlayDefaultOff';

/**
 * Switch OCR auto-play off where an earlier version stored it on.
 *
 * Auto-play shipped switched on, older popup code wrote `ocr.autoTTS: true` whenever it created
 * the OCR settings, and the switch did nothing until 1.0.0. A stored true is therefore the old
 * default rather than a student's choice, and the default is now off, because a voice starting
 * unprompted can talk over a screen reader.
 *
 * @returns {Promise<boolean>} whether the stored value was changed
 */
export async function resetUnchosenOcrAutoPlay() {
  const stored = await chrome.storage.local.get([OCR_AUTO_PLAY_MARKER, 'assist_settings']);
  if (stored[OCR_AUTO_PLAY_MARKER]) {
    return false;
  }
  const wasOn = stored.assist_settings?.ocr?.autoTTS === true;
  const writes = wasOn ? [{ path: 'ocr.autoTTS', value: false }] : [];
  await applySettingWrites(writes, { [OCR_AUTO_PLAY_MARKER]: true });
  return wasOn;
}

const TEXT_CUSTOMIZATION_SYNC_MARKER = 'migration_textCustomizationSyncWithdrawn';

/**
 * Forget the Text Customization "Apply to all windows" switch.
 *
 * With the switch off, which is how it shipped, font and spacing changes went to one tab and were
 * never stored. The choice is now always stored and applied on every page, so the switch is gone
 * and its stored state means nothing. The student's text choices themselves are not touched.
 *
 * @returns {Promise<void>}
 */
export async function forgetTextCustomizationSyncSwitch() {
  const stored = await chrome.storage.local.get([TEXT_CUSTOMIZATION_SYNC_MARKER]);
  if (stored[TEXT_CUSTOMIZATION_SYNC_MARKER]) {
    return;
  }
  await chrome.storage.local.remove('textCustomSync');
  await chrome.storage.local.set({ [TEXT_CUSTOMIZATION_SYNC_MARKER]: true });
}

const AZURE_SPEECH_MARKER = 'migration_azureSpeechWithdrawn';

/** Every shape an Azure Speech key was ever stored in: encrypted, plain text, and CryptoJS. */
const AZURE_SPEECH_KEYS = ['secure_apikey_azure', 'azure_api_key', 'apiKey_azure_encrypted'];

/**
 * Delete what the withdrawn Azure Speech engine left behind.
 *
 * The engine was removed because nothing could reach it, so a key stored for it is a credential the
 * extension can never use, and it is deleted rather than kept. A stored choice of the engine goes
 * back to the browser's own speech recognition, which is what dictation used all along.
 *
 * @returns {Promise<void>}
 */
export async function withdrawAzureSpeech() {
  const stored = await chrome.storage.local.get([AZURE_SPEECH_MARKER, 'assist_settings']);
  if (stored[AZURE_SPEECH_MARKER]) {
    return;
  }
  await chrome.storage.local.remove(AZURE_SPEECH_KEYS);
  const writes =
    stored.assist_settings?.stt?.engine === 'azure' ? [{ path: 'stt.engine', value: 'auto' }] : [];
  await applySettingWrites(writes, { [AZURE_SPEECH_MARKER]: true });
}

/**
 * Record every migration in this module as done, without changing any setting. Run on a fresh
 * install, where nothing stored can come from an earlier version.
 *
 * @returns {Promise<void>}
 */
export async function markSettingsMigrationsDone() {
  await chrome.storage.local.set({
    [OCR_AUTO_PLAY_MARKER]: true,
    [TEXT_CUSTOMIZATION_SYNC_MARKER]: true,
    [AZURE_SPEECH_MARKER]: true,
  });
}
