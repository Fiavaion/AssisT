/**
 * Console panel — the new-experience popup home screen.
 *
 * Renders the "what's running" readout above the existing accordion sections: a count, a list of
 * every running tool with its own off switch, and a chip grid of everything else.
 *
 * Deliberately thin. It owns NO feature logic:
 *   - switching a running tool off clicks that section's own master checkboxes, so every existing
 *     change handler in popup.js fires exactly as if the student had opened the panel and done it
 *     by hand. No parallel write path, nothing to keep in sync.
 *   - a chip opens the matching accordion section, which stays the settings surface.
 *
 * That is what makes this safe to land on an 11k-line popup: the Console is a view over state that
 * already exists, not a second implementation of it.
 */

import { attachAccessibleHandler } from '../../utils/event-handlers.js';
import { partitionTools } from './active-tools.js';

/**
 * Create the Console panel.
 *
 * @param {Object} [options]
 * @param {Function} [options.onOpenSection] - called with a tool entry when a chip is activated
 * @param {Function} [options.onToggleOff]   - called with a tool entry when its switch is turned off
 * @returns {{el: HTMLElement, update: Function, destroy: Function}}
 */
export function createConsolePanel({ onOpenSection, onToggleOff } = {}) {
  const cleanups = [];

  const el = document.createElement('div');
  el.className = 'assist-console';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Tools running now');

  // ── Meter ────────────────────────────────────────────────────────────────
  const meter = document.createElement('div');
  meter.className = 'assist-console__meter';

  const count = document.createElement('p');
  // role=status so a screen reader hears the count change when a tool is switched off from here.
  count.className = 'assist-console__count';
  count.setAttribute('role', 'status');

  const caption = document.createElement('p');
  caption.className = 'assist-console__caption';
  caption.textContent = 'Supporting you on this page';

  const bars = document.createElement('div');
  bars.className = 'assist-console__bars';
  bars.setAttribute('aria-hidden', 'true'); // decorative — the count above carries the meaning

  meter.append(count, caption, bars);

  // ── Running list ─────────────────────────────────────────────────────────
  const runningHeading = document.createElement('p');
  runningHeading.className = 'assist-console__lede';
  runningHeading.textContent = 'Running now';

  const runningList = document.createElement('ul');
  runningList.className = 'assist-console__live';

  // ── All-tools grid ───────────────────────────────────────────────────────
  const allHeading = document.createElement('p');
  allHeading.className = 'assist-console__lede';
  allHeading.textContent = 'All tools';

  const grid = document.createElement('div');
  grid.className = 'assist-console__grid';

  el.append(meter, runningHeading, runningList, allHeading, grid);

  /**
   * Build one row in the running list: name, what it's doing, and an off switch.
   * @param {Object} tool
   * @returns {HTMLLIElement}
   */
  function buildRunningRow(tool) {
    const li = document.createElement('li');
    li.className = 'assist-console__row';
    li.dataset.section = tool.id;

    const icon = document.createElement('span');
    icon.className = 'assist-console__row-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = tool.icon;

    const text = document.createElement('span');
    text.className = 'assist-console__row-text';

    const name = document.createElement('span');
    name.className = 'assist-console__row-name';
    name.textContent = tool.name;
    text.appendChild(name);

    if (tool.detail) {
      const detail = document.createElement('span');
      detail.className = 'assist-console__row-detail';
      detail.textContent = tool.detail;
      text.appendChild(detail);
    }

    // A section with no master switch of its own (AI Assist, whose state is the aiMode key) gets a
    // way IN rather than a switch that would silently do nothing.
    const action = document.createElement('button');
    action.type = 'button';

    if (tool.canToggleOff === false) {
      action.className = 'assist-console__open';
      action.textContent = 'Settings';
      action.setAttribute('aria-label', `Open ${tool.name} settings`);
      cleanups.push(
        attachAccessibleHandler(action, `Console open ${tool.id}`, () => {
          if (typeof onOpenSection === 'function') {
            onOpenSection(tool);
          }
        })
      );
    } else {
      action.className = 'assist-console__switch';
      action.setAttribute('role', 'switch');
      action.setAttribute('aria-checked', 'true');
      // Named for the tool so a screen reader user knows WHICH switch this is.
      action.setAttribute('aria-label', `Turn off ${tool.name}`);
      cleanups.push(
        attachAccessibleHandler(action, `Console off ${tool.id}`, () => {
          if (typeof onToggleOff === 'function') {
            onToggleOff(tool);
          }
        })
      );
    }

    li.append(icon, text, action);
    return li;
  }

  /**
   * Build one chip in the all-tools grid.
   * @param {Object} tool
   * @returns {HTMLButtonElement}
   */
  function buildChip(tool) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `assist-console__chip${tool.on ? ' is-on' : ''}`;
    chip.dataset.section = tool.id;
    // State reaches assistive tech as words, never as colour alone (SC 1.4.1).
    chip.setAttribute('aria-label', `${tool.name} settings, currently ${tool.on ? 'on' : 'off'}`);

    const icon = document.createElement('span');
    icon.className = 'assist-console__chip-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = tool.icon;

    const label = document.createElement('span');
    label.className = 'assist-console__chip-name';
    label.textContent = tool.name;

    chip.append(icon, label);

    cleanups.push(
      attachAccessibleHandler(chip, `Console open ${tool.id}`, () => {
        if (typeof onOpenSection === 'function') {
          onOpenSection(tool);
        }
      })
    );

    return chip;
  }

  /**
   * Re-render from a fresh tool list.
   * @param {Array} tools - from readActiveTools()
   */
  function update(tools) {
    const { running, onCount, total } = partitionTools(tools);

    count.textContent = total
      ? `${onCount} of ${total} tools on`
      : 'No tools available on this page';

    bars.textContent = '';
    for (let i = 0; i < total; i += 1) {
      const bar = document.createElement('i');
      bar.className = i < onCount ? 'is-lit' : '';
      bars.appendChild(bar);
    }

    runningList.textContent = '';
    if (running.length) {
      running.forEach(tool => runningList.appendChild(buildRunningRow(tool)));
      runningHeading.hidden = false;
      runningList.hidden = false;
      caption.textContent = 'Supporting you on this page';
    } else {
      runningHeading.hidden = true;
      runningList.hidden = true;
      caption.textContent = 'Nothing is switched on yet — pick a tool below.';
    }

    grid.textContent = '';
    (Array.isArray(tools) ? tools : []).forEach(tool => grid.appendChild(buildChip(tool)));
  }

  /** Release every handler this panel attached. */
  function destroy() {
    cleanups.forEach(fn => {
      if (typeof fn === 'function') {
        fn();
      }
    });
    cleanups.length = 0;
  }

  return { el, update, destroy };
}
