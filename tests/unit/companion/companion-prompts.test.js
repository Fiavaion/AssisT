/**
 * The prompts the LMS cards send to the student's AI mode, and the tidy-up of the answers.
 *
 * The wording was measured against local models (qwen3 4b, qwen3.5, llama3.2 3b): the rules a small
 * model breaks anyway (a title line, an invented outline section, a statement where a question was
 * asked for) are held in code, and those are the cases pinned here.
 */

import {
  plainWordsPrompt,
  outlinePrompt,
  outlineHeadings,
  outlineFromAnswer,
  themesPrompt,
  answerLines,
  MAX_BRIEF_CHARS,
  MAX_FEEDBACK_CHARS,
} from '../../../src/features/companion/companion-prompts.js';

const detail = {
  title: 'Campaign proposal',
  brief: ['We want you to reduce waste on our campus.', 'Write 1500 words.'],
  criteria: [{ title: 'Audience', detail: 'Who it is for' }],
};

const SKELETON = [
  'Introduction',
  '- What is this about, and what will you show?',
  '',
  'Audience',
  '- Who it is for',
  '',
  'Conclusion',
  '- What did you show?',
].join('\n');

describe('plainWordsPrompt', () => {
  test('carries the brief, the criteria and the learner additions', () => {
    const prompt = plainWordsPrompt(detail, '\n\nUse very short sentences.');
    expect(prompt).toContain('We want you to reduce waste on our campus.');
    expect(prompt).toContain('- Audience');
    expect(prompt).toContain('Use very short sentences.');
  });

  test('keeps every rule, deadline and penalty, and adds nothing', () => {
    const prompt = plainWordsPrompt(detail);
    expect(prompt).toMatch(/every rule, deadline and penalty/i);
    expect(prompt).toMatch(/add nothing that is not in the brief/i);
  });

  test('speaks to the student, not as the lecturer, with no label, in UK spelling', () => {
    const prompt = plainWordsPrompt(detail);
    expect(prompt).toMatch(/as "you"/);
    expect(prompt).toMatch(/not the lecturer/i);
    expect(prompt).toMatch(/never "we", "us" or "our"/);
    expect(prompt).toMatch(/no title, label or greeting/i);
    expect(prompt).toMatch(/UK English/);
  });

  test('caps the brief it sends', () => {
    const prompt = plainWordsPrompt({ brief: ['x'.repeat(20000)], criteria: [] });
    expect(prompt.length).toBeLessThan(MAX_BRIEF_CHARS + 1000);
  });
});

describe('themesPrompt', () => {
  const themes = [
    { term: 'referencing', count: 3 },
    { term: 'structure', count: 1 },
  ];

  test('carries the recurring points and the feedback', () => {
    const prompt = themesPrompt(themes, ['Check your referencing.', 'Clearer structure.']);
    expect(prompt).toContain('- referencing (3 pieces of work)');
    expect(prompt).toContain('- structure (1 piece of work)');
    expect(prompt).toContain('Check your referencing.');
  });

  test('never grades, and says "you", never "the student", in UK spelling', () => {
    const prompt = themesPrompt(themes, []);
    expect(prompt).toMatch(/do not grade, rate or judge/i);
    expect(prompt).toMatch(/as "you"/);
    expect(prompt).toMatch(/never "the student"/);
    expect(prompt).toMatch(/UK English/);
  });

  test('caps the feedback it sends', () => {
    const prompt = themesPrompt(themes, ['y'.repeat(20000)]);
    expect(prompt.length).toBeLessThan(MAX_FEEDBACK_CHARS + 1000);
  });
});

describe('outlinePrompt', () => {
  test('gives the model the headings to keep, and the brief and criteria', () => {
    const prompt = outlinePrompt(detail, SKELETON);
    expect(prompt).toContain('Introduction\nAudience\nConclusion');
    expect(prompt).not.toContain('- What did you show?');
    expect(prompt).toContain('Write 1500 words.');
    expect(prompt).toContain('- Audience: Who it is for');
  });

  test('asks for questions only, nothing written for the student, in UK spelling', () => {
    const prompt = outlinePrompt(detail, SKELETON);
    expect(prompt).toMatch(/add no others/i);
    expect(prompt).toMatch(/ends with a question mark, never a statement/i);
    expect(prompt).toMatch(/do not write any of the essay/i);
    expect(prompt).toMatch(/no facts, opinions or examples of your own/i);
    expect(prompt).toMatch(/as "you"/);
    expect(prompt).toMatch(/UK English/);
  });

  test('caps the brief it sends', () => {
    const prompt = outlinePrompt({ brief: ['x'.repeat(20000)] }, SKELETON);
    expect(prompt.length).toBeLessThan(MAX_BRIEF_CHARS + 2000);
  });
});

describe('outlineHeadings', () => {
  test('is the lines that are not "- " prompts', () => {
    expect(outlineHeadings(SKELETON)).toEqual(['Introduction', 'Audience', 'Conclusion']);
  });
});

describe('outlineFromAnswer', () => {
  test('keeps the skeleton headings in order with the questions under them', () => {
    const answer = [
      'Introduction',
      '- What will your campaign change?',
      '',
      'Audience',
      '- Who is on campus in the evening?',
      '- Why would they listen to you?',
      '',
      'Conclusion',
      '- How will you know it worked?',
    ].join('\n');
    expect(outlineFromAnswer(answer, SKELETON)).toBe(answer);
  });

  test('drops a title line, markdown marks and a trailing colon on a heading', () => {
    const answer = [
      'Title: Campaign proposal',
      '## **Introduction:**',
      '* What will your campaign change?',
      '1. Who is it for?',
    ].join('\n');
    expect(outlineFromAnswer(answer, SKELETON)).toBe(
      'Introduction\n- What will your campaign change?\n- Who is it for?'
    );
  });

  test('drops a statement: nothing is written for the student', () => {
    const answer = [
      'Audience',
      '- Single-use plastics are the biggest problem.',
      '- Who is on campus in the evening?',
    ].join('\n');
    expect(outlineFromAnswer(answer, SKELETON)).toBe(
      'Audience\n- Who is on campus in the evening?'
    );
  });

  test('drops a section the brief never asked for, with its questions', () => {
    const answer = [
      'Audience',
      '- Who is it for?',
      'Accessibility and inclusion',
      '- How is your design inclusive?',
      'Conclusion',
      '- What did you show?',
    ].join('\n');
    expect(outlineFromAnswer(answer, SKELETON)).toBe(
      'Audience\n- Who is it for?\n\nConclusion\n- What did you show?'
    );
  });

  test('puts sections back in the skeleton order', () => {
    const answer = ['Conclusion', '- What did you show?', 'Introduction', '- What is it about?'];
    expect(outlineFromAnswer(answer.join('\n'), SKELETON)).toBe(
      'Introduction\n- What is it about?\n\nConclusion\n- What did you show?'
    );
  });

  test('is empty when the answer kept to none of the outline', () => {
    expect(outlineFromAnswer('Here is an essay about waste. It is long.', SKELETON)).toBe('');
    expect(outlineFromAnswer('', SKELETON)).toBe('');
  });
});

describe('answerLines', () => {
  test('takes markdown marks off and leaves blank lines out', () => {
    expect(
      answerLines('## You write an essay.\n\n- **Use six sources.**\n> Hand in a PDF.')
    ).toEqual(['You write an essay.', 'Use six sources.', 'Hand in a PDF.']);
  });

  test('drops a title line or a "Here is" opener at the top', () => {
    expect(answerLines('Assignment Brief:\nYou write an essay.')).toEqual(['You write an essay.']);
    expect(answerLines("Here's the brief in plain words:\nYou write an essay.")).toEqual([
      'You write an essay.',
    ]);
    expect(answerLines('Sure!\nSummary:\nYou write an essay.')).toEqual(['You write an essay.']);
  });

  test('keeps a first line that is a sentence, even one ending in a colon after a full stop', () => {
    expect(answerLines('You need to design a campaign. You must:\nWrite 1500 words.')).toEqual([
      'You need to design a campaign. You must:',
      'Write 1500 words.',
    ]);
  });

  test('never drops the only line', () => {
    expect(answerLines('Summary:')).toEqual(['Summary:']);
  });

  test('copes with nothing', () => {
    expect(answerLines(undefined)).toEqual([]);
  });
});
