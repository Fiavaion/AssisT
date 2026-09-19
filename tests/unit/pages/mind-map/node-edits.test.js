/**
 * @jest-environment jsdom
 *
 * The rules three editors share.
 *
 * The outline's row editor, the canvas's inline editor and the inspector's Text field all had their
 * own copy of "a node needs a name" and of what happens to a node the student never named. One
 * copy per pane is three chances to word it differently, and the canvas's quick-add handles made a
 * fourth caller — so the sentences and the discard live here, and the panes say them.
 */

import { addChild } from '../../../../src/features/mindMap/core/map-ops.js';
import {
  NEW_NODE_DISCARDED,
  cannotMoveIntoOwnBranchSentence,
  discardCreatedNode,
  keptNameSentence,
  keptNewNodeSentence,
  movedSentence,
  siblingIndex,
} from '../../../../src/pages/mind-map/node-edits.js';

import { makeHistory, makeMap } from './pane-fixtures.js';

describe('the sentences every editor says', () => {
  it('names a node that has to keep the name it had', () => {
    expect(keptNameSentence('Evidence')).toBe("A node needs a name. Kept 'Evidence'.");
  });

  it('says the same thing about a discarded new node wherever it was being typed', () => {
    expect(NEW_NODE_DISCARDED).toBe('New node discarded');
  });
});

describe('the sentences every editor says, continued', () => {
  it('says what a cancelled naming kept, and how to be rid of the node after all', () => {
    expect(keptNewNodeSentence('Method')).toBe("Kept 'Method'. Press Delete to remove it.");
  });

  it('refuses a move into the node\u2019s own branch in the same voice as the moves', () => {
    expect(cannotMoveIntoOwnBranchSentence('Argument')).toBe(
      "'Argument' cannot move into its own branch."
    );
  });
});

describe('discarding a node an edit created', () => {
  it('forgets the creation rather than undoing it, so Ctrl+Z cannot resurrect it', () => {
    const history = makeHistory();
    const mark = history.mark();
    history.apply('addChild', { parentId: 'arg', node: { id: 'fresh', text: '' } }, { mark });

    expect(discardCreatedNode(history, { id: 'fresh', mark })).toBe(true);

    expect(history.current().nodes.arg.children).toEqual(['ev', 'counter']);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
  });

  it('removes the node as an ordinary step when the rewind is refused', () => {
    const history = makeHistory();
    const mark = history.mark();
    history.apply('addChild', { parentId: 'arg', node: { id: 'fresh', text: '' } }, { mark });
    // Somebody else's work on top of it: the rewind would take theirs with it, so it is refused.
    history.apply('setText', { id: 'src', text: 'Reading list' });

    expect(discardCreatedNode(history, { id: 'fresh', mark })).toBe(false);

    expect(history.current().nodes.arg.children).toEqual(['ev', 'counter']);
    expect(history.canUndo()).toBe(true);
  });
});

describe('where a node lands beside a named sibling', () => {
  const map = addChild(makeMap(), { parentId: 'arg', node: { id: 'third', text: 'Third' } });

  it('counts positions in the list the node is moving into', () => {
    expect(
      siblingIndex(map, { id: 'src', parentId: 'arg', siblingId: 'counter', after: false })
    ).toBe(1);
    expect(
      siblingIndex(map, { id: 'src', parentId: 'arg', siblingId: 'counter', after: true })
    ).toBe(2);
  });

  it('counts them in the list without the node when it is already a child there', () => {
    // ['ev', 'counter', 'third']; moving 'ev' after 'counter' is index 1 of ['counter', 'third'].
    expect(
      siblingIndex(map, { id: 'ev', parentId: 'arg', siblingId: 'counter', after: true })
    ).toBe(1);
    expect(siblingIndex(map, { id: 'ev', parentId: 'arg', siblingId: 'third', after: false })).toBe(
      1
    );
  });
});

describe('what a move says it did', () => {
  it('says which side of a sibling the node landed on', () => {
    expect(movedSentence({ text: 'Evidence', where: 'before', targetText: 'Counterpoint' })).toBe(
      "Moved 'Evidence' before 'Counterpoint'."
    );
    expect(movedSentence({ text: 'Evidence', where: 'after', targetText: 'Counterpoint' })).toBe(
      "Moved 'Evidence' after 'Counterpoint'."
    );
  });

  it('says when the node went inside another', () => {
    expect(movedSentence({ text: 'Evidence', where: 'into', targetText: 'Sources' })).toBe(
      "Moved 'Evidence' into 'Sources'."
    );
  });

  it('says that a shut branch was opened, naming it only when it is not the target', () => {
    expect(
      movedSentence({
        text: 'Evidence',
        where: 'into',
        targetText: 'Sources',
        expanded: 'Sources',
      })
    ).toBe("Moved 'Evidence' into 'Sources' and expanded it.");
    expect(
      movedSentence({
        text: 'Evidence',
        where: 'before',
        targetText: 'A book',
        expanded: 'Sources',
      })
    ).toBe("Moved 'Evidence' before 'A book' and expanded 'Sources'.");
  });
});
