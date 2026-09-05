/**
 * @jest-environment jsdom
 *
 * AI panel.
 *
 * The three things worth grading: with no provider configured the panel is honest and inert (ADR
 * 0001 — every capability works with AI off, and AI degrades to a message); a generated tree is one
 * undo step, not forty; and nothing a model says reaches the map without being cleaned and capped
 * first, or without the student ticking it.
 */

import { mountAiPanel, normaliseTree } from '../../../../src/pages/mind-map/ai-panel.js';
import { createSelectionStub, activate, makeHistory, press } from './pane-fixtures.js';

jest.mock('../../../../src/features/shared/ai-feature-client.js', () => ({
  getAIMode: jest.fn(),
  checkAIAvailable: jest.fn(),
  generateWithAI: jest.fn(),
  getUnavailableStatusMessage: availability => `⚠️ ${availability.reason}`,
  extractJsonObject: jest.requireActual('../../../../src/features/shared/ai-feature-client.js')
    .extractJsonObject,
}));

import {
  checkAIAvailable,
  generateWithAI,
  getAIMode,
} from '../../../../src/features/shared/ai-feature-client.js';

const READY_MODE = { aiMode: 'cloud', isOff: false, displayLabel: 'anthropic: haiku-4.5' };
const OFF_MODE = { aiMode: 'off', isOff: true, displayLabel: 'AI Off' };

const available = { available: true, reason: '' };
const unavailable = {
  available: false,
  reason: 'AI is disabled. Enable it in AI Settings.',
  needsWebLLMInit: false,
};

/** Let the mount's status read and any in-flight request settle. */
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('ai panel', () => {
  let host;
  let history;
  let selection;
  let announce;
  let panel;
  let ids;

  const find = selector => host.querySelector(selector);
  const action = name => host.querySelector(`[data-action="${name}"]`);
  const openPanel = async () => {
    activate(find('.mm-ai__button'));
    await settle();
  };

  const mount = (extra = {}) => {
    ids = 0;
    panel = mountAiPanel(host, {
      history,
      selection,
      announce,
      newId: () => `gen${(ids += 1)}`,
      ...extra,
    });
  };

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    history = makeHistory();
    selection = createSelectionStub('arg');
    announce = jest.fn();
    getAIMode.mockResolvedValue(READY_MODE);
    checkAIAvailable.mockResolvedValue(available);
    generateWithAI.mockResolvedValue({ text: '', json: null });
  });

  afterEach(() => {
    panel?.destroy();
    host.remove();
  });

  describe('with no provider configured', () => {
    beforeEach(async () => {
      getAIMode.mockResolvedValue(OFF_MODE);
      checkAIAvailable.mockResolvedValue(unavailable);
      mount();
      await openPanel();
    });

    it('says why in words, not by colour alone', () => {
      expect(find('.mm-ai__status').textContent).toContain('AI is disabled');
    });

    it('disables every action', () => {
      for (const name of ['build-paste', 'suggest', 'explain', 'questions']) {
        expect(action(name).disabled).toBe(true);
      }
    });

    it('offers a way into AI setup', () => {
      const setup = find('.mm-ai__setup');
      expect(setup.hidden).toBe(false);
      activate(setup);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ action: 'OPEN_AI_SETUP' });
    });

    it('leaves the map alone', () => {
      expect(history.canUndo()).toBe(false);
    });
  });

  describe('the popover', () => {
    beforeEach(() => mount());

    it('opens from a pointer as well as from the keyboard', () => {
      press(find('.mm-ai__button'));
      expect(find('.mm-ai__panel').hidden).toBe(false);
    });

    it('says whether it is open, so the page can hold Alt+R back while it is', async () => {
      expect(panel.isOpen()).toBe(false);
      await openPanel();
      expect(panel.isOpen()).toBe(true);
      find('.mm-ai__panel').dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      expect(panel.isOpen()).toBe(false);
    });

    it('starts closed, with the button saying so', () => {
      expect(find('.mm-ai__panel').hidden).toBe(true);
      expect(find('.mm-ai__button').getAttribute('aria-expanded')).toBe('false');
    });

    it('opens as a dialog and takes focus', async () => {
      await openPanel();
      const dialog = find('.mm-ai__panel');
      expect(dialog.hidden).toBe(false);
      expect(dialog.getAttribute('role')).toBe('dialog');
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('closes on Escape and gives focus back to the button', async () => {
      await openPanel();
      find('.mm-ai__panel').dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      expect(find('.mm-ai__panel').hidden).toBe(true);
      expect(document.activeElement).toBe(find('.mm-ai__button'));
    });

    it('keeps Tab inside the dialog', async () => {
      await openPanel();
      const dialog = find('.mm-ai__panel');
      const stops = [...dialog.querySelectorAll('button, input, textarea')].filter(
        element => !element.disabled && !element.closest('[hidden]')
      );
      stops[stops.length - 1].focus();
      const event = new window.KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(stops[0]);
    });
  });

  describe('building a map', () => {
    it('offers the page button only when the map came from a page', async () => {
      mount();
      await openPanel();
      expect(action('build-page').hidden).toBe(true);
      panel.destroy();

      host.replaceChildren();
      mount({ mapSource: { url: 'https://example.org/a', title: 'A', text: 'Some page text' } });
      await openPanel();
      expect(action('build-page').hidden).toBe(false);
    });

    it('adds a whole generated tree as ONE undo step', async () => {
      generateWithAI.mockResolvedValue({
        text: '',
        json: {
          title: 'Photosynthesis',
          children: [
            { text: 'Light stage', children: [{ text: 'Chlorophyll' }, { text: 'Water split' }] },
            { text: 'Dark stage', children: [] },
          ],
        },
      });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'Notes about photosynthesis';
      activate(action('build-paste'));
      await settle();

      const map = history.current();
      const texts = Object.values(map.nodes).map(node => node.text);
      expect(texts).toEqual(expect.arrayContaining(['Light stage', 'Chlorophyll', 'Dark stage']));

      history.undo();
      expect(Object.values(history.current().nodes).map(node => node.text)).not.toContain(
        'Light stage'
      );
      expect(history.canUndo()).toBe(false);
    });

    it('asks for JSON only and for the source language', async () => {
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'Some notes';
      activate(action('build-paste'));
      await settle();

      const [prompt, , options] = generateWithAI.mock.calls[0];
      expect(prompt).toMatch(/JSON only/i);
      expect(prompt).toMatch(/same language/i);
      expect(options).toMatchObject({ format: 'json', feature: 'mindMap' });
    });

    it('keeps existing children unless the student asks for a replacement', async () => {
      generateWithAI.mockResolvedValue({ text: '', json: { children: [{ text: 'Fresh' }] } });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'text';
      const replace = find('.mm-ai__replace');
      expect(replace.checked).toBe(false);
      activate(action('build-paste'));
      await settle();
      expect(history.current().nodes.arg.children).toContain('ev');

      replace.checked = true;
      find('.mm-ai__paste').value = 'text again';
      activate(action('build-paste'));
      await settle();
      const children = history.current().nodes.arg.children.map(id => history.current().nodes[id]);
      expect(children.map(node => node.text)).toEqual(['Fresh']);
    });

    it('strips control characters and caps node text', async () => {
      generateWithAI.mockResolvedValue({
        text: '',
        json: { children: [{ text: `Bad\u0000text\u001b ${'x'.repeat(400)}` }] },
      });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'text';
      activate(action('build-paste'));
      await settle();

      const added = history.current().nodes.arg.children.map(id => history.current().nodes[id]);
      const generated = added.find(node => node.text.startsWith('Bad'));
        expect(generated.text).not.toMatch(/[\u0000-\u001f\u007f]/);
      expect(generated.text.length).toBeLessThanOrEqual(120);
    });

    it('refuses to grow the map past the node cap', async () => {
      const children = Array.from({ length: 400 }, (_, at) => ({ text: `Node ${at}` }));
      generateWithAI.mockResolvedValue({ text: '', json: { children } });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'text';
      activate(action('build-paste'));
      await settle();
      // Two children were already there; the generation itself is capped at 200.
      expect(history.current().nodes.arg.children.length).toBe(202);
    });

    it('reads a fenced JSON reply when the provider hands back plain text', async () => {
      generateWithAI.mockResolvedValue({
        text: '```json\n{"children":[{"text":"From text"}]}\n```',
        json: null,
      });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'text';
      activate(action('build-paste'));
      await settle();
      const texts = history.current().nodes.arg.children.map(id => history.current().nodes[id].text);
      expect(texts).toContain('From text');
    });

    it('says so, and changes nothing, when the reply makes no sense', async () => {
      generateWithAI.mockResolvedValue({ text: 'sorry, no', json: null });
      mount();
      await openPanel();
      find('.mm-ai__paste').value = 'text';
      activate(action('build-paste'));
      await settle();
      expect(history.canUndo()).toBe(false);
      expect(announce).toHaveBeenCalledWith(expect.stringMatching(/could not/i));
    });
  });

  describe('suggesting sub-points', () => {
    beforeEach(async () => {
      generateWithAI.mockResolvedValue({
        text: '',
        json: { children: [{ text: 'Evidence base' }, { text: 'Counter-argument' }] },
      });
      mount();
      await openPanel();
      activate(action('suggest'));
      await settle();
    });

    it('never inserts a suggestion on its own', () => {
      expect(history.canUndo()).toBe(false);
      expect(host.querySelectorAll('.mm-ai__suggestion').length).toBe(2);
    });

    it('adds only what the student ticked', () => {
      const boxes = [...host.querySelectorAll('.mm-ai__suggestion input')];
      boxes[0].checked = true;
      boxes[1].checked = false;
      activate(host.querySelector('[data-action="add-selected"]'));

      const texts = history.current().nodes.arg.children.map(id => history.current().nodes[id].text);
      expect(texts).toContain('Evidence base');
      expect(texts).not.toContain('Counter-argument');
    });

    it('tells the model what is already there so it does not repeat it', () => {
      const [prompt] = generateWithAI.mock.calls[0];
      expect(prompt).toContain('Evidence');
      expect(prompt).toContain('Essay plan > Argument');
    });
  });

  describe('explaining a node', () => {
    beforeEach(async () => {
      generateWithAI.mockResolvedValue({
        text: '',
        json: { explanation: 'An argument is the claim your essay defends.' },
      });
      mount();
      await openPanel();
    });

    it('previews before it writes anything', async () => {
      activate(action('explain'));
      await settle();
      expect(find('.mm-ai__preview').textContent).toContain('the claim your essay defends');
      expect(history.canUndo()).toBe(false);
    });

    it('appends to the notes already there rather than replacing them', async () => {
      history.apply('setNotes', { id: 'arg', notes: 'My own note' });
      activate(action('explain'));
      await settle();
      activate(host.querySelector('[data-action="confirm-explain"]'));

      const notes = history.current().nodes.arg.notes;
      expect(notes.startsWith('My own note')).toBe(true);
      expect(notes).toContain('the claim your essay defends');
    });
  });

  describe('turning a branch into questions', () => {
    it('hands the questions to whoever asked for them and stores none', async () => {
      generateWithAI.mockResolvedValue({
        text: '',
        json: {
          questions: [
            { question: 'What is an argument?', answer: 'The claim you defend.' },
            { question: 'Name one piece of evidence.', answer: 'A cited study.' },
          ],
        },
      });
      const onQuestions = jest.fn();
      mount({ onQuestions });
      await openPanel();
      activate(action('questions'));
      await settle();

      expect(onQuestions).toHaveBeenCalledWith([
        { question: 'What is an argument?', answer: 'The claim you defend.' },
        { question: 'Name one piece of evidence.', answer: 'A cited study.' },
      ]);
      expect(history.canUndo()).toBe(false);
    });
  });

  describe('while a request is running', () => {
    it('shows a busy state and drops the answer when cancelled', async () => {
      let release;
      generateWithAI.mockImplementation(
        () =>
          new Promise(resolve => {
            release = () => resolve({ text: '', json: { children: [{ text: 'Too late' }] } });
          })
      );
      mount();
      await openPanel();
      activate(action('suggest'));
      await settle();
      expect(find('.mm-ai__busy').hidden).toBe(false);

      activate(host.querySelector('[data-action="cancel"]'));
      expect(find('.mm-ai__busy').hidden).toBe(true);

      release();
      await settle();
      expect(host.querySelectorAll('.mm-ai__suggestion').length).toBe(0);
      expect(history.canUndo()).toBe(false);
    });

    it('announces a failure instead of throwing', async () => {
      generateWithAI.mockRejectedValue(new Error('the model refused'));
      mount();
      await openPanel();
      activate(action('suggest'));
      await settle();
      expect(find('.mm-ai__busy').hidden).toBe(true);
      expect(announce).toHaveBeenCalledWith(expect.stringContaining('the model refused'));
    });

    // Disabling the button a student is standing on drops focus to `<body>`, which is outside the
    // panel and outside its focus trap: the press appears to do nothing and the next Tab starts
    // again at the top of the page.
    it('keeps focus inside the panel when the action that started it goes dead', async () => {
      generateWithAI.mockImplementation(() => new Promise(() => {}));
      mount();
      await openPanel();
      activate(action('suggest'));
      await settle();

      expect(action('suggest').disabled).toBe(true);
      expect(document.activeElement).toBe(host.querySelector('[data-action="cancel"]'));
    });

    it('gives focus back to the action it came from when the request ends', async () => {
      generateWithAI.mockImplementation(() => new Promise(() => {}));
      mount();
      await openPanel();
      activate(action('explain'));
      await settle();

      activate(host.querySelector('[data-action="cancel"]'));
      expect(document.activeElement).toBe(action('explain'));
    });
  });
});

/**
 * `normaliseTree` is the only thing standing between a model's reply and the student's map, so it
 * is graded on its own rather than through a mounted panel: control characters, empty nodes, the
 * depth ceiling and the node budget are each a way a reply could otherwise wreck a map.
 */
describe('normaliseTree', () => {
  it('keeps the text and the nesting a well-behaved reply gives it', () => {
    expect(
      normaliseTree([{ text: 'Causes', children: [{ text: 'Drought' }] }, { text: 'Effects' }])
    ).toEqual([
      { text: 'Causes', children: [{ text: 'Drought', children: [] }] },
      { text: 'Effects', children: [] },
    ]);
  });

  it('is empty for anything that is not an array', () => {
    for (const raw of [null, undefined, 'Causes', 42, { text: 'Causes' }]) {
      expect(normaliseTree(raw)).toEqual([]);
    }
  });

  it('drops a node with no text rather than adding a blank one, and keeps its siblings', () => {
    expect(normaliseTree([{ text: '   ' }, { text: 'Kept' }, { text: null }, {}])).toEqual([
      { text: 'Kept', children: [] },
    ]);
  });

  it('strips the control characters that would break an ARIA label or a Markdown export', () => {
    const raw = ['Two', String.fromCharCode(0), String.fromCharCode(9), 'lines' + String.fromCharCode(10) + 'here  '].join('');
    expect(normaliseTree([{ text: raw }])[0].text).toBe('Two lines here');
  });

  it('caps a single node at 120 characters', () => {
    expect(normaliseTree([{ text: 'x'.repeat(500) }])[0].text).toHaveLength(120);
  });

  it('stops at three levels, however deep the reply nests', () => {
    const deep = { text: 'L1', children: [{ text: 'L2', children: [{ text: 'L3', children: [{ text: 'L4' }] }] }] };
    const tree = normaliseTree([deep]);
    expect(tree[0].children[0].children[0].text).toBe('L3');
    expect(tree[0].children[0].children[0].children).toEqual([]);
  });

  it('never adds more than 200 nodes, whatever the reply asks for', () => {
    const flat = Array.from({ length: 500 }, (unused, index) => ({ text: `Node ${index}` }));
    expect(normaliseTree(flat)).toHaveLength(200);
  });

  it('spends the budget across the whole tree, not per level', () => {
    const wide = Array.from({ length: 150 }, (unused, index) => ({
      text: `Branch ${index}`,
      children: [{ text: 'Child' }],
    }));
    const count = tree =>
      tree.reduce((total, node) => total + 1 + count(node.children), 0);
    expect(count(normaliseTree(wide))).toBe(200);
  });
});
