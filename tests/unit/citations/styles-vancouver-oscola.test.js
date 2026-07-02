/**
 * @jest-environment jsdom
 *
 * Unit tests for the Vancouver (ICMJE numeric) and OSCOLA (UK legal footnote) citation style
 * modules. These two styles are NOT wired into the style registry (`citation-styles/index.js`)
 * — that orchestration is a separate task — so tests call each module's `formatInText`/
 * `formatReference` directly, first running fixtures through `normalizeCitation` exactly as
 * `index.js` does for every other style, so each module receives the same already-normalised
 * shape it documents in its header.
 */

import { normalizeCitation } from '../../../src/features/citations/citation-types.js';
import * as vancouver from '../../../src/features/citations/citation-styles/vancouver.js';
import * as oscola from '../../../src/features/citations/citation-styles/oscola.js';

const norm = c => normalizeCitation(c);

// Fixed pool of realistic names (rather than a formulaic generator) so every author-list test
// has predictable, hand-checkable initials.
const NAME_POOL = [
  'Smith, John',
  'Doe, Jane',
  'Lee, Chris',
  'Kim, Grace',
  'Patel, Amir',
  'Roe, Jane',
  'Ng, Wei',
  'Cruz, Ana',
  'Silva, Marco',
];
const manyAuthors = count => NAME_POOL.slice(0, count);

// ─── Vancouver fixtures ─────────────────────────────────────────────────────────

const vJournal = norm({
  type: 'journal',
  authors: ['Smith, John Michael', 'Doe, Jane'],
  title: 'learning at scale',
  siteName: 'J Med EdTech',
  publicationDate: '2021-03-04',
  extra: { volume: '12', issue: '3', pages: '45-60' },
  doi: '10.1/x',
  accessDate: '2025-11-24',
});

const vJournalAcronym = norm({
  type: 'journal',
  authors: ['Jane Roe'],
  title: 'the impact of DNA testing: a REVIEW',
  siteName: 'J Genetics',
  publicationDate: '2018',
});

const vJournalMinimal = norm({
  type: 'journal',
  authors: ['Jane Roe'],
  title: 'a minimal study',
  siteName: 'J Minimal',
  publicationDate: '2019',
});

const vBook = norm({
  type: 'book',
  authors: ['Adichie, Chimamanda Ngozi'],
  title: 'half of a yellow sun',
  publisher: 'Knopf',
  publicationDate: '2006',
  extra: { place: 'New York', edition: '2nd' },
});

const vBookNoExtras = norm({
  type: 'book',
  authors: ['Ford, Martin'],
  title: 'rise of the robots',
  publicationDate: '2015',
});

const vWebsite = norm({
  type: 'website',
  authors: ['Jane Roe'],
  title: 'a page about cats',
  siteName: 'CatWorld',
  publicationDate: '2025-01-01',
  url: 'https://cats.example/page',
  accessDate: '2025-11-24',
});

const vWebsiteNoAccess = norm({
  type: 'website',
  authors: [],
  title: 'mystery page',
  url: 'https://x.example',
});

const vNewspaper = norm({
  type: 'newspaper',
  authors: ['Lee, Chris'],
  title: 'markets rally on news',
  siteName: 'The Daily Post',
  publicationDate: '2022-05-06',
  url: 'https://dailypost.example/story',
});

const vVideo = norm({
  type: 'video',
  authors: ['Kim, Grace'],
  title: 'how photosynthesis works',
  publicationDate: '2020',
  url: 'https://video.example/watch',
});

const vSocial = norm({
  type: 'social_media',
  authors: ['Patel, Amir'],
  title: 'A very long social media post that will definitely need truncating for the reference',
  siteName: 'Twitter/X',
  publicationDate: '2023-07-01',
  url: 'https://x.example/status/1',
});

// ─── Vancouver ──────────────────────────────────────────────────────────────────

describe('Vancouver — in-text numbering', () => {
  test('renders a bare parenthetical number', () => {
    expect(vancouver.formatInText(vJournal, { number: 1 })).toBe('(1)');
  });
  test('accepts a numeric string', () => {
    expect(vancouver.formatInText(vJournal, { number: '7' })).toBe('(7)');
  });
  test('no number supplied degrades to "(?)" rather than throwing', () => {
    expect(() => vancouver.formatInText(vJournal)).not.toThrow();
    expect(vancouver.formatInText(vJournal)).toBe('(?)');
  });
  test('zero / negative / non-numeric number all degrade to "(?)"', () => {
    expect(vancouver.formatInText(vJournal, { number: 0 })).toBe('(?)');
    expect(vancouver.formatInText(vJournal, { number: -1 })).toBe('(?)');
    expect(vancouver.formatInText(vJournal, { number: 'abc' })).toBe('(?)');
  });
  test('single-page locator gets a "p." label', () => {
    expect(vancouver.formatInText(vJournal, { number: 1, locator: '24' })).toBe('(1, p. 24)');
  });
  test('page-range locator gets a "pp." label', () => {
    expect(vancouver.formatInText(vJournal, { number: 1, locator: '24-26' })).toBe('(1, pp. 24-26)');
  });
  test('pre-labelled locator passes through verbatim', () => {
    expect(vancouver.formatInText(vJournal, { number: 2, locator: 'para. 3' })).toBe('(2, para. 3)');
  });
});

describe('Vancouver — author-list grammar', () => {
  test('single author: "Family AB."', () => {
    expect(vancouver.formatReference(vJournalMinimal)).toMatch(/^Roe J\./);
  });
  test('two authors joined by comma (no "and")', () => {
    expect(vancouver.formatReference(vJournal)).toMatch(/^Smith JM, Doe J\./);
  });
  test('exactly 6 authors are listed in full, no et al.', () => {
    const c = norm({ type: 'journal', authors: manyAuthors(6), title: 'x', siteName: 'J' });
    const ref = vancouver.formatReference(c);
    expect(ref).not.toMatch(/et al\./);
    expect(ref).toMatch(/^Smith J, Doe J, Lee C, Kim G, Patel A, Roe J\./);
  });
  test('7+ authors collapse to the first 6 + "et al."', () => {
    const c = norm({ type: 'journal', authors: manyAuthors(9), title: 'x', siteName: 'J' });
    const ref = vancouver.formatReference(c);
    expect(ref).toMatch(/^Smith J, Doe J, Lee C, Kim G, Patel A, Roe J, et al\./);
  });
  test('no authors falls back to "[Anonymous]."', () => {
    const c = norm({ type: 'journal', authors: [], title: 'anon work', siteName: 'J' });
    expect(vancouver.formatReference(c)).toMatch(/^\[Anonymous\]\./);
  });
});

describe('Vancouver — reference formatting', () => {
  test('journal entry: authors, sentence-cased title, journal, year;vol(issue):pages, doi', () => {
    expect(vancouver.formatReference(vJournal)).toBe(
      'Smith JM, Doe J. Learning at scale. J Med EdTech. 2021;12(3):45-60. doi:10.1/x.'
    );
  });
  test('sentence-case preserves ALL-CAPS acronyms and capitalises the word after a colon', () => {
    expect(vancouver.formatReference(vJournalAcronym)).toBe(
      'Roe J. The impact of DNA testing: A REVIEW. J Genetics. 2018.'
    );
  });
  test('journal entry degrades gracefully with no volume/issue/pages', () => {
    expect(vancouver.formatReference(vJournalMinimal)).toBe('Roe J. A minimal study. J Minimal. 2019.');
  });
  test('book entry includes edition and place', () => {
    expect(vancouver.formatReference(vBook)).toBe(
      'Adichie CN. Half of a yellow sun. 2nd ed. New York: Knopf; 2006.'
    );
  });
  test('book entry degrades gracefully with no edition/place/publisher', () => {
    expect(vancouver.formatReference(vBookNoExtras)).toBe('Ford M. Rise of the robots. Publisher unknown; 2015.');
  });
  test('website entry includes the "[cited …]" clause when accessDate is present', () => {
    expect(vancouver.formatReference(vWebsite)).toBe(
      'Roe J. A page about cats [Internet]. CatWorld; 2025 [cited 2025 Nov 24]. Available from: https://cats.example/page'
    );
  });
  test('website entry with no access date omits the "[cited …]" clause', () => {
    expect(vancouver.formatReference(vWebsiteNoAccess)).toBe(
      '[Anonymous]. Mystery page [Internet]. n.d. Available from: https://x.example'
    );
  });
  test('newspaper entry includes a full NLM date and the URL', () => {
    expect(vancouver.formatReference(vNewspaper)).toBe(
      'Lee C. Markets rally on news. The Daily Post. 2022 May 6. Available from: https://dailypost.example/story'
    );
  });
  test('video entry', () => {
    expect(vancouver.formatReference(vVideo)).toBe('Kim G. How photosynthesis works [Video]. 2020. Available from: https://video.example/watch');
  });
  test('social entry truncates a long snippet', () => {
    const ref = vancouver.formatReference(vSocial);
    expect(ref).toMatch(/^Patel A\. .{1,41}… \[Internet]\. Twitter\/X; 2023\. Available from: https:\/\/x\.example\/status\/1$/);
  });
});

describe('Vancouver — options.number prefixes the reference-list entry', () => {
  test('numbered entry gets "N. " prefix', () => {
    expect(vancouver.formatReference(vJournalMinimal, { number: 3 })).toBe('3. Roe J. A minimal study. J Minimal. 2019.');
  });
  test('no number → no prefix', () => {
    expect(vancouver.formatReference(vJournalMinimal)).not.toMatch(/^\d/);
  });
});

describe('Vancouver — html italics mode', () => {
  test('book title is italicised under html:true (real NLM print does not, cosmetic parity choice)', () => {
    expect(vancouver.formatReference(vBookNoExtras, { html: true })).toBe(
      'Ford M. <em>Rise of the robots.</em> Publisher unknown; 2015.'
    );
  });
  test('journal article title is NOT italicised even under html:true (matches real NLM)', () => {
    expect(vancouver.formatReference(vJournalMinimal, { html: true })).not.toMatch(/<em>/);
  });
});

describe('Vancouver — sentence-case heuristic', () => {
  test('capitalises the first word and lowercases the rest of an all-lowercase title', () => {
    expect(vancouver.formatReference(vJournal)).toContain('Learning at scale.');
  });
});

describe('Vancouver — never throws on a malformed/empty citation', () => {
  test('empty object', () => {
    expect(() => vancouver.formatReference({})).not.toThrow();
    expect(() => vancouver.formatInText({})).not.toThrow();
    expect(typeof vancouver.formatReference({})).toBe('string');
  });
  test('normalised empty citation', () => {
    const c = norm({});
    expect(() => vancouver.formatReference(c)).not.toThrow();
  });
});

// ─── OSCOLA fixtures ────────────────────────────────────────────────────────────

const oBook = norm({
  type: 'book',
  authors: ['Hart, Herbert Lionel Adolphus'],
  title: 'The Concept of Law',
  publisher: 'Clarendon Press',
  publicationDate: '1994',
  extra: { edition: '2nd' },
});

const oBookMinimal = norm({
  type: 'book',
  authors: [],
  title: 'A Treatise Without Attribution',
  publicationDate: '2001',
});

const oJournal = norm({
  type: 'journal',
  authors: ['Harris, James W'],
  title: 'Reason or Mumbo Jumbo: The Common Law Approach to Property',
  siteName: 'Proc Brit Acad',
  publicationDate: '2002',
  extra: { volume: '117', pages: '445-470' },
});

const oJournalNoVolume = norm({
  type: 'journal',
  authors: ['Roe, Jane'],
  title: 'A Minimal Article',
  siteName: 'J Minimal',
  publicationDate: '2010',
});

const oWebsite = norm({
  type: 'website',
  authors: ['Doe, Jane'],
  title: 'Guidance on Statutory Interpretation',
  siteName: 'UK Parliament',
  publicationDate: '2020-02-03',
  url: 'https://parliament.example/guidance',
  accessDate: '2025-11-24',
});

const oWebsiteNoAccess = norm({
  type: 'website',
  authors: [],
  title: 'Untitled Guidance Page',
  url: 'https://x.example/page',
});

const oNewspaper = norm({
  type: 'newspaper',
  authors: ['Smith, Alan'],
  title: 'Supreme Court Rules on Prorogation',
  siteName: 'The Times',
  publicationDate: '2019-09-24',
  url: 'https://times.example/story',
});

const oVideo = norm({
  type: 'video',
  authors: [],
  title: 'Lecture on Tort Law',
  publicationDate: '2018',
  url: 'https://video.example/lecture',
});

const oSocial = norm({
  type: 'social_media',
  authors: ['Lee, Chris'],
  title: 'A very long legal commentary thread that goes on and on about the case',
  siteName: 'Twitter/X',
  publicationDate: '2023-01-05',
  url: 'https://x.example/status/2',
});

const oCaseNeutral = norm({
  type: 'case',
  title: 'R (Miller) v Secretary of State for Exiting the European Union',
  publicationDate: '2017',
  extra: { neutralCitation: '[2017] UKSC 5' },
});

const oCaseReport = norm({
  type: 'case',
  title: 'Donoghue v Stevenson',
  publicationDate: '1932',
  extra: { reportCitation: 'AC 562', court: 'HL' },
});

const oCaseMinimal = norm({
  type: 'case',
  title: 'Re an Unreported Matter',
  publicationDate: '2015',
});

// ─── OSCOLA ─────────────────────────────────────────────────────────────────────

describe('OSCOLA — in-text footnote marker', () => {
  test('renders a superscript digit for a single-digit number', () => {
    expect(oscola.formatInText(oBook, { number: 1 })).toBe('¹');
  });
  test('renders combined superscript digits for a multi-digit number', () => {
    expect(oscola.formatInText(oBook, { number: 10 })).toBe('¹⁰');
    expect(oscola.formatInText(oBook, { number: 23 })).toBe('²³');
  });
  test('accepts a numeric string', () => {
    expect(oscola.formatInText(oBook, { number: '5' })).toBe('⁵');
  });
  test('no number supplied degrades to empty string, never throws', () => {
    expect(() => oscola.formatInText(oBook)).not.toThrow();
    expect(oscola.formatInText(oBook)).toBe('');
  });
  test('zero / negative / non-numeric all degrade to empty string', () => {
    expect(oscola.formatInText(oBook, { number: 0 })).toBe('');
    expect(oscola.formatInText(oBook, { number: -3 })).toBe('');
    expect(oscola.formatInText(oBook, { number: 'x' })).toBe('');
  });
});

describe('OSCOLA — author-list grammar', () => {
  test('single author: initials before surname, no punctuation', () => {
    expect(oscola.formatReference(oBook)).toMatch(/^HLA Hart,/);
  });
  test('two authors joined with "and"', () => {
    const c = norm({ type: 'book', authors: ['Smith, John', 'Doe, Jane'], title: 'x', publisher: 'P', publicationDate: '2020' });
    expect(oscola.formatReference(c)).toMatch(/^J Smith and J Doe,/);
  });
  test('three authors: comma-separated with "and" before the last', () => {
    const c = norm({
      type: 'book',
      authors: ['Smith, John', 'Doe, Jane', 'Lee, Chris'],
      title: 'x',
      publisher: 'P',
      publicationDate: '2020',
    });
    expect(oscola.formatReference(c)).toMatch(/^J Smith, J Doe and C Lee,/);
  });
  test('four or more authors collapse to "first and others"', () => {
    const c = norm({ type: 'book', authors: manyAuthors(5), title: 'x', publisher: 'P', publicationDate: '2020' });
    expect(oscola.formatReference(c)).toMatch(/^J Smith and others,/);
  });
  test('no authors: reference starts directly with the title, no dangling comma', () => {
    expect(oscola.formatReference(oBookMinimal)).toMatch(/^A Treatise Without Attribution/);
  });
});

describe('OSCOLA — reference formatting', () => {
  test('book entry: author, italic title, (edition, publisher year)', () => {
    expect(oscola.formatReference(oBook)).toBe('HLA Hart, The Concept of Law (2nd edn, Clarendon Press 1994).');
  });
  test('book entry, html mode italicises the title', () => {
    expect(oscola.formatReference(oBook, { html: true })).toBe(
      'HLA Hart, <em>The Concept of Law</em> (2nd edn, Clarendon Press 1994).'
    );
  });
  test('book entry degrades gracefully with no edition/publisher/authors', () => {
    expect(oscola.formatReference(oBookMinimal)).toBe('A Treatise Without Attribution (2001).');
  });
  test('journal entry: author, \'title\' (year) volume Journal firstpage', () => {
    expect(oscola.formatReference(oJournal)).toBe(
      "JW Harris, 'Reason or Mumbo Jumbo: The Common Law Approach to Property' (2002) 117 Proc Brit Acad 445."
    );
  });
  test('journal entry degrades gracefully with no volume/pages', () => {
    expect(oscola.formatReference(oJournalNoVolume)).toBe("J Roe, 'A Minimal Article' (2010) J Minimal.");
  });
  test('website entry includes site, date, URL and an "accessed" clause', () => {
    expect(oscola.formatReference(oWebsite)).toBe(
      "J Doe, 'Guidance on Statutory Interpretation' (UK Parliament, 3 February 2020) <https://parliament.example/guidance> accessed 24 November 2025."
    );
  });
  test('website entry with no author/access date degrades gracefully', () => {
    expect(oscola.formatReference(oWebsiteNoAccess)).toBe("'Untitled Guidance Page' <https://x.example/page>.");
  });
  test('newspaper entry italicises the paper name', () => {
    expect(oscola.formatReference(oNewspaper, { html: true })).toBe(
      "A Smith, 'Supreme Court Rules on Prorogation' <em>The Times</em>, 24 September 2019 <https://times.example/story>."
    );
  });
  test('video entry with no author', () => {
    expect(oscola.formatReference(oVideo)).toBe('Lecture on Tort Law (2018) <https://video.example/lecture>.');
  });
  test('social entry truncates a long snippet', () => {
    const ref = oscola.formatReference(oSocial);
    expect(ref).toMatch(/^C Lee, '.{1,41}…' \(Twitter\/X, 5 January 2023\) <https:\/\/x\.example\/status\/2>\.$/);
  });
});

describe('OSCOLA — case-law rendering (extra.subtype === "case")', () => {
  test('a raw type of "case" survives normalizeCitation onto extra.subtype', () => {
    expect(oCaseNeutral.extra.subtype).toBe('case');
  });
  test('neutral citation form: Case name [Year] Court Number', () => {
    expect(oscola.formatReference(oCaseNeutral)).toBe(
      'R (Miller) v Secretary of State for Exiting the European Union [2017] UKSC 5.'
    );
  });
  test('law-report citation with court parenthetical', () => {
    expect(oscola.formatReference(oCaseReport)).toBe('Donoghue v Stevenson [1932] AC 562 (HL).');
  });
  test('minimal case (name + year only) degrades gracefully', () => {
    expect(oscola.formatReference(oCaseMinimal)).toBe('Re an Unreported Matter [2015].');
  });
  test('case name is italicised under html:true', () => {
    expect(oscola.formatReference(oCaseReport, { html: true })).toBe(
      '<em>Donoghue v Stevenson</em> [1932] AC 562 (HL).'
    );
  });
});

describe('OSCOLA — pinpoint locators', () => {
  test('a bare page/paragraph number becomes a bracketed pinpoint', () => {
    expect(oscola.formatReference(oCaseReport, { locator: '45' })).toBe('Donoghue v Stevenson [1932] AC 562 (HL) [45].');
  });
  test('a non-numeric locator passes through verbatim', () => {
    expect(oscola.formatReference(oBook, { locator: 'para 12' })).toBe(
      'HLA Hart, The Concept of Law (2nd edn, Clarendon Press 1994) para 12.'
    );
  });
  test('no locator leaves the reference unchanged', () => {
    expect(oscola.formatReference(oCaseReport)).toBe('Donoghue v Stevenson [1932] AC 562 (HL).');
  });
});

describe('OSCOLA — never throws on a malformed/empty citation', () => {
  test('empty object', () => {
    expect(() => oscola.formatReference({})).not.toThrow();
    expect(() => oscola.formatInText({})).not.toThrow();
    expect(typeof oscola.formatReference({})).toBe('string');
  });
  test('normalised empty citation', () => {
    const c = norm({});
    expect(() => oscola.formatReference(c)).not.toThrow();
  });
});

describe('default exports mirror the named exports (contract parity with the other 4 styles)', () => {
  test('vancouver default export', () => {
    expect(vancouver.default.formatInText).toBe(vancouver.formatInText);
    expect(vancouver.default.formatReference).toBe(vancouver.formatReference);
  });
  test('oscola default export', () => {
    expect(oscola.default.formatInText).toBe(oscola.formatInText);
    expect(oscola.default.formatReference).toBe(oscola.formatReference);
  });
});
