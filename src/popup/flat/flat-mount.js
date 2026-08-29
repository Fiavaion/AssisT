/**
 * Putting the Flat view on top of the popup that is already there.
 *
 * Flat does NOT write settings. Every switch, slider, select and button it draws proxies to the
 * element the accordion popup already owns: it sets that element's value and dispatches the event
 * the existing handler listens for, and the existing handler does the rest — storing the setting,
 * telling the content script, showing or hiding its own options.
 *
 * That is the whole design, and it is deliberate. Read Aloud's own handler does three things when
 * it is switched on, only one of which is a storage write; there are thirty-two `sendCommandToTab`
 * calls in popup.js. A Flat view that wrote settings directly would reimplement all of that, and
 * every one it missed would be a capability that works on one layout and not the other. The
 * "Try the new AssisT" toggle changes look and layout only — so the two faces have to drive the
 * same controls, not merely aim at the same storage.
 *
 * It also means the drift test is load-bearing at runtime: it is what guarantees the element ids
 * Flat reaches for are the ones that exist.
 */

import { createFlatModel } from './flat-model.js';
import { createFlatView } from './flat-view.js';

/** Tell a control's own handler that the student changed it. */
function fire(element, type) {
  element.dispatchEvent(new Event(type, { bubbles: true }));
}

/** Press a button the way `attachInteractiveHandler` listens for. */
function press(element) {
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

/**
 * Drive one checkbox, as if the student had clicked it in the accordion.
 * @param {Document|Element} scope
 * @param {string} id
 * @param {boolean} on
 * @returns {boolean} whether the element was found
 */
export function proxySwitch(scope, id, on) {
  const element = scope.querySelector(`[id="${id}"]`);
  if (!element) {
    return false;
  }
  if (element.checked !== on) {
    element.checked = on;
    fire(element, 'change');
  }
  return true;
}

/**
 * Drive one value control. Ranges are written on `input` and selects on `change`, which is what
 * each handler in popup.js listens for.
 *
 * @param {Document|Element} scope
 * @param {Object} control
 * @param {*} value
 * @returns {boolean} whether the change was delivered
 */
export function proxyControl(scope, control, value) {
  if (control.type === 'chips') {
    // Each chip is its own button that toggles itself, so press only the ones whose state differs
    // from what the student has just asked for.
    const wanted = Array.isArray(value) ? value : [];
    let delivered = false;
    (control.options || []).forEach(option => {
      const chip = scope.querySelector(`[id="${option.id}"]`);
      if (!chip) {
        return;
      }
      if ((chip.getAttribute('aria-pressed') === 'true') !== wanted.includes(option.value)) {
        press(chip);
        delivered = true;
      }
    });
    return delivered;
  }

  if (control.type === 'switch') {
    return proxySwitch(scope, control.id, value === true);
  }

  const element = scope.querySelector(`[id="${control.id}"]`);
  if (!element) {
    return false;
  }

  if (control.type === 'radio') {
    // `control` is the option the student chose — the view passes it back rather than the group's
    // first member — so clicking it is all that is needed, whether the group stores one value or
    // three parallel booleans.
    element.checked = true;
    fire(element, 'change');
    return true;
  }

  const scale = typeof control.scale === 'number' && control.scale > 0 ? control.scale : 1;
  element.value = control.type === 'range' ? String(Number(value) * scale) : String(value);
  fire(element, control.type === 'range' ? 'input' : 'change');
  return true;
}

/**
 * Press the button an action names.
 * @param {Document|Element} scope
 * @param {{id:string}} action
 * @returns {boolean}
 */
export function proxyAction(scope, action) {
  const element = scope.querySelector(`[id="${action.id}"]`);
  if (!element) {
    return false;
  }
  press(element);
  return true;
}

/**
 * Mount Flat over the accordion popup.
 *
 * @param {Object} options
 * @param {Element} options.container - where Flat draws
 * @param {Element} options.controlsRoot - the accordion markup Flat proxies to; hidden while Flat
 *   is up, but present, because its handlers are what actually do the work
 * @param {() => Object} options.getSettings - the popup's live `assist_settings`
 * @param {() => string} [options.getAiMode]
 * @param {(control:Object) => Array} [options.optionsFor]
 * @param {{choices:Array, current:()=>string, set:(value:string)=>void}} [options.theme] - the
 *   popup theme control shown in Flat's bar; omitted, no control is drawn
 * @returns {{refresh:()=>void, destroy:()=>void, model:Object}}
 */
export function mountFlat({
  container,
  controlsRoot,
  getSettings,
  getAiMode,
  optionsFor,
  theme,
} = {}) {
  const read = () => {
    const settings = (getSettings && getSettings()) || {};
    return {
      settings,
      visibility: settings.ui_visibility || {},
      local: { aiMode: getAiMode ? getAiMode() : undefined },
      // The accordion's own checkbox is the state Flat mirrors. Reading it directly means a row
      // can never disagree with the control it stands for — including in the moment just after a
      // handler has run but before it has written storage.
      isOn: tool => {
        if (!tool.toggleId) {
          return undefined;
        }
        const element = controlsRoot.querySelector(`[id="${tool.toggleId}"]`);
        return element ? element.checked : undefined;
      },
    };
  };

  const model = createFlatModel(read());

  /** Re-read settings and redraw. The filter's snapshot survives, by design. */
  const refresh = () => {
    model.update(read());
    view.refresh();
  };

  const view = createFlatView({
    model,
    theme,
    valueOf: control => {
      // The live element is the truest answer while the popup is open — it is what the student
      // last touched, whichever face they touched it on.
      const element = controlsRoot.querySelector(`[id="${control.id}"]`);
      if (!element) {
        return control.default;
      }
      if (control.type === 'switch') {
        return element.checked;
      }
      if (control.type === 'range') {
        const scale = typeof control.scale === 'number' && control.scale > 0 ? control.scale : 1;
        return Number(element.value) / scale;
      }
      if (control.type === 'chips') {
        return (control.options || [])
          .filter(option => {
            const chip = controlsRoot.querySelector(`[id="${option.id}"]`);
            return chip && chip.getAttribute('aria-pressed') === 'true';
          })
          .map(option => option.value);
      }
      if (control.type === 'radio') {
        const chosen =
          (control.group && controlsRoot.querySelector(`input[name="${control.group}"]:checked`)) ||
          null;
        return chosen ? chosen.value : control.default;
      }
      return element.value;
    },
    optionsFor,
    onToggleTool: (tool, on) => {
      if (tool.toggleId) {
        proxySwitch(controlsRoot, tool.toggleId, on);
      }
      // Patch, never redraw: a full render would replace the switch the student is still touching
      // and drop their focus to the top of the popup.
      model.update(read());
      view.syncTool(tool.id);
    },
    onControlChange: (tool, control, value) => {
      proxyControl(controlsRoot, control, value);
    },
    onAction: (tool, action) => {
      proxyAction(controlsRoot, action);
    },
  });

  view.mount(container);

  return { model, refresh, destroy: () => view.destroy() };
}
