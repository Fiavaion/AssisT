import { createHistory } from '../../../../../src/features/mindMap/core/history.js';
import { setText } from '../../../../../src/features/mindMap/core/map-ops.js';
import { sampleMap } from './fixtures.js';

/** A clock the test drives, so coalescing is tested by time rather than by sleeping. */
function clock(start = 1000) {
  let time = start;
  return { now: () => time, advance: ms => { time += ms; } };
}

describe('createHistory', () => {
  it('starts on the given map with nothing to undo or redo', () => {
    const map = sampleMap();
    const history = createHistory(map, { now: () => 0 });
    expect(history.current()).toBe(map);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
  });

  it('applies a named op and returns the new map', () => {
    const history = createHistory(sampleMap(), { now: () => 0 });
    const next = history.apply('setText', { id: 'n3', text: 'Edited' });
    expect(next.nodes.n3.text).toBe('Edited');
    expect(history.current()).toBe(next);
    expect(history.canUndo()).toBe(true);
  });

  it('applies an op function as well as an op name', () => {
    const history = createHistory(sampleMap(), { now: () => 0 });
    history.apply(setText, { id: 'n3', text: 'By function' });
    expect(history.current().nodes.n3.text).toBe('By function');
  });

  it('rejects an op name it does not know', () => {
    const history = createHistory(sampleMap(), { now: () => 0 });
    expect(() => history.apply('destroyEverything', {})).toThrow(/destroyEverything/);
  });

  it('undoes and redoes in order', () => {
    const map = sampleMap();
    const time = clock();
    const history = createHistory(map, { now: time.now });
    history.apply('setText', { id: 'n3', text: 'One' });
    time.advance(2000);
    history.apply('setText', { id: 'n4', text: 'Two' });

    expect(history.undo().nodes.n4.text).toBe('Alpha two');
    expect(history.current().nodes.n3.text).toBe('One');
    expect(history.undo()).toBe(map);
    expect(history.canUndo()).toBe(false);
    expect(history.redo().nodes.n3.text).toBe('One');
    expect(history.redo().nodes.n4.text).toBe('Two');
    expect(history.canRedo()).toBe(false);
  });

  it('drops the redo branch once a new op is applied', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    history.apply('setText', { id: 'n3', text: 'One' });
    history.undo();
    time.advance(2000);
    history.apply('setText', { id: 'n4', text: 'Other' });
    expect(history.canRedo()).toBe(false);
  });

  it('coalesces consecutive setText on the same node inside 800 ms', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    history.apply('setText', { id: 'n3', text: 'A' });
    time.advance(100);
    history.apply('setText', { id: 'n3', text: 'Ab' });
    time.advance(700);
    history.apply('setText', { id: 'n3', text: 'Abc' });

    expect(history.current().nodes.n3.text).toBe('Abc');
    history.undo();
    expect(history.current().nodes.n3.text).toBe('Alpha one');
    expect(history.canUndo()).toBe(false);
  });

  it('drops the redo tail when a coalescing edit follows an undo', () => {
    // Undo, then carry on typing into the same node. The edit coalesces into the entry the undo
    // landed on, so the future it was heading for no longer exists — offering redo there would
    // hand the student a map that was never on the way here.
    const history = createHistory(sampleMap(), { now: () => 1000 });
    history.apply('setText', { id: 'n3', text: 'A' });
    history.apply('setText', { id: 'n4', text: 'B' });
    history.undo();

    history.apply('setText', { id: 'n3', text: 'Ax' });

    expect(history.current().nodes.n3.text).toBe('Ax');
    expect(history.current().nodes.n4.text).toBe('Alpha two');
    expect(history.canRedo()).toBe(false);
  });

  it('starts a new entry once the pause passes 800 ms', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    history.apply('setText', { id: 'n3', text: 'A' });
    time.advance(801);
    history.apply('setText', { id: 'n3', text: 'Ab' });
    history.undo();
    expect(history.current().nodes.n3.text).toBe('A');
  });

  it('does not coalesce setText across different nodes', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    history.apply('setText', { id: 'n3', text: 'A' });
    time.advance(10);
    history.apply('setText', { id: 'n4', text: 'B' });
    history.undo();
    expect(history.current().nodes.n4.text).toBe('Alpha two');
    expect(history.current().nodes.n3.text).toBe('A');
  });

  it('does not coalesce ops that are not setText', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    history.apply('setNotes', { id: 'n3', notes: 'A' });
    time.advance(10);
    history.apply('setNotes', { id: 'n3', notes: 'Ab' });
    history.undo();
    expect(history.current().nodes.n3.notes).toBe('A');
  });

  it('keeps at most 200 entries and forgets the oldest', () => {
    const time = clock();
    const history = createHistory(sampleMap(), { now: time.now });
    for (let i = 0; i < 250; i += 1) {
      time.advance(1000);
      history.apply('setText', { id: 'n3', text: `Edit ${i}` });
    }
    let undone = 0;
    while (history.canUndo()) {
      history.undo();
      undone += 1;
      if (undone > 400) {
        throw new Error('history never ran out of undo steps');
      }
    }
    expect(undone).toBe(200);
    expect(history.current().nodes.n3.text).toBe('Edit 49');
  });

  it('records no entry when an op changes nothing', () => {
    const map = sampleMap();
    const history = createHistory(map, { now: () => 0 });
    const same = history.apply('moveUp', { id: 'n2' });
    expect(same).toBe(map);
    expect(history.canUndo()).toBe(false);
  });

  it('notifies subscribers with the current map and the op name', () => {
    const time = clock();
    const listener = jest.fn();
    const history = createHistory(sampleMap(), { now: time.now });
    const unsubscribe = history.subscribe(listener);

    const next = history.apply('setText', { id: 'n3', text: 'Seen' });
    expect(listener).toHaveBeenCalledWith(next, 'setText');

    history.undo();
    expect(listener).toHaveBeenLastCalledWith(history.current(), 'undo');
    history.redo();
    expect(listener).toHaveBeenLastCalledWith(history.current(), 'redo');

    unsubscribe();
    time.advance(2000);
    history.apply('setText', { id: 'n3', text: 'Unseen' });
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('does not notify on an undo or redo that cannot happen', () => {
    const listener = jest.fn();
    const history = createHistory(sampleMap(), { now: () => 0 });
    history.subscribe(listener);
    history.undo();
    history.redo();
    expect(listener).not.toHaveBeenCalled();
  });

  describe('applyBatch', () => {
    it('records several ops as a single undo step', () => {
      const map = sampleMap();
      const history = createHistory(map, { now: () => 0 });

      const next = history.applyBatch(
        [
          { op: 'addChild', args: { parentId: 'n1', node: { id: 'g1', text: 'Generated one' } } },
          { op: 'addChild', args: { parentId: 'g1', node: { id: 'g2', text: 'Generated two' } } },
          { op: 'addChild', args: { parentId: 'g1', node: { id: 'g3', text: 'Generated three' } } }
        ],
        { name: 'generate' }
      );

      expect(Object.keys(next.nodes)).toEqual(expect.arrayContaining(['g1', 'g2', 'g3']));
      expect(history.current()).toBe(next);

      history.undo();
      expect(history.current()).toBe(map);
      expect(history.canUndo()).toBe(false);
    });

    it('tells subscribers once, under the name it was given', () => {
      const listener = jest.fn();
      const history = createHistory(sampleMap(), { now: () => 0 });
      history.subscribe(listener);

      history.applyBatch(
        [
          { op: 'setText', args: { id: 'n3', text: 'One' } },
          { op: 'setText', args: { id: 'n4', text: 'Two' } }
        ],
        { name: 'generate' }
      );

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(history.current(), 'generate');
    });

    it('leaves the stack alone when a step throws, so half a batch never lands', () => {
      const map = sampleMap();
      const history = createHistory(map, { now: () => 0 });

      expect(() =>
        history.applyBatch([
          { op: 'setText', args: { id: 'n3', text: 'Landed' } },
          { op: 'setText', args: { id: 'ghost', text: 'Never' } }
        ])
      ).toThrow(/ghost/);

      expect(history.current()).toBe(map);
      expect(history.canUndo()).toBe(false);
    });

    it('costs no undo step when every op changed nothing', () => {
      const map = sampleMap();
      const history = createHistory(map, { now: () => 0 });
      const next = history.applyBatch([{ op: 'setText', args: { id: 'n3', text: map.nodes.n3.text } }]);
      expect(next).toBe(map);
      expect(history.canUndo()).toBe(false);
    });

    it('rejects a batch that is not a list of steps', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      expect(() => history.applyBatch('nonsense')).toThrow(/list of steps/);
    });
  });

  /*
   * An edit that is abandoned (a new node the student never named) has to leave the stack as
   * though it had never been started: walking back with `undo` leaves the abandoned work one
   * Ctrl+Y away, and a removal on top of it leaves it one Ctrl+Z away.
   */
  describe('mark and rewindTo', () => {
    it('goes back to the marked entry and forgets everything after it', () => {
      const time = clock();
      const history = createHistory(sampleMap(), { now: time.now });
      history.apply('setText', { id: 'n3', text: 'Kept' });
      const kept = history.current();
      const mark = history.mark();
      time.advance(2000);
      history.apply('addChild', { parentId: 'n1', node: { id: 'new', text: '' } });
      history.apply('setText', { id: 'new', text: 'x' });

      expect(history.rewindTo(mark)).toBe(true);

      expect(history.current()).toBe(kept);
      expect(history.canRedo()).toBe(false);
      expect(history.redo()).toBe(kept);
      expect(history.undo().nodes.n3.text).not.toBe('Kept');
    });

    it('tells subscribers once, under the name it was given', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      const mark = history.mark();
      history.apply('addChild', { parentId: 'n1', node: { id: 'a', text: '' } });
      history.apply('addChild', { parentId: 'n1', node: { id: 'b', text: '' } });
      const seen = [];
      history.subscribe((map, opName) => seen.push([map, opName]));

      history.rewindTo(mark, { name: 'discard' });

      expect(seen).toEqual([[history.current(), 'discard']]);
    });

    it('drops a redo future even when the marked entry is the current one', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      const mark = history.mark();
      history.apply('addChild', { parentId: 'n1', node: { id: 'a', text: '' } });
      history.undo();
      const listener = jest.fn();
      history.subscribe(listener);

      expect(history.rewindTo(mark)).toBe(true);
      expect(history.canRedo()).toBe(false);
      // Redo has just stopped being possible, and whatever shows that has to hear about it.
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('says nothing when there was nothing to rewind', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      const listener = jest.fn();
      history.subscribe(listener);

      expect(history.rewindTo(history.mark())).toBe(true);
      expect(listener).not.toHaveBeenCalled();
    });

    it('refuses, and changes nothing, once the marked entry has fallen off the stack', () => {
      const time = clock();
      const history = createHistory(sampleMap(), { now: time.now, limit: 3 });
      const mark = history.mark();
      for (let at = 0; at < 5; at += 1) {
        time.advance(2000);
        history.apply('setText', { id: 'n3', text: `Edit ${at}` });
      }
      const before = history.current();
      const listener = jest.fn();
      history.subscribe(listener);

      expect(history.rewindTo(mark)).toBe(false);

      expect(history.current()).toBe(before);
      expect(listener).not.toHaveBeenCalled();
      expect(history.undo().nodes.n3.text).toBe('Edit 3');
    });

    it('refuses a mark that coalesced typing has since written over', () => {
      const time = clock();
      const history = createHistory(sampleMap(), { now: time.now });
      history.apply('setText', { id: 'n3', text: 'O' });
      const mark = history.mark();
      time.advance(100);
      history.apply('setText', { id: 'n3', text: 'On' });

      expect(history.rewindTo(mark)).toBe(false);
      expect(history.current().nodes.n3.text).toBe('On');
    });

    it('refuses a mark that is ahead of where the student now stands', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      history.apply('addChild', { parentId: 'n1', node: { id: 'a', text: '' } });
      const mark = history.mark();
      history.undo();

      expect(history.rewindTo(mark)).toBe(false);
      expect(history.canRedo()).toBe(true);
    });

    it('refuses something that was never a mark', () => {
      const history = createHistory(sampleMap(), { now: () => 0 });
      expect(history.rewindTo(undefined)).toBe(false);
      expect(history.rewindTo({})).toBe(false);
    });
  });

  it('lets a failing op through without disturbing the stack', () => {
    const map = sampleMap();
    const history = createHistory(map, { now: () => 0 });
    expect(() => history.apply('setText', { id: 'ghost', text: 'x' })).toThrow(/ghost/);
    expect(history.current()).toBe(map);
    expect(history.canUndo()).toBe(false);
  });
});
