/**
 * @jest-environment jsdom
 *
 * Inspector.
 *
 * Two things are worth more than the field list: that every write lands in the history (so undo
 * covers it and the other panes see it), and that a re-render triggered by the student's own
 * keystroke does not yank the caret out of the box they are typing in.
 */

jest.mock('../../../../src/features/citations/citation-rpc.js', () => ({
  CitationStorageRPC: { getAll: jest.fn() },
}));

import { mountInspector } from '../../../../src/pages/mind-map/inspector.js';
import { CitationStorageRPC } from '../../../../src/features/citations/citation-rpc.js';
import {
  ROOT_ID,
  activate,
  createSelectionStub,
  makeHistory,
  makeMap,
  press,
} from './pane-fixtures.js';

/** Two citations shaped the way the library stores them. */
const LIBRARY = [
  {
    id: 'cit-1',
    type: 'journal-article',
    title: 'Working memory and note taking',
    authors: ['Ahmed, Layla'],
    publicationDate: '2019-04-02',
  },
  {
    id: 'cit-2',
    type: 'webpage',
    title: 'Study skills guide',
    authors: ['Byrne, Sean'],
    publicationDate: '2023',
  },
];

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
    CitationStorageRPC.getAll.mockResolvedValue(LIBRARY);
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

    /**
     * A blank name is a blank box on the canvas, a blank row in the outline and an empty line in
     * every export. Both other editors refuse one on every way out; this field wrote one silently.
     */
    describe('a name that was emptied', () => {
      const leave = {
        blur: field => field.dispatchEvent(new window.FocusEvent('blur')),
        Enter: field =>
          field.dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
          ),
      };

      it('is never written, however long the student leaves the field empty', () => {
        const before = history.current();
        typeInto(labelled('Text'), '');
        settle();
        expect(history.current()).toBe(before);
        expect(history.current().nodes.arg.text).toBe('Argument');
      });

      it('is never written when it is only spaces', () => {
        typeInto(labelled('Text'), '   ');
        settle();
        expect(history.current().nodes.arg.text).toBe('Argument');
      });

      for (const [how, exit] of Object.entries(leave)) {
        for (const typed of ['', '   ']) {
          it(`puts the name back on ${how} (${JSON.stringify(typed)}) and says so`, () => {
            const field = labelled('Text');
            field.focus();
            typeInto(field, typed);

            exit(field);

            expect(field.value).toBe('Argument');
            expect(history.current().nodes.arg.text).toBe('Argument');
            expect(announce).toHaveBeenLastCalledWith("A node needs a name. Kept 'Argument'.");
          });
        }
      }

      it('says nothing of the kind when a real name is typed', () => {
        const field = labelled('Text');
        typeInto(field, 'Main argument');
        settle();
        leave.blur(field);

        expect(history.current().nodes.arg.text).toBe('Main argument');
        expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('needs a name'));
      });

      // A node the outline has just made and not yet named has nothing to keep, and "Kept ''" is
      // not a sentence to read out.
      it('has nothing to say about a node with no name yet', () => {
        history.apply('addChild', { parentId: 'arg', node: { id: 'fresh', text: '' } });
        selection.set('fresh', { source: 'outline' });
        const field = labelled('Text');
        field.focus();
        typeInto(field, '');

        leave.blur(field);

        expect(field.value).toBe('');
        expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('needs a name'));
      });

      it('leaves Enter alone once there is a name in the field', () => {
        const field = labelled('Text');
        typeInto(field, 'Two');
        const event = new window.KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        });
        field.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      });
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
      const group = control('fieldset.mm-inspector__colours-group');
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
      activate(pick);
      expect(history.current().nodes.src.symbol).toBe(pick.textContent);
      expect(announce).toHaveBeenCalledWith(`Symbol ${pick.textContent}`);
    });

    it('clears the symbol', () => {
      history.apply('setSymbol', { id: 'src', symbol: '📌' });
      const clear = [...host.querySelectorAll('button')].find(b => b.textContent === 'Clear');
      activate(clear);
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
      activate(add);

      expect(history.current().links).toEqual([
        { id: 'ev->src', from: 'ev', to: 'src', label: 'supports' }
      ]);
      expect(announce).toHaveBeenCalledWith('Linked Evidence to Sources');
    });

    it('reports a repeated link instead of throwing', () => {
      history.apply('addLink', { from: 'ev', to: 'src', label: '' });
      labelled('Add link to').value = 'src';
      const add = [...host.querySelectorAll('button')].find(b => b.textContent === 'Add');
      expect(() => activate(add)).not.toThrow();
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
      activate(remove);
      expect(history.current().links).toHaveLength(0);
      expect(announce).toHaveBeenCalledWith('Removed the cross-link to Sources');
    });

    it('says so when a node has no links', () => {
      expect(host.querySelector('.mm-inspector__links').textContent).toBe(
        'No cross-links from this node'
      );
    });
  });

  describe('the linked citation', () => {
    /** The library is read once, asynchronously, so the options land a microtask after mount. */
    const loaded = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };

    beforeEach(async () => {
      selection.set('arg', { source: 'outline' });
      await loaded();
    });

    it('lists every citation as author, year and short title', () => {
      const select = labelled('Linked citation');
      const labels = [...select.options].map(option => option.textContent);
      expect(labels[0]).toBe('No citation');
      expect(labels).toContain('Ahmed, Layla, 2019, Working memory and note taking');
      expect(labels).toContain('Byrne, Sean, 2023, Study skills guide');
    });

    it('writes the choice through the history so undo covers it', () => {
      const select = labelled('Linked citation');
      select.value = 'cit-1';
      select.dispatchEvent(new window.Event('change', { bubbles: true }));

      expect(history.current().nodes.arg.citationId).toBe('cit-1');
      history.undo();
      expect(history.current().nodes.arg.citationId).toBe(null);
    });

    it('shows the short reference beside a linked citation', () => {
      const select = labelled('Linked citation');
      select.value = 'cit-1';
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
      expect(control('.mm-inspector__citationRef').textContent).toBe('(Ahmed, 2019)');
    });

    it('clears the link', () => {
      history.apply('setCitation', { id: 'arg', citationId: 'cit-1' });
      activate(control('.mm-inspector__citationClear'));
      expect(history.current().nodes.arg.citationId).toBe(null);
      expect(control('.mm-inspector__citationRef').textContent).toBe('');
    });

    it('says the library is unavailable rather than showing an empty picker', async () => {
      inspector.destroy();
      host.replaceChildren();
      CitationStorageRPC.getAll.mockRejectedValue(new Error('offscreen document not ready'));
      inspector = mountInspector(host, { history, selection, announce });
      selection.set('arg', { source: 'outline' });
      await loaded();

      expect(labelled('Linked citation').disabled).toBe(true);
      expect(control('.mm-inspector__citationRef').textContent).toBe('Citation library unavailable');
    });

    it('falls back to author and year when the linked citation has gone', () => {
      history.apply('setCitation', { id: 'arg', citationId: 'cit-gone' });
      expect(control('.mm-inspector__citationRef').textContent).toBe('Citation no longer in your library');
    });
  });

  // Ids reach this pane from a selection restored with a stored map and from the links of an
  // imported one. Every object answers to `constructor`, so a lookup that tested for truthiness
  // would hand this pane a function and then read `.text` off it.
  describe('an id that is not a node on the map', () => {
    it('leaves the panel in its empty state rather than showing a function', () => {
      selection.set('constructor', { source: 'program' });

      expect(control('fieldset.mm-inspector__fields').disabled).toBe(true);
      expect(control('.mm-inspector__empty').hidden).toBe(false);
      expect(labelled('Text').value).toBe('');
    });

    it('writes nothing when the selected id is not a node', () => {
      const before = history.current();
      selection.set('constructor', { source: 'program' });
      typeInto(labelled('Text'), 'Typed into nothing');
      settle();

      expect(history.current()).toBe(before);
    });

    it('names a cross-link whose other end is not here as untitled', () => {
      const linked = {
        ...makeMap(),
        links: [{ id: 'l1', from: 'arg', to: 'constructor', label: 'see also' }],
      };
      inspector.destroy();
      host.replaceChildren();
      history = makeHistory(linked);
      inspector = mountInspector(host, { history, selection, announce });
      selection.set('arg', { source: 'outline' });

      expect(control('.mm-inspector__link span').textContent).toBe('(untitled) — see also');
    });
  });

  /**
   * "Move to…" is the single-pointer and keyboard alternative to both canvas drags (SC 2.5.7), so
   * every assertion here is made without a drag: a filter, two selects and a button.
   */
  describe('move to', () => {
    const filter = () => labelled('Find a parent');
    const parent = () => labelled('New parent');
    const place = () => labelled('Place it');
    const moveButton = () => control('.mm-inspector__moveButton');
    const why = () => control('.mm-inspector__why');
    const optionValues = select => [...select.options].map(option => option.value);
    const optionLabels = select => [...select.options].map(option => option.textContent);

    it('lists every node except the selected one and its own subtree', () => {
      selection.set('arg', { source: 'outline' });

      expect(optionValues(parent())).toEqual([ROOT_ID, 'src']);
    });

    it('names each candidate by its path, so two nodes called the same can be told apart', () => {
      selection.set('src', { source: 'outline' });

      expect(optionLabels(parent())).toEqual([
        'Essay plan',
        'Argument (under Essay plan)',
        'Evidence (under Argument, Essay plan)',
        'Counterpoint (under Argument, Essay plan)',
      ]);
    });

    it('narrows the list as the student types, and says how many are left', () => {
      selection.set('src', { source: 'outline' });

      typeInto(filter(), 'evid');

      expect(optionValues(parent())).toEqual(['ev']);
      settle();
      expect(announce).toHaveBeenCalledWith('1 place matches "evid".');
    });

    it('says so when nothing matches, rather than offering an empty list in silence', () => {
      selection.set('src', { source: 'outline' });

      typeInto(filter(), 'bibliography');
      settle();

      expect(optionValues(parent())).toEqual([]);
      expect(announce).toHaveBeenCalledWith('No place matches "bibliography".');
    });

    it('starts on the node’s own parent, so the control also reorders siblings', () => {
      selection.set('ev', { source: 'outline' });

      expect(parent().value).toBe('arg');
      // Last, because that is where a drag into a node puts it, and the two must agree.
      expect(place().value).toBe('last');
      expect(optionValues(place())).toEqual(['first', 'last', 'before:counter', 'after:counter']);
      expect(optionLabels(place())).toEqual(['First', 'Last', 'Counterpoint', 'Counterpoint']);
    });

    it('groups the named siblings under Before and After', () => {
      selection.set('ev', { source: 'outline' });
      const groups = [...place().querySelectorAll('optgroup')].map(group => group.label);

      expect(groups).toEqual(['Before', 'After']);
    });

    it('relists the places when a different parent is chosen', () => {
      selection.set('ev', { source: 'outline' });

      parent().value = ROOT_ID;
      parent().dispatchEvent(new window.Event('change', { bubbles: true }));

      expect(optionValues(place())).toEqual([
        'first',
        'last',
        'before:arg',
        'before:src',
        'after:arg',
        'after:src',
      ]);
    });

    it('moves the node under a new parent in one undo step, and says so', () => {
      selection.set('ev', { source: 'outline' });
      parent().value = 'src';
      parent().dispatchEvent(new window.Event('change', { bubbles: true }));
      place().value = 'last';

      activate(moveButton());

      expect(history.current().nodes.src.children).toEqual(['ev']);
      expect(history.current().nodes.arg.children).toEqual(['counter']);
      expect(announce).toHaveBeenCalledWith("Moved 'Evidence' into 'Sources'.");
      history.undo();
      expect(history.current().nodes.arg.children).toEqual(['ev', 'counter']);
      expect(history.canUndo()).toBe(false);
    });

    it('puts it before a named sibling', () => {
      selection.set('counter', { source: 'outline' });
      place().value = 'before:ev';

      activate(moveButton());

      expect(history.current().nodes.arg.children).toEqual(['counter', 'ev']);
      expect(announce).toHaveBeenCalledWith("Moved 'Counterpoint' before 'Evidence'.");
    });

    it('puts it after a named sibling', () => {
      selection.set('ev', { source: 'outline' });
      place().value = 'after:counter';

      activate(moveButton());

      expect(history.current().nodes.arg.children).toEqual(['counter', 'ev']);
      expect(announce).toHaveBeenCalledWith("Moved 'Evidence' after 'Counterpoint'.");
    });

    it('puts it first among its new siblings', () => {
      selection.set('ev', { source: 'outline' });
      parent().value = ROOT_ID;
      parent().dispatchEvent(new window.Event('change', { bubbles: true }));
      place().value = 'first';

      activate(moveButton());

      expect(history.current().nodes[ROOT_ID].children).toEqual(['ev', 'arg', 'src']);
    });

    it('opens a shut branch it moves a node into, as one step', () => {
      history.apply('toggleCollapsed', { id: 'src' });
      selection.set('ev', { source: 'outline' });
      parent().value = 'src';
      parent().dispatchEvent(new window.Event('change', { bubbles: true }));
      place().value = 'last';

      activate(moveButton());

      expect(history.current().nodes.src.collapsed).toBe(false);
      expect(announce).toHaveBeenCalledWith("Moved 'Evidence' into 'Sources' and expanded it.");
      history.undo();
      expect(history.current().nodes.src.collapsed).toBe(true);
      expect(history.current().nodes.arg.children).toEqual(['ev', 'counter']);
    });

    it('keeps the node selected, brings it into view and puts the keyboard on the button', () => {
      const reveal = jest.fn();
      inspector.destroy();
      host.replaceChildren();
      inspector = mountInspector(host, { history, selection, announce, reveal });
      selection.set('ev', { source: 'outline' });
      place().value = 'after:counter';

      press(moveButton());

      expect(selection.get()).toBe('ev');
      expect(reveal).toHaveBeenCalledWith('ev');
      expect(document.activeElement).toBe(moveButton());
    });

    it('says the node is already there rather than cutting a step that changes nothing', () => {
      selection.set('ev', { source: 'outline' });
      place().value = 'first';
      const before = history.current();

      activate(moveButton());

      expect(history.current()).toBe(before);
      expect(announce).toHaveBeenCalledWith("'Evidence' is already there.");
    });

    it('refuses the centre in words, and stays reachable so the words can be read', () => {
      selection.set(ROOT_ID, { source: 'outline' });

      expect(moveButton().getAttribute('aria-disabled')).toBe('true');
      expect(moveButton().hasAttribute('disabled')).toBe(false);
      expect(moveButton().getAttribute('aria-describedby')).toBe(why().id);
      expect(why().textContent).toBe(
        'The centre of the map cannot be moved. Move one of its branches instead.'
      );
    });

    it('does nothing but say why when the refusing button is pressed', () => {
      selection.set(ROOT_ID, { source: 'outline' });
      const before = history.current();

      activate(moveButton());

      expect(history.current()).toBe(before);
      expect(announce).toHaveBeenCalledWith(
        'The centre of the map cannot be moved. Move one of its branches instead.'
      );
    });

    it('has nothing to say about a node that can move', () => {
      selection.set('ev', { source: 'outline' });

      expect(moveButton().getAttribute('aria-disabled')).toBe('false');
      expect(why().textContent).toBe('');
    });

    it('is where Alt+M sends the keyboard', () => {
      selection.set('ev', { source: 'outline' });

      inspector.focusMoveTo();

      expect(document.activeElement).toBe(filter());
    });

    it('says why it cannot act when Alt+M arrives on the centre', () => {
      selection.set(ROOT_ID, { source: 'outline' });

      inspector.focusMoveTo();

      expect(announce).toHaveBeenCalledWith(
        'The centre of the map cannot be moved. Move one of its branches instead.'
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

/**
 * The invariant behind all of the above, stated once and then attacked, as the outline pane's own
 * 300-key run states it for the tree: whatever a student types in the Details panel, in whatever
 * order, no node in the map is ever left without a name.
 */
describe('no run of keys in the inspector leaves a nameless node', () => {
  /** A small seeded generator, so a failure names a run that can be played again. */
  const seeded = seed => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  let host;
  let history;
  let selection;
  let inspector;

  const field = labelText =>
    [...host.querySelectorAll('label')]
      .filter(label => label.textContent === labelText)
      .map(label => host.querySelector(`#${label.htmlFor}`))[0];

  beforeEach(() => {
    jest.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub();
    CitationStorageRPC.getAll.mockResolvedValue([]);
    inspector = mountInspector(host, { history, selection, announce: () => {} });
    selection.set('arg', { source: 'outline' });
  });

  afterEach(() => {
    inspector.destroy();
    host.remove();
    jest.useRealTimers();
  });

  const nameless = () =>
    Object.values(history.current().nodes)
      .filter(node => node.text.trim() === '')
      .map(node => node.id);

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`holds through 300 keys (run ${seed})`, () => {
      const text = () => field('Text');
      const moves = [
        () => typeInto(text(), ''),
        () => typeInto(text(), '   '),
        () => typeInto(text(), 'Named'),
        () => typeInto(text(), ' Trailing '),
        () => typeInto(text(), 'x'),
        () => text().focus(),
        () => text().dispatchEvent(new window.FocusEvent('blur')),
        () =>
          text().dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
          ),
        () => selection.set('arg', { source: 'outline' }),
        () => selection.set('src', { source: 'canvas' }),
        () => selection.set('ev', { source: 'outline' }),
        () => selection.set(null, { source: 'program' }),
        () => jest.advanceTimersByTime(250),
        () => history.undo(),
        () => history.redo(),
      ];

      const next = seeded(seed);
      const played = [];
      for (let at = 0; at < 300; at += 1) {
        const move = Math.floor(next() * moves.length);
        played.push(move);
        moves[move]();
        expect({ played: played.join(','), stray: nameless() }).toEqual({
          played: played.join(','),
          stray: [],
        });
      }

      jest.advanceTimersByTime(250);
      expect(nameless()).toEqual([]);
    });
  }
});
