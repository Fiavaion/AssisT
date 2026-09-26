/**
 * Carrying an existing cloud AI setup over to consent (ADR 0006), once, on update.
 *
 * Before consent existed, a student who wanted cloud AI chose the cloud mode, picked a provider and
 * pasted that provider's key. From this version the cloud router refuses any provider without a
 * recorded yes, so without this step every such student would find AI silently broken after an
 * update they did not ask for.
 *
 * The decision: a key saved for the provider in use, with cloud AI chosen, is the informed act the
 * new key-save wording now asks for, so it is recorded as a yes. Nothing wider is inferred. A key
 * saved for a provider that is not in use stays "not asked"; an answer already given, yes or no,
 * is never overwritten; and the student can withdraw it in "Your data" like any other.
 *
 * @module ai/cloud-consent
 */

import { CLOUD_AI_DESTINATIONS, getConsent, recordConsent } from '../utils/consent.js';
import { hasSecureAPIKey } from '../core/storage/secure-key-storage.js';

/** The provider the cloud router uses when none was ever chosen (cloud-router.js). */
const ROUTER_DEFAULT_PROVIDER = 'anthropic';

/**
 * Record consent for the provider an existing cloud setup is already using. Safe to run on every
 * update: it only ever fills in an unanswered question.
 *
 * @returns {Promise<string|null>} the provider recorded, or null when nothing was
 */
export async function carryOverCloudConsent() {
  const { aiMode, cloudProvider } = await chrome.storage.local.get(['aiMode', 'cloudProvider']);
  if (aiMode !== 'cloud') {
    return null;
  }
  const provider = cloudProvider || ROUTER_DEFAULT_PROVIDER;
  if (!CLOUD_AI_DESTINATIONS.includes(provider)) {
    return null;
  }
  if ((await getConsent(provider)) !== 'unasked') {
    return null;
  }
  if (!(await hasSecureAPIKey(provider))) {
    return null;
  }
  await recordConsent(provider, true);
  return provider;
}
