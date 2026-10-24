import { extractRequirements } from '../../../src/features/companion/brief-requirements.js';

const find = (paragraphs, kind) => extractRequirements(paragraphs).find(r => r.kind === kind);
const texts = (paragraphs, kind) =>
  extractRequirements(paragraphs)
    .filter(r => r.kind === kind)
    .map(r => r.text);

describe('extractRequirements: length in words', () => {
  test.each([
    ['Write 1500 words on a designer.', 'About 1,500 words'],
    ['Your essay should be 1,500 words.', 'About 1,500 words'],
    ['A 1500-word essay.', 'About 1,500 words'],
    ['Approximately 1,500 words.', 'About 1,500 words'],
    ['Write 1,500-2,000 words.', 'Between 1,500 and 2,000 words'],
    ['Write 1500 to 2000 words.', 'Between 1,500 and 2,000 words'],
    ['Write 1500–2000 words.', 'Between 1,500 and 2,000 words'],
    ['Your report should be between 1,500 and 2,000 words.', 'Between 1,500 and 2,000 words'],
    ['Length: 2000 words (+/- 10%).', 'About 2,000 words, give or take 10%'],
    ['Length: 2000 words (±10%).', 'About 2,000 words, give or take 10%'],
    ['2000 words, plus or minus 10%', 'About 2,000 words, give or take 10%'],
    ['No more than 1500 words.', 'No more than 1,500 words'],
    ['The essay must not exceed 3000 words.', 'No more than 3,000 words'],
    ['Your answer should not exceed 3,000 words.', 'No more than 3,000 words'],
    ['Maximum 800 words please.', 'No more than 800 words'],
    ['At least 500 words.', 'At least 500 words'],
    ['A minimum of 500 words.', 'At least 500 words'],
  ])('%s', (paragraph, expected) => {
    expect(texts([paragraph], 'words')).toEqual([expected]);
  });

  test('finds nothing in text with no length', () => {
    expect(find(['Talk about your favourite word.'], 'words')).toBeUndefined();
  });
});

describe('extractRequirements: page limits', () => {
  test.each([
    ['No more than 3 pages.', 'No more than 3 pages'],
    ['Maximum 2 pages.', 'No more than 2 pages'],
    ['A 4 page report.', 'About 4 pages'],
    ['Write 3-5 pages.', 'Between 3 and 5 pages'],
    ['A summary of 1 page only.', 'About 1 page'],
  ])('%s', (paragraph, expected) => {
    expect(texts([paragraph], 'pages')).toEqual([expected]);
  });
});

describe('extractRequirements: file type', () => {
  test.each([
    ['Submit as a PDF.', 'Submit as a PDF'],
    ['Please upload a .docx file.', 'Submit as a DOCX'],
    ['Submit as a Word document.', 'Submit as a Word document'],
    ['Submit your work as a PDF or .docx.', 'Submit as a PDF or DOCX'],
    ['Upload your slides as a .pptx file.', 'Submit as a PPTX'],
  ])('%s', (paragraph, expected) => {
    expect(texts([paragraph], 'fileType')).toEqual([expected]);
  });

  test('a file type mentioned in passing is not a requirement', () => {
    expect(find(['Read the PDF on the reading list.'], 'fileType')).toBeUndefined();
  });
});

describe('extractRequirements: referencing style', () => {
  test.each([
    ['Use Harvard referencing.', 'Reference in Harvard style'],
    ['Cite in APA 7th.', 'Reference in APA 7th style'],
    ['References in APA style.', 'Reference in APA style'],
    ['Use MLA citations.', 'Reference in MLA style'],
    ['Use Chicago referencing.', 'Reference in Chicago style'],
    ['Reference using OSCOLA.', 'Reference in OSCOLA style'],
    ['Vancouver style please', 'Reference in Vancouver style'],
    ['IEEE format for citations', 'Reference in IEEE style'],
  ])('%s', (paragraph, expected) => {
    expect(texts([paragraph], 'referencing')).toEqual([expected]);
  });

  test('Chicago the city is not a referencing style', () => {
    expect(find(['We visit Chicago in week four.'], 'referencing')).toBeUndefined();
  });
});

describe('extractRequirements: sources', () => {
  test.each([
    ['Use at least 5 sources/references.', 'Use at least 5 sources'],
    ['Use at least three sources.', 'Use at least 3 sources'],
    ['A minimum of 8 references.', 'Use at least 8 references'],
    ['Cite at least 4 journal articles.', 'Use at least 4 journal articles'],
  ])('%s', (paragraph, expected) => {
    expect(texts([paragraph], 'sources')).toEqual([expected]);
  });
});

describe('extractRequirements: whole brief', () => {
  test('finds several, in a steady order, and only once each', () => {
    const brief = [
      'Write 1500 words on a designer.',
      'Use at least three sources. Use Harvard referencing.',
      'Submit as a PDF. No more than 6 pages.',
      'Remember: 1500 words is the target.',
    ];
    expect(extractRequirements(brief).map(r => r.text)).toEqual([
      'About 1,500 words',
      'No more than 6 pages',
      'Submit as a PDF',
      'Reference in Harvard style',
      'Use at least 3 sources',
    ]);
  });

  test.each([[[]], [null], [undefined], [['']], [['Be creative and have fun.']]])(
    'says nothing it did not find (%j)',
    input => {
      expect(extractRequirements(input)).toEqual([]);
    }
  );
});
