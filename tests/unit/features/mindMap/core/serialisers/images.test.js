/**
 * @jest-environment jsdom
 *
 * What a picture on a node becomes in every format a map is read from or written to (ADR 0015).
 *
 * AssisT JSON and the SVG picture carry it whole. Markdown, OPML and `.mm` carry its description
 * as a line of the node's notes, and the number they leave out is `countImages(map)`. Every
 * importer treats a picture in a file as untrusted: JSON keeps one that passes `checkImage` and
 * leaves out, and counts, one that does not; `.mm` and XMind count theirs and keep none.
 *
 * jsdom for its DOMParser: the SVG with a picture in it is put through a real XML parser.
 */

import fs from 'node:fs';
import path from 'node:path';

import { MAX_IMAGE_BYTES, countImages } from '../../../../../../src/features/mindMap/core/image.js';
import { layoutMap } from '../../../../../../src/features/mindMap/core/layout.js';
import { setImage } from '../../../../../../src/features/mindMap/core/map-ops.js';
import {
  fromFreeMind,
  toFreeMind,
} from '../../../../../../src/features/mindMap/core/serialisers/freemind.js';
import { fromJSON, toJSON } from '../../../../../../src/features/mindMap/core/serialisers/json.js';
import {
  fromMarkdown,
  toMarkdown,
} from '../../../../../../src/features/mindMap/core/serialisers/markdown.js';
import { fromOPML, toOPML } from '../../../../../../src/features/mindMap/core/serialisers/opml.js';
import { toSVG } from '../../../../../../src/features/mindMap/core/serialisers/svg.js';
import { fromXMind } from '../../../../../../src/features/mindMap/core/serialisers/xmind.js';
import { buildMap, idSource, sampleMap } from '../fixtures.js';
import { picture, pngBytes, rawDataUrl } from '../image-fixtures.js';

const FIXTURE_1_0 = fs.readFileSync(path.join(__dirname, 'fixtures/assist-1.0.0.json'), 'utf8');

/** Root → Alpha (pictured, described) → Alpha one; Beta (pictured, undescribed). */
function picturedMap() {
  let map = sampleMap();
  map = setImage(map, {
    id: 'n2',
    image: picture({ id: 'img-a', alt: 'Diagram of a plant cell' }),
  });
  map = setImage(map, {
    id: 'n5',
    image: picture({ id: 'img-b', type: 'jpeg', width: 400, height: 300, alt: '' }),
  });
  return map;
}

/** A JSON file with one node's picture replaced by something else. */
const tampered = image => {
  const parsed = JSON.parse(toJSON(picturedMap()));
  parsed.nodes.n2.image = image;
  return JSON.stringify(parsed);
};

const leftOutBy = (read, text) => {
  const counts = [];
  const map = read(text, { onImagesLeftOut: count => counts.push(count) });
  return { map, counts };
};

describe('AssisT JSON', () => {
  it('round-trips every picture completely', () => {
    const map = picturedMap();
    const back = fromJSON(toJSON(map));
    expect(back).toEqual(map);
    expect(back.nodes.n2.image).toEqual(map.nodes.n2.image);
  });

  it('opens a map written by 1.0.0 unchanged, byte for byte', () => {
    const map = fromJSON(FIXTURE_1_0);
    expect(Object.values(map.nodes).some(node => 'image' in node)).toBe(false);
    expect(toJSON(map)).toBe(FIXTURE_1_0);
  });

  it.each([
    [
      'an SVG data URL',
      { ...picture(), src: rawDataUrl('image/svg+xml', [60, 115, 118, 103, 62]) },
    ],
    ['a remote URL', { ...picture(), src: 'https://tracker.example/pixel.png' }],
    ['a javascript: URL', { ...picture(), src: 'javascript:alert(1)' }],
    ['a 10,000 x 10,000 claim', { ...picture(), width: 10000, height: 10000 }],
    ['truncated base64', { ...picture(), src: picture().src.slice(0, -2) }],
    ['not an object', 'data:image/png;base64,AAAA'],
  ])('leaves out, and counts, a picture that is %s, and opens the rest', (_name, image) => {
    const { map, counts } = leftOutBy(fromJSON, tampered(image));
    expect('image' in map.nodes.n2).toBe(false);
    expect(map.nodes.n2.text).toBe('Alpha');
    expect(map.nodes.n5.image.id).toBe('img-b');
    expect(counts).toEqual([1]);
  });

  it('keeps only what a checked picture has, whatever else the file put beside it', () => {
    const map = fromJSON(tampered({ ...picture({ id: 'img-a' }), onerror: 'alert(1)' }));
    expect(Object.keys(map.nodes.n2.image).sort()).toEqual(['alt', 'height', 'id', 'src', 'width']);
  });

  it('leaves out, and counts, the pictures past the per-map cap, in outline order', () => {
    let map = buildMap({
      text: 'Root',
      children: Array.from({ length: 9 }, (_v, at) => ({ text: `B${at}` })),
    });
    const parsed = JSON.parse(toJSON(map));
    for (let at = 0; at < 9; at += 1) {
      parsed.nodes[`n${at + 2}`].image = picture({
        id: `big-${at}`,
        extra: MAX_IMAGE_BYTES - 200,
        seed: at,
      });
    }
    const counts = [];
    map = fromJSON(JSON.stringify(parsed), { onImagesLeftOut: count => counts.push(count) });
    expect(countImages(map)).toBe(8);
    expect('image' in map.nodes.n10).toBe(false);
    expect(counts).toEqual([1]);
  });

  it('leaves out, and counts, a second picture filed under an id another picture has', () => {
    const parsed = JSON.parse(
      toJSON(buildMap({ text: 'Root', children: [{ text: 'A' }, { text: 'B' }] }))
    );
    parsed.nodes.n2.image = picture({ id: 'same', seed: 1 });
    parsed.nodes.n3.image = picture({ id: 'same', seed: 2 });
    const { map, counts } = leftOutBy(fromJSON, JSON.stringify(parsed));
    expect(map.nodes.n2.image.id).toBe('same');
    expect('image' in map.nodes.n3).toBe(false);
    expect(counts).toEqual([1]);
  });

  it('leaves out, and counts, a moving picture', () => {
    const parsed = JSON.parse(toJSON(buildMap({ text: 'Root', children: [{ text: 'A' }] })));
    parsed.nodes.n2.image = {
      id: 'img-a',
      src: rawDataUrl('image/png', pngBytes(40, 40, { animated: true })),
      width: 40,
      height: 40,
      alt: 'Spinner',
    };
    const { map, counts } = leftOutBy(fromJSON, JSON.stringify(parsed));
    expect('image' in map.nodes.n2).toBe(false);
    expect(counts).toEqual([1]);
  });

  it('says nothing when nothing was left out', () => {
    const { counts } = leftOutBy(fromJSON, toJSON(picturedMap()));
    expect(counts).toEqual([]);
  });
});

describe('FreeMind / Freeplane .mm', () => {
  it('writes the description as a line of the note, and no picture data', () => {
    const xml = toFreeMind(picturedMap());
    expect(xml).not.toContain('data:');
    expect(xml).toContain('<p>Picture: Diagram of a plant cell</p>');
    expect(xml).toContain('<p>Picture (no description)</p>');
  });

  it('reads back what it wrote: the description as note text, no picture', () => {
    const back = fromFreeMind(toFreeMind(picturedMap()), { ids: idSource('f') });
    expect(countImages(back)).toBe(0);
    const alpha = Object.values(back.nodes).find(node => node.text === 'Alpha');
    expect(alpha.notes).toBe('Picture: Diagram of a plant cell');
  });

  it('keeps a note the student wrote ahead of the picture line', () => {
    const map = setImage(buildMap({ text: 'Root', children: [{ text: 'A', notes: 'Mine' }] }), {
      id: 'n2',
      image: picture({ alt: 'Cell' }),
    });
    expect(toFreeMind(map)).toMatch(/<p>Mine<\/p>\s*<p>Picture: Cell<\/p>/);
  });

  it('leaves out, and counts, every picture a foreign file holds, fetching nothing', () => {
    const xml = `<map version="freeplane 1.9.13">
      <node TEXT="Centre" ID="ID_1">
        <hook URI="file:///C:/Users/student/secret.png" SIZE="1.0" NAME="ExternalObject"/>
        <node TEXT="Remote" ID="ID_2"><hook URI="https://tracker.example/p.png" NAME="ExternalObject"/></node>
        <node ID="ID_3"><richcontent TYPE="NODE"><html><body><p>Inline</p><img src="data:image/svg+xml;base64,PHN2Zz4="/></body></html></richcontent></node>
        <node TEXT="Noted" ID="ID_4"><richcontent TYPE="NOTE"><html><body><p>See</p><img src="javascript:alert(1)"/></body></html></richcontent></node>
        <node TEXT="Styled" ID="ID_5"><hook NAME="MapStyle"/></node>
      </node>
    </map>`;
    const { map, counts } = leftOutBy(fromFreeMind, xml);
    expect(countImages(map)).toBe(0);
    expect(counts).toEqual([4]);
    expect(Object.values(map.nodes).map(node => node.text)).toEqual(
      expect.arrayContaining(['Centre', 'Remote', 'Inline', 'Noted', 'Styled'])
    );
    expect(JSON.stringify(map)).not.toMatch(/secret|tracker|javascript|svg/);
  });

  it('says nothing about a file with no pictures in it', () => {
    const { counts } = leftOutBy(fromFreeMind, toFreeMind(sampleMap()));
    expect(counts).toEqual([]);
  });
});

describe('Markdown', () => {
  it('writes the description under the bullet, as a note line, and no picture data', () => {
    const text = toMarkdown(picturedMap());
    expect(text).not.toContain('data:');
    expect(text).toContain('  - Alpha\n    > Picture: Diagram of a plant cell\n');
    expect(text).toContain('    > Picture (no description)\n');
  });

  it('reads back as note text', () => {
    const back = fromMarkdown(toMarkdown(picturedMap()), { ids: idSource('k') });
    expect(countImages(back)).toBe(0);
    expect(Object.values(back.nodes).find(node => node.text === 'Alpha').notes).toBe(
      'Picture: Diagram of a plant cell'
    );
  });

  it('writes a map with no pictures exactly as before', () => {
    expect(toMarkdown(sampleMap())).not.toContain('Picture');
  });
});

describe('OPML', () => {
  it('writes the description as the last line of _note, and no picture data', () => {
    const map = setImage(
      buildMap({ text: 'Root', children: [{ text: 'A', notes: 'Mine' }, { text: 'B' }] }),
      {
        id: 'n2',
        image: picture({ alt: 'Cell' }),
      }
    );
    const pictured = setImage(map, { id: 'n3', image: picture({ id: 'other', alt: '' }) });
    const xml = toOPML(pictured);
    expect(xml).not.toContain('data:');
    expect(xml).toContain('text="A" _note="Mine&#10;Picture: Cell"');
    expect(xml).toContain('text="B" _note="Picture (no description)"');
  });

  it('reads back as note text', () => {
    const back = fromOPML(toOPML(picturedMap()), { ids: idSource('o') });
    expect(countImages(back)).toBe(0);
    expect(Object.values(back.nodes).find(node => node.text === 'Alpha').notes).toBe(
      'Picture: Diagram of a plant cell'
    );
  });
});

describe('SVG picture', () => {
  const render = map => {
    const layout = layoutMap(map, { mode: 'map' });
    return { layout, svg: toSVG(map, layout) };
  };

  it('embeds each picture where the layout put it', () => {
    const map = picturedMap();
    const { layout, svg } = render(map);
    const box = layout.nodes.find(node => node.id === 'n2').image;
    const images = svg.match(/<image [^>]*>/g);
    expect(images).toHaveLength(2);
    expect(images[0]).toContain(`x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"`);
    expect(images[0]).toContain(`xlink:href="${map.nodes.n2.image.src}"`);
    expect(svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
  });

  it('is a document a real XML parser accepts', () => {
    const { svg } = render(picturedMap());
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(parsed.getElementsByTagName('image')).toHaveLength(2);
  });

  it('puts the text in the band below the picture', () => {
    const map = picturedMap();
    const { layout, svg } = render(map);
    const node = layout.nodes.find(entry => entry.id === 'n2');
    const firstBaseline = Number(
      svg.match(/<text x="[^"]+" y="([^"]+)"[^>]*>(?:<tspan[^>]*>)Alpha</)[1]
    );
    expect(firstBaseline).toBeGreaterThan(node.image.y + node.image.h);
    expect(firstBaseline).toBeLessThan(node.y + node.h);
  });

  it('writes a map with no pictures exactly as before, with no link of any kind', () => {
    const { svg } = render(sampleMap());
    expect(svg).not.toMatch(/<image|xlink|href=/);
  });
});

describe('XMind import', () => {
  const sheet = (rootTopic, extra = {}) =>
    JSON.stringify([{ id: 's1', title: 'Sheet', rootTopic, ...extra }]);

  it('leaves out, and counts, the pictures on the sheet it imports (current layout)', () => {
    const contentJson = sheet({
      id: 'r',
      title: 'Centre',
      image: { src: 'xap:resources/abc.png', width: 200, height: 100 },
      children: {
        attached: [
          { id: 'a', title: 'A', image: { src: 'xap:resources/def.jpeg' } },
          { id: 'b', title: 'B' },
        ],
      },
    });
    const { map, sheetCount, imagesLeftOut } = fromXMind({ contentJson }, { ids: idSource('x') });
    expect(sheetCount).toBe(1);
    expect(imagesLeftOut).toBe(2);
    expect(countImages(map)).toBe(0);
    expect(JSON.stringify(map)).not.toContain('xap:');
  });

  it('leaves out, and counts, the pictures in the legacy layout', () => {
    const contentXml = `<?xml version="1.0" encoding="UTF-8"?>
      <xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" xmlns:xhtml="http://www.w3.org/1999/xhtml">
        <sheet id="s1"><topic id="r"><title>Centre</title>
          <xhtml:img xhtml:src="xap:attachments/one.png" svg:width="100"/>
          <children><topics type="attached"><topic id="a"><title>A</title></topic></topics></children>
        </topic><title>Sheet</title></sheet>
      </xmap-content>`;
    const { imagesLeftOut } = fromXMind({ contentXml }, { ids: idSource('x') });
    expect(imagesLeftOut).toBe(1);
  });

  it('reports none for a file with no pictures', () => {
    const { imagesLeftOut } = fromXMind(
      { contentJson: sheet({ id: 'r', title: 'Centre' }) },
      { ids: idSource('x') }
    );
    expect(imagesLeftOut).toBe(0);
  });
});
