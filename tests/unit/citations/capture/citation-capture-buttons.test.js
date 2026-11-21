/**
 * @jest-environment jsdom
 *
 * Unit tests for capture/citation-capture-buttons.js.
 */

import { createCaptureButtons } from '../../../../src/features/citations/capture/citation-capture-buttons.js';
import { cleanupLmsHome } from '../../../../src/features/companion/lms-home.js';
import {
  homeOffers,
  homePanel,
  openFromHome,
  panelCard,
  panelTab,
} from '../../companion/lms-home-helpers.js';

function fireClick(el) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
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
    fireClick(btn);
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onCiteSource).toHaveBeenCalledTimes(2);
  });

  test('voice toggle calls onToggleVoice and reflects armed state via aria-pressed', () => {
    const onToggleVoice = jest.fn();
    const api = createCaptureButtons({ onToggleVoice });
    const voiceBtn = api.el.querySelectorAll('button')[1];
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('false');
    fireClick(voiceBtn);
    expect(onToggleVoice).toHaveBeenCalledTimes(1);
    api.setVoiceActive(true);
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('true');
  });

  test('has a polite status line in the bar, empty until there is something to say', () => {
    const { el } = createCaptureButtons();
    const status = el.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
  });

  test('setVoiceStatus() shows and announces what voice capture is doing', () => {
    const api = createCaptureButtons();
    const status = api.el.querySelector('[role="status"]');
    api.setVoiceStatus('Listening. Say "cite this" to save the passage you\'re reading.');
    expect(status.textContent).toBe(
      'Listening. Say "cite this" to save the passage you\'re reading.'
    );
    api.setVoiceStatus('');
    expect(status.textContent).toBe('');
  });

  test('the voice button is described by the status line', () => {
    const { el } = createCaptureButtons();
    const voiceBtn = el.querySelectorAll('button')[1];
    const status = el.querySelector('[role="status"]');
    expect(status.id).toBeTruthy();
    expect(voiceBtn.getAttribute('aria-describedby')).toBe(status.id);
  });

  test('destroy() removes the element and its handlers', () => {
    const onCiteSource = jest.fn();
    const api = createCaptureButtons({ onCiteSource });
    document.body.appendChild(api.el);
    const btn = api.el.querySelector('button');
    api.destroy();
    expect(api.el.parentNode).toBeNull();
    fireClick(btn);
    expect(onCiteSource).not.toHaveBeenCalled();
  });
});

/**
 * On a learning site the bar is not a chip in the tray: it is Citations in the AssisT menu, and
 * opens as a tab of the AssisT panel, like the other learning-site tools.
 */
describe('in the AssisT home', () => {
  afterEach(() => cleanupLmsHome());

  test('puts nothing in the tray: it is Citations in the AssisT menu', async () => {
    const api = createCaptureButtons({ inHome: true });
    expect(document.getElementById('assist-companion-dock')).toBeNull();
    expect(await homeOffers('Citations')).toBe(true);
    expect(api.el.isConnected).toBe(false);
    api.destroy();
  });

  test('Citations opens the bar as a tab of the panel, focused, with its buttons working', async () => {
    const onCiteSource = jest.fn();
    const api = createCaptureButtons({ inHome: true, onCiteSource });
    await openFromHome('Citations');

    expect(homePanel().contains(api.el)).toBe(true);
    expect(panelTab('citations').textContent).toBe('Citations');
    expect(document.activeElement).toBe(panelCard('citations'));
    fireClick(api.el.querySelector('button'));
    expect(onCiteSource).toHaveBeenCalledTimes(1);
    api.destroy();
  });

  test('closing the panel says so, so voice capture can stop, and Citations opens it again', async () => {
    const onHide = jest.fn();
    const api = createCaptureButtons({ inHome: true, onHide });
    await openFromHome('Citations');

    homePanel().querySelector('.assist-companion-card__close').click();
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(api.el.isConnected).toBe(false);

    await openFromHome('Citations');
    expect(homePanel().contains(api.el)).toBe(true);
    api.destroy();
  });

  test('destroy() takes it off the home and closes its tab', async () => {
    const api = createCaptureButtons({ inHome: true });
    await openFromHome('Citations');
    api.destroy();
    expect(document.getElementById('assist-lms-home')).toBeNull();
    expect(api.el.isConnected).toBe(false);
  });
});
