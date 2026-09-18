/**
 * @jest-environment jsdom
 *
 * The File menu.
 *
 * One menu holds everything a map does with files: start one, open one, save, save a copy, bring an
 * outline in, and send one of five formats out. The exports are graded on the bytes that leave —
 * the file name, the MIME type and the text the serialiser produced. jsdom has no object URLs, no
 * canvas and no clipboard, so those three are stood up here; everything else, including the whole
 * menu keyboard, is the real thing.
 *
 * The four map commands are callbacks the page supplies, the way every other module on this page
 * is handed what it cannot do for itself. What is graded here is that pressing the item calls the
 * callback and closes the menu — the storage and the dialogs behind them belong to their own specs.
 */

import { toMarkdown } from '../../../../src/features/mindMap/core/serialisers/markdown.js';
import { attachAccessibleHandler } from '../../../../src/utils/event-handlers.js';
import { mountFileMenu, parseImport } from '../../../../src/pages/mind-map/file-menu.js';
import { activate, makeHistory, makeMap, mouse, press } from './pane-fixtures.js';

/** Blobs remember what they were built from, so a test can read the bytes that would be saved. */
class RecordingBlob extends window.Blob {
  constructor(parts, blobOptions) {
    super(parts, blobOptions);
    this.parts = parts;
  }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('file menu', () => {
  let host;
  let history;
  let announce;
  let onImport;
  let commands;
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
    commands = {
      onNew: jest.fn(),
      onOpen: jest.fn(),
      onSave: jest.fn(),
      onSaveAs: jest.fn()
    };
    menu = mountFileMenu(host, {
      history,
      announce,
      notify,
      onImport,
      ...commands,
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

  const button = () => host.querySelector('.mm-file__button');
  const panel = () => host.querySelector('[role="menu"]');
  const items = () => [...host.querySelectorAll('[role="menuitem"]')];
  const item = label => items().find(candidate => candidate.textContent === label);
  const lastDownload = () => downloads[downloads.length - 1];
  const savedText = () => lastDownload().blob.parts[0];

  describe('the menu itself', () => {
    it('is a File button that owns a menu', () => {
      expect(button().textContent).toBe('File');
      expect(button().getAttribute('aria-haspopup')).toBe('menu');
      expect(button().getAttribute('aria-expanded')).toBe('false');
      expect(button().getAttribute('aria-controls')).toBe(panel().id);
      expect(panel().hidden).toBe(true);
    });

    it('offers the map commands first, then the ways a map leaves', () => {
      expect(items().map(entry => entry.textContent)).toEqual([
        'New map…',
        'Open…',
        'Save',
        'Save as…',
        'Import a file…',
        'Markdown (.md)',
        'OPML (.opml)',
        'JSON (.json)',
        'SVG (.svg)',
        'PNG (.png)',
        'Copy as Markdown'
      ]);
    });

    // Six exports in a flat list of eleven items is a wall; the group says what the last six are
    // for. It is named for a screen reader and titled on screen, so neither reading loses it.
    it('gathers the exports into a named group', () => {
      const group = panel().querySelector('[role="group"]');
      expect(group.getAttribute('aria-label')).toBe('Export');
      expect(group.querySelector('.mm-file__group-label').textContent).toBe('Export');
      expect([...group.querySelectorAll('[role="menuitem"]')].map(entry => entry.textContent)).toEqual([
        'Markdown (.md)',
        'OPML (.opml)',
        'JSON (.json)',
        'SVG (.svg)',
        'PNG (.png)',
        'Copy as Markdown'
      ]);
      // A heading inside a menu is not a menu item, and a screen reader walking the items should
      // not trip over it; the group's own name carries the word.
      expect(group.querySelector('.mm-file__group-label').getAttribute('aria-hidden')).toBe('true');
    });

    it('separates the commands from each other and from the file work', () => {
      expect(panel().querySelectorAll('[role="separator"]').length).toBe(2);
    });

    it('answers the keyboard, not only the pointer (SC 2.1.1)', () => {
      activate(button());
      expect(panel().hidden).toBe(false);

      activate(item('Markdown (.md)'));

      expect(panel().hidden).toBe(true);
      expect(lastDownload().filename).toBe('essay-plan.md');
    });

    it('carries the hooks the browser suite selects it by', () => {
      expect(button().dataset.testid).toBe('file-button');
      expect(host.querySelector('input[type="file"]').dataset.testid).toBe('file-import');
    });

    it('opens onto the first item', () => {
      press(button());
      expect(panel().hidden).toBe(false);
      expect(button().getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(items()[0]);
    });

    // The exports sit inside a group element, so the roving focus has to walk the items rather
    // than the menu's own children: an arrow key that stopped at the group boundary would strand
    // the keyboard three items short of the PNG export.
    it('moves with the arrow keys across the group boundary and wraps at both ends', () => {
      press(button());
      const list = items();
      const key = name =>
        panel().dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true }));

      key('ArrowDown');
      expect(document.activeElement).toBe(list[1]);
      key('ArrowUp');
      key('ArrowUp');
      expect(document.activeElement).toBe(list[list.length - 1]);
      key('Home');
      expect(document.activeElement).toBe(list[0]);
      key('End');
      expect(document.activeElement).toBe(list[list.length - 1]);

      // Step from the last command into the first export and back out again.
      key('Home');
      for (let step = 0; step < 5; step += 1) {
        key('ArrowDown');
      }
      expect(document.activeElement).toBe(item('Markdown (.md)'));
      key('ArrowUp');
      expect(document.activeElement).toBe(item('Import a file…'));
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

    // Every control on this page is wired through the shared event helper, which stops the press
    // dead on its way up. A menu listening in the bubble phase hears none of them, so pressing
    // Help, Undo, a dock tab or an outline row left this menu standing open over the page, with
    // aria-expanded still saying so.
    it('closes when a control that stops its own press is used elsewhere', () => {
      const elsewhere = document.createElement('button');
      elsewhere.type = 'button';
      document.body.appendChild(elsewhere);
      const release = attachAccessibleHandler(elsewhere, 'Elsewhere', () => {});

      press(button());
      press(elsewhere);

      expect(panel().hidden).toBe(true);
      expect(button().getAttribute('aria-expanded')).toBe('false');

      release();
      elsewhere.remove();
    });

    // Opening always puts the keyboard on the first item, and a hidden element cannot hold it:
    // Chrome drops it on the body, which is the top of the page with the student's place lost.
    it('takes the keyboard off an item it is hiding', () => {
      press(button());
      expect(document.activeElement).toBe(items()[0]);

      document.body.dispatchEvent(mouse('mousedown'));

      expect(document.activeElement).toBe(button());
    });

    it('hands the keyboard back to the button before Tab leaves the menu', () => {
      press(button());
      panel().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

      expect(panel().hidden).toBe(true);
      expect(document.activeElement).toBe(button());
    });

    it('stays open long enough for the item that was pressed to run', () => {
      press(button());
      press(item('Markdown (.md)'));
      expect(lastDownload().filename).toBe('essay-plan.md');
      expect(panel().hidden).toBe(true);
    });
  });

  describe('the map commands', () => {
    // Each of these opens a dialog or writes to the database, so the menu closes first: a menu
    // left open behind a modal is a menu the student comes back to still showing.
    it.each([
      ['New map…', 'onNew'],
      ['Open…', 'onOpen'],
      ['Save', 'onSave'],
      ['Save as…', 'onSaveAs']
    ])('%s calls the page and closes the menu', (label, command) => {
      activate(button());
      activate(item(label));

      expect(commands[command]).toHaveBeenCalledTimes(1);
      expect(panel().hidden).toBe(true);
    });

    it('leaves the keyboard on the File button, not on an item that has gone', () => {
      activate(button());
      activate(item('Save'));

      expect(document.activeElement).toBe(button());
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

    it('has a name of its own for a title a file system could not take', () => {
      history.apply('setTitle', { title: '***' });
      press(item('Markdown (.md)'));
      expect(lastDownload().filename).toBe('mind-map.md');
    });

    it('never runs a name past sixty characters, or ends one on a hyphen', () => {
      history.apply('setTitle', { title: 'a '.repeat(80) });
      press(item('Markdown (.md)'));

      const name = lastDownload().filename.replace(/\.md$/, '');
      expect(name.length).toBeLessThanOrEqual(60);
      expect(name.endsWith('-')).toBe(false);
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
      Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText },
        configurable: true
      });

      press(button());
      press(item('Copy as Markdown'));
      await flush();

      expect(writeText).toHaveBeenCalledWith(toMarkdown(makeMap()));
      expect(announce).toHaveBeenCalledWith('Copied the map as Markdown');
      expect(notify).not.toHaveBeenCalled();
    });

    it('shows a refused clipboard rather than only announcing it', async () => {
      Object.defineProperty(window.navigator, 'clipboard', {
        value: undefined,
        configurable: true
      });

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

describe('file menu — format sniffing', () => {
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
