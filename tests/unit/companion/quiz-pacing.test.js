import {
  paceStatus,
  breathBox,
  CHECKPOINT_MESSAGES,
  pickCheckpointMessage,
} from '../../../src/features/companion/quiz-pacing.js';

/** No panic language, ever — anywhere in any emitted string. */
const FORBIDDEN = /hurry|running out|time is|only \d+ left|!/i;

function expectCalm(str) {
  expect(typeof str).toBe('string');
  expect(str).not.toMatch(FORBIDDEN);
}

describe('paceStatus — no time limit (progress-based)', () => {
  test('mid-progress reads as steady with an encouraging message', () => {
    const result = paceStatus({ questionCount: 10, answeredCount: 7 });
    expect(result.tone).toBe('steady');
    expect(result.message).toBe("7 of 10 answered — you're moving well");
    expectCalm(result.message);
  });

  test('just starting out (0 answered) is still steady, never alarming', () => {
    const result = paceStatus({ questionCount: 10, answeredCount: 0 });
    expect(result.tone).toBe('steady');
    expectCalm(result.message);
  });

  test('fully answered is steady', () => {
    const result = paceStatus({ questionCount: 10, answeredCount: 10 });
    expect(result.tone).toBe('steady');
    expect(result.message).toContain('10 of 10');
  });

  test('null timeLimitMs behaves the same as omitted', () => {
    const result = paceStatus({ questionCount: 4, answeredCount: 2, timeLimitMs: null });
    expect(result.tone).toBe('steady');
  });
});

describe('paceStatus — tone thresholds around the 20-point gap', () => {
  test('exactly a 20-point gap stays steady (boundary is not-greater-than)', () => {
    // progress 50%, time 70% -> gap = 20.0 exactly
    const result = paceStatus({
      questionCount: 10,
      answeredCount: 5,
      timeLimitMs: 1000,
      elapsedMs: 700,
    });
    expect(result.tone).toBe('steady');
  });

  test('just over a 20-point gap triggers a gentle nudge', () => {
    const result = paceStatus({
      questionCount: 10,
      answeredCount: 5,
      timeLimitMs: 1000,
      elapsedMs: 701,
    });
    expect(result.tone).toBe('gentle-nudge');
    expect(result.label).toBe('Gentle nudge');
    expectCalm(result.message);
  });

  test('a large gap is still a calm, non-urgent nudge (no escalation language)', () => {
    const result = paceStatus({
      questionCount: 10,
      answeredCount: 1,
      timeLimitMs: 1000,
      elapsedMs: 900,
    });
    expect(result.tone).toBe('gentle-nudge');
    expect(result.message).toBe('A little quicker on the next few keeps things comfortable.');
  });

  test('time behind progress (ahead of schedule) stays steady', () => {
    const result = paceStatus({
      questionCount: 10,
      answeredCount: 9,
      timeLimitMs: 1000,
      elapsedMs: 300,
    });
    expect(result.tone).toBe('steady');
  });
});

describe('paceStatus — edge cases', () => {
  test('zero questions never divides by zero and stays calm', () => {
    const result = paceStatus({ questionCount: 0, answeredCount: 0 });
    expect(result.tone).toBe('steady');
    expectCalm(result.message);
  });

  test('answeredCount greater than questionCount is clamped, not an error', () => {
    const result = paceStatus({ questionCount: 5, answeredCount: 99 });
    expect(result.tone).toBe('steady');
    expect(result.message).toContain('5 of 5');
  });

  test('elapsed beyond the time limit stays calm — partial answers still count', () => {
    const result = paceStatus({
      questionCount: 10,
      answeredCount: 4,
      timeLimitMs: 1000,
      elapsedMs: 1500,
    });
    expect(result.tone).toBe('gentle-nudge');
    expect(result.message.toLowerCase()).toContain('partial answers count');
    expectCalm(result.message);
  });

  test('missing/undefined input does not throw and stays calm', () => {
    expect(() => paceStatus()).not.toThrow();
    const result = paceStatus(undefined);
    expect(result.tone).toBe('steady');
    expectCalm(result.message);
  });

  test('negative or non-numeric fields degrade gracefully to safe defaults', () => {
    const result = paceStatus({
      questionCount: -3,
      answeredCount: 'lots',
      timeLimitMs: -500,
      elapsedMs: NaN,
    });
    expect(result.tone).toBe('steady');
    expectCalm(result.message);
  });

  test('time limit with zero elapsed and zero answered stays steady', () => {
    const result = paceStatus({
      questionCount: 5,
      answeredCount: 0,
      timeLimitMs: 60000,
      elapsedMs: 0,
    });
    expect(result.tone).toBe('steady');
  });
});

describe('paceStatus — forbidden-language sweep', () => {
  test('no scenario ever emits panic language', () => {
    const scenarios = [
      { questionCount: 10, answeredCount: 0 },
      { questionCount: 10, answeredCount: 10 },
      { questionCount: 0, answeredCount: 0 },
      { questionCount: 10, answeredCount: 1, timeLimitMs: 1000, elapsedMs: 950 },
      { questionCount: 10, answeredCount: 0, timeLimitMs: 1000, elapsedMs: 2000 },
      { questionCount: 1, answeredCount: 1, timeLimitMs: 10, elapsedMs: 10 },
    ];
    scenarios.forEach(scenario => {
      const result = paceStatus(scenario);
      expectCalm(result.message);
      expectCalm(result.label);
      expect(result.label).not.toBe('');
    });
  });
});

describe('breathBox — phase progression', () => {
  test('starts on the "in" phase with the full 4 seconds ahead', () => {
    const box = breathBox();
    box.start(0);
    const state = box.tick(0);
    expect(state).toEqual({ phase: 'in', secondsLeft: 4, cycle: 0 });
  });

  test('mid-phase tick reports the remaining seconds within "in"', () => {
    const box = breathBox();
    box.start(0);
    const state = box.tick(1500);
    expect(state.phase).toBe('in');
    expect(state.secondsLeft).toBe(3);
  });

  test('just before a phase boundary still reports the current phase', () => {
    const box = breathBox();
    box.start(0);
    const state = box.tick(3999);
    expect(state.phase).toBe('in');
    expect(state.secondsLeft).toBe(1);
  });

  test('crossing the 4s boundary advances to "hold-in"', () => {
    const box = breathBox();
    box.start(0);
    const state = box.tick(4000);
    expect(state).toEqual({ phase: 'hold-in', secondsLeft: 4, cycle: 0 });
  });

  test('advances through "out" and "hold-out" in order', () => {
    const box = breathBox();
    box.start(0);
    expect(box.tick(8000).phase).toBe('out');
    expect(box.tick(12000).phase).toBe('hold-out');
  });

  test('wraps to a new cycle back at "in" after 16 seconds', () => {
    const box = breathBox();
    box.start(0);
    const state = box.tick(16000);
    expect(state).toEqual({ phase: 'in', secondsLeft: 4, cycle: 1 });
  });

  test('tracks the cycle count correctly across multiple cycles', () => {
    const box = breathBox();
    box.start(0);
    // 3 full cycles (48s) + 10s into the 4th cycle -> phase "out", 2s left
    const state = box.tick(58000);
    expect(state).toEqual({ phase: 'out', secondsLeft: 2, cycle: 3 });
  });

  test('an arbitrary non-zero start time is honoured (relative, not absolute)', () => {
    const box = breathBox();
    box.start(5000);
    const state = box.tick(9000);
    expect(state).toEqual({ phase: 'hold-in', secondsLeft: 4, cycle: 0 });
  });

  test('tick before start() returns null rather than throwing', () => {
    const box = breathBox();
    expect(() => box.tick(1000)).not.toThrow();
    expect(box.tick(1000)).toBeNull();
  });

  test('stop() halts the machine; subsequent ticks return null', () => {
    const box = breathBox();
    box.start(0);
    box.tick(1000);
    box.stop();
    expect(box.tick(2000)).toBeNull();
  });

  test('start() after stop() resets the cycle cleanly', () => {
    const box = breathBox();
    box.start(0);
    box.tick(16000);
    box.stop();
    box.start(100);
    const state = box.tick(100);
    expect(state).toEqual({ phase: 'in', secondsLeft: 4, cycle: 0 });
  });
});

describe('CHECKPOINT_MESSAGES', () => {
  test('provides at least 6 rotating calm micro-messages', () => {
    expect(Array.isArray(CHECKPOINT_MESSAGES)).toBe(true);
    expect(CHECKPOINT_MESSAGES.length).toBeGreaterThanOrEqual(6);
  });

  test('includes the required baseline messages', () => {
    expect(CHECKPOINT_MESSAGES).toContain('One question at a time');
    expect(CHECKPOINT_MESSAGES).toContain('Re-read the question once before answering');
    expect(CHECKPOINT_MESSAGES).toContain("Unsure? Mark it and move on — coming back is allowed");
  });

  test('no checkpoint message ever contains panic language', () => {
    CHECKPOINT_MESSAGES.forEach(expectCalm);
  });
});

describe('pickCheckpointMessage — deterministic rotation', () => {
  test('returns the message at the given index', () => {
    expect(pickCheckpointMessage(0)).toBe(CHECKPOINT_MESSAGES[0]);
    expect(pickCheckpointMessage(2)).toBe(CHECKPOINT_MESSAGES[2]);
  });

  test('wraps around once the index exceeds the list length', () => {
    const len = CHECKPOINT_MESSAGES.length;
    expect(pickCheckpointMessage(len)).toBe(CHECKPOINT_MESSAGES[0]);
    expect(pickCheckpointMessage(len + 3)).toBe(CHECKPOINT_MESSAGES[3]);
  });

  test('is deterministic — same index always yields the same message', () => {
    expect(pickCheckpointMessage(5)).toBe(pickCheckpointMessage(5));
  });

  test('negative or non-integer indices degrade gracefully rather than throwing', () => {
    expect(() => pickCheckpointMessage(-1)).not.toThrow();
    expect(() => pickCheckpointMessage(2.7)).not.toThrow();
    expect(() => pickCheckpointMessage(undefined)).not.toThrow();
    expect(pickCheckpointMessage(undefined)).toBe(CHECKPOINT_MESSAGES[0]);
  });
});
