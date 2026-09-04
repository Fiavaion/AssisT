/**
 * @jest-environment jsdom
 *
 * Inspector.
 *
 * Two things are worth more than the field list: that every write lands in the history (so undo
 * covers it and the other panes see it), and that a re-render triggered by the student's own
 * keystroke does not yank the caret out of the box they are typing in.
 */

import { mountInspector } from '../../../../src/pages/mind-map/inspector.js';
import { createSelectionStub, makeHistory, press } from './pane-fixtures.js';

/** The debounce is real, so a typed value only reaches the history once the timers run out. */
const settle = () => jest.advanceTimersByTime(250);

const typeInto = (element, value) => {
  element.value = value;
  element.dispatchEvent(new window.Event('input', { bubbles: true }));
};

const flip = (element, checked) => {
  element.checked = checked;
  element.dispatchEvent(new window.Event('change', { bubbles: true }));
};

describe('inspector', () => {
  let host;
  let history;
  let selection;
  let announce;
  let inspector;

  const control = selector => host.querySelector(selector);
  const labelled = labelText =>
    [...host.querySelectorAll('label')]
      .filter(label => label.textContent === labelText)
      .map(label => host.querySelector(`#${label.htmlFor}`))[0];

  beforeEach(() => {
    jest.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    announce = jest.fn();
    inspector = mountInspector(host, { history, selection, announce });
  });

  afterEach(() => {
    inspector.destroy();
    host.remove();
    jest.useRealTimers();
  });

  describe('empty state', () => {
    it('names itself and asks for a selection', () => {
      const form = control('form.mm-inspector');
      const title = host.querySelector(`#${form.getAttribute('aria-labelledby')}`);
      expect(title.textContent).toBe('Node details');
      expect(control('.mm-inspector__empty').hidden).toBe(false);
      expect(control('.mm-inspector__empty').textContent).toBe('Select a node');
    });

    it('disables every field until a node is chosen', () => {
      expect(control('fieldset.mm-inspector__fields').disabled).toBe(true);
      selection.set('arg', { source: 'outline' });
      expect(control('fieldset.mm-inspector__fields').disabled).toBe(false);
      expect(control('.mm-inspector__empty').hidden).toBe(true);
    });
  });

  describe('text and notes', () => {
    beforeEach(() => selection.set('arg', { source: 'outline' }));

    it('shows the selected node and follows a change of selection', () => {
      expect(labelled('Text').value).toBe('Argument');
      selection.set('src', { source: 'canvas' });
      expect(labelled('Text').value).toBe('Sources');
    });

    it('writes text through the history once typing settles', () => {
      typeInto(labelled('Text'), 'Main argument');
      expect(history.current().nodes.arg.text).toBe('Argument');
      settle();
      expect(history.current().nodes.arg.text).toBe('Main argument');
    });

    it('writes notes through the history', () => {
      typeInto(labelled('Notes'), 'Three paragraphs, one per source.');
      settle();
      expect(history.current().nodes.arg.notes).toBe('Three paragraphs, one per source.');
    });

    it('leaves the field the student is typing in alone when the map changes under it', () => {
      const field = labelled('Notes');
      field.focus();
      typeInto(field, 'Half a sen');
      settle();
      // The write comes back round as a history change; the caret must survive it.
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe('Half a sen');
    });

    it('still writes a pending edit to the node it was typed into', () => {
      typeInto(labelled('Text'), 'Renamed while moving on');
      selection.set('src', { source: 'outline' });
      settle();
      expect(history.current().nodes.arg.text).toBe('Renamed while moving on');
      expect(history.current().nodes.src.text).toBe('Sources');
    });
  });

  describe('branch colour', () => {
    beforeEach(() => selection.set('arg', { source: 'outline' }));

    it('offers Inherit plus every named colour, each with a name beside the swatch', () => {
      const group = control('fieldset.mm-inspector__group');
      expect(group.querySelector('legend').textContent).toBe('Branch colour');
      const names = [...group.querySelectorAll('.mm-inspector__colour')].map(l => l.textContent);
      expect(names[0]).toBe('Inherit');
      expect(names).toContain('Green');
      expect(names).toHaveLength(9);
      // The swatch is decorative; the name is what a screen reader and a colour-blind eye get.
      expect(group.querySelector('.mm-inspector__swatch').getAttribute('aria-hidden')).toBe('true');
    });

    it('writes the chosen colour and announces it by name', () => {
      const green = [...host.querySelectorAll('input[type="radio"]')].find(r => r.value === '3');
      flip(green, true);
      expect(history.current().nodes.arg.colour).toBe(3);
      expect(announce).toHaveBeenCalledWith('Branch colour Green');
    });

    it('goes back to inheriting', () => {
      history.apply('setColour', { id: 'arg', colour: 3 });
      const inherit = [...host.querySelectorAll('input[type="radio"]')].find(r => r.value === '');
      flip(inherit, true);
      expect(history.current().nodes.arg.colour).toBeNull();
      expect(announce).toHaveBeenCalledWith('Branch colour inherited');
    });

    it('reflects the colour the node already carries', () => {
      history.apply('setColour', { id: 'arg', colour: 5 });
      const checked = [...host.querySelectorAll('input[type="radio"]')].find(r => r.checked);
      expect(checked.value).toBe('5');
    });
  });

  describe('symbol', () => {
    beforeEach(() => selection.set('src', { source: 'outline' }));

    it('accepts at most two characters typed by hand', () => {
      const input = labelled('Symbol');
      expect(input.maxLength).toBe(2);
      typeInto(input, '⭐');
      settle();
      expect(history.current().nodes.src.symbol).toBe('⭐');
    });

    it('offers twelve quick picks in a named group', () => {
      const group = control('.mm-inspector__quickPick');
      expect(group.getAttribute('aria-label')).toBe('Quick symbols');
      expect(group.querySelectorAll('button')).toHaveLength(12);
    });

    it('applies a quick pick immediately and announces it', () => {
      const pick = control('.mm-inspector__quickPick button');
      press(pick);
      expect(history.current().nodes.src.symbol).toBe(pick.textContent);
      expect(announce).toHaveBeenCalledWith(`Symbol ${pick.textContent}`);
    });

    it('clears the symbol', () => {
      history.apply('setSymbol', { id: 'src', symbol: '📌' });
      const clear = [...host.querySelectorAll('button')].find(b => b.textContent === 'Clear');
      press(clear);
      expect(history.current().nodes.src.symbol).toBeNull();
      expect(announce).toHaveBeenCalledWith('Symbol cleared');
    });
  });

  describe('source', () => {
    beforeEach(() => selection.set('src', { source: 'outline' }));

    it('hides the open link until there is somewhere to go', () => {
      expect(control('.mm-inspector__sourceLink').hidden).toBe(true);
    });

    it('stores a URL and a quote together, and opens the link safely', () => {
      typeInto(labelled('Source URL'), 'https://example.org/paper');
      typeInto(labelled('Quote'), 'A sentence worth keeping.');
      settle();
      expect(history.current().nodes.src.source).toEqual({
        url: 'https://example.org/paper',
        quote: 'A sentence worth keeping.',
        title: ''
      });

      const link = control('.mm-inspector__sourceLink');
      expect(link.hidden).toBe(false);
      expect(link.getAttribute('href')).toBe('https://example.org/paper');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener');
    });

    it('keeps the captured page title when the student edits the URL', () => {
      history.apply('setSource', {
        id: 'src',
        source: { url: 'https://example.org/a', quote: 'q', title: 'A paper' }
      });
      typeInto(labelled('Source URL'), 'https://example.org/b');
      settle();
      expect(history.current().nodes.src.source.title).toBe('A paper');
    });

    it('drops the source entirely when both fields are emptied', () => {
      history.apply('setSource', { id: 'src', source: { url: 'https://a.test', quote: '', title: '' } });
      typeInto(labelled('Source URL'), '');
      settle();
      expect(history.current().nodes.src.source).toBeNull();
    });
  });

  describe('done', () => {
    it('ticks and unticks through the history', () => {
      selection.set('counter', { source: 'outline' });
      const checkbox = host.querySelector('input[type="checkbox"]');
      flip(checkbox, true);
      expect(history.current().nodes.counter.done).toBe(true);
      expect(announce).toHaveBeenCalledWith('Marked Counterpoint done');

      flip(checkbox, false);
      expect(history.current().nodes.counter.done).toBe(false);
    });
  });

  describe('cross-links', () => {
    beforeEach(() => selection.set('ev', { source: 'outline' }));

    it('offers every other node, telling same-named branches apart by their parent', () => {
      const select = labelled('Add link to');
      const values = [...select.options].map(option => option.value);
      expect(values).not.toContain('ev');
      expect(values).toContain('src');
      const sources = [...select.options].find(option => option.value === 'src');
      expect(sources.textContent).toBe('Sources (under Essay plan)');
    });

    it('adds a labelled link and announces it', () => {
      labelled('Add link to').value = 'src';
      typeInto(labelled('Link label'), 'supports');
      const add = [...host.querySelectorAll('button')].find(b => b.textContent === 'Add');
      press(add);

      expect(history.current().links).toEqual([
        { id: 'ev->src', from: 'ev', to: 'src', label: 'supports' }
      ]);
      expect(announce).toHaveBeenCalledWith('Linked Evidence to Sources');
    });

    it('reports a repeated link instead of throwing', () => {
      history.apply('addLink', { from: 'ev', to: 'src', label: '' });
      labelled('Add link to').value = 'src';
      const add = [...host.querySelectorAll('button')].find(b => b.textContent === 'Add');
      expect(() => press(add)).not.toThrow();
      expect(history.current().links).toHaveLength(1);
      expect(announce).toHaveBeenCalledWith(expect.stringContaining('already holds a link'));
    });

    it('lists the links out of this node and removes one', () => {
      history.apply('addLink', { from: 'ev', to: 'src', label: 'supports' });
      const items = [...host.querySelectorAll('.mm-inspector__link')];
      expect(items).toHaveLength(1);
      expect(items[0].textContent).toContain('Sources — supports');

      const remove = items[0].querySelector('button');
      expect(remove.getAttribute('aria-label')).toBe('Remove cross-link to Sources');
      press(remove);
      expect(history.current().links).toHaveLength(0);
      expect(announce).toHaveBeenCalledWith('Removed the cross-link to Sources');
    });

    it('says so when a node has no links', () => {
      expect(host.querySelector('.mm-inspector__links').textContent).toBe(
        'No cross-links from this node'
      );
    });
  });

  describe('lifecycle', () => {
    it('drops its subscriptions and its markup on destroy', () => {
      selection.set('arg', { source: 'outline' });
      inspector.destroy();
      expect(host.querySelector('form.mm-inspector')).toBeNull();
      expect(() => history.apply('setText', { id: 'arg', text: 'After' })).not.toThrow();
    });
  });
});
