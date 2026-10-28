/**
 * Draggable floating panels, with a keyboard way to move them.
 *
 * SC 2.5.7 (Dragging Movements) asks for a way to move anything that can be dragged without
 * dragging it. The panels that float over a Canvas page (summary, simplified text, assignment
 * breakdown, citation analyzer, Pomodoro timer) all moved by dragging their header and nothing
 * else. This is the one place that knows how: the header becomes a focusable handle, the arrow keys
 * move the panel by a step (Shift for a larger one), and the pointer drag behaves as it did.
 *
 * The arrows are only taken when the handle itself has focus, so a select or button inside the
 * header keeps its own keys, and Enter and Space are never touched. Chords with Ctrl, Alt or Meta
 * belong to the browser and the screen reader and are left alone.
 *
 * @module utils/draggable-panel
 */

/** Pixels per arrow press, and per press with Shift held. */
const STEP = 10;
const BIG_STEP = 50;

const ARROW_DIRECTIONS = Object.freeze({
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
});

/**
 * Make a fixed-position panel movable by its header, by pointer and by keyboard.
 *
 * @param {HTMLElement} panel - the fixed-position element that moves.
 * @param {HTMLElement} header - the handle; made focusable.
 * @param {Object} [options]
 * @param {string} [options.label='Panel'] - what the handle is called to a screen reader.
 * @param {string} [options.ignoreSelector] - controls inside the header that must not start a drag.
 * @param {string} [options.draggingClass] - class on the panel while the pointer drags it.
 * @param {() => boolean} [options.canMove] - return false while the panel must stay put.
 * @param {() => void} [options.onBeforeMove] - runs before every position change, so a caller can
 *   drop a class that anchors the panel to a corner.
 * @returns {() => void} cleanup: removes every listener and the handle's attributes.
 */
export function makeDraggablePanel(panel, header, options = {}) {
  const { label = 'Panel', ignoreSelector, draggingClass, canMove, onBeforeMove } = options;

  const hadTabindex = header.hasAttribute('tabindex');
  const hadRole = header.hasAttribute('role');
  const hadLabel = header.hasAttribute('aria-label');
  const previous = {
    tabindex: header.getAttribute('tabindex'),
    role: header.getAttribute('role'),
    label: header.getAttribute('aria-label'),
  };

  header.setAttribute('tabindex', '0');
  header.setAttribute('role', 'group');
  header.setAttribute(
    'aria-label',
    `${label} panel. Use the arrow keys to move it; hold Shift to move further.`
  );

  const allowed = () => !canMove || canMove();

  function moveTo(left, top) {
    onBeforeMove?.();
    const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
    panel.style.left = `${Math.max(0, Math.min(maxLeft, left))}px`;
    panel.style.top = `${Math.max(0, Math.min(maxTop, top))}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  function onMouseMove(event) {
    moveTo(startLeft + event.clientX - startX, startTop + event.clientY - startY);
  }

  function endDrag() {
    dragging = false;
    if (draggingClass) {
      panel.classList.remove(draggingClass);
    }
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', endDrag);
  }

  function onMouseDown(event) {
    if (!allowed() || (ignoreSelector && event.target.closest(ignoreSelector))) {
      return;
    }
    const rect = panel.getBoundingClientRect();
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    if (draggingClass) {
      panel.classList.add(draggingClass);
    }
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', endDrag);
    event.preventDefault();
  }

  function onKeyDown(event) {
    const direction = ARROW_DIRECTIONS[event.key];
    if (
      !direction ||
      event.target !== header ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      !allowed()
    ) {
      return;
    }
    event.preventDefault();
    const step = event.shiftKey ? BIG_STEP : STEP;
    const rect = panel.getBoundingClientRect();
    moveTo(rect.left + direction[0] * step, rect.top + direction[1] * step);
  }

  header.addEventListener('mousedown', onMouseDown);
  header.addEventListener('keydown', onKeyDown);

  return function stop() {
    if (dragging) {
      endDrag();
    }
    header.removeEventListener('mousedown', onMouseDown);
    header.removeEventListener('keydown', onKeyDown);
    const restore = (name, had, value) => {
      if (had) {
        header.setAttribute(name, value);
      } else {
        header.removeAttribute(name);
      }
    };
    restore('tabindex', hadTabindex, previous.tabindex);
    restore('role', hadRole, previous.role);
    restore('aria-label', hadLabel, previous.label);
  };
}
