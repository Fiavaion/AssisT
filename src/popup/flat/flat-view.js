/**
 * The Flat view: every support on one screen.
 *
 * Nine accordion sections asked a student to know which drawer a support lives in before they
 * could reach it. Flat asks nothing: the supports are all here, tightly set, grouped under
 * headings, with a jump strip for the long scroll and one filter that collapses the list to what
 * is switched on.
 *
 * The view draws; `flat-model.js` decides what to draw and `control-renderer.js` draws the
 * controls. Nothing here reads or writes storage — the caller supplies the values and receives the
 * changes, so this file stays testable and the popup keeps owning persistence.
 *
 * Accessibility rules held here rather than left to CSS:
 *   - the count lives in a live region, so a filter press is announced, not just seen;
 *   - the filter is a toggle button carrying `aria-pressed`, and its name says what pressing it
 *     will do rather than what state it is in;
 *   - group headings are real headings, and the jump strip is a labelled group of buttons;
 *   - a support that lives inside another — Highlight While Reading inside Read Aloud — is drawn
 *     inside it, in a `role="group"` named after the parent, so the nesting is announced and not
 *     merely indented;
 *   - and a support that is off says in words what it holds, so nothing disappears silently.
 */

import { attachAccessibleHandler } from '../../utils/event-handlers.js';

// Bundled into the popup stylesheet by Vite; jest maps it to a stub.
import './flat-view.css';

import { renderControls, renderAction, renderedId } from '../registry/control-renderer.js';

/** Class prefix for everything this view builds. */
const CSS = 'assist-flat';

/**
 * Both wordings the filter button ever shows. It carries both at once — see `buildBar` — so the
 * button cannot change size at the moment it is pressed.
 */
const FILTER_WORDINGS = ['In use only', 'Show all'];

/** Arrow keys, and which way each one moves along a radiogroup. */
const ARROW_STEPS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * @param {string} tag
 * @param {string|null} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Build the view.
 *
 * @param {Object} options
 * @param {Object} options.model - from `createFlatModel`
 * @param {(tool:Object, on:boolean) => void} [options.onToggleTool]
 * @param {(tool:Object, control:Object, value:*) => void} [options.onControlChange]
 * @param {(tool:Object, action:Object) => void} [options.onAction]
 * @param {(control:Object) => *} [options.valueOf] - the current value of a control
 * @param {(control:Object) => Array|undefined} [options.optionsFor] - runtime option lists
 * @returns {{mount:(root:Element)=>void, refresh:()=>void, destroy:()=>void}}
 */
export function createFlatView({
  model,
  onToggleTool,
  onControlChange,
  onAction,
  valueOf,
  optionsFor,
  theme,
} = {}) {
  let root = null;
  let scroll = null;
  /** toolId -> the row element currently on screen, so one change can be patched in place. */
  const rows = new Map();

  /**
   * The bar carrying the theme choice, the filter, and the count.
   *
   * Pressing the filter rewrites two pieces of text at once — the count ("All 27 supports" becomes
   * "Showing 4 in use — 23 hidden") and the button's own label. Sized to whatever they currently
   * say, both boxes changed width on the press, the row re-laid itself out sideways, and the
   * longer count wrapped onto a second line and pushed the list down. The student sees the bar
   * jump under the finger that just pressed it.
   *
   * So each of the two carries EVERY wording it can ever show, stacked in one place with only the
   * current one visible. The box is then always the size of its longest wording — measured in real
   * text, in whatever font, at whatever letter and word spacing the student has set (SC 1.4.12),
   * rather than reserved with a pixel guess that would clip the moment the text grew.
   *
   * The count also takes a line of its own beneath the controls rather than sharing one with them:
   * at 340px a sentence that long has to compete with two controls for room, and the room it wins
   * changes with its wording. Given the full width it fits on one line, and if it ever does wrap
   * the bar grows downward instead of squeezing anything.
   */
  function buildBar() {
    const bar = el('div', `${CSS}__bar`);

    const controls = el('div', `${CSS}__bar-controls`);
    if (theme) {
      controls.appendChild(buildThemeControl());
    }
    controls.appendChild(buildFilter());
    bar.appendChild(controls);

    const countBox = el('div', `${CSS}__countbox`);
    const count = el('p', `${CSS}__count`, model.summary());
    // Announced, not merely visible: pressing the filter changes what is on screen, and a student
    // using a screen reader has to hear how much just disappeared. Only this node is announced —
    // the space-holders below sit outside it and are hidden from the accessibility tree.
    count.setAttribute('role', 'status');
    count.setAttribute('aria-live', 'polite');
    countBox.appendChild(count);

    model.summaryVariants().forEach(wording => {
      const sizer = el('span', `${CSS}__count-sizer`, wording);
      sizer.setAttribute('aria-hidden', 'true');
      countBox.appendChild(sizer);
    });
    bar.appendChild(countBox);

    return bar;
  }

  /** The filter button, carrying both of its wordings so that pressing it cannot resize it. */
  function buildFilter() {
    const filter = el('button', `${CSS}__filter`);
    filter.type = 'button';
    filter.setAttribute('aria-pressed', String(model.isFiltering()));
    // The name says what pressing it will do, not what state it is in — and it is the button's
    // whole accessible name, so the wording inside is presentation.
    filter.setAttribute('aria-label', model.filterLabel());

    const shown = model.isFiltering() ? 'Show all' : 'In use only';
    const stack = el('span', `${CSS}__filter-stack`);
    FILTER_WORDINGS.forEach(wording => {
      const text = el('span', `${CSS}__filter-text`, wording);
      if (wording !== shown) {
        text.classList.add(`${CSS}__filter-text--sizer`);
        text.setAttribute('aria-hidden', 'true');
      }
      stack.appendChild(text);
    });
    filter.appendChild(stack);

    // No hover scaling: the press rebuilds this button, and a replacement that arrives un-hovered
    // would snap back to full size under a pointer that has not moved — the bar changing size on
    // the press, which is the thing this whole arrangement exists to stop.
    attachAccessibleHandler(
      filter,
      'Flat filter',
      () => {
        model.toggleFilter();
        render();
        // Keep the student where they were: the filter is where they just pressed.
        const moved = root.querySelector(`.${CSS}__filter`);
        if (moved) {
          moved.focus();
        }
      },
      { enableVisualFeedback: false }
    );

    return filter;
  }

  /**
   * Light or Dark, in the popup itself rather than three levels down in Advanced Options.
   *
   * Two states, both of them explicit: `theme.js` has no "follow the system" state to offer, so
   * what is chosen is exactly what is shown. Still a radiogroup rather than a single switch —
   * a switch would have to be named for one of the two and would read as "Dark, off" where a
   * radiogroup reads as "Light, selected, one of two".
   *
   * That shape carries an obligation: a radiogroup is ONE tab stop, so the option not currently
   * chosen is deliberately not tabbable, and without the arrow keys there would be no way to reach
   * it from the keyboard at all. Arrows move and choose, as they do in every other radiogroup.
   */
  function buildThemeControl() {
    const group = el('div', `${CSS}__theme`);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Popup theme');

    /** Adopt one option: tell the popup, move the marking, and move the single tab stop with it. */
    function choose(value) {
      theme.set(value);
      group.querySelectorAll('[data-theme-choice]').forEach(button => {
        const on = button.dataset.themeChoice === value;
        button.setAttribute('aria-checked', String(on));
        button.tabIndex = on ? 0 : -1;
        if (on) {
          button.focus();
        }
      });
    }

    theme.choices.forEach(choice => {
      const button = el('button', `${CSS}__theme-btn`, choice.label);
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.dataset.themeChoice = choice.value;
      const chosen = theme.current() === choice.value;
      button.setAttribute('aria-checked', String(chosen));
      button.tabIndex = chosen ? 0 : -1;

      // Accessible, not merely interactive: the shared handler listens for mousedown alone, which
      // would leave this reachable by pointer only. No hover scaling — these are 11px pills sitting
      // against the filter, and growing one of them nudges the row.
      attachAccessibleHandler(button, `Theme: ${choice.label}`, () => choose(choice.value), {
        enableVisualFeedback: false,
      });

      group.appendChild(button);
    });

    group.addEventListener('keydown', event => {
      const step = ARROW_STEPS[event.key];
      if (!step) {
        return;
      }
      event.preventDefault();
      const values = theme.choices.map(choice => choice.value);
      const at = values.indexOf(theme.current());
      choose(values[(Math.max(at, 0) + step + values.length) % values.length]);
    });

    return group;
  }

  /** The horizontal strip of group jumps. Only groups with something in them appear. */
  function buildJumpStrip(groups) {
    const strip = el('div', `${CSS}__jump`);
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', 'Jump to a group');

    groups.forEach(group => {
      const button = el('button', `${CSS}__jump-btn`, group);
      button.type = 'button';
      attachAccessibleHandler(button, `Jump to ${group}`, () => {
        const heading = scroll.querySelector(`[data-group="${group}"]`);
        if (!heading) {
          return;
        }
        heading.scrollIntoView({
          block: 'start',
          // Honour a student who has asked the system for less movement.
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'auto'
            : 'smooth',
        });
        // Scrolling alone moves the eye but not the keyboard. Make the heading the next tab stop.
        heading.setAttribute('tabindex', '-1');
        heading.focus();
      });
      strip.appendChild(button);
    });

    return strip;
  }

  /**
   * What a switched-off support is holding out of sight, in words, or null when it holds nothing.
   *
   * Nesting Highlight While Reading and Word by Word inside Read Aloud takes them off the screen
   * whenever Read Aloud is off, and a support a student cannot see is a support they will not
   * know exists. This line is what that costs — one sentence, on the row that holds them, said in
   * text rather than by an indent or a colour nobody can hear.
   *
   * @param {{tool:Object, on:boolean}} row
   * @returns {string|null}
   */
  function heldNote({ tool, on }) {
    const held = on ? [] : model.childNamesOf(tool.id);
    return held.length ? `Switch on for ${held.join(' and ')}` : null;
  }

  /**
   * Bring a row's "Switch on for …" line into step with its state, in place.
   *
   * In place because the row carries the switch the student has their finger on. Rebuilding the
   * row to change one sentence would take that switch out of the document underneath them.
   *
   * The switch points at the line while there is one, so a student tabbing from switch to switch
   * hears it. Left to the row's text alone it would only reach someone reading the popup rather
   * than working through its controls — which is exactly the student who would never find out
   * that two supports exist.
   *
   * @param {{tool:Object, on:boolean}} row
   * @param {Element} node
   */
  function syncHolds(row, node) {
    const naming = node.querySelector(`.${CSS}__naming`);
    if (!naming) {
      return;
    }
    // Built by the same helper as every other id Flat draws: a hand-written `flat-` here would be
    // a second copy of the convention, free to drift from the one the renderer holds.
    const id = renderedId(`${row.tool.id}-holds`);
    const existing = naming.querySelector(`.${CSS}__holds`);
    const input = node.querySelector('input[role="switch"]');
    const note = heldNote(row);

    if (!note) {
      if (existing) {
        existing.remove();
      }
      // Never leave the switch pointing at an id that is no longer in the document.
      if (input) {
        input.removeAttribute('aria-describedby');
      }
      return;
    }

    if (existing) {
      existing.textContent = note;
    } else {
      const line = el('span', `${CSS}__holds`, note);
      line.id = id;
      naming.appendChild(line);
    }
    if (input) {
      input.setAttribute('aria-describedby', id);
    }
  }

  /** One support's row: what it is, and its switch. The same row nested or at the top level. */
  function buildRow(row) {
    const { tool, on } = row;
    const line = el('div', `${CSS}__row`);
    line.dataset.tool = tool.id;

    line.appendChild(el('span', `${CSS}__icon`, tool.icon));

    const naming = el('span', `${CSS}__naming`);
    const nameLine = el('span', `${CSS}__nameline`);
    nameLine.appendChild(el('span', `${CSS}__name`, tool.name));
    if (tool.beta) {
      // The word itself, beside the name — never a colour or an icon on its own, which a student
      // who cannot see it, or cannot tell the colours apart, would never receive (SC 1.4.1). It
      // marks the support; it does not gate it, and the switch below behaves as any other.
      nameLine.appendChild(el('span', `${CSS}__beta`, 'Beta'));
    }
    naming.appendChild(nameLine);
    naming.appendChild(el('span', `${CSS}__desc`, tool.description));
    line.appendChild(naming);

    if (tool.actionOnly) {
      // Nothing to switch: the tool IS its action.
      const action = tool.actions[0];
      line.appendChild(
        renderAction(tool, action, () => {
          if (onAction) {
            onAction(tool, action);
          }
        })
      );
    } else {
      const box = el('div', `${CSS}__switch`);
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.id = renderedId(tool.id);
      input.setAttribute('role', 'switch');
      input.checked = on;
      input.setAttribute('aria-checked', String(on));
      input.setAttribute('aria-label', tool.name);
      // Checkboxes take `change`; the shared mousedown handler calls preventDefault and would stop
      // the switch flipping at all.
      input.addEventListener('change', event => {
        input.setAttribute('aria-checked', String(event.target.checked));
        if (onToggleTool) {
          onToggleTool(tool, event.target.checked);
        }
      });
      box.appendChild(input);
      box.appendChild(el('span', `${CSS}__slider`));
      line.appendChild(box);
    }

    // Last, once there is a switch for it to point at. One function draws this line and one keeps
    // it in step, so a freshly drawn row and a patched one cannot say different things.
    syncHolds(row, line);

    return line;
  }

  /**
   * Draw one support's row into a container, and its settings under it while it is on.
   *
   * Top-level rows and nested rows go through this same function, which is the point: a support
   * inside Read Aloud gets its own switch, its own settings directly beneath it and its own entry
   * in `rows` exactly as a support at the top level does.
   *
   * @param {Object} row - a row from the model
   * @param {Element} into
   */
  function placeRow(row, into) {
    const node = buildRow(row);
    rows.set(row.tool.id, node);
    into.appendChild(node);

    if (!row.on) {
      return;
    }
    const settings = buildSettings(row.tool);
    if (settings) {
      settings.dataset.settingsFor = row.tool.id;
      into.appendChild(settings);
    }
  }

  /**
   * A switched-on support's settings, indented under its own row — and, after them, the supports
   * that live inside it.
   *
   * Putting the dependents in here rather than beside the parent is what makes them appear and
   * disappear with it: the parent going off removes this one block, and everything it holds goes
   * with it in one step, with no second rule to keep in sync.
   */
  function buildSettings(tool) {
    const nodes = renderControls(
      tool,
      control => ({
        value: valueOf ? valueOf(control) : control.default,
        options: optionsFor ? optionsFor(control) : undefined,
        // A radio group reports through the handler of its first member, so it also passes back
        // the option the student actually chose. Everything else reports as itself.
        onChange: (value, chosen) => {
          if (onControlChange) {
            onControlChange(tool, chosen || control, value);
          }
        },
      }),
      { surface: 'popup' }
    );

    const actions = (tool.actions || []).filter(action => (action.surface || 'popup') === 'popup');
    const children = model.childRowsOf(tool.id);
    if (nodes.length === 0 && actions.length === 0 && children.length === 0) {
      return null;
    }

    const wrap = el('div', `${CSS}__settings`);
    wrap.setAttribute('aria-label', `${tool.name} settings`);
    nodes.forEach(node => wrap.appendChild(node));

    if (actions.length) {
      const strip = el('div', `${CSS}__actions`);
      actions.forEach(action =>
        strip.appendChild(
          renderAction(tool, action, () => {
            if (onAction) {
              onAction(tool, action);
            }
          })
        )
      );
      wrap.appendChild(strip);
    }

    if (children.length) {
      // Last, so the tab order reads: the parent's switch, the parent's own settings, then the
      // supports inside it, then whatever comes next at the top level.
      const nested = el('div', `${CSS}__nested`);
      // Announced as a group named after the support that holds it, so a screen reader hears
      // "Read Aloud options" on the way in rather than meeting two unexplained switches. The
      // indent alone says this to the eye and to nothing else.
      nested.setAttribute('role', 'group');
      nested.setAttribute('aria-label', `${tool.name} options`);
      nested.dataset.nestedUnder = tool.id;
      children.forEach(child => placeRow(child, nested));
      wrap.appendChild(nested);
    }

    return wrap;
  }

  /**
   * Bring one support's row into line after it has been switched, without redrawing the view.
   *
   * Redrawing would replace the very control the student just touched: their finger is on it,
   * their focus is in it, and the scroll position moves under them. So the switch stays exactly
   * where it is, and only what follows from the change is patched: the block beneath it appears
   * or disappears, carrying the support's settings and the supports nested inside it together.
   *
   * The row is never rebuilt, only amended: it carries the switch the student is still touching,
   * and replacing it would drop their focus to the top of the popup.
   *
   * @param {string} toolId
   */
  function syncTool(toolId) {
    if (!scroll) {
      return;
    }
    const row = model.allRows().find(entry => entry.tool.id === toolId);
    const node = rows.get(toolId);
    if (!row || !node) {
      return;
    }

    const existing = scroll.querySelector(`[data-settings-for="${toolId}"]`);
    if (row.on && !existing) {
      const settings = buildSettings(row.tool);
      if (settings) {
        settings.dataset.settingsFor = toolId;
        node.after(settings);
      }
    } else if (!row.on && existing) {
      // Everything nested inside goes with the block. Forget those rows first: they are about to
      // leave the document, and a stale entry here would have a later change patch a detached node.
      model
        .allRows()
        .filter(entry => entry.tool.dependsOn === toolId)
        .forEach(entry => rows.delete(entry.tool.id));
      existing.remove();
    }

    // Switched off, the row is now holding supports out of sight and has to say which.
    syncHolds(row, node);
  }

  /** Draw everything. */
  function render() {
    if (!root) {
      return;
    }
    rows.clear();
    root.textContent = '';
    root.appendChild(buildBar());

    const groups = model.liveGroups();
    if (groups.length) {
      root.appendChild(buildJumpStrip(groups));
    }

    scroll = el('div', `${CSS}__scroll`);

    if (!groups.length) {
      scroll.appendChild(el('p', `${CSS}__empty`, model.emptyMessage()));
    }

    groups.forEach(group => {
      const heading = el('h2', `${CSS}__group`, group);
      heading.dataset.group = group;
      scroll.appendChild(heading);

      // Top-level rows only. A support that lives inside another arrives through `placeRow` when
      // that one's settings block is built, so it is never drawn twice and never drawn alone.
      model.rowsInGroup(group).forEach(row => placeRow(row, scroll));
    });

    root.appendChild(scroll);
  }

  return {
    /** Patch one support's row after it has been switched, leaving the rest of the view alone. */
    syncTool,

    /**
     * Draw into a container. The container is emptied first — Flat owns it.
     * @param {Element} container
     */
    mount(container) {
      root = container;
      root.classList.add(`${CSS}`);
      render();
    },

    /** Redraw from the model's current state. */
    refresh: render,

    /** Give the container back. */
    destroy() {
      if (root) {
        root.textContent = '';
        root.classList.remove(`${CSS}`);
        root = null;
        scroll = null;
      }
    },
  };
}
