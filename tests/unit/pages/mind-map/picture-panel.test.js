/**
 * @jest-environment jsdom
 *
 * The picture panel: adding, changing, describing and removing a node's picture, by the keyboard,
 * by the pointer, by paste and by drop (ADR 0015).
 *
 * The re-encode is faked at its boundary (`encode`), so these tests are about the editor: that all
 * three ways in end in the same `setImage`, that what is stored is what the encoder wrote and never
 * the file the student picked, where the keyboard goes, and what is said. `picture-encode.test.js`
 * grades the encoder itself; one test here runs the real one, to prove an SVG drop is refused with
 * the sentence a student reads rather than a code.
 */

import { MindMapError } from '../../../../src/features/mindMap/core/map-model.js';
import { mountPicturePanel } from '../../../../src/pages/mind-map/picture-panel.js';
import { encodePicture } from '../../../../src/pages/mind-map/picture-encode.js';
import { dataUrl, picture } from '../../features/mindMap/core/image-fixtures.js';

import { activate, createSelectionStub, makeHistory, mouse } from './pane-fixtures.js';

/** What the fake encoder writes: a WebP the map's own check accepts, unlike anything picked. */
const ENCODED = { src: dataUrl('webp', 320, 200, { seed: 9 }), width: 320, height: 200 };

/** The bytes of the file the student picked, which must never reach the map. */
const PICKED_BYTES = 'PICKED-FILE-BYTES-WITH-GPS-EXIF';

const pngFile = (name = 'diagram.png') => new File([PICKED_BYTES], name, { type: 'image/png' });

const settle = async () => {
  for (let step = 0; step < 6; step += 1) {
    await Promise.resolve();
  }
};

/** A drag or clipboard event carrying what a browser would hand over. */
function transferEvent(type, target, { files = [], types } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const transfer = {
    files,
    types: types || (files.length ? ['Files'] : []),
    dropEffect: 'none',
    getData: () => '',
  };
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', {
    value: transfer,
  });
  target.dispatchEvent(event);
  return { event, transfer };
}

describe('picture panel', () => {
  let host;
  let zone;
  let history;
  let selection;
  let announce;
  let notify;
  let showPanel;
  let returnToNode;
  let encode;
  let panel;
  let ids;

  const find = selector => host.querySelector(selector);
  const addButton = () => find('[data-command="add-picture"]');
  const removeButton = () => find('[data-command="remove-picture"]');
  const description = () => find('textarea');
  const fileInput = () => find('input[type="file"]');
  const imageOf = id => history.current().nodes[id].image;

  /** Choose a file in the picker the panel opened. */
  const choose = file => {
    Object.defineProperty(fileInput(), 'files', { value: [file], configurable: true });
    fileInput().dispatchEvent(new Event('change', { bubbles: true }));
  };

  const mount = (extra = {}) => {
    panel = mountPicturePanel(host, {
      history,
      selection,
      announce,
      notify,
      newId: () => `pic-${(ids += 1)}`,
      encode,
      showPanel,
      returnToNode,
      dropTargetAt: target => {
        const element = target.closest?.('[data-node-id]');
        return element ? { id: element.dataset.nodeId, element } : null;
      },
      ...extra,
    });
  };

  beforeEach(() => {
    ids = 0;
    host = document.createElement('div');
    zone = document.createElement('div');
    zone.innerHTML = '<div data-node-id="ev"><span>Evidence</span></div><p class="empty">x</p>';
    document.body.append(host, zone);
    history = makeHistory();
    selection = createSelectionStub('arg', { history });
    announce = jest.fn();
    notify = jest.fn();
    showPanel = jest.fn();
    returnToNode = jest.fn();
    encode = jest.fn().mockResolvedValue(ENCODED);
    mount();
  });

  afterEach(() => {
    panel?.destroy();
    host.remove();
    zone.remove();
  });

  describe('adding from the panel', () => {
    it('opens the native picker for PNG, JPEG and WebP from the keyboard', () => {
      const click = jest.spyOn(fileInput(), 'click').mockImplementation(() => {});
      activate(addButton());
      expect(click).toHaveBeenCalledTimes(1);
      expect(fileInput().accept).toBe('image/png,image/jpeg,image/webp');
    });

    it('opens the picker from a pointer press too', () => {
      const click = jest.spyOn(fileInput(), 'click').mockImplementation(() => {});
      addButton().dispatchEvent(mouse('click'));
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('stores what the encoder wrote, never the file that was picked', async () => {
      choose(pngFile());
      await settle();

      expect(encode).toHaveBeenCalledTimes(1);
      const stored = imageOf('arg');
      expect(stored).toEqual({ id: 'pic-1', ...ENCODED, alt: '' });
      expect(stored.src).not.toContain(btoa(PICKED_BYTES).slice(0, 12));
      expect(JSON.stringify(history.current())).not.toContain(PICKED_BYTES);
    });

    it('says what it did, brings the panel forward and puts the keyboard in the description', async () => {
      choose(pngFile());
      await settle();

      expect(announce).toHaveBeenCalledWith(
        "Picture added to 'Argument'. Add a short description, or press Escape to skip."
      );
      expect(showPanel).toHaveBeenCalled();
      expect(document.activeElement).toBe(description());
    });

    it('turns Add into Change, and offers Remove, once the node has a picture', async () => {
      expect(addButton().textContent).toBe('Add picture');
      expect(removeButton().hidden).toBe(true);

      choose(pngFile());
      await settle();

      expect(addButton().textContent).toBe('Change picture');
      expect(removeButton().hidden).toBe(false);
      expect(removeButton().textContent).toBe('Remove picture');
    });

    it('replaces a picture with a new id and a fresh description, and says it changed', async () => {
      history.apply('setImage', { id: 'arg', image: picture({ id: 'old', alt: 'Old graph' }) });
      choose(pngFile());
      await settle();

      expect(imageOf('arg').id).toBe('pic-1');
      expect(imageOf('arg').alt).toBe('');
      expect(announce).toHaveBeenCalledWith(
        "Picture changed on 'Argument'. Add a short description, or press Escape to skip."
      );
    });

    it('is undone and redone as one step', async () => {
      choose(pngFile());
      await settle();
      history.undo();
      expect(imageOf('arg')).toBeUndefined();
      history.redo();
      expect(imageOf('arg').src).toBe(ENCODED.src);
    });

    it('says why, in plain words, and moves nothing, when the picture is refused', async () => {
      encode.mockRejectedValue(new MindMapError('IMAGE_TOO_LARGE', 'internal'));
      addButton().focus();
      choose(pngFile());
      await settle();

      expect(notify).toHaveBeenCalledWith(
        'That picture is too big even after shrinking. Try a smaller one.',
        'error'
      );
      expect(imageOf('arg')).toBeUndefined();
      expect(document.activeElement).toBe(addButton());
    });

    it('words a refusal from the map itself, such as a full map', async () => {
      const apply = history.apply;
      history.apply = jest.fn(() => {
        throw new MindMapError('MAP_IMAGES_FULL', 'internal');
      });
      choose(pngFile());
      await settle();
      history.apply = apply;

      expect(notify).toHaveBeenCalledWith(
        'This map has no room for more pictures. Remove one first.',
        'error'
      );
    });

    it('says to select a node first when nothing is selected', () => {
      selection.set(null, { source: 'program' });
      const click = jest.spyOn(fileInput(), 'click').mockImplementation(() => {});
      activate(addButton());
      expect(click).not.toHaveBeenCalled();
      expect(announce).toHaveBeenCalledWith('Select a node first.');
    });
  });

  describe('describing', () => {
    beforeEach(async () => {
      choose(pngFile());
      await settle();
    });

    it('has a label and a sentence saying what a description is for', () => {
      const label = find(`label[for="${description().id}"]`);
      expect(label.textContent).toBe('Picture description');
      const hint = document.getElementById(description().getAttribute('aria-describedby'));
      expect(hint.textContent).toMatch(/read aloud/);
      expect(description().maxLength).toBe(1000);
    });

    it('writes the description as the student types, as one undo step', () => {
      jest.useFakeTimers();
      try {
        description().value = 'A';
        description().dispatchEvent(new Event('input', { bubbles: true }));
        description().value = 'A bar chart';
        description().dispatchEvent(new Event('input', { bubbles: true }));
        jest.runOnlyPendingTimers();
      } finally {
        jest.useRealTimers();
      }
      expect(imageOf('arg').alt).toBe('A bar chart');
      history.undo();
      expect(imageOf('arg').alt).toBe('');
    });

    it('writes what was typed when the student leaves the field', () => {
      description().value = 'A map of Europe';
      description().dispatchEvent(new Event('input', { bubbles: true }));
      description().dispatchEvent(new Event('blur'));
      expect(imageOf('arg').alt).toBe('A map of Europe');
    });

    it('goes back to the node on Escape, skipping the description', () => {
      description().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
      expect(returnToNode).toHaveBeenCalledWith('arg');
    });

    it('goes back to the node from its own button', () => {
      const back = find('[data-command="describe-done"]');
      expect(back.textContent).toBe('Back to the node');
      activate(back);
      expect(returnToNode).toHaveBeenCalledWith('arg');
    });

    it('shows the picture with its description as its name, outside the tab order', () => {
      history.apply('setImageAlt', { id: 'arg', alt: 'A bar chart' });
      const preview = find('img');
      expect(preview.getAttribute('src')).toBe(ENCODED.src);
      expect(preview.alt).toBe('Picture: A bar chart');
      expect(preview.tabIndex).toBe(-1);
      history.apply('setImageAlt', { id: 'arg', alt: '' });
      expect(find('img').alt).toBe('Picture, no description');
    });

    it('hands the keyboard back to the node when an undo takes the picture away under it', () => {
      description().focus();
      history.undo();
      expect(returnToNode).toHaveBeenCalledWith('arg');
    });

    it('does the same when the keyboard was on Remove picture, which goes with the picture', () => {
      removeButton().focus();
      history.undo();
      expect(removeButton().hidden).toBe(true);
      expect(returnToNode).toHaveBeenCalledWith('arg');
    });

    it('leaves the keyboard alone on Add picture, which stays', () => {
      addButton().focus();
      history.undo();
      expect(returnToNode).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(addButton());
    });

    it('empties the field when a picture pasted into it replaces the one it described', async () => {
      description().focus();
      description().value = 'The old picture';
      description().dispatchEvent(new Event('input', { bubbles: true }));
      transferEvent('paste', description(), { files: [pngFile()], types: ['Files'] });
      await settle();

      expect(imageOf('arg')).toEqual({ id: 'pic-2', ...ENCODED, alt: '' });
      expect(description().value).toBe('');
    });
  });

  describe('removing', () => {
    beforeEach(() => {
      history.apply('setImage', { id: 'arg', image: picture({ id: 'p', alt: 'Graph' }) });
    });

    it('removes the picture, says so and keeps the keyboard on the node', () => {
      removeButton().dispatchEvent(mouse('click'));
      expect(imageOf('arg')).toBeUndefined();
      expect(announce).toHaveBeenCalledWith("Picture removed from 'Argument'.");
      expect(returnToNode).toHaveBeenCalledWith('arg');
    });

    it('removes from the keyboard with Space, and an undo brings it back', () => {
      removeButton().focus();
      removeButton().dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
      );
      expect(imageOf('arg')).toBeUndefined();
      history.undo();
      expect(imageOf('arg').alt).toBe('Graph');
    });
  });

  describe('paste', () => {
    it('puts a pasted picture on the selected node and moves to its description', async () => {
      const { event } = transferEvent('paste', document.body, { files: [pngFile()] });
      await settle();

      expect(event.defaultPrevented).toBe(true);
      expect(imageOf('arg').src).toBe(ENCODED.src);
      expect(document.activeElement).toBe(description());
    });

    it('leaves a paste into a text box alone when it carries text as well', async () => {
      const field = document.createElement('input');
      zone.appendChild(field);
      const { event } = transferEvent('paste', field, {
        files: [pngFile()],
        types: ['text/plain', 'text/html', 'Files'],
      });
      await settle();

      expect(event.defaultPrevented).toBe(false);
      expect(encode).not.toHaveBeenCalled();
    });

    it('takes a picture pasted into a text box when the clipboard holds nothing else', async () => {
      const field = document.createElement('textarea');
      zone.appendChild(field);
      const { event } = transferEvent('paste', field, { files: [pngFile()], types: ['Files'] });
      await settle();

      expect(event.defaultPrevented).toBe(true);
      expect(imageOf('arg').src).toBe(ENCODED.src);
    });

    it('ignores an ordinary text paste', async () => {
      const { event } = transferEvent('paste', document.body, { types: ['text/plain'] });
      await settle();
      expect(event.defaultPrevented).toBe(false);
      expect(encode).not.toHaveBeenCalled();
    });
  });

  describe('drop', () => {
    const nodeElement = () => zone.querySelector('[data-node-id="ev"] span');

    it('offers a copy over a node, and nothing over empty space', () => {
      const over = transferEvent('dragover', nodeElement(), { types: ['Files'] });
      expect(over.event.defaultPrevented).toBe(true);
      expect(over.transfer.dropEffect).toBe('copy');
      // The node is marked as the place the picture will land.
      expect(zone.querySelector('[data-node-id="ev"]').classList.contains('mm-picture-drop')).toBe(
        true
      );

      const off = transferEvent('dragover', zone.querySelector('.empty'), { types: ['Files'] });
      // Still prevented, so the browser does not open the file in place of the student's map.
      expect(off.event.defaultPrevented).toBe(true);
      expect(off.transfer.dropEffect).toBe('none');
    });

    it('puts a dropped picture on the node it landed on, and selects that node', async () => {
      const { event } = transferEvent('drop', nodeElement(), { files: [pngFile()] });
      await settle();

      expect(event.defaultPrevented).toBe(true);
      expect(selection.get()).toBe('ev');
      expect(imageOf('ev').src).toBe(ENCODED.src);
      expect(imageOf('arg')).toBeUndefined();
    });

    it('leaves a link dragged into a text box to the text box', () => {
      const field = document.createElement('textarea');
      zone.appendChild(field);
      const over = transferEvent('dragover', field, { types: ['text/uri-list', 'text/plain'] });
      const drop = transferEvent('drop', field, { types: ['text/uri-list', 'text/plain'] });

      expect(over.event.defaultPrevented).toBe(false);
      expect(drop.event.defaultPrevented).toBe(false);
      expect(notify).not.toHaveBeenCalled();
    });

    it('still keeps a file let fall on a text box from opening in the tab', () => {
      const field = document.createElement('textarea');
      zone.appendChild(field);
      const drop = transferEvent('drop', field, { files: [pngFile()] });
      expect(drop.event.defaultPrevented).toBe(true);
      expect(encode).not.toHaveBeenCalled();
    });

    it('refuses a picture dragged from a web page as a link, without fetching it', async () => {
      const fetchSpy = jest.fn();
      window.fetch = fetchSpy;
      const before = document.activeElement;
      transferEvent('drop', nodeElement(), { types: ['text/uri-list', 'text/html'] });
      await settle();

      expect(notify).toHaveBeenCalledWith(
        'That picture came as a web link, not a file. Save it to your computer first, then add it.',
        'error'
      );
      expect(encode).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(before);
      delete window.fetch;
    });

    it('refuses an SVG with the sentence a student reads, through the real encoder', async () => {
      panel.destroy();
      mount({ encode: encodePicture });
      const svg = new File(['<svg onload="alert(1)"/>'], 'x.svg', { type: 'image/svg+xml' });
      transferEvent('drop', nodeElement(), { files: [svg] });
      await settle();

      expect(notify).toHaveBeenCalledWith(
        'That kind of file cannot go on a node. Use a PNG, JPEG or WebP picture.',
        'error'
      );
      expect(imageOf('ev')).toBeUndefined();
    });

    it('refuses a GIF the same way', async () => {
      panel.destroy();
      mount({ encode: encodePicture });
      transferEvent('drop', nodeElement(), {
        files: [new File(['GIF89a'], 'x.gif', { type: 'image/gif' })],
      });
      await settle();
      expect(notify).toHaveBeenCalledWith(
        'That kind of file cannot go on a node. Use a PNG, JPEG or WebP picture.',
        'error'
      );
    });

    it('stops listening once destroyed', async () => {
      panel.destroy();
      panel = null;
      const { event } = transferEvent('drop', nodeElement(), { files: [pngFile()] });
      await settle();
      expect(event.defaultPrevented).toBe(false);
      expect(encode).not.toHaveBeenCalled();
    });
  });
});
