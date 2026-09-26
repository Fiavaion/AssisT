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

const TRANSLATION_KEY_FIELD_MARKER = 'migration_translationKeyFieldWithdrawn';

/** The translation fields the withdrawn engine choice and key field wrote. */
const WITHDRAWN_TRANSLATION_FIELDS = ['googleApiKey', 'preferredEngine'];

/**
 * Delete what the withdrawn Google Translate engine choice left behind.
 *
 * Advanced options offered "LibreTranslate" or "Google Translate" with a key field, and wrote the
 * key into the settings in plain text. Nothing ever read either: translation only ever used
 * MyMemory. A stored credential nothing can use is deleted, from the settings the popup wrote and
 * from the translation feature's own copy. Every other translation choice is kept.
 *
 * @returns {Promise<void>}
 */
export async function withdrawTranslationKeyField() {
  const stored = await chrome.storage.local.get([
    TRANSLATION_KEY_FIELD_MARKER,
    'assist_settings',
    'translationSettings',
  ]);
  if (stored[TRANSLATION_KEY_FIELD_MARKER]) {
    return;
  }
  const inSettings = stored.assist_settings?.translationSettings || {};
  const inFeature = stored.translationSettings || {};
  const writes = WITHDRAWN_TRANSLATION_FIELDS.flatMap(field => [
    ...(field in inSettings ? [{ path: `translationSettings.${field}`, value: undefined }] : []),
    ...(field in inFeature
      ? [{ store: 'local', path: `translationSettings.${field}`, value: undefined }]
      : []),
  ]);
  await applySettingWrites(writes, { [TRANSLATION_KEY_FIELD_MARKER]: true });
}

const ONLINE_VOICE_MARKER = 'migration_unchosenOnlineVoiceReset';

/** The voice an earlier popup saved on first open, whatever the student did. */
const VOICE_SAVED_FOR_THE_STUDENT = 'Google UK English Female';

/**
 * Put the read-aloud voice an earlier popup chose back to the automatic choice.
 *
 * The old popup saved "Google UK English Female" the first time it opened, so most students have
 * it stored without having chosen it. It is an online voice: what it reads is sent to Google. The
 * automatic choice ('default') lets the speech helper pick a voice on the device. Only that exact
 * name is reset; any other voice, online or not, is a choice the student made and is kept.
 *
 * @returns {Promise<boolean>} whether the stored voice was changed
 */
export async function resetUnchosenOnlineVoice() {
  const stored = await chrome.storage.local.get([ONLINE_VOICE_MARKER, 'assist_settings']);
  if (stored[ONLINE_VOICE_MARKER]) {
    return false;
  }
  const wasSavedForThem = stored.assist_settings?.tts?.voice === VOICE_SAVED_FOR_THE_STUDENT;
  const writes = wasSavedForThem ? [{ path: 'tts.voice', value: 'default' }] : [];
  await applySettingWrites(writes, { [ONLINE_VOICE_MARKER]: true });
  return wasSavedForThem;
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
    [TRANSLATION_KEY_FIELD_MARKER]: true,
    [ONLINE_VOICE_MARKER]: true,
  });
}
