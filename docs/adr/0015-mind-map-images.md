# ADR 0015: A mind map node can carry one picture, held on the device beside the map

Date: 2026-11-19. Status: accepted (owner decision).

Builds on ADR 0001 (the outline is the editor, the canvas a rendering of it) and ADR 0003 (the
interchange formats, and every import treated as hostile input). It amends ADR 0003 where that
record says images are not imported: they are now counted as well.

## Context

A mind map in AssisT has held text only. Many of the students it is for think visually, and the
thing that makes a branch memorable is often a picture: a diagram from a lecture slide, a photo of a
sketch, a screenshot. Release 1.1 lets a student put one on a node.

A picture is a different kind of content from a label. It is large, so it bears on how fast a map
loads and saves. It is a file format, so it can carry things a student did not mean to share (the
location in a phone photo's metadata) and things a page must never run (script in an SVG). It can
be a link rather than data, which would make opening a map reach out to a server. And most of the
formats a map travels in cannot hold one at all.

Three facts about the extension bound the choice. The extension pages' content security policy
allows `img-src 'self' data: https:` and not `blob:`, so a picture is shown from a `data:` URL. The
map store is one Dexie database, `AssistMindMaps`, whose record is rewritten by the autosave after
every pause in typing and read in full by every library listing. And a map exported as AssisT JSON
has to open again: the importer reads files of up to 20 MB.

## Decision

1. **One picture per node, optional, beside the text.** The node keeps its label; the picture is an
   addition. A node with no picture has no `image` key at all, so a map made before pictures
   existed keeps its exact shape.
2. **Every picture has a description**, which may be empty. Read-aloud speaks it and every format
   that cannot hold a picture writes it in the picture's place.
3. **A picture is always a re-encoded raster.** The editor decodes the file a student picks and
   draws it through a canvas into a PNG, JPEG or WebP `data:` URL before the model sees it. That
   strips camera metadata, makes an animation still, and keeps SVG and anything else that can carry
   script out of a map. The model enforces the shape for everything that did not come through that
   step (a JSON file, a hand-edited map): `checkImage` in `core/image.js` accepts only
   `{id, src, width, height, alt}` where `src` is `data:image/png|jpeg|webp;base64,`, the base64 is
   whole, the bytes really are the type named (the signature is read), and the pixel size in the
   file's own header is the size claimed. Each refusal has a code: `IMAGE_INVALID`,
   `IMAGE_NOT_EMBEDDED` (a web address, file path or blob), `IMAGE_UNSUPPORTED_TYPE`,
   `IMAGE_DAMAGED`, `IMAGE_TOO_LARGE`, `IMAGE_DIMENSIONS`. The header is read because a small file
   can decode to an enormous picture: a PNG of one colour claiming 100 by 100 can hold 10,000 by
   10,000 pixels, four hundred megabytes in the tab that draws it. A file can also carry an
   animated PNG or WebP, which the re-encode never writes; `checkImage` refuses one
   (`IMAGE_UNSUPPORTED_TYPE`), so a picture on a map never moves or flashes. For the same reason
   the editor reads a picked file's header before decoding it and refuses one that claims more
   than 80 million pixels.
4. **Caps.** One picture: 1 MB once decoded, at most 2,048 pixels on a side. One map: 8 MB of
   pictures (`MAP_IMAGES_FULL` when a new one would pass it). A 1,600-pixel JPEG of a slide
   re-encodes to 150 to 500 KB, so a map holds two or three dozen ordinary pictures, and a full map
   exports as about 11 MB of JSON, inside what the importer reads. A description is at most 1,000
   characters.
5. **Pictures stay on the device.** Nothing sends one anywhere, and no AI feature receives picture
   data: the AI panel reads labels and notes, and the highlight capture carries text only.
6. **Stored apart from the map record.** Database version 2 adds a table,
   `images: '[mapId+id], mapId'`, holding `{mapId, id, src}`. The map record keeps each picture's
   `id`, `width`, `height` and `alt`; `getMap` puts the data back, so a map in memory is whole.
   `saveMap` files each picture not yet filed and deletes each one no node in that map refers to
   any more, in the same transaction as the record. `deleteMap` deletes a map's pictures with it.
   A highlight capture writes the record as stored and leaves the pictures alone. Version 1 holds no
   pictures, so the upgrade is the new table and nothing else.
7. **The schema tag stays `assist-mindmap/1`.** The 1.0 validator checks only the fields it lists
   and ignores any other, and the 1.0 JSON reader builds each node from the fields it knows. Run
   against a map carrying a picture, 1.0.0 opens it and drops the picture. A new tag would make
   1.0.x refuse the whole file instead. A 1.0.x map opens in 1.1 unchanged, and is written back
   byte for byte.

What each format does with a picture:

| Format                         | Export                                                                                                       | Import                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AssisT JSON                    | the picture, whole                                                                                           | each picture checked; one that fails, shares its id with a different picture, or passes the map cap, is left out and counted (`onImagesLeftOut`), and the map opens |
| FreeMind / Freeplane `.mm`     | the description as the last line of the node's note: `Picture: <description>`, or `Picture (no description)` | reads that line back as note text; a foreign picture (an `ExternalObject` hook, an `<img>` in a label or note) is counted, never read and never fetched             |
| XMind `.xmind`                 | none (import only, ADR 0003)                                                                                 | pictures on the imported sheet are counted (`imagesLeftOut`); the archive's resources are not unpacked                                                              |
| Markdown                       | the description as a `> ` note line under the bullet                                                         | reads back as note text                                                                                                                                             |
| OPML                           | the description as the last line of `_note`                                                                  | reads back as note text                                                                                                                                             |
| Plain text outline             | none (import only)                                                                                           | carries no pictures                                                                                                                                                 |
| SVG, and the PNG drawn from it | the picture embedded as an `<image>` with an `xlink:href` data URL, where the layout put it                  | none                                                                                                                                                                |

`countImages(map)` is the number Markdown, OPML and `.mm` leave out, so the editor can tell the
student after such an export.

For `.mm`: Freeplane has registered a handler for `data:` URLs (RFC 2397) since 2019, so a URL of
that kind resolves inside it. Whether a node's HTML label draws an `<img>` through that handler has
not been confirmed, and FreeMind, whose labels are drawn by Java's own HTML renderer, has no handler
for such URLs. Writing a picture into the file would also make a 1 MB node in every tool that does
not draw it. So `.mm` carries the description. Embedding can follow once a picture is seen to open
in Freeplane.

The layout makes the room: a node with a picture is drawn at most 220 by 160 pixels, never scaled
up, centred 8 pixels below the top of the box, with the text in the band below it, which is as tall
as the box would be without the picture. `layoutMap` hands back that rectangle as the node's
`image`, so the canvas and the SVG draw into the same place.

## Alternatives considered

- **Keeping the picture data inside the map record.** The simplest design: undo, duplicate, delete
  and two-tab sync would need nothing. Measured with V8's value serialiser, the one Chrome's
  IndexedDB uses, a map of 60 nodes and 8 MB of pictures is a 10.7 MB record that takes about 14 ms
  to serialise. The autosave rewrites the record after every pause in typing, so each pause would
  write 11 MB, where the same map's text is 0.01 MB. And the library listing reads every record: 20
  such maps read 214 MB, against 0.27 MB without pictures. Rejected for that cost, which grows with
  every picture a student adds.
- **Keeping the data apart in memory as well,** with nodes holding only a picture id and the editor
  fetching data to draw. Every export and the SVG picture would need the store to hand data over,
  and undo would have to keep pictures alive in the store against a later undo. Holding the map whole
  in memory and splitting it only at the store keeps every pure function in `core/` as it is.
- **Accepting a picture by link,** a web address or a file path. Opening a map would then reach a
  server or read the student's disk, and a picture could change after the student chose it.
  Rejected.
- **Accepting SVG.** Vector diagrams are tempting, but SVG is a document that can carry script and
  external references. Re-encoding to a raster removes the question.
- **Importing XMind's pictures.** The zip reader could unpack them, but they would arrive as the
  original files, with whatever metadata they carry, and not through the re-encode every other
  picture goes through. Counted instead, so the student is told.
- **A new schema tag.** It would make 1.0.x refuse a 1.1 file outright, where keeping the tag lets
  it open the words.

## Consequences

- A student can put a picture on any node, describe it, and keep it through undo, redo, duplicate,
  every save and a JSON export. It never leaves the device unless they export it.
- Every format that cannot carry a picture says it had one, and the editor can say how many were
  left out.
- A 1.0.x build cannot open the database once 1.1 has upgraded it to version 2: Dexie 3 refuses an
  installed version newer than the one it declares. Store updates never go backwards, so this
  touches only a build installed by hand over a newer one.
- A save now runs in a transaction over two tables and lists the map's picture keys, which is cheap
  (keys only); the record it writes is as small as it was before pictures.
- The PNG export draws the SVG through an image element. Whether a canvas that has drawn an SVG
  holding `data:` pictures can still be read back is a browser behaviour, checked in Chrome rather
  than in the unit suite.

## Open

- Embedding the picture in `.mm` once it is seen to open in Freeplane.
