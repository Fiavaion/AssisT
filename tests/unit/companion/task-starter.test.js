import {
  detectAssignmentType,
  firstSteps,
  buildStepsPrompt,
  parseStepsResponse,
  STARTER_TIMER_MINUTES,
} from '../../../src/features/companion/task-starter.js';

const ALL_TYPES = [
  'essay',
  'discussion',
  'quiz',
  'reading',
  'presentation',
  'project',
  'problem-set',
  'generic',
];

const VERB_START_RE = /^[A-Z][a-z]+/;
const FORBIDDEN_RE = /\bjust start\b|\bsimply\b|\bjust do it\b/i;

describe('STARTER_TIMER_MINUTES', () => {
  test('is 5', () => {
    expect(STARTER_TIMER_MINUTES).toBe(5);
  });
});

describe('detectAssignmentType — clear signals', () => {
  test('essay: write N words', () => {
    expect(detectAssignmentType('Write a 1000-word essay on climate policy')).toBe('essay');
  });

  test('essay: research paper', () => {
    expect(detectAssignmentType('Submit your research paper draft by Monday')).toBe('essay');
  });

  test('discussion: discussion board reply', () => {
    expect(detectAssignmentType('Post a reply to two classmates on the discussion board')).toBe('discussion');
  });

  test('discussion: forum post', () => {
    expect(detectAssignmentType('Add a forum post responding to the weekly prompt')).toBe('discussion');
  });

  test('quiz: multiple choice', () => {
    expect(detectAssignmentType('Complete the multiple-choice quiz before Friday')).toBe('quiz');
  });

  test('quiz: exam', () => {
    expect(detectAssignmentType('Study guide for the midterm exam')).toBe('quiz');
  });

  test('reading: read chapter', () => {
    expect(detectAssignmentType('Read chapter 4 before next class')).toBe('reading');
  });

  test('reading: pages range', () => {
    expect(detectAssignmentType('Assigned reading: pages 10-25 of the textbook')).toBe('reading');
  });

  test('presentation: slide deck', () => {
    expect(detectAssignmentType('Prepare a slide deck for your presentation')).toBe('presentation');
  });

  test('project: final project', () => {
    expect(detectAssignmentType('Final project proposal due next week')).toBe('project');
  });

  test('problem-set: solve the problems', () => {
    expect(detectAssignmentType('Solve the problems in worksheet 3')).toBe('problem-set');
  });

  test('problem-set: show your work', () => {
    expect(detectAssignmentType('Complete exercises 1-10, show your work')).toBe('problem-set');
  });
});

describe('detectAssignmentType — precedence on ambiguous text', () => {
  test('essay wins over a bare "discuss" mention when essay signals are stronger', () => {
    const text = 'Write a 500-word essay to discuss the reading assigned this week';
    expect(detectAssignmentType(text)).toBe('essay');
  });

  test('discussion wins over a bare "read" mention when a discussion-board signal is present', () => {
    const text = 'Read chapter 4 and post a reply on the discussion board';
    expect(detectAssignmentType(text)).toBe('discussion');
  });

  test('quiz wins when both quiz and reading language appear', () => {
    const text = 'Read chapter 4 to prepare for the quiz on Friday';
    expect(detectAssignmentType(text)).toBe('quiz');
  });

  test('is deterministic — same input always yields the same type', () => {
    const text = 'Write a 500-word essay to discuss the reading assigned this week';
    const first = detectAssignmentType(text);
    const second = detectAssignmentType(text);
    expect(first).toBe(second);
  });
});

describe('detectAssignmentType — fallback', () => {
  test('empty string falls back to generic', () => {
    expect(detectAssignmentType('')).toBe('generic');
  });

  test('whitespace-only falls back to generic', () => {
    expect(detectAssignmentType('   ')).toBe('generic');
  });

  test('unrelated text falls back to generic', () => {
    expect(detectAssignmentType('Bring your lab notebook to class on Tuesday')).toBe('generic');
  });

  test('non-string input falls back to generic without throwing', () => {
    expect(detectAssignmentType(undefined)).toBe('generic');
    expect(detectAssignmentType(null)).toBe('generic');
  });
});

describe('firstSteps — template selection per type', () => {
  test('essay assignment gets the essay template', () => {
    const steps = firstSteps({ title: 'Argumentative essay', description: 'Write a 500-word essay' });
    expect(steps[0]).toBe('Write one sentence saying what you think the answer is — rough is fine');
  });

  test('reading assignment gets the reading template', () => {
    const steps = firstSteps({ title: 'Reading', description: 'Read chapter 4 before class' });
    expect(steps[0]).toBe('Read just the first paragraph and the headings');
  });

  test('discussion assignment gets the discussion template', () => {
    const steps = firstSteps({ title: 'Weekly discussion', description: 'Post a reply on the discussion board' });
    expect(steps[0]).toBe('Jot two words about your first reaction to the topic');
  });

  test('quiz assignment gets the quiz template', () => {
    const steps = firstSteps({ title: 'Chapter quiz', description: 'Multiple-choice quiz on chapter 3' });
    expect(steps[0]).toBe('Open the quiz page and look at just the first question');
  });

  test('presentation assignment gets the presentation template', () => {
    const steps = firstSteps({ title: 'Group presentation', description: 'Prepare a slide deck' });
    expect(steps[0]).toBe('Write the title of your presentation on a blank slide');
  });

  test('project assignment gets the project template', () => {
    const steps = firstSteps({ title: 'Capstone', description: 'Final project proposal' });
    expect(steps[0]).toBe('Write one sentence describing what the finished project looks like');
  });

  test('problem-set assignment gets the problem-set template', () => {
    const steps = firstSteps({ title: 'Homework', description: 'Solve the problems on worksheet 2' });
    expect(steps[0]).toBe('Open the first problem and copy it out by hand');
  });

  test('unrecognised assignment gets the generic template', () => {
    const steps = firstSteps({ title: 'Lab notebook', description: 'Bring your lab notebook to class' });
    expect(steps[0]).toBe('Open the assignment page and read just the title');
  });

  test('missing title/description does not throw and returns generic', () => {
    expect(() => firstSteps()).not.toThrow();
    expect(firstSteps({})).toEqual(firstSteps({ title: '', description: '' }));
  });
});

describe('firstSteps — structural constraints (every type)', () => {
  test.each(ALL_TYPES)('%s template has exactly 3 steps', (type) => {
    const assignment = type === 'generic'
      ? { title: '', description: '' }
      : { title: `${type} assignment`, description: fixtureFor(type) };
    const steps = firstSteps(assignment);
    expect(steps).toHaveLength(3);
  });

  test.each(ALL_TYPES)('%s template steps are all verb-first', (type) => {
    const assignment = type === 'generic'
      ? { title: '', description: '' }
      : { title: `${type} assignment`, description: fixtureFor(type) };
    const steps = firstSteps(assignment);
    for (const step of steps) {
      expect(step).toMatch(VERB_START_RE);
    }
  });

  test.each(ALL_TYPES)('%s template steps are all <= 90 characters', (type) => {
    const assignment = type === 'generic'
      ? { title: '', description: '' }
      : { title: `${type} assignment`, description: fixtureFor(type) };
    const steps = firstSteps(assignment);
    for (const step of steps) {
      expect(step.length).toBeLessThanOrEqual(90);
    }
  });

  test.each(ALL_TYPES)('%s template steps contain no forbidden dismissive phrases', (type) => {
    const assignment = type === 'generic'
      ? { title: '', description: '' }
      : { title: `${type} assignment`, description: fixtureFor(type) };
    const steps = firstSteps(assignment);
    for (const step of steps) {
      expect(step).not.toMatch(FORBIDDEN_RE);
    }
  });
});

function fixtureFor(type) {
  const fixtures = {
    essay: 'Write a 750-word essay on the assigned topic',
    discussion: 'Post a reply on the discussion board',
    quiz: 'Complete the multiple-choice quiz',
    reading: 'Read chapter 5 before class',
    presentation: 'Prepare a slide deck for your presentation',
    project: 'Final project proposal',
    'problem-set': 'Solve the problems in worksheet 4',
  };
  return fixtures[type] || '';
}

describe('buildStepsPrompt', () => {
  test('includes the assignment title and description', () => {
    const prompt = buildStepsPrompt({ title: 'Essay on Federalism', description: 'Due Friday, 800 words' });
    expect(prompt).toContain('Essay on Federalism');
    expect(prompt).toContain('Due Friday, 800 words');
  });

  test('asks for exactly 3 steps as strict JSON', () => {
    const prompt = buildStepsPrompt({ title: 'Essay', description: 'Write about X' });
    expect(prompt).toMatch(/exactly 3/i);
    expect(prompt).toMatch(/JSON array/i);
  });

  test('specifies the 90-character cap and 5-minute first step', () => {
    const prompt = buildStepsPrompt({ title: 'Essay', description: 'Write about X' });
    expect(prompt).toMatch(/90 characters/i);
    expect(prompt).toMatch(/5 minutes/i);
  });

  test('forbids dismissive language in the instructions', () => {
    const prompt = buildStepsPrompt({ title: 'Essay', description: 'Write about X' });
    expect(prompt).toMatch(/just start/i);
  });

  test('handles a missing title/description without throwing', () => {
    expect(() => buildStepsPrompt()).not.toThrow();
    const prompt = buildStepsPrompt({});
    expect(prompt).toContain('Untitled assignment');
  });
});

describe('parseStepsResponse — happy paths', () => {
  test('parses a plain JSON array of 3 strings', () => {
    const raw = '["Write one sentence", "List two facts", "Open a document"]';
    expect(parseStepsResponse(raw)).toEqual(['Write one sentence', 'List two facts', 'Open a document']);
  });

  test('parses JSON wrapped in a fenced code block', () => {
    const raw = '```json\n["Write one sentence", "List two facts", "Open a document"]\n```';
    expect(parseStepsResponse(raw)).toEqual(['Write one sentence', 'List two facts', 'Open a document']);
  });

  test('parses JSON with surrounding prose', () => {
    const raw = 'Sure, here are your steps:\n["Write one sentence", "List two facts", "Open a document"]\nHope that helps!';
    expect(parseStepsResponse(raw)).toEqual(['Write one sentence', 'List two facts', 'Open a document']);
  });

  test('trims an overlong step to 120 characters with an ellipsis instead of rejecting it', () => {
    const longStep = 'A'.repeat(150);
    const raw = JSON.stringify(['Write one sentence', 'List two facts', longStep]);
    const result = parseStepsResponse(raw);
    expect(result).not.toBeNull();
    expect(result[2].length).toBe(120);
    expect(result[2].endsWith('...')).toBe(true);
  });
});

describe('parseStepsResponse — tolerant failure (returns null)', () => {
  test('returns null for garbage text with no JSON', () => {
    expect(parseStepsResponse('I could not think of anything, sorry.')).toBeNull();
  });

  test('returns null for an array with only 2 items', () => {
    expect(parseStepsResponse('["one", "two"]')).toBeNull();
  });

  test('returns null for an array with 4 items', () => {
    expect(parseStepsResponse('["one", "two", "three", "four"]')).toBeNull();
  });

  test('returns null when an item is not a string', () => {
    expect(parseStepsResponse('["one", 2, "three"]')).toBeNull();
  });

  test('returns null when an item is an empty string', () => {
    expect(parseStepsResponse('["one", "", "three"]')).toBeNull();
  });

  test('returns null for malformed JSON', () => {
    expect(parseStepsResponse('["one", "two", "three"')).toBeNull();
  });

  test('returns null for empty or non-string input', () => {
    expect(parseStepsResponse('')).toBeNull();
    expect(parseStepsResponse(null)).toBeNull();
    expect(parseStepsResponse(undefined)).toBeNull();
    expect(parseStepsResponse(42)).toBeNull();
  });
});
