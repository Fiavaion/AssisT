/**
 * @jest-environment jsdom
 *
 * Export menu.
 *
 * The exports are graded on the bytes that leave: the file name, the MIME type and the text the
 * serialiser produced. jsdom has no object URLs, no canvas and no clipboard, so those three are
 * stood up here — everything else, including the whole menu keyboard, is the real thing.
 */

import { toMarkdown } from '../../../../src/features/mindMap/core/serialisers/markdown.js';
import { mountExportMenu, parseImport, slugify } from '../../../../src/pages/mind-map/export-menu.js';
import { activate, makeHistory, makeMap, mouse, press } from './pane-fixtures.js';

/** Blobs remember what they were built from, so a test can read the bytes that would be saved. */
class RecordingBlob extends window.Blob {
  constructor(parts, blobOptions) {
    super(parts, blobOptions);
    this.parts = parts;
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('export menu', () => {
  let host;
  let history;
  let announce;
  let onImport;
  let downloads;
  let notify;
  let originalBlob;
  let clickSpy;
  let menu;

  beforeEach(() => {
    originalBlob = window.Blob;
    window.Blob = RecordingBlob;
    global.Blob = RecordingBlob;

    downloads = [];
    window.URL.createObjectURL = jest.fn(blob => {
      downloads.push({ blob });
      return `blob:mind-map-${downloads.length}`;
    });
    window.URL.revokeObjectURL = jest.fn();
    clickSpy = jest
      .spyOn(window.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function record() {
        downloads[downloads.length - 1].filename = this.download;
      });

    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    announce = jest.fn();
    notify = jest.fn();
    onImport = jest.fn();
    menu = mountExportMenu(host, {
      history,
      announce,
      notify,
      onImport,
      getSvgElement: () => ({ dataset: { layoutMode: 'map' } })
    });
  });

  afterEach(() => {
    menu.destroy();
    host.remove();
    clickSpy.mockRestore();
    window.Blob = originalBlob;
    global.Blob = originalBlob;
  });

  const button = () => host.querySelector('.mm-export__button');
  const panel = () => host.querySelector('[role="menu"]');
  const items = () => [...host.querySelectorAll('[role="menuitem"]')];
  const item = label => items().find(candidate => candidate.textContent === label);
  const lastDownload = () => downloads[downloads.length - 1];
  const savedText = () => lastDownload().blob.parts[0];

  describe('the menu itself', () => {
    it('is a button that owns a menu', () => {
      expect(button().getAttribute('aria-haspopup')).toBe('menu');
      expect(button().getAttribute('aria-expanded')).toBe('false');
      expect(button().getAttribute('aria-controls')).toBe(panel().id);
      expect(panel().hidden).toBe(true);
    });

    it('offers every export, a copy and an import', () => {
      expect(items().map(entry => entry.textContent)).toEqual([
        'Markdown (.md)',
        'OPML (.opml)',
        'JSON (.json)',
        'SVG (.svg)',
        'PNG (.png)',
        'Copy as Markdown',
        'Import a file…'
      ]);
    });

    it('answers the keyboard, not only the pointer (SC 2.1.1)', () => {
      activate(button());
      expect(panel().hidden).toBe(false);

      activate(item('Markdown (.md)'));

      expect(panel().hidden).toBe(true);
      expect(lastDownload().filename).toBe('essay-plan.md');
    });

    it('carries the hooks the browser suite selects it by', () => {
      expect(button().dataset.testid).toBe('export-button');
      expect(host.querySelector('input[type="file"]').dataset.testid).toBe('export-file');
    });

    it('opens onto the first item', () => {
      press(button());
      expect(panel().hidden).toBe(false);
      expect(button().getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(items()[0]);
    });

    it('moves with the arrow keys and wraps at both ends', () => {
      press(button());
      const list = items();
      const key = name => panel().dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));

      key('ArrowDown');
      expect(document.activeElement).toBe(list[1]);
      key('ArrowUp');
      key('ArrowUp');
      expect(document.activeElement).toBe(list[list.length - 1]);
      key('Home');
      expect(document.activeElement).toBe(list[0]);
      key('End');
      expect(document.activeElement).toBe(list[list.length - 1]);
    });

    it('closes on Escape and hands focus back to the button', () => {
      press(button());
      panel().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(panel().hidden).toBe(true);
      expect(document.activeElement).toBe(button());
    });

    it('closes when the pointer goes elsewhere', () => {
      press(button());
      document.body.dispatchEvent(mouse('mousedown'));
      expect(panel().hidden).toBe(true);
    });

    it('stays open long enough for the item that was pressed to run', () => {
      press(button());
      press(item('Markdown (.md)'));
      expect(lastDownload().filename).toBe('essay-plan.md');
      expect(panel().hidden).toBe(true);
    });
  });

  describe('exports', () => {
    beforeEach(() => press(button()));

    it('saves Markdown under the map title', () => {
      press(item('Markdown (.md)'));
      expect(lastDownload().filename).toBe('essay-plan.md');
      expect(lastDownload().blob.type).toBe('text/markdown;charset=utf-8');
      expect(savedText()).toBe(toMarkdown(makeMap()));
      expect(announce).toHaveBeenCalledWith('Downloaded essay-plan.md');
    });

    it('saves OPML', () => {
      press(item('OPML (.opml)'));
      expect(lastDownload().filename).toBe('essay-plan.opml');
      expect(savedText()).toContain('<opml version="2.0">');
      expect(savedText()).toContain('text="Argument"');
    });

    it('saves JSON that reads back as the same map', () => {
      press(item('JSON (.json)'));
      expect(lastDownload().filename).toBe('essay-plan.json');
      expect(JSON.parse(savedText())).toEqual(history.current());
    });

    it('saves an SVG picture of the whole map, not of the viewport', () => {
      press(item('SVG (.svg)'));
      expect(lastDownload().filename).toBe('essay-plan.svg');
      expect(savedText()).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
      expect(savedText()).toContain('<title id="mindmap-title">Essay plan</title>');
      expect(savedText()).toContain('Counterpoint');
    });

    it('names the file from the current title', () => {
      history.apply('setTitle', { title: 'Revision: Photosynthesis (week 3)' });
      press(item('Markdown (.md)'));
      expect(lastDownload().filename).toBe('revision-photosynthesis-week-3.md');
    });
  });

  describe('PNG', () => {
    it('rasterises the SVG onto a white ground and saves it', async () => {
      const context = { fillStyle: '', fillRect: jest.fn(), drawImage: jest.fn() };
      const getContext = jest
        .spyOn(window.HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(context);
      window.HTMLCanvasElement.prototype.toBlob = function toBlob(callback) {
        callback(new RecordingBlob(['png-bytes'], { type: 'image/png' }));
      };
      // jsdom never loads an image, so the load is stood up here.
      const OriginalImage = window.Image;
      window.Image = class FakeImage {
        set src(value) {
          this.source = value;
          Promise.resolve().then(() => this.onload());
        }
      };
      global.Image = window.Image;

      press(button());
      press(item('PNG (.png)'));
      await flush();

      expect(context.fillStyle).toBe('#ffffff');
      expect(context.fillRect).toHaveBeenCalled();
      expect(context.drawImage).toHaveBeenCalled();
      expect(lastDownload().filename).toBe('essay-plan.png');
      expect(announce).toHaveBeenCalledWith('Downloaded essay-plan.png');

      window.Image = OriginalImage;
      global.Image = OriginalImage;
      getContext.mockRestore();
    });

    it('says so rather than failing silently when the canvas refuses a context', async () => {
      const getContext = jest
        .spyOn(window.HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(null);

      press(button());
      press(item('PNG (.png)'));
      await flush();

      expect(announce).toHaveBeenCalledWith(
        'This browser could not draw the picture, so try the SVG export instead.'
      );
      // A live region alone reaches a screen reader and nobody else; the same words go on screen.
      expect(notify).toHaveBeenCalledWith(
        'This browser could not draw the picture, so try the SVG export instead.',
        'error'
      );
      getContext.mockRestore();
    });

    it('shows the reason a picture could not be drawn, as well as saying it', async () => {
      const context = { fillStyle: '', fillRect: jest.fn(), drawImage: jest.fn() };
      const getContext = jest
        .spyOn(window.HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(context);
      const OriginalImage = window.Image;
      window.Image = class FailingImage {
        set src(value) {
          this.source = value;
          Promise.resolve().then(() => this.onerror());
        }
      };
      global.Image = window.Image;

      press(button());
      press(item('PNG (.png)'));
      await flush();

      expect(announce).toHaveBeenCalledWith(
        'The picture could not be saved: The picture could not be drawn.'
      );
      expect(notify).toHaveBeenCalledWith(
        'The picture could not be saved: The picture could not be drawn.',
        'error'
      );

      window.Image = OriginalImage;
      global.Image = OriginalImage;
      getContext.mockRestore();
    });
  });

  describe('copy', () => {
    it('puts the markdown on the clipboard', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });

      press(button());
      press(item('Copy as Markdown'));
      await flush();

      expect(writeText).toHaveBeenCalledWith(toMarkdown(makeMap()));
      expect(announce).toHaveBeenCalledWith('Copied the map as Markdown');
      expect(notify).not.toHaveBeenCalled();
    });

    it('shows a refused clipboard rather than only announcing it', async () => {
      Object.defineProperty(window.navigator, 'clipboard', { value: undefined, configurable: true });

      press(button());
      press(item('Copy as Markdown'));
      await flush();

      expect(notify).toHaveBeenCalledWith(
        'This browser did not allow copying; use the Markdown download instead.',
        'error'
      );
    });
  });

  describe('import', () => {
    const chooseFile = async (name, text) => {
      const input = host.querySelector('input[type="file"]');
      const file = new window.File([text], name, { type: 'text/plain' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
      await flush();
      await flush();
    };

    it('offers a file input restricted to the formats it can read', () => {
      const input = host.querySelector('input[type="file"]');
      expect(input.accept).toBe('.md,.markdown,.opml,.json');
      expect(input.getAttribute('aria-label')).toBe('Import a mind map file');
    });

    it('reads a markdown outline and hands the map back', async () => {
      await chooseFile('lecture-notes.md', '# Lecture notes\n\n- Cells\n  - Membrane\n');
      expect(onImport).toHaveBeenCalledTimes(1);
      const imported = onImport.mock.calls[0][0];
      expect(imported.title).toBe('Lecture notes');
      expect(Object.values(imported.nodes).map(node => node.text)).toEqual(
        expect.arrayContaining(['Cells', 'Membrane'])
      );
      expect(announce).toHaveBeenCalledWith('Imported Lecture notes');
    });

    it('announces a damaged file instead of throwing', async () => {
      await chooseFile('broken.json', '{ not json');
      expect(onImport).not.toHaveBeenCalled();
      expect(announce).toHaveBeenCalledWith(expect.stringContaining('not valid JSON'));
    });

    it('puts a damaged file on screen too, not only in the live region', async () => {
      await chooseFile('broken.json', '{ not json');
      expect(notify).toHaveBeenCalledWith(expect.stringContaining('not valid JSON'), 'error');
    });
  });
});

describe('export menu — file names', () => {
  it('slugs a title down to something a file system will take', () => {
    expect(slugify('Essay plan')).toBe('essay-plan');
    expect(slugify('  Photosynthesis: week 3!  ')).toBe('photosynthesis-week-3');
    expect(slugify('***')).toBe('mind-map');
    expect(slugify('')).toBe('mind-map');
  });

  it('never runs past sixty characters or ends on a hyphen', () => {
    const slug = slugify('a '.repeat(80));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('export menu — format sniffing', () => {
  it('trusts the extension first', () => {
    expect(parseImport('notes.json', JSON.stringify(makeMap())).title).toBe('Essay plan');
    expect(parseImport('notes.opml', '<opml version="2.0"><head><title>Plan</title></head><body><outline text="One"/></body></opml>').title).toBe('Plan');
    expect(parseImport('notes.md', '# Plan\n\n- One\n').title).toBe('Plan');
  });

  it('falls back to reading the content when the extension says nothing', () => {
    expect(parseImport('notes', JSON.stringify(makeMap())).title).toBe('Essay plan');
    expect(parseImport('notes.txt', '<opml version="2.0"><body><outline text="One"/></body></opml>').nodes).toBeDefined();
    expect(parseImport('notes.txt', '# Plan\n\n- One\n').title).toBe('Plan');
  });

  it('names an untitled outline after its file', () => {
    expect(parseImport('week-three.md', '- One\n- Two\n').title).toBe('week-three');
  });
});
