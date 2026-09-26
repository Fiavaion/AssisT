# Technical debt

Accepted deferrals of non-critical work, each with what it is, what it risks, what it costs to pay
off, and why it waits. Core work (injection, messaging, storage) is never deferred; if an entry
here turns out to be core, it stops being a deferral and gets fixed.

---

## TD-001: read-aloud has many separate speech paths

**Logged:** 2026-09-26. **Pay off:** after 1.0.0.

### What is duplicated

Read-aloud is built in about a dozen places, each creating its own `SpeechSynthesisUtterance` and
owning its own start, stop and button state:

| Path                                                                                                                                                                 | File                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Page read-aloud with highlighting (also used by Canvas, Moodle, Google Classroom, the highlight menu, reading mode and struggle detection through `window.readText`) | `src/content/content-simple.js`                                                              |
| Sticky note "read note aloud"                                                                                                                                        | `src/features/annotations/sticky-note.js`                                                    |
| Image description read and auto-read                                                                                                                                 | `src/features/imageUnderstanding/imageUnderstanding.js`                                      |
| OCR media player (chunked, with its own speed control)                                                                                                               | `src/features/ocr/ocr.js`                                                                    |
| Compare documents "Read All"                                                                                                                                         | `src/features/multiDocCompare/multiDocCompare.js`                                            |
| Study path "Read All"                                                                                                                                                | `src/features/studyPathGenerator/studyPathGenerator.js`                                      |
| Mind map read-aloud                                                                                                                                                  | `src/pages/mind-map/read-aloud.js`                                                           |
| Voice companion "read this page"                                                                                                                                     | `src/features/companion/voice-palette-ui.js`                                                 |
| Fallbacks for when `window.readText` is missing                                                                                                                      | `summarization.js`, `textSimplification.js`, `assignmentBreakdown.js`, `citationAnalyzer.js` |
| Translation read-aloud fallback                                                                                                                                      | `src/features/translation/translation-ui.js`                                                 |

What is already shared: which voice speaks and the saved rate, pitch and volume all come from
`src/utils/speech-voice.js`, and `tests/unit/architecture/read-aloud-voice.test.js` fails if a
path that builds an utterance stops importing it. So the default voice (a voice on the device,
never an online one unless the student chose it) cannot differ between features.

What is not shared: cancel and stop, pause and resume, the "is this path speaking" state, chunking
of long text, the Chrome first-utterance warm-up, button labels, and word highlighting (only the
page path has it).

### Risk while it stays

- A fix to stop, pause or chunking lands in one path and not the others. This has happened: the
  saved volume of 0 was turned into full volume in five paths and honoured in two.
- One path's `speechSynthesis.cancel()` silently ends another path's reading, and the other path's
  button can keep showing "Stop" until its `onend` or `onerror` fires.
- `translation-ui.js` hands translated text to `window.readText`, which reads it in the voice for
  the page's language, not the translation's.
- Each new feature that speaks is tempted to copy the nearest path.

### Estimated size

About two to three days: one speech service (speak, stop, pause, resume, state, chunking, events)
used by every path above, the per-feature button state moved onto its events, the fallbacks
deleted, and the page path's highlighting left where it is but driven by the service. Around
fifteen files, which needs owner approval under the change-size rule, plus browser runs of the
read-aloud, reading mode, OCR, highlight menu and page-tools specs.

### Why it waits until after 1.0.0

The page read-aloud path is the release's success metric (read-aloud with synchronised
highlighting on a Canvas page). Refactoring it and every feature that speaks, days before the
release, puts the one path that must work at risk for a gain students will not notice. The part
with a student-facing consequence, which voice is used and whether the text leaves the device, is
already done in the shared helper.
