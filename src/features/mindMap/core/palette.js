/**
 * Branch colours.
 *
 * Colour on a mind map carries meaning — it is how a student tells one branch from another at a
 * glance — so every pair has to survive the accessibility floor rather than merely look right:
 *
 *  - the ink reads on its own fill at 4.5:1 or better (WCAG 2.2 SC 1.4.3);
 *  - the fill itself separates from a white page and from the dark theme's #111 at 3:1 or better
 *    (SC 1.4.11), so a filled node is still a distinct object on either ground.
 *
 * These were searched for against those three ratios rather than picked by eye; the suite in
 * tests/unit/features/mindMap/core/palette.test.js recomputes them from the WCAG formula, so a
 * "nicer" colour that fails cannot land. Measured margins: ink 5.30-5.35:1, white 5.30-5.35:1,
 * dark 3.53-3.56:1.
 *
 * The order alternates warm and cool so that neighbouring branches, which take consecutive indexes,
 * differ in hue as well as in ratio. Colour is never the only signal: the outline carries the same
 * structure as text.
 */

/** @type {ReadonlyArray<{name: string, fill: string, ink: string}>} */
export const BRANCH_COLOURS = Object.freeze([
  Object.freeze({ name: 'Blue', fill: '#0b68d3', ink: '#ffffff' }),
  Object.freeze({ name: 'Orange', fill: '#ad510b', ink: '#ffffff' }),
  Object.freeze({ name: 'Violet', fill: '#8d34f4', ink: '#ffffff' }),
  Object.freeze({ name: 'Green', fill: '#087d0c', ink: '#ffffff' }),
  Object.freeze({ name: 'Magenta', fill: '#cb0b85', ink: '#ffffff' }),
  Object.freeze({ name: 'Teal', fill: '#087874', ink: '#ffffff' }),
  Object.freeze({ name: 'Red', fill: '#d31b0d', ink: '#ffffff' }),
  Object.freeze({ name: 'Amber', fill: '#816908', ink: '#ffffff' }),
]);

/**
 * The colour index a node draws with: its own when it has one, otherwise the nearest ancestor's,
 * which is what makes a whole branch share a colour after one edit at its head.
 *
 * @param {Object} map
 * @param {string} nodeId
 * @returns {number} an index into BRANCH_COLOURS; 0 when the node is unknown or nothing sets one.
 */
export function resolveColourIndex(map, nodeId) {
  let node = map.nodes[nodeId];
  const seen = new Set();
  while (node && !seen.has(node.id)) {
    if (Number.isInteger(node.colour) && node.colour >= 0 && node.colour < BRANCH_COLOURS.length) {
      return node.colour;
    }
    seen.add(node.id);
    node = node.parentId ? map.nodes[node.parentId] : null;
  }
  return 0;
}

/**
 * @param {Object} map
 * @param {string} nodeId
 * @returns {{name: string, fill: string, ink: string}} the pair the node draws with.
 */
export function colourOf(map, nodeId) {
  return BRANCH_COLOURS[resolveColourIndex(map, nodeId)];
}
