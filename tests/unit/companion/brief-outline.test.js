/**
 * @jest-environment jsdom
 *
 * Unit tests for brief-outline.js: the no-AI outline and the card section. The fuller outline's
 * prompt and the filter on its answer are covered in companion-prompts.test.js.
 */

const {
  outlineFromDetail,
  renderOutlineSection,
} = require('../../../src/features/companion/brief-outline.js');

const criterion = (title, detail = '', points = null) => ({ id: title, title, detail, points });
const detailOf = (over = {}) => ({
  title: 'Essay one',
  brief: [],
  criteria: [],
  ...over,
});

describe('outlineFromDetail', () => {
  test('one heading per criterion between Introduction and Conclusion', () => {
    const text = outlineFromDetail(
      detailOf({
        criteria: [
          criterion('Argument', 'A clear claim, supported.', 40),
          criterion('Referencing'),
        ],
      })
    );
    const lines = text.split('\n');
    expect(lines[0]).toBe('Introduction');
    expect(lines).toContain('Argument');
    expect(lines).toContain('- A clear claim, supported.');
    expect(lines).toContain('Referencing');
    expect(lines[lines.length - 2]).toBe('Conclusion');
    expect(text.indexOf('Argument')).toBeLessThan(text.indexOf('Referencing'));
    expect(text.indexOf('Referencing')).toBeLessThan(text.indexOf('Conclusion'));
  });

  test('a criterion without detail still gets a prompt line', () => {
    const text = outlineFromDetail(detailOf({ criteria: [criterion('Referencing')] }));
    expect(text).toMatch(/Referencing\n- \S/);
  });

  test('a criterion without a title is named by position', () => {
    expect(outlineFromDetail(detailOf({ criteria: [criterion('')] }))).toContain('Part 1');
  });

  test('without criteria, headings come from the brief paragraphs', () => {
    const text = outlineFromDetail(
      detailOf({
        brief: [
          'Discuss the causes of the war. Use two sources.',
          'Explain what changed afterwards.',
        ],
      })
    );
    expect(text.startsWith('Introduction')).toBe(true);
    expect(text).toContain('Main point 1');
    expect(text).toContain('- Discuss the causes of the war.');
    expect(text).not.toContain('Use two sources');
    expect(text).toContain('Main point 2');
    expect(text).toContain('- Explain what changed afterwards.');
    expect(text).toContain('Conclusion');
  });

  test('at most four main points, and long sentences are shortened', () => {
    const brief = Array.from({ length: 7 }, (_, i) => `Point ${i} ${'word '.repeat(60)}`);
    const text = outlineFromDetail(detailOf({ brief }));
    expect(text).toContain('Main point 4');
    expect(text).not.toContain('Main point 5');
    for (const line of text.split('\n')) {
      expect(line.length).toBeLessThanOrEqual(140);
    }
  });

  describe('a brief with its own section headings', () => {
    const witness = [
      'TASK',
      "You have been assigned a piece of audio, featuring a recording from the pool of 'Your Witness' stories and you are asked to create a visual accompaniment for it.",
      'You should begin by considering a number of possible ideas and create a moodboard & styleframe for each of them.',
      'Choice of media, tools, techniques are your decision. But you should provide us with a rationale for all your decisions.',
      'You can further edit the audio to suit your idea.',
      'CONSIDER',
      'How can you create an interesting, surprising response to the audio? Think about pace and tone.',
      'What will the viewer feel in the first ten seconds?',
    ];

    test('the Witness brief: its headings, no Introduction, Conclusion or Main point', () => {
      const lines = outlineFromDetail(detailOf({ title: 'Witness', brief: witness })).split('\n');
      expect(lines[0]).toBe('TASK');
      expect(lines[1]).toMatch(/^- You have been assigned a piece of audio/);
      expect(lines[2]).toMatch(/^- You should begin by considering/);
      expect(lines).toContain('CONSIDER');
      expect(lines).toContain(
        '- How can you create an interesting, surprising response to the audio?'
      );
      const text = lines.join('\n');
      expect(text).not.toMatch(/Introduction|Conclusion|Main point/);
      expect(text).not.toContain('Choice of media');
    });

    test('leaves out examples, links and the schedule, as on the live Witness brief', () => {
      const brief = [
        ...witness,
        'EXAMPLES',
        'I met the walrus: https://www.youtube.com/watch?v=jmR0V6s3NKk',
        'Creature Comforts: https://www.youtube.com/watch?v=YW2bSO2j6Lo',
        'SCHEDULE',
        'Briefing',
        'Thursday 25th January 2024',
        'Ideas presentation',
        'Monday 29 Jan',
        'Present your three ideas, with visuals (moodboard & styleframes)',
        'RATIONALE',
        'Write 300 words on why you chose your approach. See www.example.org for help.',
        'Explain the choices you made.',
      ];
      const text = outlineFromDetail(detailOf({ title: 'Witness', brief }));
      expect(text).not.toMatch(/EXAMPLES|SCHEDULE|Briefing|Ideas presentation|January|29 Jan/);
      expect(text).not.toMatch(/https?:|www\./);
      // A major heading after the schedule starts a real section again.
      expect(text).toContain('RATIONALE\n- Explain the choices you made.');
      expect(text.split('\n')[0]).toBe('TASK');
    });

    test('the live schedule layout: "Briefing:" sub-items with colons stay out, so do tutor contacts', () => {
      const brief = [
        ...witness,
        'SCHEDULE',
        'Briefing:',
        'Thursday 25th January 2024',
        'Ideas presentation:',
        'Monday 29 Jan',
        'Present your three ideas, with visuals (moodboard & styleframes)',
        'Further presentations/events to follow…',
        'Submission & Crit:',
        'Tuesday 13 February 2024, 15:00',
        'TUTOR CONTACT',
        'MONDAYS: Ed & Steve',
        'THURSDAYS: Ed & Rory',
        'DELIVERABLES',
        'A finished piece, with your moodboards and a short rationale.',
      ];
      const text = outlineFromDetail(detailOf({ title: 'Witness', brief }));
      expect(text).not.toMatch(
        /SCHEDULE|Briefing|Ideas presentation|Submission|Crit|2024|29 Jan|TUTOR|MONDAYS|Rory/
      );
      expect(text).toContain('DELIVERABLES\n- A finished piece, with your moodboards');
    });

    test('a weaker heading straight under a section heading is that section’s first line', () => {
      const brief = [
        ...witness,
        'DELIVERABLES',
        'Google Slides Project Deck Containing:',
        'Finished piece .mp4',
      ];
      const text = outlineFromDetail(detailOf({ title: 'Witness', brief }));
      expect(text).toContain(
        'DELIVERABLES\n- Google Slides Project Deck Containing:\n- Finished piece .mp4'
      );
      expect(text).not.toMatch(/^Google Slides/m);
    });

    test('a section whose every line is a link gets the general prompt, not the links', () => {
      const brief = ['AIM', 'Design a poster.', 'INSPIRATION', 'https://example.org/a'];
      const text = outlineFromDetail(detailOf({ title: 'Poster', brief }));
      expect(text).toContain('INSPIRATION\n- What does this part ask of you?');
      expect(text).not.toContain('https://');
    });

    test.each([
      ['ALL CAPS', ['AIM', 'Design a poster for the open day.', 'DELIVERABLES', 'One A3 PDF.']],
      [
        'Title Case',
        ['Your Aim', 'Design a poster for the open day.', 'What To Hand In', 'One A3 PDF.'],
      ],
      [
        'ending in a colon',
        ['Aim:', 'Design a poster for the open day.', 'Hand in:', 'One A3 PDF.'],
      ],
    ])('headings in %s are used as the outline headings', (_name, brief) => {
      const lines = outlineFromDetail(detailOf({ title: 'Poster', brief })).split('\n');
      expect(lines[0].replace(/:$/, '')).toBe(brief[0].replace(/:$/, ''));
      expect(lines[1]).toBe('- Design a poster for the open day.');
      expect(lines).toContain(brief[2].replace(/:$/, ''));
      expect(lines).toContain('- One A3 PDF.');
      expect(lines.join('\n')).not.toMatch(/Introduction|Conclusion/);
    });

    test('a heading is never taken as a main point when only one heading is found', () => {
      const text = outlineFromDetail(
        detailOf({
          title: 'Film',
          brief: ['TASK', 'Make a short film about home.', 'Show it in class.'],
        })
      );
      expect(text).not.toMatch(/Main point \d\n- TASK/);
      expect(text).toContain('- Make a short film about home.');
    });

    test('a section with no text under it still gets a prompt', () => {
      const text = outlineFromDetail(
        detailOf({ title: 'Film', brief: ['AIM', 'MATERIALS', 'Bring paper.'] })
      );
      expect(text).toMatch(/AIM\n- \S/);
    });

    test('an essay brief with headings keeps the Introduction and Conclusion', () => {
      const text = outlineFromDetail(
        detailOf({
          brief: [
            'Write an essay on a designer you admire.',
            'QUESTION',
            'Discuss how their work changed practice.',
            'SOURCES',
            'Use three sources.',
          ],
        })
      );
      expect(text.startsWith('Introduction')).toBe(true);
      expect(text).toContain('QUESTION');
      expect(text).toContain('Conclusion');
    });

    test('ordinary sentences are not mistaken for headings', () => {
      const text = outlineFromDetail(
        detailOf({
          brief: [
            'Discuss the causes of the war.',
            'Explain what changed afterwards.',
            'Use two sources.',
          ],
        })
      );
      expect(text).toContain('Main point 1');
    });
  });

  test('with neither criteria nor brief, a generic three-part outline', () => {
    const text = outlineFromDetail(detailOf());
    expect(text).toMatch(/Introduction[\s\S]*Main points[\s\S]*Conclusion/);
  });

  test('handles a missing detail without throwing', () => {
    expect(outlineFromDetail(null)).toContain('Conclusion');
  });
});

describe('renderOutlineSection', () => {
  let container;
  let deps;
  let clipboard;

  const button = name =>
    [...container.querySelectorAll('button')].find(b => b.textContent.includes(name));
  const press = btn => btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const flush = () => new Promise(r => setTimeout(r, 0));
  const lastStatus = () => deps.setStatus.mock.calls[deps.setStatus.mock.calls.length - 1][0];

  beforeEach(() => {
    document.body.innerHTML = '<div id="c"></div>';
    container = document.getElementById('c');
    clipboard = { writeText: jest.fn().mockResolvedValue() };
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    deps = {
      setStatus: jest.fn(),
      getAIMode: jest.fn().mockResolvedValue('off'),
      generateWithAI: jest.fn().mockResolvedValue({
        text: '## Introduction\n- What will you show?\n**Argument**\n- Plastic is the worst.\n- What is your claim?\nExtra\n- Why?',
      }),
      getAIBadgeInfo: jest.fn().mockResolvedValue({ mode: 'local', label: 'Local AI' }),
      getFailureMessage: jest.fn().mockReturnValue('AI trouble.'),
    };
  });

  const getDetail = () => detailOf({ brief: ['Discuss X.'], criteria: [criterion('Argument')] });

  test('Make an outline fills a labelled read-only box, no AI used', async () => {
    const cleanup = renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('Make an outline'));
    const box = container.querySelector('textarea');
    expect(box.readOnly).toBe(true);
    expect(box.value).toContain('Argument');
    expect(container.querySelector(`label[for="${box.id}"]`)).not.toBeNull();
    expect(deps.generateWithAI).not.toHaveBeenCalled();
    expect(deps.setStatus).toHaveBeenCalled();
    cleanup();
  });

  test('no fuller-outline button when AI is off', async () => {
    renderOutlineSection(container, getDetail, deps);
    await flush();
    expect(button('fuller outline')).toBeUndefined();
  });

  test('fuller outline asks the AI for questions under the outline headings and keeps only those', async () => {
    deps.getAIMode.mockResolvedValue('local');
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('fuller outline'));
    await flush();
    const box = container.querySelector('textarea');
    expect(deps.generateWithAI).toHaveBeenCalledTimes(1);
    const prompt = deps.generateWithAI.mock.calls[0][0];
    expect(prompt).toContain('Discuss X.');
    expect(prompt).toContain('Introduction\nArgument\nConclusion');
    // The statement and the section the brief never asked for are gone.
    expect(box.value).toBe(
      'Introduction\n- What will you show?\n\nArgument\n- What is your claim?'
    );
    expect(lastStatus()).toBe('Fuller outline ready in the box below.');
    expect(container.querySelector('.assist-ai-badge').textContent).toContain('Local AI');
  });

  test('an AI answer that keeps to none of the outline gives the plain outline, and says so', async () => {
    deps.getAIMode.mockResolvedValue('local');
    deps.generateWithAI.mockResolvedValue({ text: 'Plastic is the worst problem on campus.' });
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('fuller outline'));
    await flush();
    expect(container.querySelector('textarea').value).toBe(outlineFromDetail(getDetail()));
    expect(lastStatus()).toMatch(/plain outline is in the box/i);
  });

  test('an AI failure says so kindly and leaves the box alone', async () => {
    deps.getAIMode.mockResolvedValue('cloud');
    deps.generateWithAI.mockRejectedValue(new Error('x'));
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('Make an outline'));
    const before = container.querySelector('textarea').value;
    press(button('fuller outline'));
    await flush();
    expect(lastStatus()).toBe('AI trouble.');
    expect(container.querySelector('textarea').value).toBe(before);
  });

  test('a late AI answer after cleanup is ignored', async () => {
    deps.getAIMode.mockResolvedValue('local');
    let resolve;
    deps.generateWithAI.mockReturnValue(new Promise(r => (resolve = r)));
    const cleanup = renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('fuller outline'));
    cleanup();
    deps.setStatus.mockClear();
    resolve({ text: 'late' });
    await flush();
    expect(deps.setStatus).not.toHaveBeenCalled();
  });

  test('Copy outline writes the text and says so', async () => {
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('Make an outline'));
    press(button('Copy outline'));
    await flush();
    expect(clipboard.writeText).toHaveBeenCalledWith(container.querySelector('textarea').value);
    expect(lastStatus()).toBe('Outline copied.');
  });

  test('Copy before any outline asks to make one first', async () => {
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('Copy outline'));
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(lastStatus()).toMatch(/make an outline first/i);
  });

  test('a refused copy says what to do instead', async () => {
    clipboard.writeText.mockRejectedValue(new Error('denied'));
    renderOutlineSection(container, getDetail, deps);
    await flush();
    press(button('Make an outline'));
    press(button('Copy outline'));
    await flush();
    expect(lastStatus()).toMatch(/select the outline/i);
  });

  test('buttons work from the keyboard', async () => {
    renderOutlineSection(container, getDetail, deps);
    await flush();
    button('Make an outline').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
    expect(container.querySelector('textarea').value).toContain('Argument');
  });

  test('cleanup removes the section', () => {
    const cleanup = renderOutlineSection(container, getDetail, deps);
    cleanup();
    expect(container.querySelector('section')).toBeNull();
  });

  test('no detail yet says so instead of an empty outline', async () => {
    renderOutlineSection(container, () => null, deps);
    await flush();
    press(button('Make an outline'));
    expect(lastStatus()).toMatch(/not ready/i);
    expect(container.querySelector('textarea').value).toBe('');
  });
});
