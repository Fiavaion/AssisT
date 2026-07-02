jest.mock('../../../src/features/companion/companion-settings.js', () => ({
  isCompanionEnabled: jest.fn(),
}));

jest.mock('../../../src/features/companion/companion-ui.js', () => {
  const actual = jest.requireActual('../../../src/features/companion/companion-ui.js');
  return {
    ...actual,
    isCanvasDashboard: jest.fn(),
    isCanvasHost: jest.fn(),
  };
});

const { isCompanionEnabled } = require('../../../src/features/companion/companion-settings.js');
const { isCanvasDashboard, isCanvasHost } = require('../../../src/features/companion/companion-ui.js');
const { init, cleanup, scanDashboard } = require('../../../src/features/companion/deadline-ui.js');

const CARD_ID = 'assist-companion-deadlines';
const FORBIDDEN_WORDS = /\boverdue\b|\blate\b|\bmissed\b/i;

function dayOffsetAtNoon(days) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** Build a `<time datetime>` wrapped in a hinted container, with a link title. */
function addToDoItem({ title, dueAt, containerClass = 'ToDoSidebarItem', useDataAttr = false }) {
  const wrapper = document.createElement('div');
  wrapper.className = containerClass;

  const link = document.createElement('a');
  link.textContent = title;
  wrapper.appendChild(link);

  const time = document.createElement(useDataAttr ? 'span' : 'time');
  if (useDataAttr) {
    time.setAttribute('data-datetime', new Date(dueAt).toISOString());
  } else {
    time.setAttribute('datetime', new Date(dueAt).toISOString());
  }
  wrapper.appendChild(time);

  document.body.appendChild(wrapper);
  return wrapper;
}

beforeEach(() => {
  document.body.innerHTML = '';
  isCompanionEnabled.mockReset().mockResolvedValue(true);
  isCanvasDashboard.mockReset().mockReturnValue(true);
  isCanvasHost.mockReset().mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('scanDashboard', () => {
  test('collects items inside hinted containers, deriving title + dueAt', () => {
    const dueAt = dayOffsetAtNoon(1);
    addToDoItem({ title: 'Essay draft', dueAt });

    const items = scanDashboard();
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Essay draft');
    expect(items[0].dueAt).toBe(dueAt);
  });

  test('ignores a bare <time> element outside any hinted container', () => {
    const time = document.createElement('time');
    time.setAttribute('datetime', new Date(dayOffsetAtNoon(1)).toISOString());
    document.body.appendChild(time);

    expect(scanDashboard()).toEqual([]);
  });

  test('supports [data-datetime] as well as <time datetime>', () => {
    addToDoItem({ title: 'Lab report', dueAt: dayOffsetAtNoon(2), useDataAttr: true });

    const items = scanDashboard();
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Lab report');
  });

  test('excludes items outside the -3/+30 day window', () => {
    addToDoItem({ title: 'Ancient task', dueAt: dayOffsetAtNoon(-10) });
    addToDoItem({ title: 'Far future task', dueAt: dayOffsetAtNoon(45) });

    expect(scanDashboard()).toEqual([]);
  });

  test('dedupes items with the same title and dueAt', () => {
    const dueAt = dayOffsetAtNoon(3);
    addToDoItem({ title: 'Reading response', dueAt });
    addToDoItem({ title: 'Reading response', dueAt });

    expect(scanDashboard()).toHaveLength(1);
  });

  test('never throws on a malformed datetime value', () => {
    addToDoItem({ title: 'Broken date', dueAt: dayOffsetAtNoon(1) });
    const wrapper = document.querySelector('.ToDoSidebarItem time');
    wrapper.setAttribute('datetime', 'not-a-real-date');

    expect(() => scanDashboard()).not.toThrow();
    expect(scanDashboard()).toEqual([]);
  });

  test('caps results at 15 items', () => {
    for (let i = 0; i < 20; i += 1) {
      addToDoItem({ title: `Task ${i}`, dueAt: dayOffsetAtNoon(1) + i * 1000 });
    }
    expect(scanDashboard().length).toBeLessThanOrEqual(15);
  });
});

describe('init — disabled / off-page', () => {
  test('renders nothing when the deadlines feature is disabled', async () => {
    isCompanionEnabled.mockResolvedValue(false);
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });

    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('renders nothing off Canvas entirely', async () => {
    isCanvasDashboard.mockReturnValue(false);
    isCanvasHost.mockReturnValue(false);
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });

    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('renders nothing on a non-dashboard Canvas page (card is dashboard-only)', async () => {
    isCanvasDashboard.mockReturnValue(false);
    isCanvasHost.mockReturnValue(true);
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });

    await init();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});

describe('init — dashboard rendering', () => {
  test('renders a kind empty message when nothing is found', async () => {
    await init();

    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();
    expect(card.textContent).toMatch(/nothing due that i can see/i);
  });

  test('renders top pick + remaining list with calm labels, never shame language', async () => {
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) }); // tomorrow
    addToDoItem({ title: 'Reading response', dueAt: dayOffsetAtNoon(5) }); // this-week
    addToDoItem({ title: 'Lab report', dueAt: dayOffsetAtNoon(-1) }); // past

    await init();

    const card = document.getElementById(CARD_ID);
    expect(card).not.toBeNull();

    // All three titles present somewhere on the card.
    expect(card.textContent).toContain('Essay draft');
    expect(card.textContent).toContain('Reading response');
    expect(card.textContent).toContain('Lab report');

    // A top pick is highlighted with a reason sentence.
    const top = card.querySelector('.assist-companion-deadlines__top');
    expect(top).not.toBeNull();
    expect(top.textContent.trim().length).toBeGreaterThan(0);

    // The remaining tasks render as a list with chips.
    const chips = card.querySelectorAll('.assist-companion-chip');
    expect(chips.length).toBeGreaterThanOrEqual(1);

    // Non-negotiable: no shame language anywhere on the card.
    expect(card.textContent).not.toMatch(FORBIDDEN_WORDS);
  });

  test('the past item is framed as a reassuring pick, never an alarm ("ready when you are")', async () => {
    // Two past items tied on urgency: the deterministic winner (first in DOM order) becomes the
    // top pick; its sibling proves the SAME calm framing also reaches the plain list as a chip.
    const pastDueAt = dayOffsetAtNoon(-1);
    addToDoItem({ title: 'Lab report', dueAt: pastDueAt });
    addToDoItem({ title: 'Studio critique', dueAt: pastDueAt + 1 });

    await init();

    const card = document.getElementById(CARD_ID);
    const top = card.querySelector('.assist-companion-deadlines__top');
    expect(top.textContent).toMatch(/ready when you are/i);
    expect(card.textContent).not.toMatch(FORBIDDEN_WORDS);

    const chips = Array.from(card.querySelectorAll('.assist-companion-chip'));
    const calmChip = chips.find(c => /ready when you are/i.test(c.textContent));
    expect(calmChip).toBeDefined();
    expect(calmChip.className).toMatch(/assist-companion-chip--calm/);
  });

  test('a task due today gets an "attention" tone chip (word + icon, not colour alone)', async () => {
    // Two same-day items tied on urgency: the first becomes the top pick, the second stays in
    // the plain list, letting us assert the 'today' chip tone independently of the top pick.
    const todayDueAt = dayOffsetAtNoon(0);
    addToDoItem({ title: 'Quiz', dueAt: todayDueAt });
    addToDoItem({ title: 'Presentation', dueAt: todayDueAt + 1 });

    await init();

    const card = document.getElementById(CARD_ID);
    const chips = Array.from(card.querySelectorAll('.assist-companion-chip'));
    const todayChip = chips.find(c => /due today/i.test(c.textContent));
    expect(todayChip).toBeDefined();
    expect(todayChip.className).toMatch(/assist-companion-chip--attention/);
    expect(card.textContent).not.toMatch(FORBIDDEN_WORDS);
  });

  test('the time strip carries an aria-label description, not colour alone', async () => {
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });

    await init();

    const card = document.getElementById(CARD_ID);
    const strip = card.querySelector('.assist-companion-deadlines__top span[aria-label]');
    expect(strip).not.toBeNull();
    expect(strip.getAttribute('aria-label')).toMatch(/segments filled/i);
    const segments = strip.querySelectorAll('span[aria-hidden="true"]');
    expect(segments.length).toBe(5);
  });

  test('is idempotent — calling init() twice never duplicates the card', async () => {
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });

    await init();
    await init();

    expect(document.querySelectorAll(`#${CARD_ID}`).length).toBe(1);
  });
});

describe('cleanup', () => {
  test('removes the card when present', async () => {
    addToDoItem({ title: 'Essay draft', dueAt: dayOffsetAtNoon(1) });
    await init();
    expect(document.getElementById(CARD_ID)).not.toBeNull();

    cleanup();

    expect(document.getElementById(CARD_ID)).toBeNull();
  });

  test('is safe to call when no card was ever mounted', () => {
    expect(() => cleanup()).not.toThrow();
    expect(document.getElementById(CARD_ID)).toBeNull();
  });
});
