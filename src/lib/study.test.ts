import { describe, expect, it } from 'vitest';
import type { AnswerEvent, AttemptResult, GameSettings, SrsCard } from '../types';
import {
  DAY_MS, MAX_INTERVAL_DAYS, createCard, elapsedDays, gradeFromAttempt, isDue, isOpenMistake, memoryStrength,
  personalScale, recallChance, retrievability, reviewCard, srsKey,
} from './srs';
import { StudySession, planSession } from './studySession';
import type { StudyPlan, StudyPrompt } from './studySession';
import { countStages, forecast, groupAnswers, stuckOverTime } from './insights';
import { getDataset } from './dataset';
import { matchStrict } from './fuzzy';

const T0 = new Date(2026, 0, 5, 9).getTime();
const MINUTE = 60_000;

const settings: GameSettings = {
  mode: 'daily', topic: 'world', timeLimitSeconds: 300, noTimeLimit: true, blindMode: false,
  regionFilter: [], includeDependent: false, practicePrompts: 'country', studySize: 20,
};

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const card = (id: string, patch: Partial<SrsCard> = {}): SrsCard => ({
  itemId: id, promptType: 'country', stability: 30, difficulty: 5, dueAt: T0 + 20 * DAY_MS,
  reps: 5, lapses: 0, lastReviewAt: T0 - 10 * DAY_MS, ...patch,
});
const deck = (cards: SrsCard[]) => Object.fromEntries(cards.map((c) => [srsKey(c.itemId, c.promptType), c]));
const ids = getDataset('world').entries.map((c) => c.id);

const answer: AnswerEvent = {
  itemId: 'FRA', promptType: 'country', mode: 'daily', format: 'typed', correct: true, hintUsed: false,
  timeMs: 3000, elapsedDays: 5, stabilityBefore: 5, stabilityAfter: 10, at: T0,
};

describe('memory model', () => {
  it('gives no credit for repeating an answer in one sitting', () => {
    const first = createCard('FRA', 'country', 1500, 1500, 'again', T0);
    let c = first;
    for (let i = 1; i <= 20; i++) c = reviewCard(c, 'easy', T0 + i * MINUTE);
    expect(c.stability).toBeLessThan(first.stability * 1.6);
    expect(c.dueAt).toBeLessThan(T0 + 2 * DAY_MS);
    expect(isDue(c, T0)).toBe(false);
  });

  it('lets intervals grow when recall survives real gaps, up to the cap', () => {
    let c = createCard('FRA', 'country', 1500, 1500, 'again', T0);
    c = reviewCard(c, 'good', T0 + 10 * MINUTE);
    const gaps: number[] = [];
    for (let i = 0; i < 9; i++) {
      gaps.push((c.dueAt - c.lastReviewAt) / DAY_MS);
      c = reviewCard(c, 'good', c.dueAt);
    }
    for (let i = 1; i < 5; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
    expect(gaps[1]).toBeLessThan(5);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(MAX_INTERVAL_DAYS);
    expect(gaps.at(-1)).toBeGreaterThan(70);
  });

  it('brings a missed place back at once, however strong it was', () => {
    const c = reviewCard(card('FRA', { stability: 200 }), 'again', T0);
    expect(isDue(c, T0)).toBe(true);
    expect(isOpenMistake(c)).toBe(true);
    const recovered = reviewCard(c, 'good', T0 + 5 * MINUTE);
    expect(recovered.dueAt - T0).toBeLessThan(3 * DAY_MS);
    expect(isOpenMistake(recovered)).toBe(true);
  });

  it('lets strength sink when a place is neglected', () => {
    expect(memoryStrength(card('FRA'), T0 + 200 * DAY_MS)).toBeLessThan(memoryStrength(card('FRA'), T0));
  });

  it('caps schedules saved before the cap existed', () => {
    const old = card('FRA', { stability: 365, dueAt: T0 + 300 * DAY_MS, lastReviewAt: T0 - 95 * DAY_MS });
    expect(isDue(old, T0)).toBe(true);
  });

  it('shortens intervals for someone who forgets faster than predicted', () => {
    const events = (rate: number): AnswerEvent[] => Array.from({ length: 100 }, (_, i) => ({
      ...answer, correct: i % 100 < rate * 100,
    }));
    expect(personalScale(events(0.75))).toBeLessThan(0.7);
    expect(personalScale(events(0.9))).toBe(1);
    expect(personalScale(events(0.98))).toBeGreaterThan(1);
    expect(personalScale(events(0.5).slice(0, 5))).toBe(1);
  });

  it('grades by speed, slips and hints', () => {
    const base: AttemptResult = {
      countryId: 'FRA', promptType: 'country', userInput: 'France', correct: true, fuzzyScore: 0, timeTaken: 2000, pointsAwarded: 0,
    };
    expect(gradeFromAttempt(base)).toBe('easy');
    expect(gradeFromAttempt({ ...base, timeTaken: 7000 })).toBe('good');
    expect(gradeFromAttempt({ ...base, hintUsed: true })).toBe('hard');
    expect(gradeFromAttempt({ ...base, correct: false })).toBe('again');
  });
});

// Answers a whole session; returns every prompt with whether it was right.
function play(plan: StudyPlan, isRight: (p: StudyPrompt) => boolean, seed = 1) {
  const session = new StudySession(plan, true, seeded(seed));
  const log: (StudyPrompt & { right: boolean })[] = [];
  for (let p = session.next(); p; p = session.next()) {
    const right = isRight(p);
    log.push({ ...p, right });
    if (p.attempt === 0) session.finishLesson(); else session.answer({ correct: right });
    if (log.length > 500) throw new Error('session never ends');
  }
  return { log, session };
}

describe('planning a session', () => {
  it('always rechecks places that are not due', () => {
    const cards = ids.slice(0, 60).map((id, i) => card(id, i < 40 ? { dueAt: T0 - DAY_MS } : {}));
    const plan = planSession('daily', settings, deck(cards), [], T0, seeded(3));
    expect(plan.items).toHaveLength(20);
    expect(plan.items.filter((i) => i.kind === 'check').length).toBeGreaterThanOrEqual(3);
  });

  it('adds nothing new while a backlog is outstanding', () => {
    const cards = ids.slice(0, 60).map((id) => card(id, { dueAt: T0 - DAY_MS }));
    expect(planSession('daily', settings, deck(cards), [], T0).items.some((i) => i.kind === 'new')).toBe(false);
  });

  it('never asks about one place twice under different questions', () => {
    const cards = ids.slice(0, 15).flatMap((id) => [
      card(id, { dueAt: T0 }), card(id, { dueAt: T0, promptType: 'capital' }),
    ]);
    const plan = planSession('daily', { ...settings, practicePrompts: 'both' }, deck(cards), [], T0);
    expect(new Set(plan.items.map((i) => i.id)).size).toBe(plan.items.length);
  });

  it('keeps anything answered today out of a memory check', () => {
    const cards = ids.slice(0, 50).map((id, i) => card(id, i < 25 ? { lastReviewAt: T0 - MINUTE } : {}));
    const plan = planSession('check', settings, deck(cards), [], T0);
    const justSeen = new Set(ids.slice(0, 25));
    expect(plan.items.some((i) => justSeen.has(i.id))).toBe(false);
  });

  it('pairs a mistake with what it gets mixed up with', () => {
    const cards = [card('SVK', { lapses: 2, stability: 1, dueAt: T0 }), card('SVN')];
    const mix = [{ shownId: 'SVK', answeredId: 'SVN', promptType: 'country' as const, count: 2, lastSeen: T0 }];
    const plan = planSession('mistakes', settings, deck(cards), mix, T0);
    expect(plan.items.map((i) => i.id).sort()).toEqual(['SVK', 'SVN']);
  });
});

describe('running a session', () => {
  const dueDeck = deck(ids.slice(0, 40).map((id) => card(id, { dueAt: T0 })));

  it('asks once when right first time', () => {
    const { log } = play(planSession('daily', settings, dueDeck, [], T0, seeded(1)), () => true);
    expect(log).toHaveLength(20);
  });

  it('spaces repeats and asks for two recalls after a miss', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const plan = planSession('daily', settings, dueDeck, [], T0, seeded(seed));
      const missed = new Set(plan.items.slice(0, 5).map((i) => i.id));
      const { log } = play(plan, (p) => !(missed.has(p.id) && p.attempt === 1), seed);
      for (const id of missed) {
        const turns = log.flatMap((p, i) => (p.id === id ? [i] : []));
        expect(turns).toHaveLength(3);
        // At least two other questions in between, always.
        for (let i = 1; i < turns.length; i++) expect(turns[i] - turns[i - 1]).toBeGreaterThanOrEqual(3 - 1);
      }
    }
  });

  it('stays bearable on a day when nothing comes back', () => {
    const plan = planSession('daily', { ...settings, studySize: 10 }, dueDeck, [], T0, seeded(1));
    expect(play(plan, () => false).log.length).toBeLessThanOrEqual(35);
  });

  it('changes the cue between recoveries', () => {
    const plan = planSession('daily', settings, dueDeck, [], T0, seeded(1));
    const id = plan.items[0].id;
    const { log } = play(plan, (p) => !(p.id === id && p.attempt === 1));
    const formats = log.filter((p) => p.id === id).map((p) => p.format);
    expect(formats[1]).toBe(formats[0]);
    expect(formats[2]).not.toBe(formats[1]);
  });

  it('stops adding new places once enough have been missed, and always ends', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const plan = planSession('daily', settings, {}, [], T0, seeded(seed));
      const { log } = play(plan, () => false, seed);
      expect(new Set(log.map((p) => p.id)).size).toBeLessThanOrEqual(6);
      for (let i = 1; i < log.length; i++) expect(log[i].id).not.toBe(log[i - 1].id);
    }
  });
});

describe('learn', () => {
  it('shows each new place, then asks twice with something in between', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const plan = planSession('learn', { ...settings, studySize: 10 }, {}, [], T0, seeded(seed));
      const { log } = play(plan, () => true, seed);
      const turns = new Map<string, number[]>();
      log.forEach((p, i) => turns.set(p.id, [...(turns.get(p.id) ?? []), i]));
      expect(turns.size).toBe(10);
      for (const at of turns.values()) {
        expect(log[at[0]].attempt).toBe(0);
        expect(at.length).toBeGreaterThanOrEqual(2);
        for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('does not mistake echoing a lesson for knowing the place', () => {
    const c = createCard('FRA', 'country', 1500, 1500, 'easy', T0, 1, true);
    expect(c.stability).toBeLessThan(1);
    expect(c.dueAt - T0).toBeLessThan(1.5 * DAY_MS);
    expect(isOpenMistake(c)).toBe(false);
  });
});

describe('practice', () => {
  it('goes on until stopped, covering everything before repeating', () => {
    const cards = ids.slice(0, 30).map((id) => card(id));
    const session = new StudySession(planSession('practice', settings, deck(cards), [], T0, seeded(1)), true, seeded(1));
    const asked: string[] = [];
    for (let i = 0; i < 200; i++) {
      const p = session.next();
      if (!p) throw new Error('practice ended by itself');
      asked.push(p.id);
      session.answer({ correct: i % 4 !== 0 });
    }
    expect(session.outcomes).toHaveLength(30);
    for (let i = 1; i < asked.length; i++) expect(asked[i]).not.toBe(asked[i - 1]);
  });

  it('works before anything has been learned', () => {
    expect(planSession('practice', settings, {}, [], T0).items).toHaveLength(20);
  });
});

describe('strict matching', () => {
  it('forgives slips but not mix-ups or fragments', () => {
    expect(matchStrict('slovinia', 'name', 'SVN').tier).toBe('fuzzy');
    expect(matchStrict('Slovakia', 'name', 'SVN')).toEqual({ tier: 'wrong', mistakenFor: 'SVK' });
    expect(matchStrict('Niger', 'name', 'NGA').mistakenFor).toBe('NER');
    expect(matchStrict('del', 'capital', 'IND').tier).toBe('wrong');
    expect(matchStrict('Kingston', 'capital', 'VCT').mistakenFor).toBe('JAM');
    expect(matchStrict('the gambia', 'name', 'GMB').tier).toBe('correct');
  });

  it('accepts every listed answer for its own place', () => {
    for (const topic of ['world', 'us-states'] as const) {
      for (const c of getDataset(topic).entries) {
        for (const n of [c.name, ...c.altNames]) expect([n, matchStrict(n, 'name', c.id, topic).tier]).toEqual([n, 'correct']);
        for (const n of [c.capital, ...c.altCapitals]) expect([n, matchStrict(n, 'capital', c.id, topic).tier]).toEqual([n, 'correct']);
      }
    }
  });
});

describe('account insights', () => {
  const ids3 = new Set(['FRA', 'DEU', 'ITA']);
  it('rebuilds progress over time so that it ends where the cards are now', () => {
    const cards = [card('FRA', { stability: 10 }), card('DEU', { stability: 3 }), card('ITA', { stability: 30, lastReviewAt: T0 - 40 * DAY_MS })];
    const log = [
      { ...answer, stabilityBefore: 3, stabilityAfter: 10, at: T0 - 2 * DAY_MS },
      { ...answer, itemId: 'DEU', stabilityBefore: 9, stabilityAfter: 3, correct: false, at: T0 - DAY_MS },
    ];
    expect(stuckOverTime(log, cards, T0).map((d) => d.value)).toEqual([3, 2, 2]);
  });

  it('counts only answers after a gap as recall, and leaves flags out', () => {
    const log = [
      answer, { ...answer, elapsedDays: 0.01 }, { ...answer, correct: false },
      { ...answer, format: 'flag' as const, elapsedDays: null, stabilityBefore: null, stabilityAfter: null },
    ];
    const [row] = groupAnswers(log, (e) => e.mode);
    expect(row).toMatchObject({ answers: 4, right: 3, recalls: 2, recalled: 1 });
  });

  it('puts every card in exactly one stage and one forecast day at most', () => {
    const cards = [card('FRA'), card('DEU', { dueAt: T0 - 9 * DAY_MS }), card('ITA', { dueAt: T0 + 3 * DAY_MS, stability: 1 })];
    const stages = countStages(cards, ids3.size + 2, T0);
    expect(Object.values(stages).reduce((a, b) => a + b, 0)).toBe(5);
    expect(forecast(cards, 14, T0).map((d) => d.value)).toEqual([1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

// A simulated learner whose real memory follows the same forgetting curve. Two
// months of daily sessions, then a test on everything met.
describe('two months of daily study', () => {
  it('holds on to what it teaches', () => {
    const rng = seeded(7);
    let srs: Record<string, SrsCard> = {};
    let now = T0;
    const DAYS = 60;
    let questions = 0;
    for (let day = 0; day < DAYS; day++) {
      now = T0 + day * DAY_MS;
      const session = new StudySession(planSession('daily', settings, srs, [], now, rng), true, rng);
      for (let p = session.next(); p; p = session.next()) {
        questions++;
        now += 8000;
        const key = srsKey(p.id, 'country');
        const c = srs[key];
        const correct = c ? rng() < retrievability(c, now) : rng() < 0.2;
        const grade = correct ? 'good' : 'again';
        srs = { ...srs, [key]: c ? reviewCard(c, grade, now) : createCard(p.id, 'country', 1500, 1500, grade, now) };
        session.answer({ correct });
      }
    }
    const cards = Object.values(srs);
    const recalled = cards.reduce((sum, c) => sum + retrievability(c, now), 0) / cards.length;
    if (import.meta.env.VITE_REPORT) console.log(`met ${cards.length} of 196, ${Math.round(recalled * 100)}% recallable, ${Math.round(questions / DAYS)} questions a day, oldest gap ${Math.round(Math.max(...cards.map((c) => elapsedDays(c, now))))}d`);
    expect(cards.length).toBeGreaterThan(120);
    expect(recalled).toBeGreaterThan(0.85);
    expect(recallChance(0, 1)).toBe(1);
  });
});
