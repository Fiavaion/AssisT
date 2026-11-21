/**
 * Text Statistics UI
 *
 * Provides a chip in the chip dock and a full stats modal for real-time text analysis.
 * Supports selected text, page content, and document-wide statistics.
 *
 * Features:
 * - A chip in the chip dock ("612 words · 3 min"), switched on and off by the badge setting; it
 *   opens a small panel with the figures, Speed Read and View Details. It used to be a floating
 *   badge at least 200px wide with a corner of its own (see src/features/companion/chip-dock.js).
 * - Full stats modal with detailed metrics
 * - Target word count progress bar
 * - Color coding (red/yellow/green)
 * - Keyboard shortcut (Ctrl+Shift+W)
 * - Auto-update on typing (debounced)
 * - WCAG 2.2 Level AA compliant
 *
 * @module textStatsUI
 */

import { textStatsEngine } from './textStats.js';
import { Z } from '../../utils/z-index.js';
import { CORNER, EDGE_INSET, onRailChange } from '../../utils/corner-slots.js';
import { sanitizeHTML } from '../../utils/sanitize.js';
import { attachAccessibleHandler, attachBackdropDismiss } from '../../utils/event-handlers.js';
import { registerShortcut } from '../../utils/keyboard-shortcuts.js';
import { trapFocus } from '../../utils/focus-trap.js';
import {
  chipPanelClosed,
  chipPanelOpened,
  dockChip,
  dockExtent,
  dockInlineEdge,
  undockChip,
} from '../companion/chip-dock.js';

const CHIP_DOCK_ID = 'text-stats';
const CHIP_ID = 'assist-textstats-chip';
const PANEL_ID = 'assist-textstats-panel';

/** "612 words · 3 min": the chip's own words for the figures. */
function chipSummary(stats) {
  const unit = stats.words === 1 ? 'word' : 'words';
  return `${stats.words.toLocaleString()} ${unit} · ${stats.readingTime} min`;
}

/**
 * The badge's own colours.
 *
 * Every one of these was picked by eye and overnight release testing measured what that costs: the
 * "Text Stats" heading came out at 3.28:1, "View Details" at 3.29:1, and "⚡ Speed Read" sat on a
 * gradient whose light end gave white text 3.66:1 - all three under the 4.5:1 that SC 1.4.3 asks of
 * text this size. The badge is injected into somebody else's page, so it cannot borrow a contrast
 * from the page's own palette: the ratios have to be a property of these values, which is what
 * tests/unit/textStats/badge-contrast.test.js grades them on. Any change here has to hold the
 * heading and both buttons at 4.5:1 on both the light and the dark badge, the gradient at its
 * lightest stop included.
 *
 * `ink` is the text laid on `accent` when accent is the background: a mid blue cannot carry white
 * text and also read as text on a near-black surface, so the dark badge uses a dark ink on its
 * accent rather than a second, darker accent.
 */
export const BADGE_COLORS = Object.freeze({
  light: Object.freeze({
    surface: 'rgba(255, 255, 255, 0.95)',
    opaqueSurface: '#ffffff',
    text: '#333333',
    secondary: '#666666',
    border: '#15589e',
    divider: '#e0e0e0',
    accent: '#15589e',
    ink: '#ffffff',
  }),
  dark: Object.freeze({
    surface: '#1e2330',
    opaqueSurface: '#1e2330',
    text: '#e4e6eb',
    secondary: '#9ba3af',
    border: '#3a4353',
    divider: '#3a4353',
    accent: '#6b8dd6',
    ink: '#0a1020',
  }),
  /** Both stops carry white text; the lighter one is what the ratio depends on. */
  speedReadGradient: Object.freeze(['#4c5bd4', '#764ba2']),
  speedReadInk: '#ffffff',
});

/**
 * Text Statistics UI Manager
 */
export class TextStatsUI {
  constructor() {
    // The chip in the dock and the details panel it opens.
    this.chip = null;
    this.panel = null;
    this.modal = null;
    this.enabled = false;
    // The "badge" setting (textStatsBadgeVisible) now switches the chip on and off.
    this.badgeVisible = true;
    // Cleanups for every handler this UI attached, called on destroy.
    this.cleanups = [];
    // Set while the panel is open: stops it following the dock.
    this.stopFollowingDock = null;
    this.currentScope = 'page'; // 'selection', 'page', 'document'
    this.autoUpdate = true;
    this.updateDebounceTimer = null;
    this.lastAnalysis = null;
    // Set while the detailed-statistics dialog is open; calling it closes the focus trap and
    // hands the keyboard back to whatever opened the dialog.
    this.releaseModalFocus = null;
  }

  /**
   * Initialize the UI
   */
  async initialize(settings = {}) {
    this.enabled = settings.enabled !== false;
    this.badgeVisible = settings.badgeVisible !== false;
    this.autoUpdate = settings.autoUpdate !== false;

    if (this.enabled) {
      this.createChip();
      this.createModal();
      this.attachEventListeners();
      this.registerKeyboardShortcut();

      console.log('[TextStats UI] Initialized', {
        enabled: this.enabled,
        badgeVisible: this.badgeVisible,
        autoUpdate: this.autoUpdate,
      });
    }
  }

  /**
   * Create the chip and the details panel it opens. The chip goes into the dock only while the
   * badge setting is on; off, nothing of it is on the page.
   */
  createChip() {
    if (this.chip) {
      return;
    }

    // Detect dark mode from document
    const isDarkMode =
      document.body.classList.contains('dark-mode') ||
      document.documentElement.classList.contains('dark-mode');
    const palette = isDarkMode ? BADGE_COLORS.dark : BADGE_COLORS.light;

    // ── The chip ──────────────────────────────────────────────────────────
    // The dock owns where it sits and its 32px minimum height (chip-dock.js); this is its look,
    // the same pill as the other dock chips, in the badge's graded accent and ink.
    this.chip = document.createElement('button');
    this.chip.type = 'button';
    this.chip.id = CHIP_ID;
    this.chip.className = 'assist-textstats-chip';
    this.chip.setAttribute('aria-expanded', 'false');
    this.chip.setAttribute('aria-controls', PANEL_ID);
    this.chip.style.cssText = `
      border: 1px solid ${palette.accent};
      background: ${palette.accent};
      color: ${palette.ink};
      border-radius: 999px;
      padding: 6px 14px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    `;
    // The name is "Text statistics: 612 words · 3 min": what the figures are, then the visible
    // words themselves, so a speech user can say what they see (SC 2.5.3).
    const chipName = document.createElement('span');
    chipName.textContent = 'Text statistics: ';
    chipName.style.cssText = `
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
    `;
    this.chipFigures = document.createElement('span');
    this.chipFigures.id = 'assist-textstats-summary';
    this.chipFigures.textContent = chipSummary({ words: 0, readingTime: 0 });
    this.chip.appendChild(chipName);
    this.chip.appendChild(this.chipFigures);

    // ── The details panel ─────────────────────────────────────────────────
    // What the floating badge used to show, behind the chip. Placed above the dock on open.
    this.panel = document.createElement('div');
    this.panel.id = PANEL_ID;
    this.panel.className = 'assist-textstats-panel';
    this.panel.setAttribute('role', 'group');
    this.panel.setAttribute('aria-label', 'Text statistics');
    this.panel.tabIndex = -1;
    this.panel.hidden = true;
    this.panel.style.cssText = `
      position: fixed;
      background: ${palette.surface};
      border: 2px solid ${palette.border};
      border-radius: 8px;
      padding: 12px 16px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      font-size: 14px;
      color: ${palette.text};
      box-shadow: 0 4px 12px rgba(0, 0, 0, ${isDarkMode ? '0.5' : '0.15'});
      z-index: ${Z.FLOATING};
      min-width: 200px;
      max-width: calc(100vw - ${EDGE_INSET * 2}px);
      overflow-y: auto;
      box-sizing: border-box;
    `;

    const titleColor = palette.accent;
    const secondaryColor = palette.secondary;
    const borderColor = palette.divider;
    const [gradientFrom, gradientTo] = BADGE_COLORS.speedReadGradient;

    this.panel.innerHTML = sanitizeHTML(`
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
        <strong style="font-size: 13px; color: ${titleColor};">Text Stats</strong>
        <button
          id="assist-textstats-close"
          type="button"
          aria-label="Close text statistics"
          style="background: none; border: none; cursor: pointer; font-size: 18px; color: ${palette.text}; padding: 0; min-width: 32px; min-height: 32px; display: flex; align-items: center; justify-content: center;"
        >×</button>
      </div>
      <div id="assist-textstats-content" role="status" aria-live="polite" style="line-height: 1.6;">
        <div style="margin-bottom: 4px;">
          <span style="color: ${secondaryColor};">Words:</span> <strong id="assist-textstats-words">0</strong>
        </div>
        <div style="margin-bottom: 4px;">
          <span style="color: ${secondaryColor};">Reading:</span> <strong id="assist-textstats-time">0 min</strong>
        </div>
      </div>
      <div style="margin-top: 8px; padding-top: 8px; border-top: 1px solid ${borderColor}; display: flex; flex-direction: column; gap: 6px;">
        <button
          id="assist-textstats-speed-read-badge"
          type="button"
          aria-label="Speed read this text"
          style="background: linear-gradient(135deg, ${gradientFrom} 0%, ${gradientTo} 100%); color: ${BADGE_COLORS.speedReadInk}; border: none; border-radius: 4px; padding: 6px 12px; min-height: 32px; cursor: pointer; font-size: 12px; width: 100%; font-weight: 600;"
        >⚡ Speed Read</button>
        <button
          id="assist-textstats-details"
          type="button"
          aria-label="View detailed statistics"
          style="background: ${palette.accent}; color: ${palette.ink}; border: none; border-radius: 4px; padding: 6px 12px; min-height: 32px; cursor: pointer; font-size: 12px; width: 100%;"
        >View Details</button>
      </div>
    `);

    // The chip opens and closes the panel; the panel's close folds it back into the chip.
    this.cleanups.push(
      attachAccessibleHandler(this.chip, 'TextStats Chip', () => {
        if (this.panel.hidden) {
          this.expandPanel();
        } else {
          this.collapsePanel();
        }
      })
    );

    const closeBtn = this.panel.querySelector('#assist-textstats-close');
    this.cleanups.push(
      attachAccessibleHandler(closeBtn, 'TextStats Panel Close', () => this.collapsePanel())
    );

    // Speed Read button - Calls new modular RSVP API
    const speedReadBadgeBtn = this.panel.querySelector('#assist-textstats-speed-read-badge');
    this.cleanups.push(
      attachAccessibleHandler(speedReadBadgeBtn, 'TextStats Badge Speed Read', () => {
        const text = document.body.innerText || '';

        if (window.assistFeatures?.rsvp) {
          // Fold the panel away before launching to avoid UI clutter; the reader takes focus.
          this.collapsePanel({ returnFocus: false });
          window.assistFeatures.rsvp.start(text);
        } else {
          console.warn('[TextStats] RSVP feature not loaded');
          if (window.showToast) {
            window.showToast('Speed Read feature not available. Please reload the page.');
          } else {
            alert('Speed Read feature not available. Please reload the page.');
          }
        }
      })
    );

    // Details button
    const detailsBtn = this.panel.querySelector('#assist-textstats-details');
    this.cleanups.push(
      attachAccessibleHandler(detailsBtn, 'TextStats View Details', () => {
        this.showModal();
      })
    );

    // Escape folds an open panel back into the chip, from the chip or from inside the panel.
    // An Escape it uses is kept from the page, whose own handlers could move focus away.
    const onEscape = event => {
      if (event.key !== 'Escape' || this.panel.hidden) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.collapsePanel();
    };
    for (const el of [this.chip, this.panel]) {
      el.addEventListener('keydown', onEscape);
      this.cleanups.push(() => el.removeEventListener('keydown', onEscape));
    }

    document.body.appendChild(this.panel);
    if (this.badgeVisible) {
      dockChip(CHIP_DOCK_ID, this.chip);
    }
  }

  /** Where the open panel sits: above the dock, on the edge the dock is anchored to. */
  placePanel() {
    if (!this.panel) {
      return;
    }
    const bottom = dockExtent();
    const edge = dockInlineEdge();
    this.panel.style.left = '';
    this.panel.style.right = '';
    this.panel.style[edge] = `${EDGE_INSET}px`;
    this.panel.style.bottom = `${bottom}px`;
    this.panel.style.maxHeight = `calc(100vh - ${bottom + EDGE_INSET}px)`;
  }

  /** Open the details panel above the chip. */
  expandPanel() {
    if (!this.panel || !this.panel.hidden) {
      return;
    }
    chipPanelOpened(CHIP_DOCK_ID, () => this.collapsePanel({ returnFocus: false }));
    this.panel.hidden = false;
    this.chip.setAttribute('aria-expanded', 'true');
    this.placePanel();
    // The panel is appended to the body, far from the chip in the tab order: take the keyboard to
    // it, as the Maths panel does (SC 2.4.3). Escape inside it comes back to the chip.
    this.panel.focus();
    // The dock lifts and moves as the page scrolls and resizes; the panel goes with it. When the
    // student puts AssisT away the chip row hides, and the panel folds with it.
    this.stopFollowingDock = onRailChange(CORNER.BOTTOM_LEFT, () => {
      if (this.chip.closest('[hidden]')) {
        this.collapsePanel({ returnFocus: false });
      } else {
        this.placePanel();
      }
    });
  }

  /**
   * Fold the details panel back into the chip.
   * @param {{returnFocus?: boolean}} [options] - put the keyboard back on the chip (default), so a
   *   keyboard student is never left on a control that has just gone (SC 2.4.3)
   */
  collapsePanel({ returnFocus = true } = {}) {
    if (!this.panel || this.panel.hidden) {
      return;
    }
    this.panel.hidden = true;
    chipPanelClosed(CHIP_DOCK_ID);
    this.chip.setAttribute('aria-expanded', 'false');
    this.stopFollowingDock?.();
    this.stopFollowingDock = null;
    if (returnFocus && this.chip.isConnected) {
      this.chip.focus();
    }
  }

  /**
   * Create full stats modal
   */
  createModal() {
    if (this.modal) {
      return;
    }

    this.modal = document.createElement('div');
    this.modal.id = 'assist-textstats-modal';
    this.modal.className = 'assist-textstats-modal';
    this.modal.setAttribute('role', 'dialog');
    this.modal.setAttribute('aria-modal', 'true');
    this.modal.setAttribute('aria-labelledby', 'assist-textstats-modal-title');
    this.modal.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.5);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: ${Z.MODAL};
    `;

    this.modal.innerHTML = sanitizeHTML(`
      <div style="
        background: white;
        border-radius: 12px;
        padding: 24px;
        max-width: 600px;
        width: 90%;
        max-height: 80vh;
        overflow-y: auto;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      ">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
          <h2 id="assist-textstats-modal-title" style="margin: 0; font-size: 24px; color: #333;">Detailed Statistics</h2>
          <button
            id="assist-textstats-modal-close"
            aria-label="Close statistics modal"
            style="background: none; border: none; cursor: pointer; font-size: 28px; color: #666; padding: 0; width: 32px; height: 32px;"
          >×</button>
        </div>

        <!-- Scope Selector -->
        <div style="margin-bottom: 20px;">
          <label style="display: block; margin-bottom: 8px; font-weight: 600; color: #666;">Analyze:</label>
          <div style="display: flex; gap: 8px;">
            <button id="assist-textstats-scope-selection" class="scope-btn" data-scope="selection" style="flex: 1; padding: 8px; border: 2px solid #e0e0e0; border-radius: 6px; background: white; cursor: pointer; font-size: 14px;">
              Selected Text
            </button>
            <button id="assist-textstats-scope-page" class="scope-btn active" data-scope="page" style="flex: 1; padding: 8px; border: 2px solid ${BADGE_COLORS.light.accent}; border-radius: 6px; background: #e3f2fd; cursor: pointer; font-size: 14px; color: ${BADGE_COLORS.light.accent}; font-weight: 600;">
              Current Page
            </button>
            <button id="assist-textstats-scope-document" class="scope-btn" data-scope="document" style="flex: 1; padding: 8px; border: 2px solid #e0e0e0; border-radius: 6px; background: white; cursor: pointer; font-size: 14px;">
              Full Document
            </button>
          </div>
        </div>

        <!-- Progress Bar (if target set) -->
        <div id="assist-textstats-progress-container" style="margin-bottom: 24px; display: none;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span style="font-weight: 600; color: #666;">Target Progress</span>
            <span id="assist-textstats-progress-percentage" style="font-weight: 600; color: ${BADGE_COLORS.light.accent};">0%</span>
          </div>
          <div style="background: #e0e0e0; height: 12px; border-radius: 6px; overflow: hidden;">
            <div id="assist-textstats-progress-bar" style="height: 100%; width: 0%; background: #4caf50; transition: width 0.3s ease, background 0.3s ease;"></div>
          </div>
          <div id="assist-textstats-progress-text" style="margin-top: 6px; font-size: 13px; color: #666;"></div>
        </div>

        <!-- Statistics Grid -->
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-bottom: 20px;">
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Words</div>
            <div id="assist-textstats-modal-words" style="font-size: 28px; font-weight: 700; color: #333;">0</div>
          </div>
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Characters</div>
            <div id="assist-textstats-modal-chars" style="font-size: 28px; font-weight: 700; color: #333;">0</div>
          </div>
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Sentences</div>
            <div id="assist-textstats-modal-sentences" style="font-size: 28px; font-weight: 700; color: #333;">0</div>
          </div>
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Paragraphs</div>
            <div id="assist-textstats-modal-paragraphs" style="font-size: 28px; font-weight: 700; color: #333;">0</div>
          </div>
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Reading Time</div>
            <div id="assist-textstats-modal-reading" style="font-size: 28px; font-weight: 700; color: #333;">0 min</div>
          </div>
          <div style="padding: 16px; background: #f5f5f5; border-radius: 8px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 4px;">Unique Words</div>
            <div id="assist-textstats-modal-unique" style="font-size: 28px; font-weight: 700; color: #333;">0</div>
          </div>
        </div>

        <!-- Additional Metrics -->
        <div style="padding: 16px; background: #fafafa; border-radius: 8px; margin-bottom: 20px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
            <span style="color: #666;">Characters (no spaces):</span>
            <strong id="assist-textstats-modal-chars-nospace">0</strong>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: #666;">Average word length:</span>
            <strong id="assist-textstats-modal-avg-word">0</strong>
          </div>
        </div>

        <!-- Action Buttons -->
        <div style="display: flex; gap: 12px; margin-bottom: 12px;">
          <button
            id="assist-textstats-speed-read"
            style="flex: 1; padding: 12px; background: linear-gradient(135deg, ${BADGE_COLORS.speedReadGradient[0]} 0%, ${BADGE_COLORS.speedReadGradient[1]} 100%); color: ${BADGE_COLORS.speedReadInk}; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 600;"
          >⚡ Speed Read</button>
          <button
            id="assist-textstats-refresh"
            style="flex: 1; padding: 12px; background: ${BADGE_COLORS.light.accent}; color: ${BADGE_COLORS.light.ink}; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 600;"
          >Refresh Stats</button>
        </div>
        <div style="display: flex; gap: 12px;">
          <button
            id="assist-textstats-modal-done"
            style="flex: 1; padding: 12px; background: #e0e0e0; color: #333; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; font-weight: 600;"
          >Done</button>
        </div>
      </div>
    `);

    // Modal close handlers
    const modalClose = this.modal.querySelector('#assist-textstats-modal-close');
    const modalDone = this.modal.querySelector('#assist-textstats-modal-done');

    attachAccessibleHandler(modalClose, 'TextStats Modal Close', () => this.hideModal());
    attachAccessibleHandler(modalDone, 'TextStats Modal Done', () => this.hideModal());

    // A completed press on the backdrop dismisses. attachBackdropDismiss prevents nothing, so
    // text in the statistics panel stays selectable.
    attachBackdropDismiss(this.modal, () => this.hideModal());

    // Scope buttons
    const scopeButtons = this.modal.querySelectorAll('.scope-btn');
    scopeButtons.forEach(btn => {
      attachAccessibleHandler(btn, `TextStats Scope: ${btn.dataset.scope}`, () => {
        this.currentScope = btn.dataset.scope;
        scopeButtons.forEach(b => {
          b.style.border = '2px solid #e0e0e0';
          b.style.background = 'white';
          b.style.color = '#333';
          b.style.fontWeight = 'normal';
        });
        btn.style.border = `2px solid ${BADGE_COLORS.light.accent}`;
        btn.style.background = '#e3f2fd';
        btn.style.color = BADGE_COLORS.light.accent;
        btn.style.fontWeight = '600';
        this.updateStats();
      });
    });

    // Speed Read button (on modal) - Calls new modular RSVP API
    const speedReadBtn = this.modal.querySelector('#assist-textstats-speed-read');
    attachAccessibleHandler(speedReadBtn, 'TextStats Modal Speed Read', () => {
      const text = this.getTextForScope();

      if (window.assistFeatures?.rsvp) {
        // Close first: hideModal hands the keyboard back to the chip, and doing that after the
        // reader has opened would pull focus straight back out of it.
        this.hideModal();
        window.assistFeatures.rsvp.start(text);
      } else {
        console.warn('[TextStats] RSVP feature not loaded');
        if (window.showToast) {
          window.showToast('Speed Read feature not available. Please reload the page.');
        } else {
          alert('Speed Read feature not available. Please reload the page.');
        }
      }
    });

    // Refresh button
    const refreshBtn = this.modal.querySelector('#assist-textstats-refresh');
    attachAccessibleHandler(refreshBtn, 'TextStats Refresh', () => this.updateStats());

    document.body.appendChild(this.modal);
  }

  /**
   * Get text based on current scope
   */
  getTextForScope() {
    switch (this.currentScope) {
      case 'selection':
        return window.getSelection().toString();

      case 'page':
        // Get visible page content
        return document.body.innerText || '';

      case 'document':
        // Get entire document including iframes
        return this.getDocumentText();

      default:
        return document.body.innerText || '';
    }
  }

  /**
   * Get full document text (including iframes)
   */
  getDocumentText() {
    let text = document.body.innerText || '';

    // Try to get iframe content
    try {
      const iframes = document.querySelectorAll('iframe');
      iframes.forEach(iframe => {
        try {
          const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
          if (iframeDoc && iframeDoc.body) {
            text += '\n' + iframeDoc.body.innerText;
          }
        } catch {
          // Cross-origin iframe, skip
          console.log('[TextStats] Skipping cross-origin iframe');
        }
      });
    } catch {
      console.warn('[TextStats] Could not access iframe content');
    }

    return text;
  }

  /**
   * Update statistics display
   */
  updateStats() {
    const text = this.getTextForScope();
    const stats = textStatsEngine.analyzeText(text);
    this.lastAnalysis = stats;

    // Update the chip and its panel
    if (this.chip) {
      this.chipFigures.textContent = chipSummary(stats);
      this.panel.querySelector('#assist-textstats-words').textContent =
        stats.words.toLocaleString();
      this.panel.querySelector('#assist-textstats-time').textContent = `${stats.readingTime} min`;
    }

    // Update modal if visible
    if (this.modal && this.modal.style.display !== 'none') {
      this.updateModalStats(stats);
    }

    console.log('[TextStats] Stats updated', { scope: this.currentScope, stats });
  }

  /**
   * Update modal with detailed statistics
   */
  updateModalStats(stats) {
    // Update stat values
    document.getElementById('assist-textstats-modal-words').textContent =
      stats.words.toLocaleString();
    document.getElementById('assist-textstats-modal-chars').textContent =
      stats.characters.toLocaleString();
    document.getElementById('assist-textstats-modal-sentences').textContent =
      stats.sentences.toLocaleString();
    document.getElementById('assist-textstats-modal-paragraphs').textContent =
      stats.paragraphs.toLocaleString();
    document.getElementById('assist-textstats-modal-reading').textContent =
      `${stats.readingTime} min`;
    document.getElementById('assist-textstats-modal-unique').textContent =
      stats.uniqueWords.toLocaleString();
    document.getElementById('assist-textstats-modal-chars-nospace').textContent =
      stats.charactersNoSpaces.toLocaleString();
    document.getElementById('assist-textstats-modal-avg-word').textContent =
      stats.averageWordLength;

    // Update progress bar if target is set
    const progress = textStatsEngine.calculateProgress(stats.words);
    const progressContainer = document.getElementById('assist-textstats-progress-container');

    if (textStatsEngine.targetWordCount > 0) {
      progressContainer.style.display = 'block';

      const progressBar = document.getElementById('assist-textstats-progress-bar');
      const progressPercentage = document.getElementById('assist-textstats-progress-percentage');
      const progressText = document.getElementById('assist-textstats-progress-text');

      progressPercentage.textContent = `${progress.percentage}%`;
      progressBar.style.width = `${progress.percentage}%`;

      // Color coding based on status
      if (progress.status === 'over') {
        progressBar.style.background = '#ff9800'; // Orange
        progressText.textContent = `${Math.abs(progress.remaining)} words over target`;
        progressText.style.color = '#ff9800';
      } else if (progress.status === 'target') {
        progressBar.style.background = '#4caf50'; // Green
        progressText.textContent = 'Target reached!';
        progressText.style.color = '#4caf50';
      } else {
        progressBar.style.background = progress.percentage > 50 ? '#2196f3' : '#f44336'; // Blue or Red
        progressText.textContent = `${progress.remaining} words remaining`;
        progressText.style.color = '#666';
      }
    } else {
      progressContainer.style.display = 'none';
    }
  }

  /**
   * Put the chip in the dock (the badge setting switched on).
   */
  showChip() {
    if (this.chip) {
      this.badgeVisible = true;
      dockChip(CHIP_DOCK_ID, this.chip);
      this.updateStats();
    }
  }

  /**
   * Take the chip out of the dock, its panel with it (the badge setting switched off).
   */
  hideChip() {
    if (this.chip) {
      this.badgeVisible = false;
      this.collapsePanel({ returnFocus: false });
      undockChip(CHIP_DOCK_ID);
    }
  }

  /**
   * Show modal.
   *
   * The overlay covers the whole viewport, so a dialog that cannot be dismissed with the keyboard
   * is a keyboard trap that also blocks every click on the page behind it (SC 2.1.2) — which is
   * exactly how this shipped. trapFocus supplies the Escape route, the Tab containment and the
   * focus restore; the same helper the citation, OCR, annotation and popup dialogs use.
   */
  showModal() {
    if (!this.modal) {
      return;
    }

    // Already open (the keyboard shortcut works whether or not the dialog is up): refresh the
    // figures rather than laying a second focus trap over the first.
    if (this.releaseModalFocus) {
      this.updateStats();
      return;
    }

    this.modal.style.display = 'flex';
    this.updateStats();

    this.releaseModalFocus = trapFocus(this.modal, {
      onEscape: () => this.hideModal(),
      initialFocus: this.modal.querySelector('#assist-textstats-modal-close'),
    });
  }

  /**
   * Hide modal and hand the keyboard back to the control that opened it.
   */
  hideModal() {
    if (!this.modal) {
      return;
    }

    this.modal.style.display = 'none';

    const release = this.releaseModalFocus;
    this.releaseModalFocus = null;
    if (release) {
      release();
      this.returnFocusToChip();
    }
  }

  /**
   * Put the keyboard back on "View Details" in the open panel, or on the chip when the panel is
   * folded (the shortcut opens the dialog from anywhere), whichever way the dialog was opened.
   *
   * trapFocus hands focus back to whatever held it when the dialog opened, and after a mouse press
   * that is nothing: the shared event helper calls preventDefault() on mousedown, which is exactly
   * what cancels the browser's own focus-on-press, so the trigger never held focus and the restore
   * left the keyboard on BODY - the student was returned to the top of the page (SC 2.4.3). Real
   * Chrome showed it; jsdom cannot, because it does not focus on a press in the first place.
   */
  returnFocusToChip() {
    if (!this.chip || !this.chip.isConnected) {
      // The chip went with the dialog - the setting was switched off - so whatever opens next
      // takes the keyboard; pulling focus onto something off screen would be worse than leaving it.
      return;
    }
    const target = this.panel.hidden
      ? this.chip
      : this.panel.querySelector('#assist-textstats-details');
    target.focus();
  }

  /**
   * Attach event listeners
   */
  attachEventListeners() {
    // Text selection events
    document.addEventListener('selectionchange', () => {
      if (this.autoUpdate && this.currentScope === 'selection') {
        this.debouncedUpdate();
      }
    });

    // Typing events (debounced)
    document.addEventListener('input', () => {
      if (this.autoUpdate) {
        this.debouncedUpdate();
      }
    });

    // Page load complete
    if (document.readyState === 'complete') {
      this.updateStats();
    } else {
      window.addEventListener('load', () => this.updateStats());
    }
  }

  /**
   * Debounced update (500ms delay)
   */
  debouncedUpdate() {
    clearTimeout(this.updateDebounceTimer);
    this.updateDebounceTimer = setTimeout(() => {
      this.updateStats();
    }, 500);
  }

  /**
   * Register keyboard shortcut via the centralized shortcuts manager
   */
  registerKeyboardShortcut() {
    registerShortcut('text_stats_toggle', () => this.showModal());
  }

  /**
   * Enable UI
   */
  enable() {
    this.enabled = true;
    if (!this.chip) {
      this.createChip();
      this.createModal();
      this.attachEventListeners();
      this.registerKeyboardShortcut();
    }
    this.showChip();
    console.log('[TextStats UI] Enabled');
  }

  /**
   * Disable UI
   */
  disable() {
    this.enabled = false;
    this.hideChip();
    this.hideModal();
    console.log('[TextStats UI] Disabled');
  }

  /**
   * Destroy UI (remove from DOM)
   */
  destroy() {
    if (this.chip) {
      this.hideChip();
      this.cleanups.forEach(cleanup => cleanup());
      this.cleanups = [];
      this.chip.remove();
      this.panel.remove();
      this.chip = null;
      this.chipFigures = null;
      this.panel = null;
    }
    if (this.modal) {
      // Release the trap before the node goes: otherwise the keyboard is left on a detached
      // element and never returns to the page.
      this.hideModal();
      this.modal.remove();
      this.modal = null;
    }
    clearTimeout(this.updateDebounceTimer);
    console.log('[TextStats UI] Destroyed');
  }
}

// Export singleton instance
export const textStatsUI = new TextStatsUI();

// Initialize on page load
(async function initializeTextStatsModule() {
  try {
    // Load settings from Chrome storage
    const settings = await chrome.storage.local.get([
      'textStats',
      'textStatsTargetWordCount',
      'textStatsReadingSpeed',
      'textStatsBadgeVisible',
      'textStatsAutoUpdate',
    ]);

    const textStatsSettings = {
      enabled: settings.textStats?.enabled !== false,
      targetWordCount: settings.textStatsTargetWordCount || 0,
      readingSpeed: settings.textStatsReadingSpeed || 225,
      badgeVisible: settings.textStatsBadgeVisible === true,
      autoUpdate: settings.textStatsAutoUpdate !== false,
    };

    // Initialize text stats engine
    await textStatsEngine.initialize(textStatsSettings);

    // Initialize UI if enabled
    if (textStatsSettings.enabled) {
      await textStatsUI.initialize(textStatsSettings);
      console.log('[TextStats] Module initialized successfully');
    }

    // Listen for settings changes
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') {
        return;
      }

      if (changes.textStats?.newValue) {
        const enabled = changes.textStats.newValue.enabled;
        if (enabled) {
          textStatsUI.enable();
        } else {
          textStatsUI.disable();
        }
      }

      if (changes.textStatsTargetWordCount) {
        textStatsEngine.setTargetWordCount(changes.textStatsTargetWordCount.newValue || 0);
      }

      if (changes.textStatsReadingSpeed) {
        textStatsEngine.setReadingSpeed(changes.textStatsReadingSpeed.newValue || 225);
      }

      if (changes.textStatsBadgeVisible?.newValue !== undefined) {
        if (changes.textStatsBadgeVisible.newValue) {
          textStatsUI.showChip();
        } else {
          textStatsUI.hideChip();
        }
      }
    });
  } catch (error) {
    console.error('[TextStats] Initialization error:', error);
  }
})();
