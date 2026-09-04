/**
 * @jest-environment jsdom
 *
 * The selection store is the one thing the outline, the canvas and the inspector all hold, so its
 * contract is small and its edges matter: who asked for a change reaches every listener, and a
 * change to the node already selected must not fire, or the two panes would chase each other.
 */

import { createSelection } from '../../../../src/pages/mind-map/selection.js';

describe('createSelection', () => {
  it('starts empty unless given a node', () => {
    expect(createSelection().get()).toBeNull();
    expect(createSelection('n1').get()).toBe('n1');
  });

  it('reports the new node and who set it', () => {
    const selection = createSelection();
    const heard = [];
    selection.subscribe((id, meta) => heard.push([id, meta.source]));

    selection.set('n1', { source: 'outline' });
    selection.set('n2', { source: 'canvas' });

    expect(heard).toEqual([
      ['n1', 'outline'],
      ['n2', 'canvas']
    ]);
    expect(selection.get()).toBe('n2');
  });

  it('calls a change with no stated source "program"', () => {
    const selection = createSelection();
    const heard = [];
    selection.subscribe((id, meta) => heard.push(meta.source));

    selection.set('n1');

    expect(heard).toEqual(['program']);
  });

  it('says nothing when the node selected is the node already selected', () => {
    const selection = createSelection('n1');
    const listener = jest.fn();
    selection.subscribe(listener);

    selection.set('n1', { source: 'canvas' });

    expect(listener).not.toHaveBeenCalled();
  });

  it('clears to null and announces that too', () => {
    const selection = createSelection('n1');
    const heard = [];
    selection.subscribe(id => heard.push(id));

    selection.set(null, { source: 'program' });

    expect(heard).toEqual([null]);
    expect(selection.get()).toBeNull();
  });

  it('stops calling a listener that unsubscribed', () => {
    const selection = createSelection();
    const listener = jest.fn();
    const unsubscribe = selection.subscribe(listener);

    selection.set('n1');
    unsubscribe();
    selection.set('n2');

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('survives a listener unsubscribing from inside a notification', () => {
    const selection = createSelection();
    const second = jest.fn();
    const unsubscribeFirst = selection.subscribe(() => unsubscribeFirst());
    selection.subscribe(second);

    expect(() => selection.set('n1')).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
