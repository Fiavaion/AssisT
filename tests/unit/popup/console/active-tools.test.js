/**
 * @jest-environment jsdom
 *
 * The Console reads live toggle state out of the popup's own DOM. These tests pin the two
 * structural rules that makes safe — sub-options inside `.options-container` are knobs, not
 * features — plus the AI Assist special case, whose state is the top-level `aiMode` key rather
 * than a checkbox.
 */

import {
  AI_SECTION_ID,
  featureToggles,
  partitionTools,
  readActiveTools,
  readSection,
  stripLeadingIcon,
  toggleLabel,
} from '../../../../src/popup/console/active-tools.js';

/** Build a section shaped exactly like popup.html's accordion markup. */
function section({ id, icon, name, features = [], subOptions = [], hidden = false }) {
  const el = document.createElement('div');
  el.className = 'accordion-section';
  el.dataset.section = id;
  if (hidden) {
    el.classList.add('hidden');
  }

  const header = document.createElement('div');
  header.className = 'accordion-header';
  header.innerHTML = `<span class="accordion-title"><span class="accordion-icon-left">${icon}</span> ${name}</span>`;
  el.appendChild(header);

  const content = document.createElement('div');
  content.className = 'accordion-content';

  const toggle = (f, into) => {
    const label = document.createElement('label');
    label.setAttribute('for', f.id);
    label.className = 'toggle-label';
    const span = document.createElement('span');
    span.className = 'label-text';
    span.textContent = f.label;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = f.id;
    input.setAttribute('role', 'switch');
    input.checked = Boolean(f.checked);
    label.append(span, input);
    into.appendChild(label);
  };

  features.forEach(f => toggle(f, content));

  if (subOptions.length) {
    const opts = document.createElement('div');
    opts.className = 'options-container';
    subOptions.forEach(f => toggle(f, opts));
    content.appendChild(opts);
  }

  el.appendChild(content);
  document.body.appendChild(el);
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('stripLeadingIcon', () => {
  it('removes a leading emoji but keeps the words', () => {
    expect(stripLeadingIcon('🔊 Read Aloud (TTS)')).toBe('Read Aloud (TTS)');
  });

  it('keeps a label that opens with a bracket', () => {
    expect(stripLeadingIcon('(beta) Dictation')).toBe('(beta) Dictation');
  });

  it('survives empty and nullish input', () => {
    expect(stripLeadingIcon('')).toBe('');
    expect(stripLeadingIcon(null)).toBe('');
  });
});

describe('featureToggles', () => {
  it('counts master switches but never sub-options inside an options-container', () => {
    const el = section({
      id: 'pointer-zoom',
      icon: '🔍',
      name: 'Pointer & Zoom',
      features: [{ id: 'magnifying-lens-enabled', label: 'Magnifying lens' }],
      subOptions: [{ id: 'magnifying-lens-offset-enabled', label: 'Lens offset' }],
    });

    const ids = featureToggles(el).map(cb => cb.id);
    expect(ids).toEqual(['magnifying-lens-enabled']);
  });

  it('returns nothing for a missing element', () => {
    expect(featureToggles(null)).toEqual([]);
  });
});

describe('toggleLabel', () => {
  it('reads the label text belonging to the checkbox', () => {
    const el = section({
      id: 'reading',
      icon: '🔊',
      name: 'Reading Help',
      features: [{ id: 'tts-enabled', label: '🔊 Read Aloud (TTS)', checked: true }],
    });
    const cb = el.querySelector('#tts-enabled');
    expect(toggleLabel(cb)).toBe('Read Aloud (TTS)');
  });
});

describe('readSection', () => {
  it('reports a section as on when any feature switch is on, and names what is on', () => {
    const el = section({
      id: 'reading',
      icon: '🔊',
      name: 'Reading Help',
      features: [
        { id: 'tts-enabled', label: '🔊 Read Aloud (TTS)', checked: true },
        { id: 'ocr-enabled', label: '📷 Scan Text (OCR)', checked: false },
        { id: 'dyslexia-mode-enabled', label: '📖 Dyslexia Mode', checked: true },
      ],
    });

    expect(readSection(el)).toMatchObject({
      id: 'reading',
      icon: '🔊',
      name: 'Reading Help',
      on: true,
      detail: 'Read Aloud (TTS) · Dyslexia Mode',
    });
  });

  it('reports a section as off when every feature switch is off', () => {
    const el = section({
      id: 'productivity',
      icon: '⏱️',
      name: 'Productivity',
      features: [{ id: 'pomodoro-enabled', label: '⏱️ Pomodoro Timer' }],
    });

    expect(readSection(el)).toMatchObject({ on: false, detail: '' });
  });

  it('does NOT count a sub-option as switching the section on', () => {
    // The regression this guards: "Magnifying lens offset" on with the lens itself off must
    // never make the Console claim Pointer & Zoom is running.
    const el = section({
      id: 'pointer-zoom',
      icon: '🔍',
      name: 'Pointer & Zoom',
      features: [{ id: 'magnifying-lens-enabled', label: 'Magnifying lens', checked: false }],
      subOptions: [{ id: 'magnifying-lens-offset-enabled', label: 'Lens offset', checked: true }],
    });

    expect(readSection(el).on).toBe(false);
  });

  it('skips a section the student has hidden via ui_visibility', () => {
    const el = section({
      id: 'school',
      icon: '🎓',
      name: 'School Tools',
      hidden: true,
      features: [{ id: 'citation-enabled', label: 'Citations', checked: true }],
    });

    expect(readSection(el)).toBeNull();
  });

  describe(`the ${AI_SECTION_ID} section (state lives in aiMode, not a checkbox)`, () => {
    const build = () => section({ id: AI_SECTION_ID, icon: '✨', name: 'AI Assist' });

    it('is on and names the mode when aiMode is a real mode', () => {
      expect(readSection(build(), { aiMode: 'local' })).toMatchObject({
        on: true,
        detail: 'Local AI (Ollama)',
      });
    });

    it('is off when aiMode is off', () => {
      expect(readSection(build(), { aiMode: 'off' })).toMatchObject({ on: false, detail: '' });
    });

    it('is off when aiMode has never been set', () => {
      expect(readSection(build(), {}).on).toBe(false);
    });

    it('falls back to a generic label for an unrecognised mode', () => {
      expect(readSection(build(), { aiMode: 'something-new' })).toMatchObject({
        on: true,
        detail: 'AI on',
      });
    });
  });
});

describe('readActiveTools', () => {
  it('reads every visible section in popup order', () => {
    section({
      id: 'reading',
      icon: '🔊',
      name: 'Reading Help',
      features: [{ id: 'tts-enabled', label: 'Read Aloud', checked: true }],
    });
    section({
      id: 'writing',
      icon: '✍️',
      name: 'Writing Help',
      features: [{ id: 'stt-enabled', label: 'Dictation' }],
    });
    section({ id: AI_SECTION_ID, icon: '✨', name: 'AI Assist' });

    const tools = readActiveTools(document.body, { aiMode: 'off' });
    expect(tools.map(t => t.id)).toEqual(['reading', 'writing', AI_SECTION_ID]);
    expect(tools.map(t => t.on)).toEqual([true, false, false]);
  });

  it('returns an empty list rather than throwing when there is no root', () => {
    expect(readActiveTools(null)).toEqual([]);
  });
});

describe('partitionTools', () => {
  it('splits running from idle and counts against the visible total', () => {
    const result = partitionTools([
      { id: 'a', on: true },
      { id: 'b', on: false },
      { id: 'c', on: true },
    ]);

    expect(result.running.map(t => t.id)).toEqual(['a', 'c']);
    expect(result.idle.map(t => t.id)).toEqual(['b']);
    expect(result.onCount).toBe(2);
    expect(result.total).toBe(3);
  });

  it('handles a non-list safely', () => {
    expect(partitionTools(undefined)).toMatchObject({ onCount: 0, total: 0 });
  });
});
