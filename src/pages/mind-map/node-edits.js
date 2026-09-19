/**
 * The rules and the words three editors share.
 *
 * The outline's row editor, the canvas's inline editor and the inspector's Text field each had
 * their own copy of "a node needs a name", and the outline alone knew how to throw away a node an
 * edit had created. The canvas's quick-add handles made a fourth caller for both, and four copies
 * of a sentence is four chances to word it differently — so the decisions and the sentences live
 * here and the panes say them.
 *
 * Nothing here touches the DOM: it is the history and plain strings, which is what lets the same
 * rule be graded once instead of once per pane.
 *
 * @module pages/mind-map/node-edits
 */

import { nodeAt } from '../../features/mindMap/core/map-model.js';

/** What every editor says about a node it made and the student never named. */
export const NEW_NODE_DISCARDED = 'New node discarded';

/**
 * What every editor says when an emptied name is put back.
 *
 * @param {string} text - the name the node keeps.
 * @returns {string}
 */
export const keptNameSentence = text => `A node needs a name. Kept '${text}'.`;

/**
 * What every editor says when the student cancels the naming of a node they have just made and
 * already given a name to. The node stays \u2014 they changed their mind about the naming, not about
 * the node \u2014 so the sentence says how to be rid of it after all.
 *
 * @param {string} text - the name that was kept.
 * @returns {string}
 */
export const keptNewNodeSentence = text => `Kept '${text}'. Press Delete to remove it.`;

/**
 * What every move refuses with when the student aims a node at its own branch.
 *
 * @param {string} text - the node that cannot go there.
 * @returns {string}
 */
export const cannotMoveIntoOwnBranchSentence = text => `'${text}' cannot move into its own branch.`;

/**
 * Throw away a node this edit created, along with the step that created it.
 *
 * Rewinding the history rather than applying `removeNode` is the point: a removal would be an undo
 * step of its own, and the first Ctrl+Z after it would put the empty node the student had just
 * discarded straight back on the map. The rewind forgets the creation and the typing on top of it
 * altogether.
 *
 * That is only honest while the creation is still on the stack with nothing but this edit's own
 * work above it. Once it is not — the stack is finite, and another pane may have written meanwhile —
 * the node goes the ordinary way, as a removal the student can undo.
 *
 * @param {Object} history - a `createHistory` instance.
 * @param {{id: string, mark: symbol}} edit - the edit record the creation was made under.
 * @returns {boolean} true when the creation was forgotten, false when it was removed instead.
 */
export function discardCreatedNode(history, { id, mark }) {
  if (history.rewindTo(mark, { name: 'discardNew' })) {
    return true;
  }
  history.apply('removeNode', { id });
  return false;
}

/**
 * Where a node lands when it is put beside a named sibling.
 *
 * Counted in the list the node is moving *into*, which is the list without the node itself: a node
 * already among those siblings is lifted out before it is put back, and `moveNode` does the same
 * arithmetic on the same list. One function, so the canvas's drop zones and the inspector's
 * "before / after" choice cannot drift a place apart.
 *
 * @param {Object} map
 * @param {Object} args
 * @param {string} args.id - the node being moved.
 * @param {string} args.parentId - the parent it is moving into.
 * @param {string} args.siblingId - a child of that parent to sit beside.
 * @param {boolean} args.after - true for the place after the sibling, false for the place before it.
 * @returns {number} the index to hand `moveNode`.
 */
export function siblingIndex(map, { id, parentId, siblingId, after }) {
  const children = nodeAt(map, parentId).children.filter(childId => childId !== id);
  const at = children.indexOf(siblingId);
  return after ? at + 1 : at;
}

/**
 * What a move says it did.
 *
 * The same sentence for a drag, for "Move to…" and for anything later that moves a node, because a
 * student who has learnt what one of them says has learnt what all of them say.
 *
 * @param {Object} args
 * @param {string} args.text - the node that moved.
 * @param {'into'|'before'|'after'} args.where
 * @param {string} args.targetText - the node it went into, or the sibling it went beside.
 * @param {string|null} [args.expanded] - the branch the move had to open, when it opened one.
 * @returns {string}
 */
export function movedSentence({ text, where, targetText, expanded = null }) {
  const opened = !expanded
    ? ''
    : expanded === targetText
      ? ' and expanded it'
      : ` and expanded '${expanded}'`;
  return `Moved '${text}' ${where} '${targetText}'${opened}.`;
}
