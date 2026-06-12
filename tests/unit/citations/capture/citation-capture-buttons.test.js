/**
 * @jest-environment jsdom
 *
 * Unit tests for capture/citation-capture-buttons.js.
 */

import { createCaptureButtons } from '../../../../src/features/citations/capture/citation-capture-buttons.js';

function fireMousedown(el) {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

describe('createCaptureButtons()', () => {
  test('renders a labelled group with the cite + voice buttons', () => {
    const { el } = createCaptureButtons();
    expect(el.getAttribute('role')).toBe('group');
    expect(el.getAttribute('aria-label')).toBeTruthy();
    const labels = [...el.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toEqual(['Cite this source', 'Voice capture']);
  });

  test('"Cite this source" calls onCiteSource (mouse + keyboard)', () => {
    const onCiteSource = jest.fn();
    const { el } = createCaptureButtons({ onCiteSource });
    const btn = el.querySelector('button');
    fireMousedown(btn);
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onCiteSource).toHaveBeenCalledTimes(2);
  });

  test('voice toggle calls onToggleVoice and reflects armed state via aria-pressed', () => {
    const onToggleVoice = jest.fn();
    const api = createCaptureButtons({ onToggleVoice });
    const voiceBtn = api.el.querySelectorAll('button')[1];
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('false');
    fireMousedown(voiceBtn);
    expect(onToggleVoice).toHaveBeenCalledTimes(1);
    api.setVoiceActive(true);
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('true');
  });

  test('destroy() removes the element and its handlers', () => {
    const onCiteSource = jest.fn();
    const api = createCaptureButtons({ onCiteSource });
    document.body.appendChild(api.el);
    const btn = api.el.querySelector('button');
    api.destroy();
    expect(api.el.parentNode).toBeNull();
    fireMousedown(btn);
    expect(onCiteSource).not.toHaveBeenCalled();
  });
});
