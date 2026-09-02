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
 * These are the findings of the gate's first run, on 2026-09-01. Nothing was fixed in that pass —
 * the task was the gate. Shrink this file; never grow it.
 */

/** Message types with a handler and no sender — a listener nothing can ever wake. */
const NO_SENDER = {
  BENCHMARK_RUN_TEST:
    'Service-worker benchmark op with no in-extension caller; the benchmark harness lives outside this repo in AssisT_promo and drives it by hand from the console.',
  CLOUD_LLM_GET_MODELS:
    'Superseded by CLOUD_FETCH_MODELS, which the popup does send. Two handlers were written for one job and only the newer one was ever wired; delete the older.',
  GET_MODEL_PREFERENCES:
    'Read half of the model-preference pair. SET_MODEL_PREFERENCE is sent; every reader goes to chrome.storage directly instead, so the getter never got a caller.',
  GET_TAB_CONTEXT:
    'MessageRouter case declared in MESSAGE_TYPES and never sent. Its own handler then sends GET_PAGE_CONTEXT, which nothing answers, so the whole path is a dead pair.',
  GET_VRAM_TIER:
    'VRAM-tier accessor pair in the service worker; neither half is sent. WebLLM model choice reads the tier from storage instead, leaving both handlers stranded.',
  LOCAL_LLM_GET_MODELS:
    'Ollama model listing that the popup never asks for; it reads the model list off the LOCAL_LLM_CHECK reply, which carries the same data.',
  LOCAL_LLM_TASK_GENERATE:
    'Per-task local generation route that no feature calls. Every AI feature goes through LOCAL_LLM_GENERATE via the shared client instead.',
  MINIMIZE_CLUTTER_UPDATE:
    'Known dead wiring, already logged in projectmemory: retiring the Minimize-UI-Clutter header button removed the only sender, and both listeners survived it.',
  OPEN_DEMO_PAGE:
    'Launcher for src/pages/demo, which no shipped surface links to. The page still builds, so this is a handler waiting on a UI entry point that was never added.',
  OPEN_WELCOME:
    'The onboarding front door opens welcome.html by chrome.tabs.create directly from the onInstalled hook, so this message route to the same page was never needed.',
  SET_VRAM_TIER:
    'The write half of the stranded VRAM-tier pair; no surface offers the student a tier override, so nothing has ever sent it.',
  SCROLL_PDF:
    'Companion to FETCH_PDF, which the OCR path does send. Multi-page OCR scrolls the viewer in the content script, so the service-worker route stayed unused.',
  WEBLLM_UNLOAD:
    'The offscreen half is live via sendToOffscreen, which this gate cannot read; the service-worker inbound handler is genuinely dead, as nothing ever asks to unload the model.',
  WEBLLM_VISION:
    'Service-worker vision route for WebLLM. imageUnderstanding only advertises Claude cloud and Ollama local vision, so no feature can select this path.',
};

/** Message types with a sender and no handler — a call that silently goes nowhere. */
const NO_HANDLER = {
  GEMINI_MODE_CHANGED:
    'The popup announces a Gemini mode change and nothing listens. Fire-and-forget, so nothing breaks, but the intended listener does not exist anywhere.',
  GEMINI_NANO_CHECK:
    'DEFECT — ai-feature-client awaits a reply to this availability probe and no handler answers, so the Gemini Nano check can never report available.',
  GET_PAGE_CONTEXT:
    'Sent by MessageRouter.handleGetTabContext, which is itself only reachable from GET_TAB_CONTEXT, which nothing sends. Dead end on both sides of the hop.',
  OPEN_POPUP:
    'DEFECT — the AI-setup wizard asks the worker to reopen the popup when setup finishes, and no handler exists, so that hand-off silently does nothing.',
  OPEN_POPUP_ADVANCED_OPTIONS:
    'DEFECT — eight AI features offer the student a way into Advanced Options and no handler exists, so all eight of those affordances do nothing at all.',
  TOGGLE_ASSIST_PANEL:
    'DEFECT — the service worker sends this to the active tab and the content script has no case for it, so whatever invokes it is inert.',
  WEBLLM_MODE_CHANGED:
    'The popup announces a WebLLM mode change and nothing listens. Same shape as GEMINI_MODE_CHANGED: harmless, and wired to a listener that was never written.',
};

/** Citation RPC operations no shipped surface calls. */
const NO_CALLER = {
  CIT_SEARCH:
    'The library and popup filter in memory through citation-store, so the index-backed search never got a caller on the RPC side.',
  CIT_GET_ALL_TAGS:
    'Tag listing for a tag-filter UI that has not been built; the library sidebar filters by project only.',
  CIT_COUNT:
    'Counts are derived from the already-loaded getAll result on every surface, so the dedicated count op is redundant.',
  CIT_EXPORT:
    'citation-export builds its own BibTeX/RIS/CSL payloads from getAll, and citation-index calls storage.export in-realm, so the RPC op has no consumer.',
  CIT_IMPORT:
    'Bulk import replays rows through CitationStorage.add one at a time so a bad row cannot abort the batch, which leaves the single-shot import op unused.',
  CIT_PROJECT_GET_CITATIONS:
    'The library holds every citation in memory and groups by projectId locally, so it never asks the store for one project.',
  CIT_PROJECT_COUNT_CITATIONS:
    'Per-project counts are computed from the in-memory list; this op has had no caller since the project sidebar was rebuilt.',
  CIT_PROJECT_GET_ANNOTATIONS:
    'Project annotations are read through the separate AssistAnnotations store, so this citation-side op was never wired to anything.',
  CIT_PROJECT_GET_ALL_RESOURCES:
    'Combined citations-and-annotations fetch for a project overview screen that does not exist yet.',
};

module.exports = { NO_SENDER, NO_HANDLER, NO_CALLER };
