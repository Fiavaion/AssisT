/**
 * Admissions to the reachability gate.
 *
 * Every entry is a confession that something in the extension is half-wired and we have decided to
 * live with it for now. Write the reason as a sentence someone else can check — an entry whose
 * reason is missing, or too short to say anything, fails the gate on its own.
 *
 * Do not add an entry to make a red run green. The finding is either a defect worth fixing or a gap
 * worth explaining in a sentence; there is no third case. Entries opening with DEFECT are known
 * bugs, recorded here rather than hidden: they are the backlog this gate exists to stop growing.
 * Everything else is dead wiring awaiting deletion under the zero-debt rule.
 *
 * These began as the findings of the gate's first run, on 2026-09-01. The dead wiring was deleted on
 * 2026-09-04; what remains is either a product decision or an operation kept for a reason given
 * below. Shrink this file; never grow it.
 */

/** Message types with a handler and no sender — a listener nothing can ever wake. */
const NO_SENDER = {
};

/** Message types with a sender and no handler — a call that silently goes nowhere. */
const NO_HANDLER = {
  OPEN_POPUP:
    'DEFECT — the AI-setup wizard asks the worker to reopen the popup when setup finishes, and no handler exists, so that hand-off silently does nothing.',
  OPEN_POPUP_ADVANCED_OPTIONS:
    'DEFECT — eight AI features offer the student a way into Advanced Options and no handler exists, so all eight of those affordances do nothing at all.',
  TOGGLE_ASSIST_PANEL:
    'DEFECT — the service worker sends this to the active tab and the content script has no case for it, so whatever invokes it is inert.',
};

/** Citation RPC operations no shipped surface calls. */
const NO_CALLER = {};

module.exports = { NO_SENDER, NO_HANDLER, NO_CALLER };
