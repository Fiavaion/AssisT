/**
 * Citation Card Component
 *
 * A presentational leaf component rendering one citation as an <li> in the library view.
 * Owned by the library-view; the card knows nothing about storage or the store.
 *
 * Public API:
 *   createCitationCard(citation, options) -> { id, el, update(citation, options), destroy() }
 *
 * Design principles:
 *   - All user-derived strings via textContent only — never innerHTML interpolation (XSS).
 *   - Every reassurance state pairs colour with an icon + word — never colour alone (SC 1.4.1).
 *   - Interactive elements wired exclusively via attachInteractiveHandler (mousedown-first,
 *     prevents race conditions with document-level listeners — see LESSONS_UI_EVENT_HANDLING.md).
 *   - destroy() runs all cleanup functions and removes el from the DOM.
 *   - update() patches in place — never rebuilds el or sets innerHTML on the whole card.
 */

import { normalizeCitation, TYPE_LABELS } from '../citation-types.js';
import { formatReference } from '../citation-styles/index.js';
import { assessCitation } from '../reassurance-engine.js';
import { parseAuthor } from '../citation-styles/shared.js';
import { extractYear } from '../citation-model.js';
import { attachAccessibleHandler } from '../../../utils/event-handlers.js';
import { createClaimSentinelBadge } from './claim-sentinel-badge.js';

// ── Sentinel helpers ──────────────────────────────────────────────────────────

/**
 * Map a sentinel verifier status to the badge's state vocabulary.
 * @param {string} status - 'verified' | 'flagged' | 'unverifiable'
 * @returns {string} badge state
 */
function sentinelStatusToBadgeState(status) {
  if (status === 'verified') {
    return 'supported';
  }
  if (status === 'flagged') {
    return 'unsupported';
  }
  return 'unchecked';
}

// ── Chip configuration ────────────────────────────────────────────────────────

/** Icon + word pair for each reassurance level. Never colour alone (SC 1.4.1). */
const CHIP_CONFIG = Object.freeze({
  green: { icon: '✓', word: 'Looks right' },
  amber: { icon: '!', word: 'Check this' },
  red: { icon: '✕', word: 'Needs fixing' },
});

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Build the meta line tokens from a normalised citation.
 * Tokens that are empty are omitted; remaining are joined with ' · '.
 * @param {Object} c - normalised citation
 * @returns {string}
 */
function buildMeta(c) {
  const firstAuthor = c.authors && c.authors.length > 0 ? c.authors[0] : '';
  const family = firstAuthor ? parseAuthor(firstAuthor).family : '';
  const year = extractYear(c.publicationDate) || extractYear(c.accessDate) || '';
  const typeLabel = TYPE_LABELS[c.type] || '';
  const siteName = c.siteName || '';
  return [family, year, typeLabel, siteName].filter(Boolean).join(' · ');
}

/**
 * Apply the correct chip class and update icon + word in place.
 * @param {HTMLElement} chip - the <span class="assist-cite-chip …"> element
 * @param {string} level - 'green' | 'amber' | 'red'
 */
function applyChip(chip, level) {
  const cfg = CHIP_CONFIG[level] || CHIP_CONFIG.amber;

  // Swap the level modifier class.
  for (const lvl of ['green', 'amber', 'red']) {
    chip.classList.remove(`assist-cite-chip--${lvl}`);
  }
  chip.classList.add(`assist-cite-chip--${level}`);

  // The icon span is always first; the word text node is always second.
  const iconEl = chip.querySelector('.assist-cite-chip__icon');
  const wordEl = chip.querySelector('.assist-cite-chip__word');
  if (iconEl) {
    iconEl.textContent = cfg.icon;
  }
  if (wordEl) {
    wordEl.textContent = cfg.word;
  }
}

/**
 * Create and wire a single action button. Returns { el, cleanup }.
 * @param {string} label - visible label and debug label
 * @param {string[]} extraClasses - additional CSS classes
 * @param {Function} cb - callback receiving the citation object
 * @param {Object} citationRef - mutable reference bag { current: citation }
 * @returns {{ el: HTMLButtonElement, cleanup: Function }}
 */
function makeButton(label, extraClasses, cb, citationRef) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.classList.add('assist-cite-btn', ...extraClasses);
  btn.textContent = label;
  // Accessible handler = mousedown (race-safe) PLUS Enter/Space keyboard activation (SC 2.1.1).
  const cleanup = attachAccessibleHandler(btn, label, () => cb(citationRef.current));
  return { el: btn, cleanup };
}

// ── Public factory ────────────────────────────────────────────────────────────

/**
 * Create a citation card component.
 *
 * @param {Object} citation - raw or normalised citation
 * @param {Object} [options]
 * @param {string} [options.style='harvard'] - formatting style id
 * @param {Function} [options.onInsert] - called with citation when Insert is clicked
 * @param {Function} [options.onEdit]   - called with citation when Edit is clicked
 * @param {Function} [options.onRemove] - called with citation when Remove is clicked
 * @returns {{ id: string, el: HTMLLIElement, update: Function, destroy: Function }}
 */
export function createCitationCard(citation, options = {}) {
  let opts = { style: 'harvard', ...options };

  // Normalise once at creation; a malformed record must never crash render.
  let c = normalizeCitation(citation) || {};

  // Mutable ref so button handlers always close over the CURRENT citation.
  const citationRef = { current: c };

  // ── Build the skeleton ──────────────────────────────────────────────────────

  const el = document.createElement('li');
  el.className = 'assist-cite-card';

  // Head section: title
  const head = document.createElement('div');
  head.className = 'assist-cite-card__head';

  const titleEl = document.createElement('h3');
  titleEl.className = 'assist-cite-card__title';
  titleEl.textContent = c.title || '';
  head.appendChild(titleEl);

  el.appendChild(head);

  // Meta line
  const metaEl = document.createElement('p');
  metaEl.className = 'assist-cite-card__meta';
  metaEl.textContent = buildMeta(c);
  el.appendChild(metaEl);

  // Formatted reference
  const refEl = document.createElement('p');
  refEl.className = 'assist-cite-card__reference';
  refEl.textContent = formatReference(c, opts.style);
  el.appendChild(refEl);

  // Badges row — reassurance chip + optional AI Claim Sentinel badge
  const badgesEl = document.createElement('div');
  badgesEl.className = 'assist-cite-card__badges';

  const assessment = assessCitation(c);
  const chipCfg = CHIP_CONFIG[assessment.level] || CHIP_CONFIG.amber;

  const chip = document.createElement('span');
  chip.className = `assist-cite-chip assist-cite-chip--${assessment.level}`;

  const iconEl = document.createElement('span');
  iconEl.className = 'assist-cite-chip__icon';
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.textContent = chipCfg.icon;
  chip.appendChild(iconEl);

  const wordEl = document.createElement('span');
  wordEl.className = 'assist-cite-chip__word';
  wordEl.textContent = chipCfg.word;
  chip.appendChild(wordEl);

  badgesEl.appendChild(chip);

  // Sentinel badge — only when a sentinel orchestrator is provided (i.e. AI is available).
  // When AI is off opts.sentinel is absent and no DOM node is created (no-stub guarantee).
  const sentinelBadge = createClaimSentinelBadge({ available: !!opts.sentinel });
  if (sentinelBadge.el) {
    badgesEl.appendChild(sentinelBadge.el);
  }

  el.appendChild(badgesEl);

  /**
   * Kick off async sentinel verification for the current citation `c`.
   * Sets the badge to 'checking' immediately, then resolves to the correct state.
   * No-op when no sentinel is configured.
   */
  function triggerSentinel() {
    if (!opts.sentinel || !sentinelBadge.el) {
      return;
    }
    sentinelBadge.setState('checking');
    opts.sentinel
      .verify(c)
      .then(result => sentinelBadge.setState(sentinelStatusToBadgeState(result.status)))
      .catch(() => sentinelBadge.setState('unchecked'));
  }

  triggerSentinel();

  // Actions row — only render buttons whose callbacks were provided
  const actionsEl = document.createElement('div');
  actionsEl.className = 'assist-cite-card__actions';

  /** Track button elements and their cleanups so update() can rewire them. */
  const buttons = {
    insert: null,
    edit: null,
    remove: null,
  };

  function mountButton(key, label, extraClasses) {
    const cb = opts[`on${key.charAt(0).toUpperCase() + key.slice(1)}`];
    if (!cb) {
      return;
    }
    const { el: btnEl, cleanup } = makeButton(label, extraClasses, cb, citationRef);
    buttons[key] = { el: btnEl, cleanup };
    actionsEl.appendChild(btnEl);
  }

  mountButton('insert', 'Insert', ['assist-cite-btn--primary']);
  mountButton('edit', 'Edit', []);
  mountButton('remove', 'Remove', ['assist-cite-btn--ghost']);

  el.appendChild(actionsEl);

  // ── update() ───────────────────────────────────────────────────────────────

  /**
   * Patch the existing DOM in place with new citation data and/or options.
   * Does NOT rebuild el or set innerHTML on the whole card.
   * @param {Object} nextCitation
   * @param {Object} [nextOptions]
   */
  function update(nextCitation, nextOptions = {}) {
    // Merge options; only provided keys override.
    opts = { ...opts, ...nextOptions };

    c = normalizeCitation(nextCitation) || {};
    citationRef.current = c;

    // Patch text nodes.
    titleEl.textContent = c.title || '';
    metaEl.textContent = buildMeta(c);
    refEl.textContent = formatReference(c, opts.style);

    // Patch the reassurance chip in place.
    const next = assessCitation(c);
    applyChip(chip, next.level);

    // Re-run sentinel verification with the updated citation.
    triggerSentinel();

    // Rewire any buttons whose callbacks changed.
    for (const [key, label, extraClasses] of [
      ['insert', 'Insert', ['assist-cite-btn--primary']],
      ['edit', 'Edit', []],
      ['remove', 'Remove', ['assist-cite-btn--ghost']],
    ]) {
      const cbKey = `on${key.charAt(0).toUpperCase() + key.slice(1)}`;
      const newCb = opts[cbKey];
      const existing = buttons[key];

      if (!newCb && existing) {
        // Callback removed — clean up and remove button.
        existing.cleanup();
        existing.el.remove();
        buttons[key] = null;
      } else if (newCb && !existing) {
        // Callback added — mount a new button.
        const { el: btnEl, cleanup } = makeButton(label, extraClasses, newCb, citationRef);
        buttons[key] = { el: btnEl, cleanup };
        actionsEl.appendChild(btnEl);
      } else if (newCb && existing) {
        // Callback may have changed reference — rewire by replacing the handler.
        existing.cleanup();
        const cleanup = attachAccessibleHandler(existing.el, label, () =>
          newCb(citationRef.current)
        );
        buttons[key] = { el: existing.el, cleanup };
      }
    }
  }

  // ── destroy() ──────────────────────────────────────────────────────────────

  /**
   * Remove all event handlers and detach el from its parent.
   */
  function destroy() {
    for (const key of ['insert', 'edit', 'remove']) {
      if (buttons[key]) {
        buttons[key].cleanup();
        buttons[key] = null;
      }
    }
    el.remove();
  }

  // ── Return the component interface ─────────────────────────────────────────

  return {
    id: String(c.id || ''),
    el,
    update,
    destroy,
  };
}
