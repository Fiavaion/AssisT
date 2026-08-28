/**
 * @jest-environment jsdom
 *
 * The Console panel is a view, not a second implementation of the settings. These tests pin that:
 * it renders the running/idle split, exposes state as words rather than colour alone, and hands
 * every action back to the caller instead of writing storage itself.
 */

import { createConsolePanel } from '../../../../src/popup/console/console-panel.js';

const TOOLS = [
  { id: 'reading', icon: '🔊', name: 'Reading Help', on: true, detail: 'Read Aloud (TTS)' },
  { id: 'writing', icon: '✍️', name: 'Writing Help', on: true, detail: 'Dictation' },
  { id: 'lookup', icon: '📚', name: 'Look Up Words', on: false, detail: '' },
  { id: 'ai-assist', icon: '✨', name: 'AI Assist', on: false, detail: '', canToggleOff: false },
];

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('createConsolePanel()', () => {
  it('offers a way in, not a dead switch, for a section with no master toggle of its own', () => {
    // AI Assist's state is the aiMode key, so a switch here could not turn it off.
    const onOpenSection = jest.fn();
    const panel = createConsolePanel({ onOpenSection });
    document.body.appendChild(panel.el);
    panel.update([
      {
        id: 'ai-assist',
        icon: '✨',
        name: 'AI Assist',
        on: true,
        detail: 'Cloud AI',
        canToggleOff: false,
      },
    ]);

    const row = panel.el.querySelector('.assist-console__row');
    expect(row.querySelector('.assist-console__switch')).toBeNull();
    const open = row.querySelector('.assist-console__open');
    expect(open.getAttribute('aria-label')).toBe('Open AI Assist settings');

    open.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(onOpenSection).toHaveBeenCalledTimes(1);
  });

  it('counts what is on against the visible total', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    expect(panel.el.querySelector('.assist-console__count').textContent).toBe('2 of 4 tools on');
  });

  it('announces the count via a live region so switching a tool off is heard', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    expect(panel.el.querySelector('.assist-console__count').getAttribute('role')).toBe('status');
  });

  it('lists only the running tools, with what each one is doing', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    const rows = panel.el.querySelectorAll('.assist-console__row');
    expect(Array.from(rows).map(r => r.dataset.section)).toEqual(['reading', 'writing']);
    expect(rows[0].querySelector('.assist-console__row-detail').textContent).toBe(
      'Read Aloud (TTS)'
    );
  });

  it('renders a chip for every tool, running or not', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    const chips = panel.el.querySelectorAll('.assist-console__chip');
    expect(chips).toHaveLength(4);
    expect(chips[0].classList.contains('is-on')).toBe(true);
    expect(chips[2].classList.contains('is-on')).toBe(false);
  });

  it('states on/off in the accessible name, never by colour alone', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    const chips = panel.el.querySelectorAll('.assist-console__chip');
    expect(chips[0].getAttribute('aria-label')).toBe('Reading Help settings, currently on');
    expect(chips[2].getAttribute('aria-label')).toBe('Look Up Words settings, currently off');
  });

  it('names each off switch for its own tool', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    const sw = panel.el.querySelector('.assist-console__row .assist-console__switch');
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.getAttribute('aria-label')).toBe('Turn off Reading Help');
  });

  it('hands a chip activation back to the caller instead of acting itself', () => {
    const onOpenSection = jest.fn();
    const panel = createConsolePanel({ onOpenSection });
    document.body.appendChild(panel.el);
    panel.update(TOOLS);

    panel.el
      .querySelectorAll('.assist-console__chip')[2]
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(onOpenSection).toHaveBeenCalledTimes(1);
    expect(onOpenSection.mock.calls[0][0].id).toBe('lookup');
  });

  it('hands a switch-off back to the caller', () => {
    const onToggleOff = jest.fn();
    const panel = createConsolePanel({ onToggleOff });
    document.body.appendChild(panel.el);
    panel.update(TOOLS);

    panel.el
      .querySelector('.assist-console__switch')
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(onToggleOff).toHaveBeenCalledTimes(1);
    expect(onToggleOff.mock.calls[0][0].id).toBe('reading');
  });

  it('says something reassuring rather than "0 running" when nothing is on', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS.map(t => ({ ...t, on: false })));

    expect(panel.el.querySelector('.assist-console__live').hidden).toBe(true);
    expect(panel.el.querySelector('.assist-console__caption').textContent).toBe(
      'Nothing is switched on yet — pick a tool below.'
    );
  });

  it('re-renders cleanly on update rather than accumulating rows', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);
    panel.update(TOOLS);

    expect(panel.el.querySelectorAll('.assist-console__row')).toHaveLength(2);
    expect(panel.el.querySelectorAll('.assist-console__chip')).toHaveLength(4);
  });

  it('draws one bar per tool, lit up to the running count', () => {
    const panel = createConsolePanel();
    panel.update(TOOLS);

    const bars = panel.el.querySelectorAll('.assist-console__bars i');
    expect(bars).toHaveLength(4);
    expect(Array.from(bars).filter(b => b.classList.contains('is-lit'))).toHaveLength(2);
    expect(panel.el.querySelector('.assist-console__bars').getAttribute('aria-hidden')).toBe(
      'true'
    );
  });

  it('survives an empty tool list', () => {
    const panel = createConsolePanel();
    panel.update([]);

    expect(panel.el.querySelector('.assist-console__count').textContent).toBe(
      'No tools available on this page'
    );
  });

  it('detaches its handlers on destroy', () => {
    const onOpenSection = jest.fn();
    const panel = createConsolePanel({ onOpenSection });
    document.body.appendChild(panel.el);
    panel.update(TOOLS);

    const chip = panel.el.querySelector('.assist-console__chip');
    panel.destroy();
    chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

    expect(onOpenSection).not.toHaveBeenCalled();
  });
});
