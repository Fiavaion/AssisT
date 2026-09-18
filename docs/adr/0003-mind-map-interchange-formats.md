# ADR 0003: Mind maps exchange with other tools through FreeMind `.mm`, with XMind read-only

Date: 2026-09-18. Status: accepted.

## Context

A student does not start from nothing. They arrive with maps made in Coggle, MindMeister, XMind or
Freeplane, and they leave for a group project or a tutor who uses something else. Until now a map
could leave AssisT as its own JSON, a Markdown outline, OPML, SVG or PNG, and come back as JSON,
Markdown or OPML. None of those is what another mind-mapping tool calls a mind map: Markdown and OPML
carry text, notes and one link, and drop colour, symbol, the done tick, collapsed state and every
cross-link.

The formats in the field, and what each would cost:

- **FreeMind / Freeplane `.mm`.** Plain XML, not zipped, openly specified (the FreeMind wiki and the
  Freeplane XSD). Read natively by Freeplane, FreeMind, XMind, MindManager and MindMeister, and it
  is the format Coggle itself imports and exports. It carries topics, notes (`richcontent`), links
  (`LINK`), colour (`COLOR`, `BACKGROUND_COLOR`), icons, cross-links (`arrowlink`) and folded state.
- **XMind `.xmind`.** A zip holding `content.json` (current) or `content.xml` (legacy). Not
  specified by its vendor; the layout is known from community parsers. XMind reads `.mm`, so writing
  `.xmind` buys nothing `.mm` does not, and a zip we author must carry correct CRC32s or XMind
  rejects it. Reading one is different: a student with a folder of `.xmind` files should not have to
  open each in XMind and re-export it.
- **MindManager `.mmap`.** Proprietary and partly binary, no public specification.
- **Miro.** No mind map import or export exists to target.
- **Obsidian Canvas.** Openly specified, but a spatial graph with no parent and child: a tree would
  have to be guessed from edges, lossy in both directions.
- **Mermaid, PlantUML, Markmap.** Render targets, not interchange. Markmap reads the Markdown we
  already write.

A zip needs no library in a browser. The central directory can be parsed by hand, and
`DecompressionStream('deflate-raw')` inflates an entry. The project's minimalism ladder puts the web
platform ahead of a new dependency, and a dependency here would touch bundle size for a feature most
students use once.

## Decision

1. **`.mm` is the interchange format, both ways.** One reader and one writer in
   `src/features/mindMap/core/serialisers/freemind.js`, pure like its siblings. Export writes
   FreeMind 1.0.1-compatible XML so the oldest reader in the field opens it. Import accepts FreeMind
   and Freeplane files and ignores what it does not know.
2. **`.xmind` is import only.** A reader for `content.json`, falling back to `content.xml`, over a
   hand-written zip reader in `src/utils/zip-reader.js` that uses the central directory (never the
   local header sizes), honours the UTF-8 name flag, and refuses Zip64 and encrypted archives with a
   sentence rather than a stack trace. No writer.
3. **A plain indented text outline is accepted on import**, because it is what Coggle exports as
   text and what a student pastes from anywhere. Tabs or consistent spaces set the depth.
4. **Markdown export carries the done tick** as a task list item (`- [x]`), and import reads it back.
5. **Nothing is added to `manifest.json`.** Files are chosen by the student through a file input and
   read in the page; nothing is fetched.
6. **No new dependency.**

Mapping, where the models differ:

| AssisT       | `.mm`                                                          | Note                                                                    |
| ------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `text`       | `TEXT`, or the text of `richcontent TYPE="NODE"` on import     | HTML in a node is reduced to text                                       |
| `notes`      | `richcontent TYPE="NOTE"`                                      | written as escaped paragraphs; read back as text                        |
| `source.url` | `LINK`                                                         | quote and title travel in the note on export                            |
| `colour`     | `BACKGROUND_COLOR` from the palette                            | import snaps a foreign colour to the nearest palette entry, or inherits |
| `symbol`     | `icon BUILTIN` for the symbols that have a FreeMind equivalent | others are dropped on export; unknown icons ignored on import           |
| `done`       | `icon BUILTIN="button_ok"`                                     |                                                                         |
| `collapsed`  | `FOLDED`                                                       |                                                                         |
| `links[]`    | `arrowlink DESTINATION` with `ID`s on both ends                | a link to a node that is not in the file is dropped                     |
| positions    | not written; `HGAP`/`VSHIFT`/`POSITION` ignored                | layout is computed (ADR 0001)                                           |

Every import is treated as hostile input: parsed with `DOMParser` as XML (never as HTML), entity
expansion left to the parser with no DTD loading, text taken by `textContent`, node count and depth
capped, and the result passed through the same `validateMap` as our own JSON. An import never
overwrites an existing map.

## Consequences

- A student can move a map to and from six tools with one format, and bring XMind files in directly.
- What does not survive a round trip through `.mm` is stated in the export dialog in one sentence:
  citation links and captured quotes become note text.
- The zip reader is code we own. It is small, has no writer, and is covered by tests built from real
  archives (stored and deflated entries, a data-descriptor archive, a non-UTF-8 name, a truncated
  file).
- `.mmap`, Miro and Canvas stay unsupported. If MindManager matters later it reads `.mm`.
