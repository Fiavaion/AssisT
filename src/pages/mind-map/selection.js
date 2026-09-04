/**
 * The selected node, shared by every pane on the mind map page.
 *
 * ADR 0001 makes the outline and the canvas two views of one model. Undo already lives in the
 * history for that reason; selection is the other piece of state both panes need, and it cannot
 * live inside either of them without the other having to reach in.
 *
 * Every change carries the source that made it, which is what stops the panes chasing each other:
 * the outline moves focus for a selection made on the canvas, but never for its own.
 */

/**
 * Create a selection store.
 *
 * @param {string|null} [initialId] - the node selected to begin with.
 * @returns {{
 *   get: () => string|null,
 *   set: (id: string|null, meta?: {source?: 'outline'|'canvas'|'inspector'|'program'}) => void,
 *   subscribe: (listener: (id: string|null, meta: {source: string}) => void) => () => void
 * }}
 */
export function createSelection(initialId = null) {
  let currentId = initialId;
  const listeners = new Set();

  return {
    /** @returns {string|null} the selected node id. */
    get() {
      return currentId;
    },

    /**
     * Select a node. Selecting the node already selected changes nothing and tells nobody, so a
     * pane may set the selection freely while reacting to someone else's.
     *
     * @param {string|null} id
     * @param {{source?: string}} [meta] - who made the change; 'program' when nobody says.
     */
    set(id, meta = {}) {
      if (id === currentId) {
        return;
      }
      currentId = id;
      const detail = { source: meta.source || 'program' };
      // A copy, so a listener that unsubscribes itself while being called cannot cut the round short.
      for (const listener of [...listeners]) {
        listener(currentId, detail);
      }
    },

    /**
     * @param {(id: string|null, meta: {source: string}) => void} listener
     * @returns {() => void} unsubscribe.
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
