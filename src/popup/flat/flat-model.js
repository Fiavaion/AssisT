/**
 * The Flat view's logic, with no DOM in it.
 *
 * Flat puts every support on one screen, grouped, with a filter that collapses the list to what is
 * switched on. The three rules below came out of using the prototype and are the reason this is a
 * module rather than a few lines inside a render function — each one is a behaviour that is easy
 * to lose by accident and impossible to notice in a screenshot.
 *
 *   1. The filter SNAPSHOTS the visible set when it is pressed. If it recomputed on every change,
 *      switching a support off while filtering would make its row vanish from under the pointer —
 *      the student's finger is on it. The view refreshes on the next press instead.
 *   2. The count is always shown. Hiding everything that is off also hides the means of switching
 *      anything on, so the student has to be able to see that things are hidden and get them back
 *      in one tap.
 *   3. A group's jump button only exists while that group has something in it. A jump to an empty
 *      heading is a dead control.
 *
 * A support that declares `dependsOn` is NOT a row of its group: it belongs to the support it
 * depends on, and `childRowsOf` hands it over so the view can draw it inside that support. Which
 * is why "in use" here means on AND able to act — Highlight While Reading stored as on while Read
 * Aloud is off is not in use, and counting it would let the filter capture a row whose only way
 * on screen had just been hidden.
 */

import { GROUPS } from '../registry/tool-schema.js';
import { TOOLS } from '../registry/tool-registry.js';
import { readToolStates } from '../registry/tool-state.js';

/**
 * @typedef {Object} FlatRow
 * @property {Object} tool
 * @property {boolean} on
 * @property {boolean} available - false while the tool it depends on is off
 */

/**
 * Build the model.
 *
 * @param {Object} [sources]
 * @param {Object} [sources.settings] - the `assist_settings` object
 * @param {Object} [sources.local] - top-level chrome.storage.local values, for `aiMode`
 * @param {Object} [sources.visibility] - the `ui_visibility` block
 * @param {Object[]} [sources.tools] - defaults to the whole registry
 * @returns {Object}
 */
export function createFlatModel(sources = {}) {
  let state = { ...sources };
  // null means "showing everything". A Set means "filtering", and holds the ids captured when the
  // filter was pressed — not a live query.
  let snapshot = null;

  /**
   * Every tool the student has not hidden, in registry order.
   *
   * `isOn` may be supplied to answer "is this switched on?" from somewhere other than the settings
   * object — the popup passes one that reads the live control, so a row can never disagree with
   * the switch it mirrors, whatever order a handler happens to write storage in.
   */
  function rows() {
    const list = Array.isArray(state.tools) ? state.tools : TOOLS;
    const states = readToolStates({ ...state, tools: list }).filter(entry => entry.visible);

    if (typeof state.isOn !== 'function') {
      return states.map(entry => ({
        tool: entry.tool,
        on: entry.on,
        available: entry.available,
      }));
    }

    const onById = new Map(states.map(entry => [entry.tool.id, state.isOn(entry.tool) === true]));
    return states.map(entry => ({
      tool: entry.tool,
      on: onById.get(entry.tool.id),
      // A support depending on one that is not on screen stays available: there is nothing here
      // saying otherwise, and greying it out on a guess would be worse than leaving it alone.
      available: !entry.tool.dependsOn || onById.get(entry.tool.dependsOn) !== false,
    }));
  }

  /**
   * On, and able to do something about it. A dependent stored as on while its parent is off is
   * inert, and it is drawn inside the parent, so treating it as in use would have the filter
   * capture a row it has no way to show.
   *
   * @param {FlatRow} row
   * @returns {boolean}
   */
  function inUse(row) {
    return row.on === true && row.available !== false;
  }

  /** The rows a view draws at the top level: everything not nested inside another support. */
  function topLevel(list) {
    return list.filter(row => !row.tool.dependsOn);
  }

  return {
    /** Whether the filter is on. */
    isFiltering() {
      return snapshot !== null;
    },

    /**
     * Turn the filter on or off. Turning it on captures what is in use right now; turning it off
     * discards the capture.
     * @returns {boolean} whether the filter is now on
     */
    toggleFilter() {
      snapshot =
        snapshot === null
          ? new Set(
              rows()
                .filter(inUse)
                .map(row => row.tool.id)
            )
          : null;
      return snapshot !== null;
    },

    /**
     * Replace the state the model reads from — after a setting changes, or on a storage event.
     * The snapshot deliberately survives: a row captured by the filter stays put until the filter
     * is pressed again.
     * @param {Object} next
     */
    update(next = {}) {
      state = { ...state, ...next };
    },

    /** Every visible tool with its state, ignoring the filter. */
    allRows: rows,

    /**
     * The rows to draw: everything, or — while filtering — only what the snapshot captured.
     * @returns {FlatRow[]}
     */
    visibleRows() {
      const all = rows();
      if (snapshot === null) {
        return all;
      }
      // A captured row stays put even once it is switched off — rule 1. A captured DEPENDENT is
      // the exception, and not really an exception: it is drawn inside its parent, so once the
      // parent goes off there is nowhere for it to be, and counting it would claim a row the
      // view cannot draw.
      return all.filter(row => snapshot.has(row.tool.id) && row.available !== false);
    },

    /**
     * The top-level rows of one group, in registry order. A dependent is not among them — it is
     * drawn inside the support it depends on, and `childRowsOf` is how the view asks for it.
     * @param {string} group
     * @returns {FlatRow[]}
     */
    rowsInGroup(group) {
      return topLevel(this.visibleRows()).filter(row => row.tool.group === group);
    },

    /**
     * The rows that belong inside one support, in registry order.
     * @param {string} toolId
     * @returns {FlatRow[]}
     */
    childRowsOf(toolId) {
      return this.visibleRows().filter(row => row.tool.dependsOn === toolId);
    },

    /**
     * The names of everything drawn inside one support, whatever its state — so a support that is
     * off can say in words what switching it on brings with it. Without that, two supports simply
     * would not be on the screen and nothing would say where they went.
     * @param {string} toolId
     * @returns {string[]}
     */
    childNamesOf(toolId) {
      return rows()
        .filter(row => row.tool.dependsOn === toolId)
        .map(row => row.tool.name);
    },

    /**
     * The groups that currently have something to show. Judged on top-level rows alone: a
     * dependent reaches the screen through its parent, so it can never be the reason a heading
     * exists, and a jump button to an empty heading is a control that does nothing.
     * @returns {string[]}
     */
    liveGroups() {
      const shown = topLevel(this.visibleRows());
      return GROUPS.filter(group => shown.some(row => row.tool.group === group));
    },

    /**
     * Counts for the line beside the filter. `hidden` is what the filter is holding back, not what
     * the student has hidden in settings — those are not shown at all and are counted nowhere.
     * @returns {{shown:number, inUse:number, total:number, hidden:number}}
     */
    counts() {
      const all = rows();
      const shown = this.visibleRows().length;
      return {
        shown,
        inUse: all.filter(inUse).length,
        total: all.length,
        hidden: all.length - shown,
      };
    },

    /**
     * The line that is always shown. It must state how much is hidden, because hiding what is off
     * also hides the way to switch anything on.
     * @returns {string}
     */
    summary() {
      const { shown, total, hidden } = this.counts();
      if (total === 0) {
        return 'No supports to show';
      }
      if (snapshot === null) {
        return `All ${total} supports`;
      }
      if (shown === 0) {
        return `Nothing in use — all ${total} hidden`;
      }
      return `Showing ${shown} in use — ${hidden} hidden`;
    },

    /**
     * Every wording `summary()` can produce, for the bar to hold space for all at once.
     *
     * Pressing the filter rewrites the line, and a line sized to what it currently says changes
     * size when it changes wording — which shoved the rest of the bar sideways and, once the
     * longer wording wrapped, pushed the list down too. The bar draws all of these invisibly so
     * its size is settled by the longest, and the press only changes which one shows.
     *
     * The counts are the total in every slot rather than the live figures: the live figures move
     * as supports are switched, and a slot wide enough for the total is wide enough for any of
     * them. Built here from the same sentences as `summary()`, so the two cannot drift apart.
     *
     * @returns {string[]}
     */
    summaryVariants() {
      const { total } = this.counts();
      if (total === 0) {
        return ['No supports to show'];
      }
      return [
        `All ${total} supports`,
        `Showing ${total} in use — ${total} hidden`,
        `Nothing in use — all ${total} hidden`,
      ];
    },

    /**
     * The filter button's own accessible name, which has to say what pressing it will do rather
     * than what the current state is.
     * @returns {string}
     */
    filterLabel() {
      const { inUse, total } = this.counts();
      return snapshot === null
        ? `Show only the ${inUse} supports in use`
        : `Show all ${total} supports`;
    },

    /**
     * What to say when the filter is on and nothing is in use. An empty list with no explanation
     * reads as a broken popup.
     * @returns {string}
     */
    emptyMessage() {
      return 'Nothing is switched on yet. Choose “Show all” to see everything you can turn on.';
    },
  };
}
