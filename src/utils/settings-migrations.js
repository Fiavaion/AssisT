/**
 * One-off changes to settings already stored by an earlier version, run on update.
 *
 * Each runs once per install and records that it has, so a choice a student makes afterwards is
 * never overruled by the same migration again.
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
