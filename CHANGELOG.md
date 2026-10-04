# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

For download links and full release notes see the
[GitHub Releases](https://github.com/fiavaion/AssisT/releases) page.

---

## [Unreleased]

### Added

- Work on one branch of a mind map at a time. Choose a node and press Alt+Shift+F, the Focus button
  or "Focus on this branch" in the Details panel, and the outline and the picture show just that
  branch — everything else is out of the way until you want it back. A trail above the map says where
  the branch sits and takes you back up it, Escape brings the whole map back, and searching, reading
  aloud and study mode all keep to the branch and say so. Nothing about your map changes: it is a
  view, so editing, undo and saving work exactly as they do on the whole map, and if a change lands
  somewhere you cannot see, you are told.
- Work on several mind map nodes at once. Hold Shift and press the arrow keys to take in the nodes
  either side of the one you are on, Ctrl+Space to add or drop the node you are on, or Ctrl+A for
  the node you are on and its siblings, and again for the whole outline; on a row or on the picture,
  Ctrl+click picks out as many nodes as you like. Then move all of them together with one Tab, one Alt+Up, one drag or one "Move to…",
  tick them, colour them, give them a symbol, fold them or delete them in one go — and one Ctrl+Z
  puts any of it back. The Details panel says "Mixed" when the nodes you have picked do not agree,
  and how many are selected is read out when you move between one node and several.
- Search the Flat popup by what you want to do, not by what a feature is called. Typing
  "read to me", "I keep losing my place" or "too bright" narrows the list of supports. Matching
  is on-device and needs no AI or network: it reads each support's name, description, group and
  keywords, tolerates a misspelling, and a match on a support that lives inside another shows the
  one that holds it. The field searches on a pause in the typing so a screen reader is told the
  result once, and the count is announced whenever the supports on screen change.
- Mind maps move between AssisT and the tools other people use. Open a map made in XMind,
  Coggle, MindMeister, Freeplane or FreeMind, or a plain indented outline saved as text, and
  send one out as a FreeMind `.mm` file that all of those open. Colour, symbols, ticks, notes,
  links and cross-links travel; a captured quote and its source become part of the note. Files
  are read on your own machine, nothing is uploaded, and a file you open always becomes a new
  map rather than writing over one you already have. Import works the same way from the library
  and from the editor's File menu: the file you picked is named while it is being read, a second
  file picked before the first has finished is turned down rather than raced, and once the map is
  on screen one sentence says what came in — including, for an XMind file of several sheets,
  which sheet was opened and that the others were not imported.
- Rearranging a mind map takes fewer moves. Drag a node onto the top or bottom edge of another to
  drop it above or below that one instead of inside it, with a line showing where it will land, and
  press Escape if you change your mind part way through. "Move to…" in the Details panel does the
  same without any dragging at all: search for the node you want it under, say whether it goes first,
  last or beside a branch you name, and press Move — Alt+M takes you straight there. And the node you
  have selected on the canvas carries two small buttons for adding a child or the next node along, so
  you can keep building without leaving the picture; they step aside when the map is zoomed out too
  far for them to fit, and everything they do is still on the keyboard.
- Adding a node and naming it is one step to undo, and so is renaming one however long the name
  took to type. One press of Ctrl+Z after naming a new node used to take the name off and leave an
  empty box behind.
- Writing in a mind map is steadier. The node you are naming follows the map: undo your own typing
  and you are put back in front of that node, ready to name it or to press Escape and be rid of it,
  and no way out of the field leaves a node with no name on it. Tab keeps you typing as it indents,
  the canvas no longer redraws itself on every keystroke, a toolbar button that cannot act says why
  instead of going dark, and the node you are working on stays in view when a panel opens over it.
- A keyboard shortcut, Alt+Shift+V, starts and stops dictation from wherever you are on the page.
- Alt+Shift+U opens the citation save tray directly, without hunting for it with Tab.
- Dictation says in plain words when it is starting, recording, paused, or blocked because the
  microphone is not allowed.
- You can now see what a learning-profile support has recorded about you, and delete it in one
  step. Tracking how often you scroll back, how long you linger, how many words you look up, or how
  often you ask for simpler text is off until you turn it on, and is described in plain words
  first.
- Add to Flashcards is now in the highlight menu on every page, not only inside a flashcard panel
  that only appeared once cards already existed.
- AssisT now asks before it sends anything to an outside service, one question per service.
  Dictionary lookups, translation, checking a citation online, and each cloud AI provider ask
  once, name exactly what would be sent, and remember the answer. First-run setup has a new step
  listing only the services your own choices would use, and Advanced Options has a new Your data
  tab that lists every service's answer and every saved AI key, with a Remove button and a way to
  change your mind at any time.
- AssisT's own controls (popup buttons, the mind map's help button, a sticky note's colour,
  delete and read-aloud buttons) now declare their purpose using WAI-Adapt attributes, for
  assistive tools that show symbols instead of words.

### Changed

- The new popup is now the only popup, and the "Try the new AssisT" switch is gone.
- Deleting the record of how you work now asks first, in a box you can see and hear, with its own
  Delete button. Cancel or Escape keeps the record, and what happened is said on the popup
  afterwards.
- Citation Quick View and the dictation statistics open over the popup where you can see them, and
  Close or Escape takes you back to the button you pressed.
- Read Aloud's four speed buttons are back under the speed slider.
- The zoom slider in Read from Images says what the number means again, and Reduced Motion says
  when your computer is keeping movement reduced.
- The Layout mode option in Advanced Options has gone. It only rearranged the old popup.
- Two supports that track how you read — how often you scroll back, how long you linger, how many
  words you look up — are off by default, described in plain words, and can be turned off and
  deleted at any time, instead of running with no control.
- The popup's description of what leaves your device is now accurate: while personalised AI is on,
  a short line about how you like things explained travels with your question.
- AssisT no longer asks for access to Google Gemini when it is installed. Chrome asks when you save a
  Gemini key, and if you already use Gemini the popup shows an "Allow access" button if it is needed.

### Fixed

- Pages already open when AssisT is installed, such as the Canvas page you were reading, get AssisT straight away instead of after the rest of the setup. A page that finishes loading again while AssisT is still being added to it is no longer skipped, so it does not end up without AssisT.
- The mind map's Keyboard shortcuts list is easier to read. Keys take a third of the width and descriptions the rest, the columns line up in every group, a long key list wraps between keys rather than mid-key, and no description runs past two lines on a normal screen. It opens at its title with the keyboard on Close, which stays in view at the foot of the list as it scrolls.
- Moving a mind map node with "Move to…" straight after searching for its new place is announced. The count of matching places used to be read out over "Moved…", so a screen reader never said the move had worked.
- Pressing Escape in the Maths Support calculator clears the entry and then closes it on Canvas pages too. On some Canvas pages the page also acted on that Escape and took the keyboard out of the calculator.
- Simplified text no longer opens with "Here is a simplified version of the text:", which read as part of your text. Very plain simplified text still explains each technical term in brackets.
- "Very plain" summaries are short and in everyday words again: they swap a technical term for an everyday word instead of explaining it in brackets, which made brief summaries longer and harder. Simplified text at Very plain still keeps the proper term and explains it in brackets, so you learn the word. Summaries no longer open by repeating the instruction back ("Here is a summary of the main point…").
- "See what is recorded" opens the record as a proper dialog over the page again, and the popup closes itself instead of saying it could not open your record. The "Offer help when reading gets hard" prompt has its styling back too.
- The companion features, such as Flashcards, Lecture companion and Voice commands, can be switched on and off in the popup again. Stuck-reader rescue is gone, because "Offer help when reading gets hard" is the one switch for that help.
- The voice command "open calculator" now opens the Maths Support calculator, and two voice commands that did nothing, "what's due this week" and "start a focus session", are gone from the list of things you can say. "Summarize this page" and "simplify this" now work, using the selected text or, for a summary, the page itself.
- References follow each style's published rules more closely. A numbered edition reads "2nd ed."
  or "2nd edn.", page ranges take an en dash and are shortened where MLA and Chicago shorten them, an
  APA citation that names a work by its title gives that title capitals, MLA puts a DOI after a
  comma, Chicago writes "n.d.-a" and "(Walsh, n.d.)" and gives a dated web page its date instead of
  an access date, Harvard writes "(eds)" and tells apart two authors with the same name in the same
  year by their first names, and exported CSL files carry a video's platform and a short title.
- A setting you change in the popup no longer overwrites one you changed on the page a moment
  earlier. The popup used to save every setting at once, including the ones it had read before your
  other change happened; it now saves only what you actually changed.
- Changing an appearance setting no longer fails on a settings file saved by an older version that
  never held that setting.
- Choosing a different mind map layout redraws the canvas straight away instead of waiting for
  the next edit.
- A mind map file whose first line begins "PK" — a revision outline about PKU, say — opens as the
  outline it is instead of being turned down as a damaged archive, and a file saved as `.xmind`
  that is really a FreeMind map opens too.
- Naming a node on the mind map canvas keeps what you typed when the branch it sits in is folded
  from somewhere else, instead of closing the box and losing the words.
- Exporting a mind map more than 100 levels deep as Markdown says that Markdown cannot hold levels
  that deep, and which exports can.
- Every sentence the mind map says while opening a file is announced once rather than twice.
- Canvas, Moodle and Google Classroom course integrations load again on their pages.
- Read Aloud no longer leaves a word or paragraph highlighted after navigating within the page
  while it is speaking.
- Bionic reading no longer splits emoji into broken characters, and never rewrites AssisT's own
  panels.
- Speed Read and the Detailed Statistics dialog behave like proper dialogs: Escape closes them and
  focus returns to the button that opened them.
- Popup sections open and close on a single Enter or Space press instead of needing two.
- A closed popup section and a closed annotations sidebar are no longer reachable by Tab while
  hidden.
- Advanced Options in the popup is a proper dialog: focus stays inside it and Escape closes it.
- Saving a citation with only a title no longer fails silently, and the quote or page/locator you
  captured now survives when a new source is saved.
- Focus returns to the right place after removing, undoing, or editing a citation.
- The citation library's reference cards draw again on every page load.
- Grammar colour coding, link text under syllable highlighting, and several popup and page badges
  now meet WCAG AA contrast.
- The reading guide and the writing-history indicator disappear cleanly when their feature is
  turned off.
- AssisT no longer injects its interface into a page's own editable content.
- The citation capture bar, writing-history indicator, lecture toggle and calculator share one
  dock instead of overlapping each other or the page's own buttons.
- The first-run tip card and floating page controls fit small and zoomed screens without covering
  their own close button.
- Selecting a whole paragraph by triple-clicking and adding a note to it no longer fails silently
  — the highlight is drawn and the note is saved.
- AssisT now reliably reaches every page it should, including a page already open when permission
  is granted, instead of sometimes never loading on an ordinary website.
- Read Aloud now works on Moodle and Google Classroom, not only on Canvas.
- The on-device AI now picks a model from what is actually installed, instead of asking for one
  that may not exist and silently giving a lesser answer.
- A downloading on-device AI model no longer logs an error on every progress update.
- The AI panels (tutor, document compare and others) can now be closed with Escape, Tab no longer
  leaves an open panel for the page behind it, and focus returns to whatever opened the panel.
- The magnifier and reading guide can now be used from the keyboard: Alt and the arrow keys aim and
  nudge them, and Escape dismisses them.
- The magnifier's copy of the page is hidden from screen readers and removed from the tab order,
  instead of being read and reachable twice.
- Minimising the study timer no longer removes the only way to bring it back for a keyboard user.
- Reading mode's appearance settings now take effect; they were saved under one name and read
  under another.
- A note you add to a paragraph is kept. Selecting a paragraph by triple-clicking it, adding an
  annotation and saving used to close the dialog as though it had worked while the highlight was
  never drawn and the note was lost, because the selection ends at the start of the next paragraph
  and that was read as selecting nothing.
- An empty annotations sidebar now tells you how to make your first note, instead of suggesting you
  adjust filters you have not set.
- Changing where annotations are stored no longer resets your other settings — citation style,
  maths support, platform switches and popup visibility — to their defaults.
- A settings file you export or import can no longer carry consent choices or the developer log
  switch; those stay on the device you set them on.
- The console no longer records what you dictate, what an AI feature answers about your own work,
  or what is being read aloud.
- The reading guide's Escape key dismisses it again. The fix is general: any AssisT dialog that is
  only hidden by its container, not removed from the page, was being read as still open — the same
  bug was keeping the magnifier from closing too.
- Reading mode no longer scrolls sideways on any page. Its width and its padding were being added
  together instead of the padding coming out of the width; wide images, tables, formulas and long
  unbroken text are now kept inside it as well.
- The mind map's own keyboard shortcuts can now be remapped and checked for conflicts, the same as
  every other AssisT shortcut, and a change takes effect straight away without reloading the map.
  Reading a node's name aloud no longer starts while you are still typing it.
- The floating AssisT pill no longer covers a page's own text on sites with a full-height sidebar,
  and you can now put AssisT away on one site and have it come back on the next.
- The popup's shortcut list is grouped under headings instead of one long list.
- The field for pasting an institution branding key is gone from the popup for now. Branding set up
  through your institution keeps working, and branding already applied keeps working too, with a
  way to turn it back to the standard appearance.
- Read Aloud now defaults to a voice that runs on your device, instead of an online Google voice.
  Online voices are still available and say in the voice picker that they send your text to
  Google. Dictation, which uses Chrome's own speech recognition, a Google service, now asks
  before it starts and remembers your answer. Translate Page has its own separate question,
  since it can send the whole visible page rather than just a selection, and it now skips hidden
  text and AssisT's own controls.
- When the consent question opens, it says "Getting ready…" and Allow cannot be pressed until
  Chrome confirms that Allow can be seen. This usually takes under a second. If something on the
  page keeps covering or fading the question, such as a colour filter or another extension, the
  question says so and explains how to allow the service from Advanced options instead.
- The source check on a citation now shows a plain rating (Looks reliable, Check before you use
  it, Hard to tell) with the reasons behind it, instead of a numeric score a couple of keyword
  matches could swing by 35 points.
- Font and spacing settings are properly remembered again. They used to reset unless "Apply to
  all windows" was on, and that shipped off.
- The Azure Speech option, which nothing in AssisT could reach, is removed from the popup and
  Your data, and a stored choice of it falls back to automatic.
- Saving a key for Anthropic, OpenAI or Perplexity now asks Chrome for permission to reach that
  provider in the same step, and access can be granted from the popup if it was missed earlier.
- The DeepL and Microsoft Translator options, which nothing in AssisT could actually call, are
  removed from the popup. Any key already saved for them is deleted.
- Each AI panel's "API key required" screen now names your actual provider, instead of always
  asking for an Anthropic key.
- Quick View's citation count now updates correctly while a search is narrowing the list.
- A BibTeX entry with no title is now reported during import instead of dropped without a word.
- Removing duplicate citations now keeps every quote, page, note and tag from the copies being
  merged, instead of keeping only whichever copy came first and losing the rest to the trash.
- Voice capture for a citation now reaches the capture wizard. Previously nothing read what was
  recorded and the wizard never opened.
- RIS export no longer breaks a note or title across two lines, which could corrupt the file for
  other reference managers.
- Hiding Annotations & Sticky Notes or Translation Features in Advanced Options now actually
  hides them.
- The popup opens without a distracting animation running under the pointer.
- OCR's Auto-play TTS setting now works: a scanned page is read aloud when it is switched on, and
  stays silent when it is not.
- Canvas, Moodle and Google Classroom integrations now announce themselves only on a page that
  belongs to them, instead of all three announcing on a fresh install regardless of which page
  you are on.
- Reading mode now reports its real open or closed state to the popup, and no longer opens a
  second copy of itself if it is toggled again while the first is still loading.
- Grammar colours now tag every word correctly. Roughly half of verbs were being missed before,
  because whole-phrase matching could not match against the page's own capitalisation.
- In Discover quizzes, pressing Enter on a Back or Next button no longer also submits an answer.
- Side panels (citation analyser, assignment breakdown, summary, simplification, the grammar
  colour key, the tool dock, the maths panel) now fit a 320px-wide screen without a sliver
  running off the edge.
- A setting turned on right after a fresh install no longer gets switched off again at the next
  update.
- Reading Mode can no longer be opened twice at once. Doing so used to leave a stuck overlay that
  Escape could not close.

## [1.0.0] - 2026-09-13

First stable release. Everything here has landed since 0.9.3, including the 0.10.0
work that was prepared but never published.

### Added

- **Mind Map (beta)** — an outline-first planning and revision tool that works with AI
  switched off.
  - The outline pane is a WAI-ARIA tree with a full keyboard map (arrows, Enter, Tab and
    Shift+Tab, F2, Delete, Ctrl+Z and Ctrl+Y) and live announcements; the canvas is a
    second view of the same map with pan, zoom and drag re-parenting, so both edit one
    model.
  - A File menu for new, open, save, save as, import and export, over a free-standing
    library of maps with six templates (essay plan, lecture notes, compare and contrast,
    project plan, reading notes, blank), plus search, rename and delete.
  - Export to Markdown, OPML, JSON, SVG and PNG; Markdown, OPML and JSON round-trip
    losslessly.
  - Reached from the popup's Study group, from the highlight menu — "Add to mind map"
    sends a phrase from any page into the chosen map — and from Alt+Shift+M.
  - "Map this page" turns a page's headings into branches without AI. With a provider set
    up, the AI panel builds a map from the page or from pasted text, suggests sub-points,
    explains a node into its notes, and turns a branch into recall questions.
  - Read aloud speaks a branch in the student's stored voice and highlights the node being
    read. Study mode hides children for recall practice and turns misses into flashcards.
    A node can link a citation from the library and keep the source URL and quote it came
    from.
- **A new popup** — flat navigation that puts every support on one screen with search, and a
  light and dark theme.
- **The citation manager, rebuilt** into a writing companion:
  - In-text citations with page and paragraph locators, copied in both a rich-text and a
    plain-text flavour so they paste correctly into an editor or a plain field.
  - An on-device checker that compares the citations in an essay against its reference list
    and names what is missing on either side. No text leaves the machine.
  - Trash with restore, bulk selection with file, remove, copy and export, and quote,
    locator and note capture from any page.
  - Book chapters and theses as first-class types with their own wizard fields, and undated
    sources dated by each style's own convention instead of by the date they were read.
  - Zotero BibTeX and RIS import, add by DOI with CrossRef verification and a lock on the
    fields CrossRef supplied, and CSL-JSON round-trip with duplicate detection.
  - The chosen style persists between sessions. Four styles ship: Harvard, APA 7, MLA 9 and
    Chicago 17.
- **Maths Support** — opt-in numeracy accommodations for dyscalculic and neurodivergent
  students, off by default: an on-page calculator with a persistent scratchpad
  (keyboard-operable, with a safe expression evaluator and no `eval`), and large-number
  formatting that groups digits, keeps the value copy-safe and gives screen readers the
  spoken words rather than digit-by-digit, with optional place-value colouring. Both load
  only when switched on.
- **Institutional branding** — institutions can apply a cosmetic skin (name, logo, accent
  colours, default LMS domain) via an Ed25519-signed key delivered by enterprise policy
  (`chrome.storage.managed`) or pasted into Advanced Settings. Keys are verified offline
  against a bundled public key and fail closed; the accent is darkened automatically to keep
  WCAG 2.2 AA contrast on every surface. The public build is unbranded with no key present.
- **Configurable local-AI server** — the Local AI panel accepts a custom Ollama server
  address, so a local install works out of the box and a shared server can be set per
  institution.
- **OCR accuracy boost** — an opt-in toggle that runs extra image preprocessing (contrast,
  binarisation, sharpening, upscale) before recognition, for low-quality scans and small
  text.
- **Higher-fidelity OCR** throughout — layout reconstruction from line geometry, an
  accessible formatted result view with read-aloud and an AI proofread pass, a progress bar
  during recognition, page furniture stripped from full-page captures, and adaptive chunking
  so a long capture can be cleaned by a local model.
- **Companion features**, each individually switchable in the popup: a study-tools discovery
  card, AI output shaped by the learning profile rather than by one or two features, equation
  read-aloud joined to the synchronised-highlight reading flow, a gentle offer of help when
  the same passage keeps being reread, Authorship Shield (a private local writing history
  that can be exported if the work is questioned), flashcards with spaced repetition built
  from highlights, a reading-level dial for AI summaries, a lecture companion
  with live captions and structured notes, and a hands-free voice command palette.
- **A welcome front door** that opens on install, with AI setup and "Discover your tools" as
  tracks through it.
- Equations read aloud through the Speech Rule Engine.
- A "Report a Bug" link in the popup footer.

### Changed

- Syllable colours is now the default dyslexia reading mode.
- Saved keyboard shortcut sets pick up new defaults. A key added after a student saved their
  shortcuts now appears at its default value instead of being invisible and unbound; changed
  keys keep their value and cleared keys stay off.
- Citations and the LMS integrations are enabled and surfaced by default.
- The Local AI panel lists only models that can hold a conversation — embeddings-only models
  are filtered out — and local failures say what actually went wrong.
- The maths calculator moves focus into its dialog on open.
- The build reads `manifest.json` directly, with the version stamped from `package.json`, so
  the shipped version cannot drift.

### Fixed

- Citation manager Copy and Open buttons now respond to Enter and Space.
- The AI setup mode chooser can be operated from the keyboard: Enter and Space select a
  mode, as clicking one always did.
- Tab now reaches the citation list: exactly one card holds the tab stop, whatever the
  search or project filter leaves on screen, and the arrow keys move it. Previously no
  card held it at all, so Tab stopped only on the Copy and Open buttons inside the list.
  The same fix restores the roving tab stop on the citation panel's view tabs (one stop,
  arrow keys move it), and restores keyboard focus to the annotation sidebar's saved
  items and the assignment breakdown's step checkboxes.
- Text selected on a page is shown as text in the annotation sidebar, so a page that
  contains markup can no longer place anything of its own in the sidebar or ahead of the
  page's own tab order.
- The citation Copy and Open buttons now carry explicit accessible names, so a screen
  reader announces them by name instead of falling back to the tooltip.
- Floating on-page controls no longer sit on top of each other. The Maths tools button, the
  citation capture bar, the lecture companion toggle and the Authorship Shield indicator
  shared the bottom-left corner, so whichever appeared last swallowed the others' presses;
  they now stack in one rail. Companion cards stack above the text statistics badge instead
  of over it, and the Pomodoro timer starts in the top-right corner, which nothing else uses
  — a position the student has already chosen is kept.
- The text statistics badge's buttons — close, speed read, view details, and the stats
  window's own controls — answer Enter and Space, not the mouse alone.
- Popup buttons answer Enter and Space, not the mouse alone, and keyboard focus can no longer
  strand inside the mind map editor.
- Screen Colour Overlay is a single blended element rather than a stylesheet forcing opaque
  backgrounds, so it no longer paints over Google Docs and Sheets; Custom Cursor listens in
  the capture phase and so survives editors that stop pointer events.
- Local reasoning models no longer leak their thinking into the answer, and JSON mode works
  on them.
- Gemini Nano availability is probed with the message the service worker actually answers, so
  features that gate on it can use it.
- The discovery quiz switches on every feature it recommends. Four features were weighted so
  low that their best possible score fell below the threshold that enables anything.
- Sampling parameters are sent only to the models that accept them; the newest Anthropic
  models reject `temperature` outright.
- LMS integrations and click-to-read re-mount after in-page navigation instead of going quiet.
- Citation autofill reads real pages the way those pages state themselves, measured against
  seven page fixtures; videos, social posts and PDFs are recognised.
- Keyboard focus survives a citation card action, and an undo that cannot restore says so.
- The reading guide stays above the screen tint, and a malformed overlay colour is rejected.
- Content-script chunks are no longer preloaded from the page origin.
- The AI setup wizard is bundled so its imports resolve.
- Skipping AI setup switches AI off instead of silently selecting cloud.
- A dictionary outage is told apart from a word that is simply missing.
- The quiz helper detaches its listeners when it is torn down.
- The classic OCR result modal is accessible, and the OCR capture UI stays above Reading Mode.

### Removed

- Code nothing could reach: five content-script feature modules, an unreachable annotation
  reader in citation storage, an unvalidated proxy-fetch handler in the service worker, and
  popup lookups for a profile surface that no longer exists.
- The out-of-sync manifest generator and its variant config.
- Alpha, beta and experimental badges from feature names.
- The unused feature-selection step in AI setup.

### Security

- The offscreen document rejects any message that did not come from the service worker, so
  page-injected script cannot reach the citation database directly.
- Translation API keys are stored encrypted rather than in plain text.
- A custom local-AI server address is scoped to loopback in the public build.
- AssisT no longer asks at install for permission to reach the local-AI server. The loopback
  Ollama address (`http://localhost:11434`, `http://127.0.0.1:11434`) is now an optional
  permission, requested the first time a student turns Local AI on; `https://api.crossref.org`
  and the same loopback address remain in the extension's `connect-src` policy, which grants no
  access to any page a student visits.
- Institution branding text is stripped of Unicode bidi and zero-width controls, to prevent
  visual spoofing of the rendered name.
- Speech-to-text no longer logs dictated transcripts to the console.
- `undici` updated to resolve two transitive advisories.

---

## [0.9.3] - 2026-05-29

### Added

- **Citation Manager overhaul** — full rebuild of the citation feature:
  - `citation-types.js` keystone module with 12 source types and typed field
    definitions shared across all formatters.
  - Four citation styles: APA 7th, MLA 9th, Chicago 17th, Harvard — each in its
    own dedicated module with field-level formatting logic.
  - One-click save tray — floating panel for quick project assignment without
    opening the full manager.
  - AI citation analyser (`citation-ai-analyser.js`) — optional AI pass that
    evaluates source quality, relevance, and academic rigour.
  - Focus trap (`citation-focus-trap.js`) — WCAG 2.1 compliant keyboard
    containment for all citation modals.
  - Highwire `citation_*` meta-tag extraction in `metadata-extractor.js` with a
    non-empty title fallback chain.
  - 210 unit + E2E tests covering all formatters, storage, save tray, AI
    analyser, and UI interactions.
- **Cross-browser API abstraction** (`src/core/browser-api.js`) — thin wrapper
  around `webextension-polyfill` providing a unified `browser.*` API across
  Chrome, Firefox, and Safari Web Extensions. New code uses `browser.*`;
  existing `chrome.*` calls migrate progressively toward the Firefox port.
- **`@fiavaion/lms-adapter` package scaffold** (`packages/lms-adapter/`) —
  standalone package for LMS detection, course/assignment context extraction,
  and SPA navigation support (Canvas, Moodle, Google Classroom). Public API is
  stable; full extraction from `src/features/lms/` is still to come.
- **`@fiavaion/local-ai-router` package scaffold** (`packages/local-ai-router/`)
  — four-mode local AI routing library (Ollama → WebLLM → Chrome Prompt API →
  cloud fallback) extracted from AssisT's AI layer. Functional at this stage;
  WebLLM engine lifecycle extraction completes with v1.0.
- **Pluggable prompt registry** (`src/ai/prompts/registry.js`) — centralised
  store for feature prompts keyed by feature × discipline × user profile.
  Allows institutions to swap discipline-adapted prompts without touching
  feature code. Feature modules migrate progressively.
- **Firefox build target** — `BROWSER=firefox vite build` now produces a
  `.vite-firefox/` build using `manifest.firefox.json` (falls back to Chrome
  manifest while the Firefox port is in progress). Build-time flags
  `__BROWSER_TARGET__` and `__IS_FIREFOX__` let content scripts disable
  Chrome-only APIs gracefully on Firefox.
- `build:firefox` npm script and `cross-env` dependency for cross-platform env
  variable support in build commands.

### Fixed

- **Gemini AI model** — replaced retired `gemini-1.5-flash` (404) with
  `gemini-2.5-flash` as the default Gemini model. Fixed a 429 rate-limit retry
  loop where the retry guard never fired because the thrown error message
  contained quota text rather than the status code string.
- **Annotation highlight race condition** — the DOM `Range` was becoming invalid
  after `await storageAdapter.create()`, causing highlights to silently fail.
  The highlight span is now inserted synchronously before the storage write;
  the annotation record is then wired to the pre-inserted span on save.
- **Organize Mode drag & drop** — sections are now correctly identified with the
  `draggable: '.accordion-section'` SortableJS selector; drag handles were
  previously targeting the wrong ancestor.
- **Organize Mode visibility toggles** — accordion header `mousedown` handlers
  were calling `preventDefault()` and suppressing visibility-toggle clicks.
  The header handler now defers to control elements; cleanup restores the
  original handler on Organize Mode exit.
- **Double-fire on OrganizeMode controls** — removed duplicate `click` listener
  alongside `mousedown` that caused handlers to fire twice per button press.
- **STT Beta label removed** — Speech-to-Text has graduated from beta; the
  "Beta" badge has been removed from both the popup feature list and the main
  STT toggle.
- **Citation Manager marked Alpha** — feature is functional but the UI and
  style output will continue to evolve; labelled Alpha in the popup to set
  expectations.
- **DOMPurify name-clobber fix** — edit modal was silently dropping the
  citation title on save because DOMPurify's sanitised output clobbered the
  `name` property used to read the field value. Fixed by reading `textContent`
  after sanitisation.

### CI

- GitHub release publish now triggers an automatic Cloudflare Pages rebuild of
  the Fiavaion website via repository dispatch.
- `deploy.yml` corrected ZIP source directory from `Output/` to `.vite/` —
  fixes CWS automated deploy failure.
- `notify-website.yml` opts into Node 24 ahead of GitHub's June 2 forced
  Node 20 deprecation.

---

## [0.9.2] - 2026-05-23

### Added

- **Ollama model catalog** — curated list of 11 recommended models organised by
  category (General, Reasoning, Multilingual, Code, Vision) and hardware tier
  (4 GB / 8 GB RAM). The AI Setup Wizard surfaces compatible models based on
  detected system RAM.
- **"Remove all downloaded models" button** in the Browser AI (WebLLM) setup panel
  — clears cached model files from browser storage without leaving the extension.

### Changed

- Browser AI recommendation chip now includes an honest speed caveat:
  "Zero-config, runs in your browser — responses are slow (30–90s)".
- AI Setup Wizard Browser AI panel adds a visible performance note directing
  users who need faster local AI toward Ollama.

### Fixed

- `WEBLLM_CLEAR_CACHE` message handler wired in service-worker — cache-clear
  button now removes both IndexedDB model data and the `webllmCachedModels`
  storage key correctly.

---

## [0.9.1] - 2026-05-21

> First public release — launched on Global Accessibility Awareness Day (GAAD) 2026.
> Available on the [Chrome Web Store](https://chromewebstore.google.com/detail/dkekfjomoacmhbkekjkngmpbdlljjfhi).
> Awarded the **Chrome Web Store Featured badge** by Google.

### Fixed

- WebLLM inference moved to an offscreen document — resolves WebGPU context
  restrictions that prevented model loading on the CWS-distributed build.
- Discovery Quiz results now write to the correct nested `assist_settings`
  storage paths (previously results were silently dropped).
- `localhost:11434` added to `host_permissions` — Ollama auto-detection was
  blocked on CWS-distributed builds that enforce strict host permission lists.

---

## [0.9.0] - 2026-05-15

> Final beta — pre-launch security hardening, accessibility audit, licence
> change, and quality pass before GAAD public release.
>
> Note: the project version jumped from 0.1.2 to 0.9.0 to signal "release
> candidate" status before the planned v1.0.0 stable release.

### Added

- **EUPL-1.2 licence** replacing MIT — legally clearer for European educational
  deployment.
- **VPAT 2.5** voluntary product accessibility template published in the repo.
- Community health files: `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`.
- **All fonts bundled locally** (Lexend, OpenDyslexic, Atkinson Hyperlegible,
  Andika, Comic Neue) — eliminates Google Fonts network requests for full GDPR
  compliance.
- **Production minification** via Vite — bundle size reduced from 27 MB to 11 MB;
  source maps excluded from production builds.
- **Reading Scope selector** — choose Paragraph, Section, or Whole Page per TTS
  session without changing global settings.
- **Word Highlight Sync Mode** — Boundary (speech boundary events) or Timer
  (fixed cadence fallback) to match your voice engine.
- **Word Highlight Speed slider** — adjustable 0.5×–4× (default 2×).
- **Moodle Helper toggles** (TTS, Reading Aids, Citation Capture, Forum Support)
  — fully wired with JavaScript handlers in the popup.
- **Google Classroom Helper toggles** (TTS, Reading Aids, Citation Capture,
  Google Docs Integration) — fully wired.
- LMS Helper settings included in all 4 base user profiles by default.
- Reading Guide **White** colour option.
- **Shortcut `<kbd>` badges** injected next to popup labels (Alt on Windows,
  ⌥ on Mac); platform-aware.
- 997 unit tests passing across 28 test suites; Pa11y WCAG2AA clean.

### Changed

- Text Statistics feature defaults to OFF on first install; state persists
  across popup open/close sessions.
- Study Path Generator: **Copy** and **Read All** TTS buttons added.
- Multi-Document Compare: **Read All** TTS button added.
- Emotional TTS feature removed.
- STT engine dropdown label clarified: "Web Speech API (Browser Built-in)".
- Shortcut presets expanded from 6 to 14 keys across all 3 presets
  (Default, Minimal, One-Handed).

### Fixed

- **XSS** — custom vocabulary words rendered unsanitised in `popup.js` inner
  HTML; wrapped with `sanitizeText()`.
- **Regex injection** — annotation sidebar search query used HTML-escaped but
  not regex-escaped input; `.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')` added.
- `innerHTML +=` orphan node bug in `cognitiveStateMonitor.js` replaced with
  `insertAdjacentHTML`.
- `Alt+N` sticky note shortcut was unregistered; now wired correctly.
- `reloadShortcuts()` was a no-op — now correctly snapshots callbacks and
  re-registers.
- Shortcut changes now auto-reload without requiring extension restart.
- `applyShortcutPreset()` called an undefined function; fixed to use
  `loadShortcuts()` + merge + `saveShortcuts()`.
- "Read Entire Page" silently crashed with `ReferenceError` — resolved.
- SPA navigation: all global event listeners tracked and cleaned up on
  Canvas page navigation (MutationObserver + popstate); eliminates duplicate
  TTS playback after navigation.
- OCR, Translation, and Citation message handlers now race against a 25-second
  timeout — prevents silent UI hangs.
- WCAG AA contrast failures: STT offline badge (#059669 → #00875d); citation
  count badge (#f59e0b → #a76900).
- Hidden file input for profile import given `aria-label` for screen readers.
- Socratic Tutor overlay z-index was covering the panel — resolved.
- TTS watchdog now correctly cancels on pause — word highlight no longer
  freezes on pause.

### Security

- `DOMPurify` updated 3.3.1 → 3.4.2 (addresses a production XSS vector).
- 12 npm audit vulnerabilities resolved (`npm audit fix`).

---

## [0.1.2] - 2026-04-19

> Chrome Web Store resubmission after the AI overhaul and multi-provider expansion.

### Added

- **Browser AI (WebLLM)** — AI models run entirely in the browser via WebGPU;
  zero installation required. 8 models available (0.6 GB–6 GB).
- **Inline AI mode switcher** in popup — switch Off / Cloud / Browser AI /
  Local AI with one click, no wizard redirect needed.
- **AI Setup Wizard** — step-by-step guided setup for all AI modes with
  hardware detection and model recommendations.
- **Model registry** (`model-registry.js`) — centralised catalogue with
  per-task routing defaults.
- **Multi-provider cloud AI routing** — Anthropic (Claude), OpenAI (GPT),
  Google (Gemini), and Perplexity all supported from a single provider selector
  with dynamic model lists.
- **Persistent AI status bars** on all 8 AI feature panels — shows current
  mode, availability, and last result at a glance.
- **Shared AI routing client** (`ai-feature-client.js`) — single source of
  truth for mode detection, availability checking, and generation; eliminates
  per-feature `getCurrentModel()` inconsistencies.
- **Multi-Document Compare** — analyse and contrast multiple text sources
  side-by-side.
- **Google Docs Speech-to-Text** — microphone button now appears inside
  Google Docs' custom rich editor.
- **Text customisation sync** — push font/spacing settings to all open tabs
  simultaneously (opt-in toggle).
- **CI pipeline** — GitHub Actions with caching and redundant-run cancellation.
- Default Ollama model changed to `qwen3:8b-q4_K_M` for superior JSON
  compliance and instruction following.
- Z-index scale system (`src/utils/z-index.js`) prevents UI stacking conflicts
  with LMS page elements.

### Changed

- All 8 AI features migrated to shared routing client.
- Local AI model picker redesigned with live Ollama detection and dropdown.

### Fixed

- Knowledge graph local AI pipeline now works on first run without reload.
- **API key encryption** — keys now encrypted with AES-256-GCM in
  `secure-key-storage.js`; previously stored as plain text.
- STT microphone button positioning — was off-screen on some Canvas layouts.
- STT enabled on Google Classroom — fixed iframe injection and storage mismatch.
- Multi-document compare drag rewritten with Pointer Events API and
  `setPointerCapture` — eliminates listener leaks and unreliable drag.
- Text customisation sync storage race condition — now uses
  `chrome.tabs.sendMessage` instead of shared `chrome.storage.local`.
- Canvas white-text inheritance — added `color: #333` to AI panel roots so
  text is readable on dark-themed Canvas pages.
- SPA navigation pre-audit: all async handlers given explicit timeouts;
  z-index conflicts resolved across Canvas, Moodle, and Classroom.

---

## [0.1.1] - 2026-02-11

> Eleven new features built on the TTS/STT foundation; first Chrome Web Store
> submission attempt.

### Added

- **Citation Management** — Harvard Style (Cite Them Right, 13th ed.)
  generator for websites, books, journals, videos, and social media. Includes
  bibliography manager, CRAAP test evaluation, and BibTeX/RIS/JSON/CSV export.
- **Online citation verification** via CrossRef and Semantic Scholar APIs.
- **Knowledge Graph** — interactive concept-connection visualisation from
  selected text.
- **Socratic Tutor** — guided learning through AI questions rather than direct
  answers.
- **Study Path Generator** — personalised learning sequences for any topic.
- **Assignment Breakdown** — decomposes assignment instructions into
  step-by-step checklists.
- **Text Simplification** — three complexity levels; trailing AI conversational
  artifacts stripped automatically.
- **Summarization** — brief, detailed, bullet points, or ELI5 modes.
- **Translation** — 35+ languages via MyMemory (default) and LibreTranslate
  (fallback); rate-limited.
- **Highlight Menu** — contextual toolbar on text selection with Read Aloud,
  Dictionary, Translate, AI Summarize, and more.
- **Text Statistics** — word count, characters, sentences, reading time
  (Ctrl+Shift+W).
- **Discovery Quiz** — recommends features based on learning style and needs.
- **User Profiles system** — save, load, export, and import accessibility
  configurations. 9 neurodivergent profiles (ADHD, Autism, Dyslexia, Anxiety,
  Motor, Low Vision, Cognitive Overload, Sensory, General Learning).
- **7 Speech-to-Text profiles** with customised timing, UI, and feedback.
- **Drag-and-drop section reordering** in popup (Organise Mode).
- **Keyboard shortcut presets** — Default, Minimal, One-Handed.
- **Feature maturity badges** (Alpha, Beta, Experimental) displayed in popup.
- Optional `<all_urls>` permission flow — single-click "Enable Everywhere" for
  non-LMS sites.
- DOMPurify XSS protection on all user-facing inputs.
- **Gemini Nano** (Chrome built-in AI via Prompt API) added as a fourth AI mode.
- Chrome Web Store compliance improvements.

### Removed

- **Stargardt Vision Mode** removed — 11 experimental files deleted (eye
  tracking, APVUI rendering, scotoma profiling, calibration wizard). Feature
  had low adoption and introduced significant maintenance overhead.
- NCAD branding references removed from codebase.

### Fixed

- Content script injection for non-LMS sites when `<all_urls>` granted.
- `web_accessible_resources` updated for Vite-bundled asset paths.
- Various keyboard shortcut layout conflicts.

### Security

- Optional permissions model — `<all_urls>` is user-granted on demand, not
  requested upfront.
- GDPR compliance section added to privacy policy.

---

## [0.1.0] - 2025-11-28

> Initial release — TTS/STT foundation with Canvas LMS integration.

### Added

- **Text-to-Speech** with synchronised word-by-word highlighting. Customisable
  rate (0.5×–2.0×), pitch, volume, and 8 highlight colours.
- **Speech-to-Text** using Web Speech API. 60+ voice commands for editing,
  formatting, and navigation. Smart auto-punctuation (Automatic / Assisted /
  Manual). Custom vocabulary with domain presets. Confidence feedback with
  colour-coded accuracy indicators.
- **Reading Mode** — distraction-free view powered by Mozilla Readability with
  full TTS integration (Alt+R).
- **Dyslexia-Optimised Reading Modes** — Bionic Reading, Syllable Colours,
  Grammar Colours (Alt+Y).
- **OCR & Screenshot Tool** — extract text from images and PDFs using
  Tesseract.js offline (100+ languages, Alt+O).
- **Focus Mode** — dims surrounding content, centres reading area (Alt+F).
- **Reading Guide** — horizontal cursor-tracking line (Alt+G).
- **Screen Colour Overlays** — 9 comfort filters (Alt+Shift+O).
- **Reading Progress Bar** — scroll position indicator (top or bottom).
- **Text Customisation** — 11 fonts including OpenDyslexic, Lexend, Atkinson
  Hyperlegible. Line height, letter, word, and paragraph spacing. WCAG 2.2
  SC 1.4.12 compliant.
- **Reduced Motion** — disables all animations; respects
  `prefers-reduced-motion` (WCAG 2.1 SC 2.3.3).
- **Custom Cursor & Magnifying Lens** — multiple cursor styles; floating
  1.5×–4× magnification window.
- **Dictionary Lookup** — inline definitions via Free Dictionary API
  (Alt+Shift+D).
- **Sticky Notes & Annotations** — per-URL floating notes in IndexedDB with
  tag/export/sidebar (Alt+N).
- **Pomodoro Timer** — configurable work/break intervals with ADHD-optimised
  defaults.
- **Media Control** — blocks autoplay video and audio.
- **Canvas LMS integration** — content script auto-injected on
  `*.instructure.com` / `*.canvas.com`; Canvas Quiz Helper with TTS and
  keyboard navigation.
- Moodle and Google Classroom host permission support.
- **14 customisable keyboard shortcuts** with Chrome-conflict detection.
- Manifest V3 architecture with Vite + `@crxjs/vite-plugin` build pipeline.
- Jest unit testing (979 tests) + Playwright E2E infrastructure.
- WCAG 2.2 AA compliance throughout.

---

## Historical Development Checkpoints

The following internal tags exist in the repository from pre-release development
(October–November 2025). They are not versioned releases, but are preserved for
history and rollback reference.

| Tag                                | Description                                   |
| ---------------------------------- | --------------------------------------------- |
| `Sprint2-Foundation-v1.0`          | Initial popup and TTS controller              |
| `Sprint3-Complete-v1.0`            | Focus Mode, Text Customisation, Reading Guide |
| `Sprint4-Canvas-Foundation-v1.0`   | Canvas LMS integration                        |
| `Sprint5-STT-Complete-v1.0`        | Speech-to-Text with Web Speech API            |
| `Sprint5.1-UI-Cleanup-v1.0`        | Post-STT UI polish                            |
| `Sprint6-ReadPage-Simple-v1.0`     | Read Entire Page feature                      |
| `Sprint7-Canvas-Profiles-Complete` | User Profiles system                          |
| `Sprint8-Testing-Complete`         | Playwright E2E infrastructure                 |
| `MVP-TTS-Stable-v1.0`              | Stable TTS milestone                          |
| `Cleanup-Complete-v1.0`            | Cleanup before the AI work began              |
| `v0.1.0-working-baseline`          | Webpack-era baseline                          |
| `v0.2.0-stable-before-canvas`      | Pre-Canvas integration checkpoint             |
| `v0.2.1-stable-before-design`      | Pre-UI overhaul checkpoint                    |

---

[Unreleased]: https://github.com/fiavaion/AssisT/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/fiavaion/AssisT/compare/v0.9.3...v1.0.0
[0.9.3]: https://github.com/fiavaion/AssisT/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/fiavaion/AssisT/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/fiavaion/AssisT/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/fiavaion/AssisT/compare/v0.1.2...v0.9.0
[0.1.2]: https://github.com/fiavaion/AssisT/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/fiavaion/AssisT/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/fiavaion/AssisT/releases/tag/v0.1.0
